import { and, asc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import type { Hex } from "viem";
import { pixBankAccount, simulatedCustodyAccount } from "../shared/fund";
import { createDb } from "./db";
import { custodyPayouts, orders, redemptionAuditLogs, redemptions } from "./db/schema";

type Redemption = typeof redemptions.$inferSelect;

export type VerifiedRedemption = {
  txHash: Hex;
  blockNumber: number;
  priceCents: number;
};

export function custodyEndToEndId(redemptionId: string) {
  return `E00000000SIM${redemptionId.replaceAll("-", "").slice(0, 20).toUpperCase()}`;
}

export async function hasRejectedRedemptionAudit(env: Env, redemptionId: string) {
  const rejection = await createDb(env.DB)
    .select({ id: redemptionAuditLogs.id })
    .from(redemptionAuditLogs)
    .where(
      and(
        eq(redemptionAuditLogs.redemptionId, redemptionId),
        eq(redemptionAuditLogs.step, "verification_rejected"),
        eq(redemptionAuditLogs.status, "rejected"),
      ),
    )
    .get();
  return Boolean(rejection);
}

// Eligibility comes from a verified Pix subscription on the same contract, holder wallet and payer account.
export async function eligiblePixSubscriptionOrderIds(
  env: Env,
  order: Pick<Redemption, "userId" | "contract" | "holder" | "pixPayerAccount">,
) {
  const matches = await createDb(env.DB)
    .select({ id: orders.id })
    .from(orders)
    .where(
      and(
        eq(orders.userId, order.userId),
        eq(orders.shareContract, order.contract),
        eq(orders.shareHolder, order.holder),
        eq(orders.pixPayerAccount, order.pixPayerAccount),
        isNotNull(orders.pixPaidAt),
        isNotNull(orders.shareTxHash),
      ),
    );
  return matches.map(({ id }) => id);
}

export async function recordVerificationRejection(
  env: Env,
  redemptionId: string,
  reasonCode: string,
  detail: string,
  meta?: { eventBlock?: number; txHash?: string },
) {
  const db = createDb(env.DB);
  await db.batch([
    db
      .update(redemptions)
      .set({ failed: true })
      .where(and(eq(redemptions.id, redemptionId), isNull(redemptions.paidAt))),
    db
      .insert(redemptionAuditLogs)
      .values({
        id: `rejected:${redemptionId}:${reasonCode}`,
        redemptionId,
        step: "verification_rejected",
        status: "rejected",
        detail,
        txHash: meta?.txHash ?? null,
        eventBlock: meta?.eventBlock ?? null,
        createdAt: new Date(),
      })
      .onConflictDoNothing(),
  ]);
}

export async function recordRejectedRedemption(env: Env, redemptionId: string, detail: string) {
  const db = createDb(env.DB);
  await db.batch([
    db
      .update(redemptions)
      .set({ failed: true })
      .where(and(eq(redemptions.id, redemptionId), isNull(redemptions.paidAt))),
    db
      .insert(redemptionAuditLogs)
      .values({
        id: `rejected:${redemptionId}:reverted`,
        redemptionId,
        step: "verification_rejected",
        status: "rejected",
        detail,
        txHash: null,
        eventBlock: null,
        createdAt: new Date(),
      })
      .onConflictDoNothing(),
  ]);
}

export async function recordVerifiedRedemption(
  env: Env,
  order: Redemption,
  verified: VerifiedRedemption,
) {
  const db = createDb(env.DB);
  await db.batch([
    db
      .update(redemptions)
      .set({ txHash: verified.txHash })
      .where(and(eq(redemptions.id, order.id), isNull(redemptions.paidAt))),
    db
      .insert(redemptionAuditLogs)
      .values({
        id: `verified:${order.id}`,
        redemptionId: order.id,
        step: "event_verified",
        status: "ok",
        detail: `Evento Redeemed validado no bloco ${verified.blockNumber} (cotista elegível e preço vigente de ${(verified.priceCents / 100).toFixed(2).replace(".", ",")} por cota).`,
        txHash: verified.txHash,
        eventBlock: verified.blockNumber,
        createdAt: new Date(),
      })
      .onConflictDoNothing(),
  ]);
}

export async function releaseCustodyPayout(
  env: Env,
  order: Redemption,
  verified: VerifiedRedemption,
) {
  const db = createDb(env.DB);
  const paidAt = new Date();
  const endToEndId = custodyEndToEndId(order.id);
  await db.batch([
    db
      .insert(custodyPayouts)
      .values({
        redemptionId: order.id,
        userId: order.userId,
        amountCents: order.amountCents,
        destinationAccount: order.pixPayerAccount,
        custodyAccount: simulatedCustodyAccount,
        endToEndId,
        txHash: verified.txHash,
        eventBlock: verified.blockNumber,
        verifiedPriceCents: verified.priceCents,
        createdAt: paidAt,
      })
      .onConflictDoNothing({ target: custodyPayouts.redemptionId }),
    db
      .update(redemptions)
      .set({ txHash: verified.txHash, paidAt })
      .where(and(eq(redemptions.id, order.id), isNull(redemptions.paidAt))),
    db
      .insert(redemptionAuditLogs)
      .values({
        id: `payout:${order.id}`,
        redemptionId: order.id,
        step: "payout_released",
        status: "ok",
        detail: `Ordem idempotente ${endToEndId} liberada da ${simulatedCustodyAccount} para ${pixBankAccount(order.pixPayerAccount)}.`,
        txHash: verified.txHash,
        eventBlock: verified.blockNumber,
        createdAt: paidAt,
      })
      .onConflictDoNothing(),
  ]);
}

export async function redemptionCustodyDetails(env: Env, userId: string) {
  const payouts = new Map<string, typeof custodyPayouts.$inferSelect>();
  const logs = new Map<string, Array<typeof redemptionAuditLogs.$inferSelect>>();

  const db = createDb(env.DB);
  const ownedRedemptions = db
    .select({ id: redemptions.id })
    .from(redemptions)
    .where(and(eq(redemptions.userId, userId), eq(redemptions.signed, true)));
  const [payoutRows, logRows] = await Promise.all([
    db.select().from(custodyPayouts).where(eq(custodyPayouts.userId, userId)),
    db
      .select()
      .from(redemptionAuditLogs)
      .where(inArray(redemptionAuditLogs.redemptionId, ownedRedemptions))
      .orderBy(asc(redemptionAuditLogs.createdAt), asc(redemptionAuditLogs.step)),
  ]);
  for (const row of payoutRows) payouts.set(row.redemptionId, row);
  for (const row of logRows) {
    const list = logs.get(row.redemptionId) ?? [];
    list.push(row);
    logs.set(row.redemptionId, list);
  }
  return { payouts, logs };
}
