import { sValidator } from "@hono/standard-validator";
import { and, desc, eq, gte, isNotNull, sql, sum } from "drizzle-orm";
import { Hono, type MiddlewareHandler } from "hono";
import { encodeFunctionData, erc20Abi, getAddress, isAddress, type Hex } from "viem";
import {
  formatUserOperation,
  formatUserOperationRequest,
  type RpcUserOperation,
} from "viem/account-abstraction";
import { z } from "zod";
import {
  dailyRedemptionLimitCents,
  pixBankAccount,
  simulatedCustodyOrigin,
  unitsPerShare,
} from "../shared/fund";
import { redemptionAbi, redemptionId, redemptionOperationHash } from "../shared/redemption";
import type { SessionUser } from "./auth";
import { createDb } from "./db";
import { custodyPayouts, orders, redemptions } from "./db/schema";
import { redemptionRejected, startRedemption } from "./redemption";

type AppEnv = { Bindings: Env; Variables: { user: SessionUser; signedInAt: Date } };
const signatureSchema = z
  .string()
  .max(4096)
  .regex(/^0x(?:[0-9a-fA-F]{2})+$/)
  .transform((value): Hex => `0x${value.slice(2)}`);

function preparedRedemption(id: string, operation: RpcUserOperation, credentialId?: string) {
  const authorization = credentialId
    ? {
        credentialId,
        challenge: redemptionOperationHash(operation),
      }
    : null;
  return { id, authorization };
}

// The daily movement limit counts every authorised redemption since midnight in Brasília (UTC-3).
function todayStart(now = Date.now()) {
  const offset = 3 * 3_600_000;
  const day = 86_400_000;
  return Math.floor((now - offset) / day) * day + offset;
}

async function remainingTodayCents(db: ReturnType<typeof createDb>, userId: string) {
  const [row] = await db
    .select({ total: sum(redemptions.amountCents).mapWith(Number) })
    .from(redemptions)
    .where(
      and(
        eq(redemptions.userId, userId),
        eq(redemptions.signed, true),
        gte(redemptions.createdAt, new Date(todayStart())),
      ),
    );
  return Math.max(0, dailyRedemptionLimitCents - (row?.total ?? 0));
}

const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
function overDailyLimit(remaining: number) {
  return {
    error: `O limite de resgate é de ${brl.format(dailyRedemptionLimitCents / 100)} por dia. ${
      remaining
        ? `Hoje você ainda pode resgatar até ${brl.format(remaining / 100)}.`
        : "Você já chegou a esse valor hoje."
    } Escolha um valor menor ou tente amanhã.`,
  };
}

async function offer(env: Env, userId: string) {
  if (!env.FUND_SHARE_ADDRESS || !isAddress(env.FUND_SHARE_ADDRESS)) return null;
  const contract = getAddress(env.FUND_SHARE_ADDRESS);
  const order = await createDb(env.DB)
    .select({ holder: orders.shareHolder, payer: orders.pixPayerAccount })
    .from(orders)
    .where(
      and(
        eq(orders.userId, userId),
        eq(orders.shareContract, contract),
        isNotNull(orders.shareTxHash),
        isNotNull(orders.pixPayerAccount),
      ),
    )
    .orderBy(desc(orders.createdAt))
    .get();
  if (!order?.holder || !order.payer) return null;

  const { publicClient } = await import("../shared/kernel");
  const [balance, price] = await Promise.all([
    publicClient.readContract({
      address: contract,
      abi: erc20Abi,
      functionName: "balanceOf",
      args: [order.holder],
    }),
    publicClient.readContract({
      address: contract,
      abi: redemptionAbi,
      functionName: "sharePriceCents",
    }),
  ]);
  return {
    contract,
    holder: order.holder,
    payer: order.payer,
    units: Number(balance),
    priceCents: Number(price),
    destination: pixBankAccount(order.payer),
  };
}

const status = {
  id: redemptions.id,
  units: redemptions.units,
  amountCents: redemptions.amountCents,
  payer: redemptions.pixPayerAccount,
  txHash: redemptions.txHash,
  paidAt: redemptions.paidAt,
  failed: redemptions.failed,
  createdAt: redemptions.createdAt,
};

