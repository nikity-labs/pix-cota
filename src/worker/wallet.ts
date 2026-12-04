import { signerToEcdsaValidator } from "@zerodev/ecdsa-validator";
import { createKernelAccountClient } from "@zerodev/sdk";
import { and, eq, isNotNull, isNull, notExists, sql } from "drizzle-orm";
import { Base64, Bytes } from "ox";
import { createPimlicoClient } from "permissionless/clients/pimlico";
import { erc20Abi, getAddress, http, isAddress, type Address, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import {
  chain,
  entryPoint,
  kernelAccount,
  kernelVersion,
  passkeyValidator,
  publicClient,
} from "../shared/kernel";
import { createDb } from "./db";
import { orders, passkey, user, wallets } from "./db/schema";

export type Wallet = { address: Address; owner: "demo" | "passkey" };

// The demo key is encrypted with AES-GCM under WALLET_KEY_SECRET, with the user id as additional
// data so a stored key only decrypts in its own user's row.
const aes = (env: Env, userId: string) =>
  crypto.subtle
    .importKey("raw", new Uint8Array(Base64.toBytes(env.WALLET_KEY_SECRET)), "AES-GCM", false, [
      "encrypt",
      "decrypt",
    ])
    .then((key) => ({ key, additionalData: new TextEncoder().encode(userId) }));

async function encryptKey(env: Env, userId: string, privateKey: Hex) {
  const { key, additionalData } = await aes(env, userId);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData },
    key,
    new Uint8Array(Bytes.fromHex(privateKey)),
  );
  return Base64.fromBytes(Bytes.concat(iv, new Uint8Array(sealed)));
}

export async function redemptionAccount(env: Env, userId: string) {
  const row = await find(env, userId);
  if (!row) throw new Error("Wallet not found");
  if (row.demoKey) {
    const { key, additionalData } = await aes(env, userId);
    const sealed = Base64.toBytes(row.demoKey);
    const raw = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: sealed.slice(0, 12), additionalData },
      key,
      sealed.slice(12),
    );
    return { account: await signingAccount(Bytes.toHex(new Uint8Array(raw))), credential: null };
  }
  const credential = await bindWalletPasskey(env, row);
  if (!credential) throw new Error("Passkey not found");
  return {
    account: await kernelAccount(await passkeyValidator(credential), row.address),
    credential: { credentialID: credential.credentialID, publicKey: credential.publicKey },
  };
}

export async function signingAccount(privateKey: Hex) {
  const validator = await signerToEcdsaValidator(publicClient, {
    signer: privateKeyToAccount(privateKey),
    entryPoint,
    kernelVersion,
  });
  return kernelAccount(validator);
}

const find = (env: Env, userId: string) =>
  createDb(env.DB).select().from(wallets).where(eq(wallets.userId, userId)).get();

const passkeyFields = {
  id: passkey.id,
  credentialID: passkey.credentialID,
  publicKey: passkey.publicKey,
};

async function bindWalletPasskey(env: Env, wallet: typeof wallets.$inferSelect) {
  const db = createDb(env.DB);
  const boundPasskey = () =>
    db
      .select(passkeyFields)
      .from(wallets)
      .innerJoin(
        passkey,
        and(eq(passkey.id, wallets.passkeyId), eq(passkey.userId, wallets.userId)),
      )
      .where(eq(wallets.userId, wallet.userId))
      .get();
  if (wallet.passkeyId) return boundPasskey();

  // Older wallets stored only the address. Match it to the original credential before allowing
  // extra login credentials on the account. Always use the stored ID after this first binding.
  const credentials = await db
    .select(passkeyFields)
    .from(passkey)
    .where(eq(passkey.userId, wallet.userId));
  const matches = await Promise.allSettled(
    credentials.map(async (credential) => {
      const { address } = await kernelAccount(await passkeyValidator(credential));
      return { address, id: credential.id };
    }),
  );
  const match = matches.find(
    (result) =>
      result.status === "fulfilled" &&
      result.value.address.toLowerCase() === wallet.address.toLowerCase(),
  );
  if (match?.status !== "fulfilled") return undefined;
  await db
    .update(wallets)
    .set({ passkeyId: match.value.id })
    .where(and(eq(wallets.userId, wallet.userId), isNull(wallets.passkeyId)))
    .run();
  return boundPasskey();
}

