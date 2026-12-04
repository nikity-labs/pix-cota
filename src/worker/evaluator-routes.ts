import { sValidator } from "@hono/standard-validator";
import { and, desc, eq, isNotNull } from "drizzle-orm";
import { Hono, type Context, type MiddlewareHandler, type Next } from "hono";
import { getAddress, isAddress } from "viem";
import { z } from "zod";
import { pixBankAccount, unitsPerShare } from "../shared/fund";
import type { SessionUser } from "./auth";
import { redemptionCustodyDetails } from "./custody";
import { createDb } from "./db";
import { orders, redemptions, wallets } from "./db/schema";
import { simulatePix } from "./pix";
import { pqcProofSummaries, redemptionPqcEvidence, subscriptionPqcEvidence } from "./pqc";
import { issuerConfigured, startSubscription } from "./subscription";

type AppEnv = { Bindings: Env; Variables: { user: SessionUser; signedInAt: Date } };
type StepActor = "sua decisão" | "automático";
type WorkflowStatus =
  | { state: "not-created" }
  | { state: "unavailable" }
  | { state: "available"; status: string };

const scenarioLimitWindowMs = 5 * 60_000;
const scenarioRequestLimits = {
  "unconfirmed-payment": 10,
  "network-outage": 5,
  "replay-webhook": 10,
} as const;

const explorerTx = (hash: string) => `https://sepolia.basescan.org/tx/${hash}`;
const explorerAddress = (address: string) => `https://sepolia.basescan.org/address/${address}`;

function elapsedMs(start: Date | null, end: Date | null) {
  if (!start || !end) return null;
  return Math.max(0, end.getTime() - start.getTime());
}

async function subscriptionWorkflowStatus(env: Env, orderId: string) {
  try {
    const instance = await env.SUBSCRIPTIONS.get(orderId);
    const status = await instance.status();
    if (status.status === "unknown") return { state: "unavailable" } satisfies WorkflowStatus;
    return { state: "available", status: status.status } satisfies WorkflowStatus;
  } catch (error) {
    const message =
      error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
    if (/404|not[ _-]?found|does not exist|no instance|instance\.not_found/.test(message))
      return { state: "not-created" } satisfies WorkflowStatus;
    return { state: "unavailable" } satisfies WorkflowStatus;
  }
}

function requireDemoSession(c: Context<AppEnv>, next: Next) {
  if (c.var.user.isAnonymous !== true)
    return Promise.resolve(
      c.json({ error: "O painel de avaliadores exige uma sessão de demonstração." }, 403),
    );
  return next();
}

async function evaluatorScenarioRateLimited(
  c: Context<AppEnv>,
  scenario: keyof typeof scenarioRequestLimits,
) {
  const now = Date.now();
  const retryWindowAfter = now - scenarioLimitWindowMs;
  const address = c.req.header("cf-connecting-ip") ?? "unknown";
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(c.env.BETTER_AUTH_SECRET),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const digest = new Uint8Array(
    await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(address)),
  );
  const fingerprint = Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
  const result = await c.env.DB.prepare(
    `INSERT INTO evaluator_rate_limits (id, window_start_ms, request_count)
      VALUES (?, ?, 1)
      ON CONFLICT(id) DO UPDATE SET
        window_start_ms = CASE
          WHEN evaluator_rate_limits.window_start_ms <= ? THEN excluded.window_start_ms
          ELSE evaluator_rate_limits.window_start_ms
        END,
        request_count = CASE
          WHEN evaluator_rate_limits.window_start_ms <= ? THEN 1
          ELSE evaluator_rate_limits.request_count + 1
        END
      WHERE evaluator_rate_limits.window_start_ms <= ?
        OR evaluator_rate_limits.request_count < ?
      RETURNING request_count`,
  )
    .bind(
      `${scenario}:${fingerprint}`,
      now,
      retryWindowAfter,
      retryWindowAfter,
      retryWindowAfter,
      scenarioRequestLimits[scenario],
    )
    .first<{ request_count: number }>();
  if (result) return false;
  return true;
}

function tooManyScenarios(c: Context<AppEnv>) {
  return c.json(
    {
      error: "Muitos cenários foram executados em pouco tempo. Tente novamente em alguns minutos.",
    },
    429,
  );
}

