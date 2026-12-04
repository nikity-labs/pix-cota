import { Bytes, Cbor } from "ox";
import { z } from "zod";

// Never change this value. It identifies existing WebAuthn credentials.
export const rpId = "luizfneves.com";
export const walletPasskeyAlgorithm = -7; // ES256
export const loginPasskeyContext = "login";

const coordinate = z.instanceof(Uint8Array).refine((bytes) => bytes.length === 32);
const walletPasskey = z.object({
  1: z.literal(2), // kty: EC2
  3: z.literal(walletPasskeyAlgorithm), // alg: ES256
  "-1": z.literal(1), // crv: P-256
  "-2": coordinate,
  "-3": coordinate,
});

export async function decodeWalletPasskey(coseKey: Uint8Array) {
  const { "-2": x, "-3": y } = walletPasskey.parse(Cbor.decode(coseKey));
  // Web Crypto also checks that the coordinates represent a point on P-256.
  await crypto.subtle.importKey(
    "raw",
    new Uint8Array(Bytes.concat(Uint8Array.of(4), x, y)),
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["verify"],
  );
  return { x: Bytes.toBigInt(x), y: Bytes.toBigInt(y) };
}
