// Kernel 0.3.1 smart accounts on EntryPoint 0.7, Base Sepolia, built with ZeroDev's SDK (Kernel's
// maker). Shared by the SPA (passkey signs) and the Worker (a demo account's own key signs).
// A wallet's root validator is fixed at creation, ZeroDev's documented model:
// https://docs.zerodev.app/smart-accounts/create-a-smart-account
import { PasskeyValidatorContractVersion, toPasskeyValidator } from "@zerodev/passkey-validator";
import { createKernelAccount } from "@zerodev/sdk";
import type { KernelValidator } from "@zerodev/sdk/types";
import type { WebAuthnSignMessageCallback } from "@zerodev/webauthn-key";
import { Base64, CoseKey } from "ox";
import { createPublicClient, http, keccak256, type Address } from "viem";
import { entryPoint07Address } from "viem/account-abstraction";
import { baseSepolia } from "viem/chains";

export const chain = baseSepolia;
export const entryPoint = { address: entryPoint07Address, version: "0.7" } as const;
export const kernelVersion = "0.3.1";
// Must match the passkey plugin's rpID in src/worker/auth.ts.
export const rpId = "luizfneves.com";
export const publicClient = createPublicClient({ chain, transport: http() });

// A row from better-auth's passkey table: the key is base64 COSE, as its plugin stores it.
export type StoredPasskey = { credentialID: string; publicKey: string };

// Same passkey, same address as permissionless's toKernelSmartAccount computed (checked on Base
// Sepolia), so spike-2 wallets keep theirs.
export function passkeyValidator(
  { credentialID, publicKey }: StoredPasskey,
  signMessageCallback?: WebAuthnSignMessageCallback,
) {
  const key = CoseKey.toPublicKey(Base64.toHex(publicKey));
  return toPasskeyValidator(publicClient, {
    webAuthnKey: {
      pubX: key.x,
      pubY: key.y,
      authenticatorId: credentialID,
      authenticatorIdHash: keccak256(Base64.toBytes(credentialID)),
      rpID: rpId,
      ...(signMessageCallback && { signMessageCallback }),
    },
    entryPoint,
    kernelVersion,
    validatorContractVersion: PasskeyValidatorContractVersion.V0_0_3_PATCHED,
  });
}

// Pass the stored `address` to skip the RPC call that derives it.
export const kernelAccount = (sudo: KernelValidator, address?: Address) =>
  createKernelAccount(publicClient, {
    entryPoint,
    kernelVersion,
    plugins: { sudo },
    ...(address && { address }),
  });
