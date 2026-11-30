import { findQuoteIndices, isRIP7212SupportedNetwork } from "@zerodev/webauthn-key";
import * as WebAuthnP256 from "ox/WebAuthnP256";
import { encodeAbiParameters, type Hex } from "viem";
import { baseSepolia } from "viem/chains";
import { rpId } from "../../shared/passkey";

export async function signRedemption(challenge: Hex, credentialId: string) {
  // Kernel 0.3.1 uses the WebAuthn validator's signature directly for the root validator.
  const {
    metadata,
    signature: { r, s },
  } = await WebAuthnP256.sign({
    challenge,
    credentialId,
    rpId,
    userVerification: "required",
  });
  return encodeAbiParameters(
    [
      { type: "bytes" },
      { type: "string" },
      { type: "uint256" },
      { type: "uint256" },
      { type: "uint256" },
      { type: "bool" },
    ],
    [
      metadata.authenticatorData,
      metadata.clientDataJSON,
      findQuoteIndices(metadata.clientDataJSON).beforeType,
      r,
      s,
      isRIP7212SupportedNetwork(baseSepolia.id),
    ],
  );
}