function orderTimeline(order: typeof orders.$inferSelect) {
  const steps: Array<{
    key: string;
    label: string;
    actor: StepActor;
    at: string | null;
    elapsedSinceStartMs: number | null;
  }> = [
    {
      key: "sign-in",
      label: "Entrada na conta",
      actor: "sua decisão",
      at: order.signedInAt?.toISOString() ?? null,
      elapsedSinceStartMs: order.signedInAt ? 0 : null,
    },
    {
      key: "order-created",
      label: "Valor revisado e cobrança Pix gerada",
      actor: "sua decisão",
      at: order.createdAt.toISOString(),
      elapsedSinceStartMs: elapsedMs(order.signedInAt, order.createdAt),
    },
    {
      key: "pix-confirmed",
      label: "Pix simulado confirmado por webhook HMAC idempotente",
      actor: "automático",
      at: order.pixPaidAt?.toISOString() ?? null,
      elapsedSinceStartMs: elapsedMs(order.signedInAt, order.pixPaidAt),
    },
    {
      key: "shares-issued",
      label: "Cotas emitidas e verificadas na Base Sepolia",
      actor: "automático",
      at: order.issuedAt?.toISOString() ?? null,
      elapsedSinceStartMs: elapsedMs(order.signedInAt, order.issuedAt),
    },
  ];
  return steps;
}

