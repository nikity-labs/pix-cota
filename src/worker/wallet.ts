import { signerToEcdsaValidator } from "@zerodev/ecdsa-validator";
import { createKernelAccountClient } from "@zerodev/sdk";
import { and, eq, isNotNull } from "drizzle-orm";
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
import { orders, passkey, wallets } from "./db/schema";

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
  const credential = await createDb(env.DB)
    .select({ credentialID: passkey.credentialID, publicKey: passkey.publicKey })
    .from(passkey)
    .where(eq(passkey.userId, userId))
    .get();
  if (!credential) throw new Error("Passkey not found");
  return {
    account: await kernelAccount(await passkeyValidator(credential), row.address),
    credential,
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

// A passkey account's wallet is owned by its passkey; every other (demo) account gets its own key.
async function newWallet(env: Env, userId: string) {
  const db = createDb(env.DB);
  const key = await db.select().from(passkey).where(eq(passkey.userId, userId)).get();
  if (key)
    return { address: (await kernelAccount(await passkeyValidator(key))).address, demoKey: null };
  const demoKey = generatePrivateKey();
  return {
    address: (await signingAccount(demoKey)).address,
    demoKey: await encryptKey(env, userId, demoKey),
  };
}

// Created on first use; a concurrent first request keeps whichever row landed first.
export async function getWallet(env: Env, userId: string): Promise<Wallet> {
  let row = await find(env, userId);
  if (!row) {
    await createDb(env.DB)
      .insert(wallets)
      .values({ userId, ...(await newWallet(env, userId)) })
      .onConflictDoNothing();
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
