import { and, eq, isNull } from "drizzle-orm";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { Hex } from "ox";
import { z } from "zod";
import { maxInvestmentCents } from "../shared/fund";
import { createDb } from "./db";
import { orders } from "./db/schema";
import { issuerConfigured, startSubscription } from "./subscription";

const payment = z.object({
  chargeId: z.uuid(),
  amountCents: z.int().positive().max(maxInvestmentCents),
  payerAccount: z.string().min(1),
});
const receipt = z.object({ pixPaidAt: z.iso.datetime() });

async function webhookKey(env: Env) {
  if (!env.BETTER_AUTH_SECRET) throw new Error("Pix signing secret missing");
  return crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(`pix-simulator:${env.BETTER_AUTH_SECRET}`),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

// The simulator uses the order ID as the charge ID. Each charge has one simulated payment.
export const pix = new Hono<{ Bindings: Env }>().post(
  "/webhook",
  bodyLimit({ maxSize: 512 }),
  async (c) => {
    const signature = c.req.header("x-pix-signature");
    if (!signature || !/^0x[0-9a-f]{64}$/.test(signature))
      return c.json({ error: "Confirmação Pix inválida." }, 401);

    const body = await c.req.arrayBuffer();
    const valid = await crypto.subtle.verify(
      "HMAC",
      await webhookKey(c.env),
      new Uint8Array(Hex.toBytes(`0x${signature.slice(2)}`)),
      body,
    );
    if (!valid) return c.json({ error: "Confirmação Pix inválida." }, 401);

    let payload: unknown;
    try {
      payload = JSON.parse(new TextDecoder().decode(body));
    } catch {
      return c.json({ error: "Pagamento Pix inválido." }, 400);
    }
    const event = payment.safeParse(payload);
    if (!event.success) return c.json({ error: "Pagamento Pix inválido." }, 400);

    const db = createDb(c.env.DB);
    const charge = and(
      eq(orders.id, event.data.chargeId),
      eq(orders.amountCents, event.data.amountCents),
      eq(orders.userId, event.data.payerAccount),
    );
    // An atomic conditional update also handles concurrent deliveries without changing the receipt.
    const [paid] = await db
      .update(orders)
      .set({ pixPaidAt: new Date(), pixPayerAccount: event.data.payerAccount })
      .where(and(charge, isNull(orders.pixPaidAt)))
      .returning({ pixPaidAt: orders.pixPaidAt });
    const order =
      paid ?? (await db.select({ pixPaidAt: orders.pixPaidAt }).from(orders).where(charge).get());
    if (!order?.pixPaidAt) return c.json({ error: "Cobrança Pix não encontrada." }, 404);
    if (issuerConfigured(c.env)) {
      try {
        await startSubscription(c.env, event.data.chargeId);
      } catch (err) {
        // Pix remains confirmed. The holder can request issuance without paying again.
        console.error("Could not start share issuance", err);
      }
    }
    return c.json({ pixPaidAt: order.pixPaidAt.toISOString() }, 200);
  },
);

export async function simulatePix(env: Env, event: z.infer<typeof payment>) {
  const body = JSON.stringify(event);
  const signature = await crypto.subtle.sign(
    "HMAC",
    await webhookKey(env),
    new TextEncoder().encode(body),
  );
  const result = await pix.request(
    "/webhook",
    {
      method: "POST",
      headers: { "x-pix-signature": Hex.fromBytes(new Uint8Array(signature)) },
      body,
    },
    env,
  );
  return result.ok ? receipt.parse(await result.json()) : null;
}