export function evaluatorRoutes(requireUser: MiddlewareHandler<AppEnv>) {
  return new Hono<AppEnv>()
    .use(requireUser)
    .use("*", requireDemoSession)
    .get("/summary", async (c) => {
      const userId = c.var.user.id;
      const db = createDb(c.env.DB);
      const [userOrders, userRedemptions, walletRow] = await Promise.all([
        db.select().from(orders).where(eq(orders.userId, userId)).orderBy(desc(orders.createdAt)),
        db
          .select()
          .from(redemptions)
          .where(and(eq(redemptions.userId, userId), eq(redemptions.signed, true)))
          .orderBy(desc(redemptions.createdAt)),
        db
          .select({ address: wallets.address, demoKey: wallets.demoKey })
          .from(wallets)
          .where(eq(wallets.userId, userId))
          .get(),
      ]);

      const [statuses, custodyDetails] = await Promise.all([
        Promise.all(
          userOrders.map((order) =>
            order.pixPaidAt && !order.shareTxHash
              ? subscriptionWorkflowStatus(c.env, order.id)
              : Promise.resolve(null),
          ),
        ),
        redemptionCustodyDetails(c.env, userId),
      ]);
      const proofRequests = [
        ...userOrders.map((order) => ({
          kind: "subscription" as const,
          resourceId: order.id,
          evidence: subscriptionPqcEvidence(order),
        })),
        ...userRedemptions.map((redemption) => {
          const payout = custodyDetails.payouts.get(redemption.id);
          return {
            kind: "redemption" as const,
            resourceId: redemption.id,
            evidence: payout ? redemptionPqcEvidence(redemption, payout) : null,
          };
        }),
      ];
      let proofSummaries: Awaited<ReturnType<typeof pqcProofSummaries>> = [];
      try {
        proofSummaries = await pqcProofSummaries(c.env, proofRequests);
      } catch (error) {
        console.error("Could not read optional post-quantum proof summaries", error);
        proofSummaries = proofRequests.map(() => null);
      }
      const orderPqc = proofSummaries.slice(0, userOrders.length);
      const redemptionPqc = proofSummaries.slice(userOrders.length);
      const contractAddress =
        c.env.FUND_SHARE_ADDRESS && isAddress(c.env.FUND_SHARE_ADDRESS)
          ? getAddress(c.env.FUND_SHARE_ADDRESS)
          : null;

      return c.json(
        {
          issuerReady: issuerConfigured(c.env),
          contract: contractAddress
            ? { address: contractAddress, explorerUrl: explorerAddress(contractAddress) }
            : null,
          wallet: walletRow
            ? {
                address: walletRow.address,
                owner: walletRow.demoKey ? ("demo" as const) : ("passkey" as const),
                explorerUrl: explorerAddress(walletRow.address),
              }
            : null,
          orders: userOrders.map((order, index) => ({
            id: order.id,
            amountCents: order.amountCents,
            sharePriceCents: order.sharePriceCents,
            units: Math.round((order.amountCents * unitsPerShare) / order.sharePriceCents),
            pixPaidAt: order.pixPaidAt?.toISOString() ?? null,
            issuedAt: order.issuedAt?.toISOString() ?? null,
            createdAt: order.createdAt.toISOString(),
            shareHolder: order.shareHolder,
            shareContract: order.shareContract,
            shareTxHash: order.shareTxHash,
            explorerUrl: order.shareTxHash ? explorerTx(order.shareTxHash) : null,
            workflowStatus: statuses[index] ?? null,
            totalDurationMs: elapsedMs(order.signedInAt, order.issuedAt),
            issuanceDurationMs: elapsedMs(order.pixPaidAt, order.issuedAt),
            timeline: orderTimeline(order),
            pqc: orderPqc[index],
          })),
          redemptions: userRedemptions.map((item, index) => {
            const payout = custodyDetails.payouts.get(item.id);
            const auditTrail = (custodyDetails.logs.get(item.id) ?? []).map((entry) => ({
              id: entry.id,
              step: entry.step,
              status: entry.status,
              detail: entry.detail,
              txHash: entry.txHash,
              eventBlock: entry.eventBlock,
              createdAt: entry.createdAt.toISOString(),
            }));
            return {
              id: item.id,
              units: item.units,
              amountCents: item.amountCents,
              destination: pixBankAccount(item.pixPayerAccount),
              contract: item.contract,
              holder: item.holder,
              txHash: item.txHash,
              explorerUrl: item.txHash ? explorerTx(item.txHash) : null,
              failed: item.failed,
              createdAt: item.createdAt.toISOString(),
              paidAt: item.paidAt?.toISOString() ?? null,
              totalDurationMs: elapsedMs(item.createdAt, item.paidAt),
              custodyPayout: payout
                ? {
                    custodyAccount: payout.custodyAccount,
                    endToEndId: payout.endToEndId,
                    eventBlock: payout.eventBlock,
                    verifiedPriceCents: payout.verifiedPriceCents,
                    createdAt: payout.createdAt.toISOString(),
                  }
                : null,
              auditTrail,
              timeline: [
                {
                  key: "authorized",
                  label: "Resgate revisado e autorizado",
                  actor: "sua decisão",
                  at: item.createdAt.toISOString(),
                  elapsedSinceStartMs: 0,
                },
                {
                  key: "verified-payout",
                  label: "Evento Redeemed verificado na rede e Pix simulado liberado",
                  actor: "automático",
                  at: item.paidAt?.toISOString() ?? null,
                  elapsedSinceStartMs: elapsedMs(item.createdAt, item.paidAt),
                },
              ],
              pqc: redemptionPqc[index],
            };
          }),
        },
        200,
      );
    })
    .post(
      "/failures/replay-webhook",
      sValidator("json", z.object({ orderId: z.uuid().optional() })),
      async (c) => {
        if (await evaluatorScenarioRateLimited(c, "replay-webhook")) return tooManyScenarios(c);
        const { orderId } = c.req.valid("json");
        const userId = c.var.user.id;
        const db = createDb(c.env.DB);
        const baseFilter = and(eq(orders.userId, userId), isNotNull(orders.pixPaidAt));
        const order = await db
          .select()
          .from(orders)
          .where(orderId ? and(baseFilter, eq(orders.id, orderId)) : baseFilter)
          .orderBy(desc(orders.createdAt))
          .get();
        if (!order?.pixPaidAt)
          return c.json(
            { error: "Confirme o Pix de pelo menos um pedido antes de reenviar o webhook." },
            409,
          );
        const pixPaidAtBefore = order.pixPaidAt.toISOString();
        const shareTxHashBefore = order.shareTxHash;
        const replayed = await simulatePix(c.env, {
          chargeId: order.id,
          amountCents: order.amountCents,
          payerAccount: userId,
        });
        if (!replayed) return c.json({ error: "Falha ao reenviar o webhook simulado." }, 500);
        const after = await db.select().from(orders).where(eq(orders.id, order.id)).get();
        const pixPaidAtAfter = after?.pixPaidAt?.toISOString() ?? null;
        const idempotent =
          pixPaidAtAfter === pixPaidAtBefore && after?.shareTxHash === shareTxHashBefore;
        return c.json(
          {
            test: "replay-webhook" as const,
            orderId: order.id,
            idempotent,
            pixPaidAtBefore,
            pixPaidAtAfter,
            shareTxHash: after?.shareTxHash ?? null,
            message: idempotent
              ? "Webhook repetido ignorado com idempotência: o pagamento original foi mantido."
              : "O reenvio apresentou uma alteração inesperada no pedido.",
          },
          200,
        );
      },
    )
    .post("/failures/unconfirmed-payment", async (c) => {
      if (await evaluatorScenarioRateLimited(c, "unconfirmed-payment")) return tooManyScenarios(c);
      const userId = c.var.user.id;
      const db = createDb(c.env.DB);
      const [order] = await db
        .insert(orders)
        .values({ userId, amountCents: 100, signedInAt: c.var.signedInAt })
        .returning();
      if (!order) return c.json({ error: "Não foi possível criar o pedido de teste." }, 500);
      const accepted = await simulatePix(c.env, {
        chargeId: order.id,
        amountCents: order.amountCents - 1,
        payerAccount: userId,
      });
      const after = await db.select().from(orders).where(eq(orders.id, order.id)).get();
      if (!after || accepted || after.pixPaidAt || after.shareTxHash)
        return c.json({ error: "O teste encontrou uma confirmação ou emissão inesperada." }, 500);
      return c.json(
        {
          test: "unconfirmed-payment" as const,
          orderId: order.id,
          webhookAccepted: accepted !== null,
          emitted: Boolean(after?.shareTxHash),
          message:
            "Pagamento não confirmado: o webhook divergente foi recusado, o pedido permaneceu aguardando Pix e nenhuma cota foi emitida.",
        },
        200,
      );
    })
    .post("/failures/network-outage", async (c) => {
      if (await evaluatorScenarioRateLimited(c, "network-outage")) return tooManyScenarios(c);
      const userId = c.var.user.id;
      const db = createDb(c.env.DB);
      const [order] = await db
        .insert(orders)
        .values({ userId, amountCents: 1, signedInAt: c.var.signedInAt })
        .returning();
      if (!order) return c.json({ error: "Não foi possível criar o pedido de teste." }, 500);

      // Confirm the Pix through the real HMAC webhook while simulating the issuer/network offline.
      const confirmed = await simulatePix(
        { ...c.env, FUND_SHARE_ADDRESS: "" },
        { chargeId: order.id, amountCents: order.amountCents, payerAccount: userId },
      );
      if (!confirmed) return c.json({ error: "Falha ao confirmar o Pix simulado." }, 500);

      const pending = await db
        .select({ pixPaidAt: orders.pixPaidAt, shareTxHash: orders.shareTxHash })
        .from(orders)
        .where(eq(orders.id, order.id))
        .get();
      if (!pending?.pixPaidAt || pending.shareTxHash)
        return c.json(
          { error: "A simulação não manteve o Pix confirmado e a emissão pendente." },
          500,
        );

      // The demo-only gate above is the safety boundary for this live scenario. When the issuer is
      // configured, resume this same paid order on Base Sepolia without charging Pix again.
      let recoveryStarted = false;
      if (issuerConfigured(c.env)) {
        await startSubscription(c.env, order.id, true);
        recoveryStarted = true;
      }
      return c.json(
        {
          test: "network-outage" as const,
          orderId: order.id,
          pixPaidAt: confirmed.pixPaidAt,
          shareTxHashBeforeRecovery: pending.shareTxHash,
          recoveryStarted,
          message: recoveryStarted
            ? "Rede fora do ar simulada na chegada do webhook: o Pix ficou confirmado sem nova cobrança e a retomada da emissão foi enfileirada."
            : "Rede fora do ar simulada: o Pix ficou confirmado no banco e a emissão permaneceu pendente para retomada sem cobrar novamente.",
        },
        200,
      );
    });
}
