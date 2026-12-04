import { env, exports } from "cloudflare:workers";
import { describe, expect, it, vi } from "vite-plus/test";
import { z } from "zod";
import { app } from "./index";
import { createDb } from "./db";
import { orders } from "./db/schema";
import { eq } from "drizzle-orm";

const host = "localhost:5173";
const origin = `http://${host}`;

function call(path: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  headers.set("host", host);
  headers.set("origin", origin);
  if (!headers.has("cf-connecting-ip"))
    headers.set("cf-connecting-ip", `test-${crypto.randomUUID()}`);
  return exports.default.fetch(new Request(`${origin}${path}`, { ...init, headers }));
}

async function demoSignIn() {
  const res = await call("/api/auth/sign-in/anonymous", { method: "POST" });
  expect(res.status).toBe(200);
  const cookie = res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
  return cookie;
}

describe("evaluators API", () => {
  it("rejects unauthenticated access", async () => {
    expect((await call("/api/evaluators/summary")).status).toBe(401);
    expect(
      (await call("/api/evaluators/failures/unconfirmed-payment", { method: "POST" })).status,
    ).toBe(401);
    expect((await call("/api/evaluators/failures/network-outage", { method: "POST" })).status).toBe(
      401,
    );
    expect(
      (
        await call("/api/evaluators/failures/replay-webhook", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: "{}",
        })
      ).status,
    ).toBe(401);
  });

  it("rejects evaluator access for a non-demo session", async () => {
    const cookie = await demoSignIn();
    const session = await call("/api/auth/get-session", { headers: { cookie } });
    const { user } = await session.json<{ user: { id: string } }>();
    await env.DB.prepare("update user set is_anonymous = 0 where id = ?").bind(user.id).run();

    const summary = await call("/api/evaluators/summary", { headers: { cookie } });
    expect(summary.status).toBe(403);
    expect(await summary.json()).toEqual({
      error: "O painel de avaliadores exige uma sessão de demonstração.",
    });
    expect(
      (
        await call("/api/evaluators/failures/network-outage", {
          method: "POST",
          headers: { cookie },
        })
      ).status,
    ).toBe(403);
  });

  it("distinguishes a missing workflow from a temporarily unavailable status", async () => {
    const cookie = await demoSignIn();
    const session = await call("/api/auth/get-session", { headers: { cookie } });
    const { user } = await session.json<{ user: { id: string } }>();
    const [order] = await createDb(env.DB)
      .insert(orders)
      .values({ userId: user.id, amountCents: 100, pixPaidAt: new Date() })
      .returning({ id: orders.id });
    if (!order) throw new Error("Expected a pending issuance order");

    const get = vi.spyOn(env.SUBSCRIPTIONS, "get");
    try {
      get.mockRejectedValue(new Error("instance.not_found"));
      const notCreated = await call("/api/evaluators/summary", { headers: { cookie } });
      expect(notCreated.status).toBe(200);
      const missingBody = await notCreated.json<{
        orders: Array<{ id: string; workflowStatus: unknown }>;
      }>();
      expect(missingBody.orders.find((item) => item.id === order.id)?.workflowStatus).toEqual({
        state: "not-created",
      });

      get.mockRejectedValue(new Error("Workflow service temporarily unavailable"));
      const unavailable = await call("/api/evaluators/summary", { headers: { cookie } });
      expect(unavailable.status).toBe(200);
      const unavailableBody = await unavailable.json<{
        orders: Array<{ id: string; workflowStatus: unknown }>;
      }>();
      expect(unavailableBody.orders.find((item) => item.id === order.id)?.workflowStatus).toEqual({
        state: "unavailable",
      });
    } finally {
      get.mockRestore();
    }
  }, 10_000);

  it("records login timestamps and runs all three live failure scenarios", async () => {
    const cookie = await demoSignIn();
    const otherCookie = await demoSignIn();

    const unconfirmed = await call("/api/evaluators/failures/unconfirmed-payment", {
      method: "POST",
      headers: { cookie },
    });
    expect(unconfirmed.status).toBe(200);
    const unconfirmedBody = z
      .object({
        test: z.literal("unconfirmed-payment"),
        orderId: z.uuid(),
        webhookAccepted: z.literal(false),
        emitted: z.literal(false),
      })
      .parse(await unconfirmed.json());

    const outage = await call("/api/evaluators/failures/network-outage", {
      method: "POST",
      headers: { cookie },
    });
    expect(outage.status).toBe(200);
    const outageBody = z
      .object({
        test: z.literal("network-outage"),
        orderId: z.uuid(),
        pixPaidAt: z.iso.datetime(),
        shareTxHashBeforeRecovery: z.null(),
        recoveryStarted: z.literal(false),
      })
      .parse(await outage.json());

    // Another user cannot replay a webhook for someone else's order.
    const foreignReplay = await call("/api/evaluators/failures/replay-webhook", {
      method: "POST",
      headers: { cookie: otherCookie, "content-type": "application/json" },
      body: JSON.stringify({ orderId: outageBody.orderId }),
    });
    expect(foreignReplay.status).toBe(409);

    const replay = await call("/api/evaluators/failures/replay-webhook", {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ orderId: outageBody.orderId }),
    });
    expect(replay.status).toBe(200);
    expect(await replay.json()).toMatchObject({
      test: "replay-webhook",
      orderId: outageBody.orderId,
      idempotent: true,
      pixPaidAtBefore: outageBody.pixPaidAt,
      pixPaidAtAfter: outageBody.pixPaidAt,
    });

    const summary = await call("/api/evaluators/summary", { headers: { cookie } });
    expect(summary.status).toBe(200);
    const summaryBody = await summary.json<{
      orders: Array<{ id: string; timeline: Array<{ key: string; at: string | null }> }>;
    }>();
    const ids = summaryBody.orders.map((order) => order.id);
    expect(ids).toContain(unconfirmedBody.orderId);
    expect(ids).toContain(outageBody.orderId);
    const paidOrder = summaryBody.orders.find((order) => order.id === outageBody.orderId);
    expect(paidOrder?.timeline.find((step) => step.key === "sign-in")?.at).toEqual(
      expect.any(String),
    );
  }, 10_000);
  it("queues recovery only after persisting the confirmed Pix without an issuance", async () => {
    const cookie = await demoSignIn();
    const enqueue = vi.fn(async ({ instances }: { instances: { id: string }[] }) => {
      const [instance] = instances;
      if (!instance) throw new Error("Expected one queued instance");
      const order = await createDb(env.DB)
        .select()
        .from(orders)
        .where(eq(orders.id, instance.id))
        .get();
      expect(order?.pixPaidAt).toBeInstanceOf(Date);
      expect(order?.shareTxHash).toBeNull();
      return { created: [], errors: [] };
    });
    function createBatch(options: WorkflowBatchCreateOptions): Promise<WorkflowBatchCreateResult>;
    function createBatch(options: WorkflowInstanceCreateOptions[]): Promise<WorkflowInstance[]>;
    async function createBatch(
      options: unknown,
    ): Promise<WorkflowBatchCreateResult | WorkflowInstance[]> {
      return enqueue(z.object({ instances: z.array(z.object({ id: z.uuid() })) }).parse(options));
    }
    const response = await app.request(
      `${origin}/api/evaluators/failures/network-outage`,
      { method: "POST", headers: { host, origin, cookie } },
      {
        ...env,
        FUND_SHARE_ADDRESS: "0x2222222222222222222222222222222222222222",
        ISSUER_PRIVATE_KEY: `0x${"12".repeat(32)}`,
        PIMLICO_API_KEY: "test-pimlico",
        SUBSCRIPTIONS: {
          createBatch,
          create: env.SUBSCRIPTIONS.create.bind(env.SUBSCRIPTIONS),
          get: env.SUBSCRIPTIONS.get.bind(env.SUBSCRIPTIONS),
          deleteBatch: env.SUBSCRIPTIONS.deleteBatch.bind(env.SUBSCRIPTIONS),
        },
      },
    );
    expect(response.status).toBe(200);
    const { orderId } = z
      .object({ orderId: z.uuid(), recoveryStarted: z.literal(true) })
      .parse(await response.json());
    expect(enqueue).toHaveBeenCalledExactlyOnceWith({ instances: [{ id: orderId }] });
  }, 15_000);

  it("limits repeated live network-outage scenarios per client address", async () => {
    const cookie = await demoSignIn();
    const address = `test-${crypto.randomUUID()}`;
    const request = () =>
      call("/api/evaluators/failures/network-outage", {
        method: "POST",
        headers: { cookie, "cf-connecting-ip": address },
      });

    async function expectAllowed(remaining: number): Promise<void> {
      if (remaining === 0) return;
      expect((await request()).status).toBe(200);
      await expectAllowed(remaining - 1);
    }
    await expectAllowed(5);

    const limited = await request();
    expect(limited.status).toBe(429);
    expect(await limited.json()).toEqual({
      error: "Muitos cenários foram executados em pouco tempo. Tente novamente em alguns minutos.",
    });
  }, 10_000);

  it("marks a replay non-idempotent when a confirmed order gains an issuance", async () => {
    const cookie = await demoSignIn();
    const session = await call("/api/auth/get-session", { headers: { cookie } });
    const { user } = await session.json<{ user: { id: string } }>();
    const [order] = await createDb(env.DB)
      .insert(orders)
      .values({
        userId: user.id,
        amountCents: 100,
        pixPaidAt: new Date(),
        pixPayerAccount: user.id,
      })
      .returning();
    if (!order) throw new Error("Expected a confirmed Pix order");

    const issuedHash = `0x${"ab".repeat(32)}`;
    const createBatch = vi.fn(async ({ instances }: { instances: { id: string }[] }) => {
      const [instance] = instances;
      if (!instance) throw new Error("Expected one queued instance");
      await createDb(env.DB)
        .update(orders)
        .set({ shareTxHash: issuedHash, issuedAt: new Date() })
        .where(eq(orders.id, instance.id));
      return { created: [], errors: [] };
    });
    const response = await app.request(
      `${origin}/api/evaluators/failures/replay-webhook`,
      {
        method: "POST",
        headers: { host, origin, cookie, "content-type": "application/json" },
        body: JSON.stringify({ orderId: order.id }),
      },
      {
        ...env,
        FUND_SHARE_ADDRESS: "0x2222222222222222222222222222222222222222",
        ISSUER_PRIVATE_KEY: `0x${"12".repeat(32)}`,
        PIMLICO_API_KEY: "test-pimlico",
        SUBSCRIPTIONS: {
          createBatch,
          create: env.SUBSCRIPTIONS.create.bind(env.SUBSCRIPTIONS),
          get: env.SUBSCRIPTIONS.get.bind(env.SUBSCRIPTIONS),
          deleteBatch: env.SUBSCRIPTIONS.deleteBatch.bind(env.SUBSCRIPTIONS),
        },
      },
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      orderId: order.id,
      idempotent: false,
      shareTxHash: issuedHash,
      message: "O reenvio apresentou uma alteração inesperada no pedido.",
    });
    expect(createBatch).toHaveBeenCalledExactlyOnceWith({
      instances: [{ id: order.id, params: { orderId: order.id } }],
    });
  });
});
