import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { eq, inArray } from "drizzle-orm";
import {
  base64ToBytes,
  bytesToBase64,
  isTrustedPqcSigner,
  pqcAlgorithm,
  pqcContextText,
  pqcPublicKeyFingerprint,
  pqcStandard,
  type PqcProof,
  verifyPqcProof,
} from "../shared/pqc";
import { createDb } from "./db";
import type { custodyPayouts, orders, redemptions } from "./db/schema";
import { pqcSeals, pqcSigners } from "./db/schema";

export type EvidenceKind = "subscription" | "redemption";
export type PqcEvidence = Record<string, boolean | number | string | null>;
export type PqcProofRequest = {
  kind: EvidenceKind;
  resourceId: string;
  evidence?: PqcEvidence | null;
};

const signerId = "ml-dsa-65-v1";
const signerAdditionalData = new TextEncoder().encode(`pix-cota-pqc:${signerId}`);

async function signerVaultKey(env: Env) {
  return crypto.subtle.importKey("raw", base64ToBytes(env.WALLET_KEY_SECRET), "AES-GCM", false, [
    "encrypt",
    "decrypt",
  ]);
}

async function encryptSeed(env: Env, seed: Uint8Array) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const seedCopy = new Uint8Array(seed.length);
  seedCopy.set(seed);
  try {
    const encrypted = new Uint8Array(
      await crypto.subtle.encrypt(
        { name: "AES-GCM", iv, additionalData: signerAdditionalData },
        await signerVaultKey(env),
        seedCopy,
      ),
    );
    const sealed = new Uint8Array(iv.length + encrypted.length);
    sealed.set(iv);
    sealed.set(encrypted, iv.length);
    return bytesToBase64(sealed);
  } finally {
    seedCopy.fill(0);
  }
}

async function decryptSeed(env: Env, encryptedSeed: string) {
  const sealed = base64ToBytes(encryptedSeed);
  const seed = new Uint8Array(
    await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: sealed.slice(0, 12), additionalData: signerAdditionalData },
      await signerVaultKey(env),
      sealed.slice(12),
    ),
  );
  if (seed.length !== 32) throw new Error("Invalid encrypted PQC signing seed");
  return seed;
}

async function activeSigningKeys(env: Env) {
  const db = createDb(env.DB);
  let signer = await db.select().from(pqcSigners).where(eq(pqcSigners.id, signerId)).get();
  if (!signer) {
    const seed = crypto.getRandomValues(new Uint8Array(32));
    let publicKey: string;
    let encryptedSeed: string;
    let generatedSecretKey: Uint8Array | undefined;
    try {
      const keys = ml_dsa65.keygen(seed);
      generatedSecretKey = keys.secretKey;
      publicKey = bytesToBase64(keys.publicKey);
      encryptedSeed = await encryptSeed(env, seed);
    } finally {
      generatedSecretKey?.fill(0);
      seed.fill(0);
    }
    await db
      .insert(pqcSigners)
      .values({
        id: signerId,
        encryptedSeed,
        publicKey,
        publicKeyFingerprint: await pqcPublicKeyFingerprint(publicKey),
        createdAt: new Date(),
      })
      .onConflictDoNothing();
    signer = await db.select().from(pqcSigners).where(eq(pqcSigners.id, signerId)).get();
  }
  if (!signer) throw new Error("PQC signer was not stored");
  const seed = await decryptSeed(env, signer.encryptedSeed);
  let keys: ReturnType<typeof ml_dsa65.keygen>;
  try {
    keys = ml_dsa65.keygen(seed);
  } finally {
    seed.fill(0);
  }
  const publicKey = bytesToBase64(keys.publicKey);
  if (
    publicKey !== signer.publicKey ||
    (await pqcPublicKeyFingerprint(publicKey)) !== signer.publicKeyFingerprint
  )
    throw new Error("PQC signer metadata does not match its encrypted seed");
  return { ...keys, publicKeyBase64: publicKey, fingerprint: signer.publicKeyFingerprint };
}

