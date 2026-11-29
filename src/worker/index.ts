import { sValidator } from "@hono/standard-validator";
import { desc, eq } from "drizzle-orm";
import { Hono } from "hono";
import { createMiddleware } from "hono/factory";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { createAuth, type SessionUser } from "./auth";
import { createDb } from "./db";
import { orders } from "./db/schema";
// Loaded on first use. A static import crashes the Workers Vitest runner at startup ("require is
// not defined", from the CommonJS semver inside @zerodev/sdk), and keeps ZeroDev off cold starts.
const wallet = () => import("./wallet");

type AppEnv = { Bindings: Env; Variables: { user: SessionUser } };

// Router guards only hide screens; every data route checks the session here.
const requireUser = createMiddleware<AppEnv>(async (c, next) => {
  const session = await createAuth(c.env).api.getSession({ headers: c.req.raw.headers });
  if (!session) throw new HTTPException(401, { message: "Faça login para continuar." });
  c.set("user", session.user);
  await next();
});

const app = new Hono<AppEnv>()
  .basePath("/api")
  .on(["GET", "POST"], "/auth/*", (c) => createAuth(c.env).handler(c.req.raw))
  // Pimlico bundler + paymaster for Base Sepolia. The key stays server-side, as Pimlico advises:
  // https://docs.pimlico.io/guides/how-to/security/protect-api-keys
  .post("/bundler", requireUser, async (c) => {
    const res = await fetch(
      `https://api.pimlico.io/v2/base-sepolia/rpc?apikey=${c.env.PIMLICO_API_KEY}`,
      { method: "POST", headers: { "content-type": "application/json" }, body: c.req.raw.body },
    );
    return new Response(res.body, {
      status: res.status,
      headers: { "content-type": "application/json" },
    });
  })
  .get("/wallet", requireUser, async (c) =>
    c.json(await (await wallet()).getWallet(c.env, c.var.user.id), 200),
  )
  // Spike scaffolding: proves the demo key signs. Replaced by the real purchase and redemption.
  .post("/wallet/test-transaction", requireUser, async (c) =>
    c.json({ hash: await (await wallet()).sendDemoTestTransaction(c.env, c.var.user.id) }, 200),
  )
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
    sValidator("json", z.object({ amountCents: z.int().positive().max(1_000_000) })),
    async (c) => {
      const [row] = await createDb(c.env.DB)
        .insert(orders)
        .values({ userId: c.var.user.id, amountCents: c.req.valid("json").amountCents })
        .returning();
      return c.json(row, 201);
    },
  );

app.notFound((c) => c.json({ error: "Rota não encontrada." }, 404));

app.onError((err, c) => {
  if (err instanceof HTTPException) return c.json({ error: err.message }, err.status);
  console.error(err);
  return c.json({ error: "Erro inesperado. Tente novamente." }, 500);
});

export type AppType = typeof app;
export default app;
