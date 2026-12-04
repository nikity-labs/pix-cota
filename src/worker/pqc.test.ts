import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vite-plus/test";
import { verifyPqcProof } from "../shared/pqc";
import { createDb } from "./db";
import { pqcSeals, pqcSigners } from "./db/schema";
import { pqcProofSummaries, sealEvidence } from "./pqc";

describe("post-quantum evidence seals", () => {
  it("creates a real ML-DSA-65 proof that verifies independently", async () => {
    const proof = await sealEvidence(env, "subscription", crypto.randomUUID(), {
      shareTxHash: "0x1234",
      amountCents: 1_000,
    });

    expect(proof.algorithm).toBe("ML-DSA-65");
    expect(proof.standard).toBe("FIPS 204");
    expect(await verifyPqcProof(proof)).toBe(true);
  });

  it("fails closed when the signed payload, signature, or public-key fingerprint changes", async () => {
    const proof = await sealEvidence(env, "redemption", crypto.randomUUID(), {
      txHash: "0xabcd",
      amountCents: 2_500,
    });

    expect(await verifyPqcProof({ ...proof, payload: proof.payload.replace("2500", "2501") })).toBe(
      false,
    );
    expect(
      await verifyPqcProof({
        ...proof,
        signature: `${proof.signature.slice(0, -4)}AAAA`,
      }),
    ).toBe(false);
    expect(await verifyPqcProof({ ...proof, publicKeyFingerprint: "0".repeat(64) })).toBe(false);
  });

  it("keeps old proofs verifiable after a signing-key rotation", async () => {
    const oldId = crypto.randomUUID();
    const oldProof = await sealEvidence(env, "subscription", oldId, { value: 1 });
    await createDb(env.DB).delete(pqcSigners).where(eq(pqcSigners.id, "ml-dsa-65-v1"));
    const newProof = await sealEvidence(env, "subscription", crypto.randomUUID(), {
      value: 2,
    });

    expect(newProof.publicKey).not.toBe(oldProof.publicKey);
    expect(await verifyPqcProof(oldProof)).toBe(true);
    expect(await verifyPqcProof(newProof)).toBe(true);
    expect(
      (await pqcProofSummaries(env, [{ kind: "subscription", resourceId: oldId }]))[0]?.verified,
    ).toBe(true);
  });

  it("keeps seals immutable and fails closed for corrupted signer metadata", async () => {
    const resourceId = crypto.randomUUID();
    const original = await sealEvidence(env, "subscription", resourceId, { value: 1 });
    expect(await sealEvidence(env, "subscription", resourceId, { value: 1 })).toEqual(original);
    await expect(sealEvidence(env, "subscription", resourceId, { value: 999 })).rejects.toThrow(
      "immutable evidence",
    );

    const readStoredSeal = () =>
      createDb(env.DB)
        .select()
        .from(pqcSeals)
        .where(eq(pqcSeals.resourceId, `subscription:${resourceId}`))
        .get();
    const stored = await readStoredSeal();
    expect(stored?.payload).toBe(original.payload);
    expect(stored?.signature).toBe(original.signature);
    expect(
      (
        await pqcProofSummaries(env, [{ kind: "subscription", resourceId, evidence: { value: 1 } }])
      )[0]?.verified,
    ).toBe(true);

    await expect(
      createDb(env.DB)
        .update(pqcSeals)
        .set({ payload: "{}" })
        .where(eq(pqcSeals.resourceId, `subscription:${resourceId}`)),
    ).rejects.toThrow();
    expect((await readStoredSeal())?.payload).toBe(original.payload);
    await expect(
      createDb(env.DB)
        .delete(pqcSeals)
        .where(eq(pqcSeals.resourceId, `subscription:${resourceId}`)),
    ).rejects.toThrow();
    expect((await readStoredSeal())?.payload).toBe(original.payload);

    await createDb(env.DB)
      .update(pqcSigners)
      .set({ publicKey: "AAAA" })
      .where(eq(pqcSigners.id, "ml-dsa-65-v1"));
    await expect(
      sealEvidence(env, "subscription", crypto.randomUUID(), { value: 1 }),
    ).rejects.toThrow("metadata does not match");
  });
});
