import { signerToEcdsaValidator } from "@zerodev/ecdsa-validator";
import { createKernelAccountClient } from "@zerodev/sdk";
import { eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { Base64, Bytes, Hex } from "ox";
import { createPimlicoClient } from "permissionless/clients/pimlico";
import { http, type Address } from "viem";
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
import { passkey, wallets } from "./db/schema";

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

async function encryptKey(env: Env, userId: string, privateKey: Hex.Hex) {
  const { key, additionalData } = await aes(env, userId);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData },
    key,
    new Uint8Array(Bytes.fromHex(privateKey)),
  );
  return Base64.fromBytes(Bytes.concat(iv, new Uint8Array(sealed)));
}

async function decryptKey(env: Env, userId: string, stored: string) {
  const { key, additionalData } = await aes(env, userId);
  const bytes = Base64.toBytes(stored);
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: bytes.slice(0, 12), additionalData },
    key,
    bytes.slice(12),
  );
  return Hex.fromBytes(new Uint8Array(plain));
}

const demoValidator = (privateKey: Hex.Hex) =>
  signerToEcdsaValidator(publicClient, {
    signer: privateKeyToAccount(privateKey),
    entryPoint,
    kernelVersion,
  });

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
    address: (await kernelAccount(await demoValidator(demoKey))).address,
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

// Spike scaffolding: a sponsored empty call signed by the demo key, waiting for inclusion.
export async function sendDemoTestTransaction(env: Env, userId: string) {
  const row = await find(env, userId);
  if (!row?.demoKey) throw new HTTPException(409, { message: "Esta carteira é da sua passkey." });
  const account = await kernelAccount(
    await demoValidator(await decryptKey(env, userId, row.demoKey)),
    row.address,
  );
  const url = `https://api.pimlico.io/v2/base-sepolia/rpc?apikey=${env.PIMLICO_API_KEY}`;
  const pimlico = createPimlicoClient({ transport: http(url), entryPoint });
  const client = createKernelAccountClient({
    account,
    chain,
    client: publicClient,
    bundlerTransport: http(url),
    paymaster: pimlico,
    userOperation: {
      estimateFeesPerGas: async () => (await pimlico.getUserOperationGasPrice()).fast,
    },
  });
  try {
    const hash = await client.sendUserOperation({
      calls: [{ to: account.address, value: 0n, data: "0x" }],
    });
    // sendTransaction would return the hash of a reverted userOp too; check before relying on it.
    const { success, receipt } = await client.waitForUserOperationReceipt({ hash });
    if (!success) throw new Error(`userOp ${hash} reverted`);
    return receipt.transactionHash;
  } catch (e) {
    // Pimlico only takes its key in the URL and viem's errors quote the URL, so the original error
    // (with the key) must not be attached as a cause or logged.
    // oxlint-disable-next-line preserve-caught-error
    throw new Error(String(e).replaceAll(env.PIMLICO_API_KEY, "[redacted]"));
  }
}
