import { introspectWorkflowInstance } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { http, HttpResponse } from "msw";
import { encodeAbiParameters, encodeEventTopics, toFunctionSelector, toHex } from "viem";
import { describe, expect, it, vi } from "vite-plus/test";
import { z } from "zod";
import { redemptionAbi, redemptionId } from "../shared/redemption";
import { releaseCustodyPayout } from "./custody";
import { createDb } from "./db";
import { custodyPayouts, orders, redemptionAuditLogs, redemptions } from "./db/schema";
import { network } from "./test/setup";

const host = "localhost:5173";
const origin = `http://${host}`;
const walletAddress = "0x1111111111111111111111111111111111111111";
const contract = "0x2222222222222222222222222222222222222222";
const sharePriceSelector = toFunctionSelector("sharePriceCents()");
const subscriptionBlocksSelector = toFunctionSelector("subscriptionBlocks(bytes32)");

function call(path: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  headers.set("host", host);
  headers.set("origin", origin);
  return exports.default.fetch(new Request(`${origin}${path}`, { ...init, headers }));
}

async function demoSignIn() {
  const res = await call("/api/auth/sign-in/anonymous", { method: "POST" });
  expect(res.status).toBe(200);
  const cookie = res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
  const { user } = z.object({ user: z.object({ id: z.string() }) }).parse(await res.json());
  return { cookie, userId: user.id };
}

function buildDraft(id: string, userId: string) {
  return {
    id,
    userId,
    units: 2500,
    amountCents: 2500,
    pixPayerAccount: userId,
    holder: walletAddress,
    contract,
    createdAt: new Date(),
    signed: true,
    operation: {
      sender: walletAddress,
      callData: "0x",
      nonce: "0x0",
      signature: "0x12",
      callGasLimit: "0x0",
      verificationGasLimit: "0x0",
      preVerificationGas: "0x0",
      maxFeePerGas: "0x0",
      maxPriorityFeePerGas: "0x0",
    },
  } satisfies typeof redemptions.$inferInsert;
}

function mockRedeemedRpc(
  id: string,
  tx: `0x${string}`,
  blockPriceCents: bigint,
  subscriptionBlock = 41n,
) {
  const topics = encodeEventTopics({
    abi: redemptionAbi,
    eventName: "Redeemed",
    args: { requestId: redemptionId(id), holder: walletAddress },
  });
  network.use(
    http.post("https://sepolia.base.org/", async ({ request }) => {
      const rpc = z
        .object({ id: z.number(), method: z.string(), params: z.array(z.unknown()).optional() })
        .parse(await request.json());
      const envelope = { jsonrpc: "2.0", id: rpc.id };
      if (rpc.method === "eth_call") {
        const callParam = z.object({ data: z.string() }).safeParse(rpc.params?.[0]);
        if (callParam.success && callParam.data.data.startsWith(sharePriceSelector)) {
          expect(rpc.params?.[1]).toBe("0x2a");
          return HttpResponse.json({ ...envelope, result: toHex(blockPriceCents, { size: 32 }) });
        }
        if (callParam.success && callParam.data.data.startsWith(subscriptionBlocksSelector)) {
          expect(rpc.params?.[1]).toBe("0x2a");
          return HttpResponse.json({ ...envelope, result: toHex(subscriptionBlock, { size: 32 }) });
        }
        return HttpResponse.json({ ...envelope, result: toHex(42n, { size: 32 }) });
      }
      if (rpc.method === "eth_blockNumber")
        return HttpResponse.json({ ...envelope, result: "0x2b" });
      expect(rpc.method).toBe("eth_getLogs");
      return HttpResponse.json({
        ...envelope,
        result: [
          {
            address: contract,
            topics,
            data: encodeAbiParameters([{ type: "uint256" }, { type: "uint256" }], [2500n, 10_000n]),
            blockNumber: "0x2a",
            blockHash: tx,
            transactionHash: tx,
            transactionIndex: "0x0",
            logIndex: "0x0",
            removed: false,
          },
        ],
      });
    }),
  );
}

