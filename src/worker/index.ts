import { sValidator } from "@hono/standard-validator";
import { and, desc, eq, isNotNull } from "drizzle-orm";
import { Hono } from "hono";
import { createMiddleware } from "hono/factory";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { maxInvestmentCents } from "../shared/fund";
import { createAuth, type SessionUser } from "./auth";
import { createDb } from "./db";
import { orders, user } from "./db/schema";
import { evaluatorRoutes } from "./evaluator-routes";
import { pix, simulatePix } from "./pix";
import { sealSubscriptionEvidence } from "./pqc";
import { redemptionRoutes } from "./redemption-routes";
import { issuerConfigured, startSubscription } from "./subscription";
export { SubscribeOrder } from "./subscription";
export { RedeemShares } from "./redemption";
// Loaded on first use. A static import crashes the Workers Vitest runner at startup ("require is
// not defined", from the CommonJS semver inside @zerodev/sdk), and keeps ZeroDev off cold starts.
const wallet = () => import("./wallet");
type AppEnv = { Bindings: Env; Variables: { user: SessionUser; signedInAt: Date } };

// Router guards only hide screens; every data route checks the session here.
const requireUser = createMiddleware<AppEnv>(async (c, next) => {
  const session = await createAuth(c.env).api.getSession({ headers: c.req.raw.headers });
  if (!session) throw new HTTPException(401, { message: "Faça login para continuar." });
  c.set("user", session.user);
  c.set("signedInAt", session.session.createdAt);
  await next();
});

const app = new Hono<AppEnv>()
  .basePath("/api")
  .route("/evaluators", evaluatorRoutes(requireUser))
  .route("/redemptions", redemptionRoutes(requireUser))
  .route("/pix", pix)
  .on(["GET", "POST"], "/auth/*", (c) => createAuth(c.env).handler(c.req.raw))
  .get("/wallet", requireUser, async (c) =>
    c.json(await (await wallet()).getWallet(c.env, c.var.user.id), 200),
  )
  .get("/positions", requireUser, async (c) => {
    const balance = await (await wallet()).fundBalance(c.env, c.var.user.id);
    if (balance === null) return c.json({ error: "Saldo indisponível." }, 503);
    return c.json({ units: balance.toString() }, 200);
  })
  .get("/orders", requireUser, async (c) => {
    const rows = await createDb(c.env.DB)
      .select()
      .from(orders)
      .where(eq(orders.userId, c.var.user.id))
      .orderBy(desc(orders.createdAt));
    return c.json(rows, 200);
  })
  .post(
    "/orders",
    requireUser,
    sValidator("json", z.object({ amountCents: z.int().positive().max(maxInvestmentCents) })),
    async (c) => {
      const [row] = await createDb(c.env.DB)
        .insert(orders)
        .values({
          userId: c.var.user.id,
          amountCents: c.req.valid("json").amountCents,
          signedInAt: c.var.signedInAt,
        })
        .returning();
      return c.json(row, 201);
    },
  )
  .post("/orders/:id/simulate-pix", requireUser, async (c) => {
    const order = await createDb(c.env.DB)
      .select()
      .from(orders)
      .where(and(eq(orders.id, c.req.param("id")), eq(orders.userId, c.var.user.id)))
      .get();
    if (!order) return c.json({ error: "Pedido não encontrado." }, 404);
    const confirmed = await simulatePix(c.env, {
      chargeId: order.id,
      amountCents: order.amountCents,
      payerAccount: c.var.user.id,
    });
    if (!confirmed) return c.json({ error: "Falha ao confirmar o Pix simulado." }, 500);
    return c.json(confirmed, 200);
  })
  .post("/orders/:id/issue", requireUser, async (c) => {
    const order = await createDb(c.env.DB)
      .select()
      .from(orders)
      .where(and(eq(orders.id, c.req.param("id")), eq(orders.userId, c.var.user.id)))
      .get();
    if (!order) return c.json({ error: "Pedido não encontrado." }, 404);
    if (!order.pixPaidAt) return c.json({ error: "O Pix ainda não foi confirmado." }, 409);
    if (!order.shareTxHash) {
      if (!issuerConfigured(c.env))
        return c.json({ error: "Emissão indisponível. Seu Pix continua confirmado." }, 503);
      await startSubscription(c.env, order.id, true);
    }
    return c.json({ accepted: true }, 200);
  })
  .get("/receipts/:id", async (c) => {
    // Sharing the random order ID grants access to the confirmed receipt projection only.
    const id = z.uuid().safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "Comprovante não encontrado." }, 404);
    const order = await createDb(c.env.DB)
      .select()
      .from(orders)
      .where(and(eq(orders.id, id.data), isNotNull(orders.shareTxHash)))
      .get();
    if (!order?.shareTxHash || !order.pixPaidAt)
      return c.json({ error: "Comprovante não encontrado." }, 404);
    c.header("X-Robots-Tag", "noindex");
    let pqcProof = null;
    try {
      pqcProof = await sealSubscriptionEvidence(c.env, order);
    } catch (error) {
      console.error("Could not create or read the post-quantum receipt proof", error);
    }
    return c.json(
      {
        amountCents: order.amountCents,
        sharePriceCents: order.sharePriceCents,
        shareTxHash: order.shareTxHash,
        pqcProof,
      },
      200,
    );
  });

app.notFound((c) => c.json({ error: "Rota não encontrada." }, 404));

app.onError((err, c) => {
  if (err instanceof HTTPException) return c.json({ error: err.message }, err.status);
  console.error(err);
  return c.json({ error: "Erro inesperado. Tente novamente." }, 500);
});

const healthCheckUserId = "health-check-demo";

async function runDailyHealthCheck(
  _controller: ScheduledController,
  env: Env,
  _ctx: ExecutionContext,
) {
  if (!issuerConfigured(env)) {
    console.warn("Daily health check skipped: issuer is not configured.");
    return;
  }
  const db = createDb(env.DB);
  const now = new Date();
  await db
    .insert(user)
    .values({
      id: healthCheckUserId,
      name: "Monitoramento diário (fictício)",
      email: "health-check@ficticio.local",
      isAnonymous: true,
    })
    .onConflictDoNothing();
  const [order] = await db
    .insert(orders)
    .values({ userId: healthCheckUserId, amountCents: 1, signedInAt: now })
    .returning({ id: orders.id });
  if (!order) throw new Error("Health check could not create order");
  const confirmed = await simulatePix(env, {
    chargeId: order.id,
    amountCents: 1,
    payerAccount: healthCheckUserId,
  });
  if (!confirmed) throw new Error(`Health check Pix confirmation failed for ${order.id}`);
  console.log("Daily health check queued subscription", {
    orderId: order.id,
    pixPaidAt: confirmed.pixPaidAt,
  });
}

export type AppType = typeof app;
export { app };
export default {
  fetch: app.fetch,
  scheduled: runDailyHealthCheck,
} satisfies ExportedHandler<Env>;
