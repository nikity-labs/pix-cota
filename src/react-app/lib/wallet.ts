import { createSmartAccountClient } from "permissionless";
import { toKernelSmartAccount } from "permissionless/accounts";
import { createPimlicoClient } from "permissionless/clients/pimlico";
import { createPublicClient, http, type Hex } from "viem";
import {
  createWebAuthnCredential,
  entryPoint07Address,
  toWebAuthnAccount,
} from "viem/account-abstraction";
import { baseSepolia } from "viem/chains";

// Passkey-owned Kernel account on EntryPoint 0.7, gas sponsored by Pimlico (via our /api/bundler).
// Pimlico's passkey path: https://docs.pimlico.io/guides/how-to/signers/passkey
const rp = { id: "luizfneves.com", name: "Pix Cota" };
const entryPoint = { address: entryPoint07Address, version: "0.7" } as const;

type Credential = { id: string; publicKey: Hex };

const publicClient = createPublicClient({ chain: baseSepolia, transport: http() });
const bundlerTransport = () => http(new URL("/api/bundler", location.origin).href);

export function createPasskey(name: string): Promise<Credential> {
  return createWebAuthnCredential({ name, rp });
}

export async function sendTestTransaction(credential: Credential): Promise<Hex> {
  const account = await toKernelSmartAccount({
    client: publicClient,
    version: "0.3.1",
    entryPoint,
    owners: [toWebAuthnAccount({ credential, rpId: rp.id })],
  });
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