function receipt({
  payer,
  ...data
}: Pick<
  typeof redemptions.$inferSelect,
  "id" | "units" | "amountCents" | "txHash" | "paidAt" | "failed" | "createdAt"
> & { payer: string }) {
  return { ...data, destination: pixBankAccount(payer) };
}

export function redemptionRoutes(requireUser: MiddlewareHandler<AppEnv>) {
  return new Hono<AppEnv>()
    .use(requireUser)
    .get("/", async (c) => {
      const rows = await createDb(c.env.DB)
        .select(status)
        .from(redemptions)
        .where(and(eq(redemptions.userId, c.var.user.id), eq(redemptions.signed, true)))
        .orderBy(desc(redemptions.createdAt));
      return c.json(rows.map(receipt), 200);
    })
    .get("/offer", async (c) => {
      const current = await offer(c.env, c.var.user.id);
      if (!current) return c.json(null, 200);
      const { units, priceCents, destination } = current;
      const remainingCents = await remainingTodayCents(createDb(c.env.DB), c.var.user.id);
      return c.json({ units, priceCents, destination, remainingCents }, 200);
    })
    .get("/:id", async (c) => {
      const db = createDb(c.env.DB);
      const row = await db
        .select(status)
        .from(redemptions)
        .where(
          and(
            eq(redemptions.id, c.req.param("id")),
            eq(redemptions.userId, c.var.user.id),
            eq(redemptions.signed, true),
          ),
        )
        .get();
      if (!row) return c.json({ error: "Resgate não encontrado." }, 404);
      const [rejected, payout] = await Promise.all([
        row.failed ? redemptionRejected(c.env, row.id) : Promise.resolve(false),
        db
          .select({
            origin: custodyPayouts.custodyAccount,
            endToEndId: custodyPayouts.endToEndId,
          })
          .from(custodyPayouts)
          .where(eq(custodyPayouts.redemptionId, row.id))
          .get(),
      ]);
      return c.json(
        {
          ...receipt(row),
          rejected,
          custodyPayout: payout
            ? { origin: simulatedCustodyOrigin, endToEndId: payout.endToEndId }
            : null,
        },
        200,
      );
    })
    .post(
      "/prepare",
      sValidator(
        "json",
        z.object({ id: z.uuid(), units: z.int().positive(), priceCents: z.int().positive() }),
      ),
      async (c) => {
        const { id, units, priceCents } = c.req.valid("json");
        const userId = c.var.user.id;
        const db = createDb(c.env.DB);
        const target = and(eq(redemptions.id, id), eq(redemptions.userId, userId));
        const total = BigInt(units) * BigInt(priceCents);
        if (
          total % BigInt(unitsPerShare) !== 0n ||
          total / BigInt(unitsPerShare) > BigInt(Number.MAX_SAFE_INTEGER)
        )
          return c.json(
            { error: "Escolha uma quantidade que resulte em um valor inteiro em centavos." },
            400,
          );
        const amountCents = Number(total / BigInt(unitsPerShare));
        const existing = await db.select().from(redemptions).where(target).get();
        if (existing) {
          if (existing.units !== units || existing.amountCents !== amountCents)
            return c.json({ error: "Revise novamente a quantidade e o valor do resgate." }, 409);
          const credential = existing.signed
            ? null
            : (await (await import("./wallet")).redemptionAccount(c.env, userId)).credential;
          return c.json(preparedRedemption(id, existing.operation, credential?.credentialID), 200);
        }
        const remaining = await remainingTodayCents(db, userId);
        if (amountCents > remaining) return c.json(overDailyLimit(remaining), 409);
        const current = await offer(c.env, userId);
        if (!current || current.units < units)
          return c.json({ error: "Você não tem cotas suficientes para esse resgate." }, 409);
        if (current.priceCents !== priceCents)
          return c.json(
            { error: "O preço da cota mudou. Volte e revise o valor do resgate." },
            409,
          );
        const requestId = redemptionId(id);
        const { redemptionAccount, sponsoredAccount } = await import("./wallet");
        const { account, credential } = await redemptionAccount(c.env, userId);
        const client = sponsoredAccount(c.env.PIMLICO_API_KEY, account);
        let operation;
        try {
          operation = formatUserOperationRequest(
            await client.prepareUserOperation({
              nonce: await account.getNonce({ key: BigInt(`0x${requestId.slice(2, 6)}`) }),
              calls: [
                {
                  to: current.contract,
                  data: encodeFunctionData({
                    abi: redemptionAbi,
                    functionName: "redeem",
                    args: [BigInt(units), requestId],
                  }),
                  value: 0n,
                },
              ],
            }),
          );
        } catch {
          return c.json({ error: "Não foi possível preparar o resgate. Tente novamente." }, 503);
        }
        const [saved] = await db
          .insert(redemptions)
          .values({
            id,
            userId,
            units,
            amountCents,
            pixPayerAccount: current.payer,
            contract: current.contract,
            holder: current.holder,
            operation,
            createdAt: new Date(),
          })
          .onConflictDoNothing()
          .returning({
            units: redemptions.units,
            amountCents: redemptions.amountCents,
            operation: redemptions.operation,
            signed: redemptions.signed,
          });
        const prepared = saved ?? (await db.select().from(redemptions).where(target).get());
        if (!prepared || prepared.units !== units || prepared.amountCents !== amountCents)
          return c.json({ error: "Revise novamente a quantidade e o valor do resgate." }, 409);
        return c.json(
          preparedRedemption(
            id,
            prepared.operation,
            prepared.signed ? undefined : credential?.credentialID,
          ),
          201,
        );
      },
    )
    .post(
      "/:id/authorize",
      sValidator("json", z.object({ signature: signatureSchema.optional() })),
      async (c) => {
        const db = createDb(c.env.DB);
        const userId = c.var.user.id;
        const target = and(eq(redemptions.id, c.req.param("id")), eq(redemptions.userId, userId));
        const row = await db.select().from(redemptions).where(target).get();
        if (!row) return c.json({ error: "Resgate não encontrado." }, 404);
        if (!row.signed) {
          const remaining = await remainingTodayCents(db, userId);
          if (row.amountCents > remaining) return c.json(overDailyLimit(remaining), 409);
          let { signature } = c.req.valid("json");
          if (c.var.user.isAnonymous) {
            const { redemptionAccount } = await import("./wallet");
            const { account, credential } = await redemptionAccount(c.env, userId);
            if (credential)
              return c.json({ error: "Confirme o resgate usando seu aparelho." }, 400);
            signature = await account.signUserOperation(formatUserOperation(row.operation));
          }
          if (!signature) return c.json({ error: "Confirme o resgate usando seu aparelho." }, 400);
          // Signs only while today's total stays within the limit, so concurrent authorisations
          // can't both pass the check above.
          const signed = await db
            .update(redemptions)
            .set({ signed: true, operation: { ...row.operation, signature } })
            .where(
              and(
                target,
                eq(redemptions.signed, false),
                sql`(select coalesce(sum(amount_cents), 0) from redemptions where user_id = ${userId} and signed = 1 and created_at >= ${todayStart()}) + ${row.amountCents} <= ${dailyRedemptionLimitCents}`,
              ),
            )
            .returning({ id: redemptions.id });
          if (!signed.length) {
            const latest = await db
              .select({ signed: redemptions.signed })
              .from(redemptions)
              .where(target)
              .get();
            if (!latest?.signed)
              return c.json(overDailyLimit(await remainingTodayCents(db, userId)), 409);
          }
        }
        if (!row.paidAt) {
          try {
            if (!(await startRedemption(c.env, row.id)))
              return c.json(
                {
                  error:
                    "Não foi possível concluir este resgate. Confira o saldo e revise um novo pedido.",
                },
                409,
              );
          } catch {
            await db.update(redemptions).set({ failed: true }).where(target);
          }
        }
        return c.json({ id: row.id }, 202);
      },
    );
}