describe("custody verifier and audit trail", () => {
  it("keeps a failed redemption receipt available when workflow status is unavailable", async () => {
    const { cookie, userId } = await demoSignIn();
    const id = crypto.randomUUID();
    await createDb(env.DB)
      .insert(redemptions)
      .values({ ...buildDraft(id, userId), failed: true });
    const get = vi
      .spyOn(env.REDEMPTIONS, "get")
      .mockRejectedValue(new Error("Workflow service temporarily unavailable"));

    try {
      const response = await call(`/api/redemptions/${id}`, { headers: { cookie } });
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ id, failed: true, rejected: null });
    } finally {
      get.mockRestore();
    }
  });

  it("blocks payout and audits rejection when the holder has no eligible Pix subscription", async () => {
    const { cookie, userId } = await demoSignIn();
    const id = crypto.randomUUID();
    const tx = `0x${"11".repeat(32)}` as const;
    const db = createDb(env.DB);
    await db.insert(redemptions).values(buildDraft(id, userId));
    mockRedeemedRpc(id, tx, 10_000n);

    const instance = await introspectWorkflowInstance(env.REDEMPTIONS, id);
    try {
      await instance.modify((m) => m.disableRetryDelays());
      const res = await call(`/api/redemptions/${id}/authorize`, {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: "{}",
      });
      expect(res.status).toBe(202);
      await instance.waitForStatus("complete");
      expect(await instance.getOutput()).toBe("rejected");
    } finally {
      await instance.dispose();
    }

    const payout = await db
      .select()
      .from(custodyPayouts)
      .where(eq(custodyPayouts.redemptionId, id))
      .get();
    expect(payout).toBeUndefined();
    const logs = await db
      .select()
      .from(redemptionAuditLogs)
      .where(eq(redemptionAuditLogs.redemptionId, id));
    expect(logs).toMatchObject([{ step: "verification_rejected", status: "rejected" }]);
  }, 30_000);

  it("blocks payout when the event price diverges from the contract price at the event block", async () => {
    const { cookie, userId } = await demoSignIn();
    const id = crypto.randomUUID();
    const tx = `0x${"22".repeat(32)}` as const;
    const db = createDb(env.DB);
    await db.insert(orders).values({
      userId,
      amountCents: 2500,
      pixPaidAt: new Date(),
      pixPayerAccount: userId,
      shareHolder: walletAddress,
      shareContract: contract,
      shareTxHash: `0x${"aa".repeat(32)}`,
    });
    await db.insert(redemptions).values(buildDraft(id, userId));
    // Contract reports R$ 105,00 at block 42 while the Redeemed event claims R$ 100,00.
    mockRedeemedRpc(id, tx, 10_500n);

    const instance = await introspectWorkflowInstance(env.REDEMPTIONS, id);
    try {
      await instance.modify((m) => m.disableRetryDelays());
      const res = await call(`/api/redemptions/${id}/authorize`, {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: "{}",
      });
      expect(res.status).toBe(202);
      await instance.waitForStatus("complete");
      expect(await instance.getOutput()).toBe("rejected");
    } finally {
      await instance.dispose();
    }

    const payout = await db
      .select()
      .from(custodyPayouts)
      .where(eq(custodyPayouts.redemptionId, id))
      .get();
    expect(payout).toBeUndefined();
    const logs = await db
      .select()
      .from(redemptionAuditLogs)
      .where(eq(redemptionAuditLogs.redemptionId, id));
    expect(logs).toMatchObject([
      { step: "verification_rejected", status: "rejected", eventBlock: 42 },
    ]);
  }, 30_000);

  it("rejects when the matching Pix subscription did not exist at the redemption block", async () => {
    const { cookie, userId } = await demoSignIn();
    const id = crypto.randomUUID();
    const tx = `0x${"23".repeat(32)}` as const;
    const db = createDb(env.DB);
    await db.insert(orders).values({
      userId,
      amountCents: 2500,
      pixPaidAt: new Date(),
      pixPayerAccount: userId,
      shareHolder: walletAddress,
      shareContract: contract,
      shareTxHash: `0x${"ac".repeat(32)}`,
    });
    await db.insert(redemptions).values(buildDraft(id, userId));
    mockRedeemedRpc(id, tx, 10_000n, 0n);

    const instance = await introspectWorkflowInstance(env.REDEMPTIONS, id);
    try {
      await instance.modify((m) => m.disableRetryDelays());
      const res = await call(`/api/redemptions/${id}/authorize`, {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: "{}",
      });
      expect(res.status).toBe(202);
      await instance.waitForStatus("complete");
      expect(await instance.getOutput()).toBe("rejected");
    } finally {
      await instance.dispose();
    }

    const payout = await db
      .select()
      .from(custodyPayouts)
      .where(eq(custodyPayouts.redemptionId, id))
      .get();
    expect(payout).toBeUndefined();
    const logs = await db
      .select()
      .from(redemptionAuditLogs)
      .where(eq(redemptionAuditLogs.redemptionId, id));
    expect(logs).toMatchObject([
      { step: "verification_rejected", status: "rejected", eventBlock: 42 },
    ]);
  }, 30_000);

  it("releases one idempotent custody payout and exposes the audit trail to evaluators", async () => {
    const { cookie, userId } = await demoSignIn();
    const id = crypto.randomUUID();
    const tx = `0x${"33".repeat(32)}` as const;
    const db = createDb(env.DB);
    await db.insert(orders).values({
      userId,
      amountCents: 2500,
      pixPaidAt: new Date(),
      pixPayerAccount: userId,
      shareHolder: walletAddress,
      shareContract: contract,
      shareTxHash: `0x${"bb".repeat(32)}`,
    });
    await db.insert(redemptions).values(buildDraft(id, userId));
    mockRedeemedRpc(id, tx, 10_000n);

    const instance = await introspectWorkflowInstance(env.REDEMPTIONS, id);
    try {
      await instance.modify((m) => m.disableRetryDelays());
      expect(
        (
          await call(`/api/redemptions/${id}/authorize`, {
            method: "POST",
            headers: { cookie, "content-type": "application/json" },
            body: "{}",
          })
        ).status,
      ).toBe(202);
      await instance.waitForStatus("complete");
    } finally {
      await instance.dispose();
    }

    const summary = await call("/api/evaluators/summary", { headers: { cookie } });
    expect(summary.status).toBe(200);
    expect(await summary.json()).toMatchObject({
      redemptions: [
        {
          id,
          custodyPayout: {
            eventBlock: 42,
            verifiedPriceCents: 10_000,
            endToEndId: expect.stringMatching(/^E00000000SIM/),
          },
          auditTrail: [
            { step: "event_verified", status: "ok", eventBlock: 42 },
            { step: "payout_released", status: "ok", eventBlock: 42 },
          ],
        },
      ],
    });
  }, 30_000);
  it("pays each redemption once even when valid events share one transaction", async () => {
    const { userId } = await demoSignIn();
    const db = createDb(env.DB);
    const [first, second] = await db
      .insert(redemptions)
      .values([buildDraft(crypto.randomUUID(), userId), buildDraft(crypto.randomUUID(), userId)])
      .returning();
    if (!first || !second) throw new Error("Expected two redemptions");
    const verified = {
      txHash: `0x${"44".repeat(32)}` as const,
      blockNumber: 42,
      priceCents: 10_000,
    };
    await Promise.all([
      releaseCustodyPayout(env, first, verified),
      releaseCustodyPayout(env, first, verified),
      releaseCustodyPayout(env, second, verified),
    ]);
    const payouts = await db.select().from(custodyPayouts).where(eq(custodyPayouts.userId, userId));
    expect(payouts).toHaveLength(2);
    expect(new Set(payouts.map((payout) => payout.endToEndId)).size).toBe(2);
    const paid = await db.select().from(redemptions).where(eq(redemptions.userId, userId));
    for (const payout of payouts)
      expect(paid.find((row) => row.id === payout.redemptionId)?.paidAt).toEqual(payout.createdAt);
  });
});