function proofFromRow(row: typeof pqcSeals.$inferSelect): PqcProof {
  const createdAt = row.createdAt.getTime();
  return {
    version: 1,
    algorithm: pqcAlgorithm,
    standard: pqcStandard,
    context: pqcContextText,
    payload: row.payload,
    publicKey: row.publicKey,
    publicKeyFingerprint: row.publicKeyFingerprint,
    signature: row.signature,
    signedAt: Number.isFinite(createdAt) ? row.createdAt.toISOString() : "",
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function payloadMatches(
  payloadText: string,
  kind: EvidenceKind,
  resourceId: string,
  evidence?: PqcEvidence | null,
) {
  let payload: unknown;
  try {
    payload = JSON.parse(payloadText);
  } catch {
    return false;
  }
  if (
    !isRecord(payload) ||
    payload["version"] !== 1 ||
    payload["kind"] !== kind ||
    payload["resourceId"] !== resourceId ||
    typeof payload["sealedAt"] !== "string"
  )
    return false;
  if (evidence === undefined) return true;
  if (evidence === null) return false;

  const { sealedAt: _sealedAt, ...content } = payload;
  return JSON.stringify(content) === JSON.stringify({ version: 1, kind, resourceId, ...evidence });
}

async function validStoredProof(row: typeof pqcSeals.$inferSelect, request: PqcProofRequest) {
  const sealId = `${request.kind}:${request.resourceId}`;
  if (
    row.resourceId !== sealId ||
    row.kind !== request.kind ||
    row.algorithm !== pqcAlgorithm ||
    !payloadMatches(row.payload, request.kind, request.resourceId, request.evidence)
  )
    return false;
  return verifyPqcProof(proofFromRow(row));
}

export async function sealEvidence(
  env: Env,
  kind: EvidenceKind,
  resourceId: string,
  evidence: PqcEvidence,
) {
  const db = createDb(env.DB);
  const sealId = `${kind}:${resourceId}`;
  const request: PqcProofRequest = { kind, resourceId, evidence };
  const existing = await db.select().from(pqcSeals).where(eq(pqcSeals.resourceId, sealId)).get();
  if (existing) {
    if (!(await validStoredProof(existing, request)))
      throw new Error("Existing PQC seal conflicts with immutable evidence or failed verification");
    return proofFromRow(existing);
  }

  const createdAt = new Date();
  const payload = JSON.stringify({
    version: 1,
    kind,
    resourceId,
    ...evidence,
    sealedAt: createdAt.toISOString(),
  });
  const { publicKeyBase64, fingerprint, secretKey } = await activeSigningKeys(env);
  const context = new TextEncoder().encode(pqcContextText);
  let signature: Uint8Array;
  try {
    signature = ml_dsa65.sign(new TextEncoder().encode(payload), secretKey, { context });
  } finally {
    secretKey.fill(0);
  }
  const candidate: PqcProof = {
    version: 1,
    algorithm: pqcAlgorithm,
    standard: pqcStandard,
    context: pqcContextText,
    payload,
    publicKey: publicKeyBase64,
    publicKeyFingerprint: fingerprint,
    signature: bytesToBase64(signature),
    signedAt: createdAt.toISOString(),
  };
  if (!(await verifyPqcProof(candidate)))
    throw new Error("PQC evidence seal failed self-verification");

  const [saved] = await db
    .insert(pqcSeals)
    .values({
      resourceId: sealId,
      kind,
      algorithm: pqcAlgorithm,
      payload,
      publicKey: publicKeyBase64,
      publicKeyFingerprint: fingerprint,
      signature: candidate.signature,
      createdAt,
    })
    .onConflictDoNothing()
    .returning();
  const row =
    saved ?? (await db.select().from(pqcSeals).where(eq(pqcSeals.resourceId, sealId)).get());
  if (!row) throw new Error("PQC evidence seal was not saved");
  if (!(await validStoredProof(row, request)))
    throw new Error("Saved PQC seal conflicts with immutable evidence or failed verification");
  return proofFromRow(row);
}

export async function pqcProofSummaries(env: Env, requests: PqcProofRequest[]) {
  if (!requests.length) return [];
  const resourceIds = [...new Set(requests.map(({ kind, resourceId }) => `${kind}:${resourceId}`))];
  const db = createDb(env.DB);
  const batches = Array.from({ length: Math.ceil(resourceIds.length / 90) }, (_, index) =>
    resourceIds.slice(index * 90, index * 90 + 90),
  );
  const rowBatches = await Promise.all(
    batches.map((batch) => db.select().from(pqcSeals).where(inArray(pqcSeals.resourceId, batch))),
  );
  const rows = rowBatches.flat();
  const byId = new Map(rows.map((row) => [row.resourceId, row]));
  return Promise.all(
    requests.map(async (request) => {
      const row = byId.get(`${request.kind}:${request.resourceId}`);
      if (!row) return null;
      const proof = proofFromRow(row);
      const verified = await validStoredProof(row, request);
      const fingerprint = proof.publicKeyFingerprint.match(/.{1,4}/g)?.join(":");
      return {
        algorithm: `${pqcAlgorithm} (${pqcStandard})`,
        verified,
        trusted: verified && isTrustedPqcSigner(proof),
        publicKeyFingerprint: fingerprint ?? "",
        signedAt: proof.signedAt,
      };
    }),
  );
}

export function subscriptionPqcEvidence(order: typeof orders.$inferSelect): PqcEvidence | null {
  if (
    !order.pixPaidAt ||
    !order.issuedAt ||
    !order.shareTxHash ||
    !order.shareContract ||
    !order.shareHolder
  )
    return null;
  return {
    amountCents: order.amountCents,
    sharePriceCents: order.sharePriceCents,
    pixPaidAt: order.pixPaidAt.toISOString(),
    issuedAt: order.issuedAt.toISOString(),
    shareContract: order.shareContract,
    shareHolder: order.shareHolder,
    shareTxHash: order.shareTxHash,
  };
}

export function sealSubscriptionEvidence(env: Env, order: typeof orders.$inferSelect) {
  const evidence = subscriptionPqcEvidence(order);
  if (!evidence) throw new Error("Only a verified subscription can receive a PQC seal");
  return sealEvidence(env, "subscription", order.id, evidence);
}

export function redemptionPqcEvidence(
  redemption: typeof redemptions.$inferSelect,
  payout: typeof custodyPayouts.$inferSelect,
): PqcEvidence | null {
  if (!redemption.paidAt || !redemption.txHash) return null;
  return {
    units: redemption.units,
    amountCents: redemption.amountCents,
    paidAt: redemption.paidAt.toISOString(),
    contract: redemption.contract,
    holder: redemption.holder,
    txHash: redemption.txHash,
    eventBlock: payout.eventBlock,
    verifiedPriceCents: payout.verifiedPriceCents,
    custodyPayoutId: payout.endToEndId,
  };
}

export function sealRedemptionEvidence(
  env: Env,
  redemption: typeof redemptions.$inferSelect,
  payout: typeof custodyPayouts.$inferSelect,
) {
  const evidence = redemptionPqcEvidence(redemption, payout);
  if (!evidence) throw new Error("Only a verified redemption can receive a PQC seal");
  return sealEvidence(env, "redemption", redemption.id, evidence);
}
