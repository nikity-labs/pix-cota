import { createKernelAccountClient } from "@zerodev/sdk";
import { findQuoteIndices, isRIP7212SupportedNetwork } from "@zerodev/webauthn-key";
import { WebAuthnP256 } from "ox";
import { createPimlicoClient } from "permissionless/clients/pimlico";
import { encodeAbiParameters, http, type Address, type Hex, type SignableMessage } from "viem";
import {
  chain,
  entryPoint,
  kernelAccount,
  passkeyValidator,
  publicClient,
  rpId,
  type StoredPasskey,
} from "../../shared/kernel";

// Pimlico bundler + paymaster through our session-guarded /api/bundler (the key stays server-side).
const bundlerTransport = () => http(new URL("/api/bundler", location.origin).href);

// Signs with the device's passkey via ox, passing our rpID: ZeroDev's built-in signer omits it, so
// the browser would default to this page's host and not find a passkey made for luizfneves.com.
// The encoding is the one ZeroDev's passkey validator expects.
const signWithPasskey = (credentialId: string) =>
  Object.assign(
    async (message: SignableMessage) => {
      if (typeof message === "string" || typeof message.raw !== "string")
        throw new Error("Formato de mensagem não suportado.");
      const { metadata, signature } = await WebAuthnP256.sign({
        credentialId,
        challenge: message.raw,
        rpId,
      });
      return encodeAbiParameters(
        [
          { name: "authenticatorData", type: "bytes" },
          { name: "clientDataJSON", type: "string" },
          { name: "responseTypeLocation", type: "uint256" },
          { name: "r", type: "uint256" },
          { name: "s", type: "uint256" },
          { name: "usePrecompiled", type: "bool" },
        ],
        [
          metadata.authenticatorData,
          metadata.clientDataJSON,
          findQuoteIndices(metadata.clientDataJSON).beforeType,
          signature.r,
          signature.s,
          isRIP7212SupportedNetwork(chain.id),
        ],
      );
    },
    { usePrecompiled: isRIP7212SupportedNetwork },
  );

export async function sendTestTransaction(passkey: StoredPasskey, address: Address): Promise<Hex> {
  const account = await kernelAccount(
    await passkeyValidator(passkey, signWithPasskey(passkey.credentialID)),
    address,
  );
  const pimlico = createPimlicoClient({ transport: bundlerTransport(), entryPoint });
  const client = createKernelAccountClient({
    account,
    chain,
    client: publicClient,
    bundlerTransport: bundlerTransport(),
    paymaster: pimlico,
    userOperation: {
      estimateFeesPerGas: async () => (await pimlico.getUserOperationGasPrice()).fast,
    },
  });
  const hash = await client.sendUserOperation({ calls: [{ to: address, value: 0n, data: "0x" }] });
  const { success, receipt } = await client.waitForUserOperationReceipt({ hash });
  if (!success) throw new Error("A transação foi revertida.");
  return receipt.transactionHash;
}
