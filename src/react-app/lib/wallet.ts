import { Base64, CoseKey, PublicKey } from "ox";
import { createSmartAccountClient } from "permissionless";
import { toKernelSmartAccount } from "permissionless/accounts";
import { createPimlicoClient } from "permissionless/clients/pimlico";
import { createPublicClient, http, type Hex } from "viem";
import { entryPoint07Address, toWebAuthnAccount } from "viem/account-abstraction";
import { baseSepolia } from "viem/chains";

// Passkey-owned Kernel account on EntryPoint 0.7, gas sponsored by Pimlico (via our /api/bundler).
// Pimlico's passkey path: https://docs.pimlico.io/guides/how-to/signers/passkey
const rpId = "luizfneves.com"; // Must match the passkey plugin's rpID in src/worker/auth.ts.
const entryPoint = { address: entryPoint07Address, version: "0.7" } as const;

const publicClient = createPublicClient({ chain: baseSepolia, transport: http() });
const bundlerTransport = () => http(new URL("/api/bundler", location.origin).href);

// A row from better-auth's passkey table: the key is base64 COSE, as its plugin stores it.
export type StoredPasskey = { credentialID: string; publicKey: string };

// The same passkey always yields the same Kernel address, on any device.
export function kernelAccount({ credentialID, publicKey }: StoredPasskey) {
  // viem wants the unprefixed hex P-256 key, as its own createWebAuthnCredential returns.
  const key = PublicKey.toHex(CoseKey.toPublicKey(Base64.toHex(publicKey)), {
    includePrefix: false,
  });
  return toKernelSmartAccount({
    client: publicClient,
    version: "0.3.1",
    entryPoint,
    owners: [toWebAuthnAccount({ credential: { id: credentialID, publicKey: key }, rpId })],
  });
}

export async function sendTestTransaction(passkey: StoredPasskey): Promise<Hex> {
  const account = await kernelAccount(passkey);
  const pimlico = createPimlicoClient({ transport: bundlerTransport(), entryPoint });
  const client = createSmartAccountClient({
    account,
    chain: baseSepolia,
    bundlerTransport: bundlerTransport(),
    paymaster: pimlico,
    userOperation: {
      estimateFeesPerGas: async () => (await pimlico.getUserOperationGasPrice()).fast,
    },
  });
  return client.sendTransaction({ to: account.address, value: 0n, data: "0x" });
}
