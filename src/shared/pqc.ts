import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";

export const pqcAlgorithm = "ML-DSA-65" as const;
export const pqcStandard = "FIPS 204" as const;
export const pqcContextText = "pix-cota-audit-v1";
const pqcContext = new TextEncoder().encode(pqcContextText);
// Bootstrapped from two verified HTTPS receipts on the production domain.
// Add each verified fingerprint here so historical proofs remain trusted after signer rotation.
export const trustedPqcKeyFingerprints: readonly string[] = [
  "832c726635c35ba345f2ce26f9f6e20790eba53fee51c3b941fea23707fdafe5",
];

export type PqcProof = {
  version: 1;
  algorithm: typeof pqcAlgorithm;
  standard: typeof pqcStandard;
  context: typeof pqcContextText;
  payload: string;
  publicKey: string;
  publicKeyFingerprint: string;
  signature: string;
  signedAt: string;
};

export function bytesToBase64(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export function base64ToBytes(value: string) {
  const binary = atob(value);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

export async function pqcPublicKeyFingerprint(publicKey: string) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", base64ToBytes(publicKey)));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function verifyPqcProof(proof: PqcProof) {
  try {
    if (
      !proof ||
      typeof proof.payload !== "string" ||
      typeof proof.publicKey !== "string" ||
      typeof proof.publicKeyFingerprint !== "string" ||
      typeof proof.signature !== "string" ||
      typeof proof.signedAt !== "string"
    )
      return false;
    if (
      proof.version !== 1 ||
      proof.algorithm !== pqcAlgorithm ||
      proof.standard !== pqcStandard ||
      proof.context !== pqcContextText ||
      !/^[0-9a-f]{64}$/.test(proof.publicKeyFingerprint) ||
      (await pqcPublicKeyFingerprint(proof.publicKey)) !== proof.publicKeyFingerprint
    )
      return false;
    const payload: unknown = JSON.parse(proof.payload);
    if (
      typeof payload !== "object" ||
      payload === null ||
      Array.isArray(payload) ||
      !("version" in payload) ||
      payload.version !== 1 ||
      !("kind" in payload) ||
      (payload.kind !== "subscription" && payload.kind !== "redemption") ||
      !("resourceId" in payload) ||
      typeof payload.resourceId !== "string" ||
      !payload.resourceId ||
      !("sealedAt" in payload) ||
      payload.sealedAt !== proof.signedAt ||
      !Number.isFinite(Date.parse(proof.signedAt)) ||
      new Date(proof.signedAt).toISOString() !== proof.signedAt
    )
      return false;
    return ml_dsa65.verify(
      base64ToBytes(proof.signature),
      new TextEncoder().encode(proof.payload),
      base64ToBytes(proof.publicKey),
      { context: pqcContext },
    );
  } catch {
    return false;
  }
}

export function isTrustedPqcSigner(proof: PqcProof) {
  return trustedPqcKeyFingerprints.includes(proof.publicKeyFingerprint);
}