export async function pinWalletPasskey(env: Env, userId: string) {
  const wallet = await find(env, userId);
  if (!wallet || wallet.demoKey !== null) return undefined;
  return bindWalletPasskey(env, wallet);
}

// A passkey account's wallet is owned by its passkey; every other (demo) account gets its own key.
async function newWallet(env: Env, userId: string) {
  const db = createDb(env.DB);
  const keys = await db
    .select(passkeyFields)
    .from(passkey)
    .where(eq(passkey.userId, userId))
    .orderBy(passkey.createdAt, passkey.id);
  const candidates = await Promise.allSettled(
    keys.map(async (key) => ({
      address: (await kernelAccount(await passkeyValidator(key))).address,
      demoKey: null,
      passkeyId: key.id,
    })),
  );
  const firstWalletKey = candidates.find((result) => result.status === "fulfilled");
  if (firstWalletKey?.status === "fulfilled") return firstWalletKey.value;
  const sessionUser = await db
    .select({ isAnonymous: user.isAnonymous })
    .from(user)
    .where(eq(user.id, userId))
    .get();
  if (!sessionUser?.isAnonymous) throw new Error("Passkey not found");
  const demoKey = generatePrivateKey();
  return {
    address: (await signingAccount(demoKey)).address,
    demoKey: await encryptKey(env, userId, demoKey),
    passkeyId: null,
  };
}

// Created on first use; a concurrent first request keeps whichever row landed first.
export async function getWallet(env: Env, userId: string): Promise<Wallet> {
  let row = await find(env, userId);
  if (!row) {
    const db = createDb(env.DB);
    const candidate = await newWallet(env, userId);
    const insert = db.insert(wallets);
    // A passkey enrollment can promote this user while the demo address is being derived.
    const available =
      candidate.demoKey === null
        ? insert.values({ userId, ...candidate })
        : insert.select(
            db
              .select({
                userId: user.id,
                address: sql<Address>`${candidate.address}`.as("address"),
                demoKey: sql<string>`${candidate.demoKey}`.as("demo_key"),
                passkeyId: sql<null>`null`.as("passkey_id"),
              })
              .from(user)
              .where(
                and(
                  eq(user.id, userId),
                  eq(user.isAnonymous, true),
                  notExists(
                    db.select({ id: passkey.id }).from(passkey).where(eq(passkey.userId, userId)),
                  ),
                ),
              ),
          );
    await available.onConflictDoNothing();
    row = await find(env, userId);
    if (!row) throw new Error(`wallet for ${userId} not stored`);
  }
  return { address: row.address, owner: row.demoKey ? "demo" : "passkey" };
}

export async function fundBalance(env: Env, userId: string) {
  const [{ address }, issued] = await Promise.all([
    getWallet(env, userId),
    createDb(env.DB)
      .selectDistinct({ contract: orders.shareContract })
      .from(orders)
      .where(and(eq(orders.userId, userId), isNotNull(orders.shareTxHash))),
  ]);
  const contracts = new Set<Address>();
  for (const contract of [env.FUND_SHARE_ADDRESS, ...issued.map((order) => order.contract)]) {
    if (contract && isAddress(contract)) contracts.add(getAddress(contract));
  }
  if (contracts.size === 0) return null;
  const balances = await Promise.all(
    [...contracts].map((contract) =>
      publicClient.readContract({
        address: contract,
        abi: erc20Abi,
        functionName: "balanceOf",
        args: [address],
      }),
    ),
  );
  return balances.reduce((sum, balance) => sum + balance, 0n);
}

export async function sponsoredKernel(apiKey: string, privateKey: Hex) {
  return sponsoredAccount(apiKey, await signingAccount(privateKey));
}

export function sponsoredAccount(
  apiKey: string,
  account: Awaited<ReturnType<typeof kernelAccount>>,
) {
  const url = `https://api.pimlico.io/v2/base-sepolia/rpc?apikey=${apiKey}`;
  const pimlico = createPimlicoClient({ transport: http(url), entryPoint });
  return createKernelAccountClient({
    account,
    chain,
    client: publicClient,
    bundlerTransport: http(url),
    paymaster: pimlico,
    userOperation: {
      estimateFeesPerGas: async () => (await pimlico.getUserOperationGasPrice()).fast,
    },
  });
}
