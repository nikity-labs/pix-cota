import {
  createExecutionContext,
  introspectWorkflowInstance,
  waitOnExecutionContext,
} from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { beforeAll, describe, expect, it, vi } from "vite-plus/test";
import { http, HttpResponse } from "msw";
import { Base64, CoseKey, P256 } from "ox";
import {
  encodeAbiParameters,
  encodeEventTopics,
  keccak256,
  parseAbi,
  stringToHex,
  toFunctionSelector,
  toHex,
} from "viem";
import { z } from "zod";
import { verifyPqcProof, type PqcProof } from "../shared/pqc";
import worker, { app } from "./index";
import { simulatePix } from "./pix";
import { createDb } from "./db";
import { custodyPayouts, orders, pqcSeals, redemptions } from "./db/schema";
import { redemptionAbi, redemptionId } from "../shared/redemption";
import { eq } from "drizzle-orm";
import { network } from "./test/setup";

const host = "localhost:5173";
const origin = `http://${host}`;
function call(path: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  // Real requests always carry these; better-auth resolves its dynamic baseURL from host.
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

describe("orders API", () => {
  it("rejects requests without a session", async () => {
    const res = await call("/api/orders");
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "Faça login para continuar." });
  });

  it("creates an order for the demo user and lists it", async () => {
    const { cookie } = await demoSignIn();
    const created = await call("/api/orders", {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ amountCents: 10_000 }),
    });
    expect(created.status).toBe(201);

    const list = await call("/api/orders", { headers: { cookie } });
    expect(await list.json()).toMatchObject([
      { amountCents: 10_000, sharePriceCents: 10_000, pixPaidAt: null },
    ]);
  });

  it("confirms the same Pix once and rejects untrusted or mismatched confirmations", async () => {
    const { cookie, userId } = await demoSignIn();
    const created = await call("/api/orders", {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ amountCents: 2_500 }),
    });
    expect(created.status).toBe(201);
    const { id } = z.object({ id: z.uuid() }).parse(await created.json());
    const path = `/api/orders/${id}/simulate-pix`;
    const issuance = `/api/orders/${id}/issue`;
    const other = await demoSignIn();
    expect((await call(path, { method: "POST" })).status).toBe(401);
    expect((await call(path, { method: "POST", headers: other })).status).toBe(404);
    expect((await call(issuance, { method: "POST", headers: other })).status).toBe(404);
    expect((await call(issuance, { method: "POST", headers: { cookie } })).status).toBe(409);
    expect(
      (
        await call("/api/pix/webhook", {
          method: "POST",
          headers: { "x-pix-signature": `0x${"00".repeat(32)}` },
          body: JSON.stringify({ chargeId: id, amountCents: 2_500 }),
        })
      ).status,
    ).toBe(401);
    expect((await call("/api/pix/webhook", { method: "POST", body: "0".repeat(513) })).status).toBe(
      413,
    );
    expect(
      await simulatePix(env, { chargeId: id, amountCents: 1, payerAccount: userId }),
    ).toBeNull();
    expect(
      await simulatePix(env, { chargeId: id, amountCents: 2_500, payerAccount: other.userId }),
    ).toBeNull();

    const list = async () => (await call("/api/orders", { headers: { cookie } })).json();
    expect(await list()).toMatchObject([{ id, pixPaidAt: null }]);
    const results = await Promise.all([
      call(path, { method: "POST", headers: { cookie } }),
      call(path, { method: "POST", headers: { cookie } }),
    ]);
    expect(results.map((res) => res.status)).toEqual([200, 200]);
    const paid = await list();
    expect(paid).toMatchObject([{ id, amountCents: 2_500, pixPaidAt: expect.any(String) }]);
    const [first, second] = await Promise.all(results.map((res) => res.json()));
    expect(first).toMatchObject({ pixPaidAt: expect.any(String) });
    expect(second).toEqual(first);
    expect((await call(path, { method: "POST", headers: { cookie } })).status).toBe(200);
    expect((await call(issuance, { method: "POST", headers: { cookie } })).status).toBe(503);
    expect(await list()).toEqual(paid);
  });

  it("keeps an unconfirmed Pix order pending without issuing shares or exposing a receipt", async () => {
    const contract = "0x2222222222222222222222222222222222222222";
    const { cookie, userId } = await demoSignIn();
    const created = await call("/api/orders", {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ amountCents: 2_500 }),
    });
    expect(created.status).toBe(201);
    const { id } = z.object({ id: z.uuid() }).parse(await created.json());

    const queueIssuance = vi.fn(() => {
      throw new Error("An unpaid order must not access the issuance workflow");
    });
    const configuredEnv = {
      ...env,
      FUND_SHARE_ADDRESS: contract,
      PIMLICO_API_KEY: "test-pimlico",
      SUBSCRIPTIONS: {
        create: queueIssuance,
        createBatch: queueIssuance,
        deleteBatch: queueIssuance,
        get: queueIssuance,
      },
      ISSUER_PRIVATE_KEY: `0x${"12".repeat(32)}`,
    };
    expect(
      await simulatePix(configuredEnv, { chargeId: id, amountCents: 2_499, payerAccount: userId }),
    ).toBeNull();

    const issueRes = await app.request(
      `${origin}/api/orders/${id}/issue`,
      { method: "POST", headers: { cookie, host, origin } },
      configuredEnv,
    );
    expect(issueRes.status).toBe(409);
    expect(await issueRes.json()).toEqual({ error: "O Pix ainda não foi confirmado." });

    expect(queueIssuance).not.toHaveBeenCalled();
    expect((await call(`/api/receipts/${id}`)).status).toBe(404);
    const list = await call("/api/orders", { headers: { cookie } });
    expect(await list.json()).toMatchObject([
      { id, amountCents: 2_500, pixPaidAt: null, shareTxHash: null, issuedAt: null },
    ]);
  });

  it("returns a typed 400 for bad input", async () => {
    const { cookie } = await demoSignIn();
    const res = await call("/api/orders", {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ amountCents: -1 }),
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ success: false });
  });

  it("answers unknown API paths with JSON 404", async () => {
    const res = await call("/api/nope");
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "Rota não encontrada." });
  });
});

// Base Sepolia RPC as ZeroDev's SDK uses it to build an account: the chain id, and the EntryPoint's
// getSenderAddress, which reverts with the account's address.
const walletAddress = "0x1111111111111111111111111111111111111111";

it("reconciles an issued Pix from its original transaction after an RPC failure", async () => {
  const contract = "0x2222222222222222222222222222222222222222";
  const tx = `0x${"ab".repeat(32)}`;
  const { cookie, userId } = await demoSignIn();
  const created = await call("/api/orders", {
    method: "POST",
    headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify({ amountCents: 2_500 }),
  });
  const { id } = z.object({ id: z.uuid() }).parse(await created.json());
  const receiptPath = `/api/receipts/${id}`;
  expect((await call(receiptPath)).status).toBe(404);
  // Simulate a restart after persisting the recipient and submitting the UserOperation.
  await createDb(env.DB)
    .update(orders)
    .set({ shareContract: contract, shareHolder: walletAddress })
    .where(eq(orders.id, id));

  const eventAbi = parseAbi([
    "event Subscribed(bytes32 indexed paymentId, address indexed holder, uint256 units)",
  ]);
  const topics = encodeEventTopics({
    abi: eventAbi,
    eventName: "Subscribed",
    args: { paymentId: keccak256(stringToHex(id)), holder: walletAddress },
  });
  let unavailable = true;
  let subscriptionReads = 0;
  let blockChecks = 0;
  network.use(
    http.post("https://sepolia.base.org/", async ({ request }) => {
      const rpc = z.object({ id: z.number(), method: z.string() }).parse(await request.json());
      if (unavailable) {
        unavailable = false;
        return HttpResponse.json({
          jsonrpc: "2.0",
          id: rpc.id,
          error: { code: -32000, message: "temporarily unavailable" },
        });
      }
      if (rpc.method === "eth_call") {
        subscriptionReads += 1;
        return HttpResponse.json({ jsonrpc: "2.0", id: rpc.id, result: toHex(42n, { size: 32 }) });
      }
      if (rpc.method === "eth_blockNumber") {
        blockChecks += 1;
        // First check observes the inclusion block; the second confirms the next block without a Workflow retry.
        const result = blockChecks === 1 ? "0x2a" : "0x2b";
        return HttpResponse.json({ jsonrpc: "2.0", id: rpc.id, result });
      }
      expect(rpc.method).toBe("eth_getLogs");
      const log = {
        address: contract,
        topics,
        data: encodeAbiParameters([{ type: "uint256" }], [2_500n]),
        blockNumber: "0x2a",
        blockHash: tx,
        transactionHash: tx,
        transactionIndex: "0x0",
        logIndex: "0x0",
        removed: false,
      };
      return HttpResponse.json({ jsonrpc: "2.0", id: rpc.id, result: [log] });
    }),
  );

  const instance = await introspectWorkflowInstance(env.SUBSCRIPTIONS, id);
  try {
    await instance.modify((m) => m.disableRetryDelays());
    const bindings = {
      ...env,
      FUND_SHARE_ADDRESS: contract,
      ISSUER_PRIVATE_KEY: `0x${"12".repeat(32)}`,
    };
    const payment = { chargeId: id, amountCents: 2_500, payerAccount: userId };
    expect(await simulatePix(bindings, payment)).toBeTruthy();
    expect(await simulatePix(bindings, payment)).toBeTruthy();
    await instance.waitForStatus("complete");
    expect(subscriptionReads).toBe(1);
    expect(blockChecks).toBe(2);
    const list = await call("/api/orders", { headers: { cookie } });
    expect(await list.json()).toMatchObject([{ id, shareHolder: walletAddress, shareTxHash: tx }]);
    const receipt = await call(receiptPath);
    expect(receipt.status).toBe(200);
    const receiptBody = await receipt.json<{
      amountCents: number;
      sharePriceCents: number;
      shareTxHash: string;
      pqcProof: PqcProof;
    }>();
    expect(receiptBody).toMatchObject({
      amountCents: 2_500,
      sharePriceCents: 10_000,
      shareTxHash: tx,
    });
    expect(await verifyPqcProof(receiptBody.pqcProof)).toBe(true);
  } finally {
    await instance.dispose();
  }
}, 30_000);

it("lazily seals historical receipts and keeps the receipt available if its optional seal is invalid", async () => {
  const { userId } = await demoSignIn();
  const db = createDb(env.DB);
  const contract = "0x2222222222222222222222222222222222222222";
  const issuedAt = new Date();
  const [legacyOrder] = await db
    .insert(orders)
    .values({
      userId,
      amountCents: 2_500,
      pixPaidAt: new Date(issuedAt.getTime() - 1_000),
      shareTxHash: `0x${"aa".repeat(32)}`,
      shareContract: contract,
      shareHolder: walletAddress,
      issuedAt,
    })
    .returning();
  if (!legacyOrder) throw new Error("The historical receipt fixture was not created");
  const legacyReceipt = await call(`/api/receipts/${legacyOrder.id}`);
  expect(legacyReceipt.status).toBe(200);
  const legacyBody = await legacyReceipt.json<{ pqcProof: PqcProof | null }>();
  if (!legacyBody.pqcProof) throw new Error("The historical receipt was not sealed on read");
  expect(await verifyPqcProof(legacyBody.pqcProof)).toBe(true);

  const [receiptWithoutUsableSeal] = await db
    .insert(orders)
    .values({
      userId,
      amountCents: 2_500,
      pixPaidAt: new Date(issuedAt.getTime() - 1_000),
      shareTxHash: `0x${"bb".repeat(32)}`,
      shareContract: contract,
      shareHolder: walletAddress,
      issuedAt,
    })
    .returning();
  if (!receiptWithoutUsableSeal)
    throw new Error("The invalid-seal receipt fixture was not created");
  await db.insert(pqcSeals).values({
    resourceId: `subscription:${receiptWithoutUsableSeal.id}`,
    kind: "subscription",
    algorithm: "ML-DSA-65",
    payload: "{}",
    publicKey: "A",
    publicKeyFingerprint: "0".repeat(64),
    signature: "A",
    createdAt: new Date(),
  });
  const availableReceipt = await call(`/api/receipts/${receiptWithoutUsableSeal.id}`);
  expect(availableReceipt.status).toBe(200);
  expect(await availableReceipt.json()).toMatchObject({
    amountCents: 2_500,
    shareTxHash: `0x${"bb".repeat(32)}`,
    pqcProof: null,
  });
});

it("pays only a matching redemption once and rejects a reverted operation", async () => {
  const { cookie, userId } = await demoSignIn();
  const other = await demoSignIn();
  const id = crypto.randomUUID();
  const contract = "0x2222222222222222222222222222222222222222";
  const tx = `0x${"ab".repeat(32)}`;
  const requestId = redemptionId(id);
  const db = createDb(env.DB);
  // Eligible holder: confirmed Pix subscription on the same contract, wallet and payer account.
  await db.insert(orders).values({
    userId,
    amountCents: 2500,
    pixPaidAt: new Date(),
    pixPayerAccount: userId,
    shareHolder: walletAddress,
    shareContract: contract,
    shareTxHash: `0x${"ef".repeat(32)}`,
  });
  const draft = {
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
  await db.insert(redemptions).values(draft);

  const path = `/api/redemptions/${id}`;
  const authorize = (session: string, target = path) =>
    call(`${target}/authorize`, {
      method: "POST",
      headers: { cookie: session, "content-type": "application/json" },
      body: "{}",
    });
  expect((await call("/api/redemptions")).status).toBe(401);
  expect((await call(path, { headers: other })).status).toBe(404);
  expect((await authorize(other.cookie)).status).toBe(404);

  let confirmed = false;
  let reverted = false;
  const topics = encodeEventTopics({
    abi: redemptionAbi,
    eventName: "Redeemed",
    args: { requestId, holder: walletAddress },
  });
  const sharePriceSelector = toFunctionSelector("sharePriceCents()");
  const subscriptionBlocksSelector = toFunctionSelector("subscriptionBlocks(bytes32)");
  network.use(
    http.post("https://sepolia.base.org/", async ({ request }) => {
      const rpc = z
        .object({ id: z.number(), method: z.string(), params: z.array(z.unknown()).optional() })
        .parse(await request.json());
      const envelope = { jsonrpc: "2.0", id: rpc.id };
      if (rpc.method === "eth_call") {
        const callParam = z.object({ data: z.string() }).safeParse(rpc.params?.[0]);
        if (callParam.success && callParam.data.data.startsWith(subscriptionBlocksSelector))
          return HttpResponse.json({ ...envelope, result: toHex(41n, { size: 32 }) });
        if (callParam.success && callParam.data.data.startsWith(sharePriceSelector))
          return HttpResponse.json({ ...envelope, result: toHex(10_000n, { size: 32 }) });
        return HttpResponse.json({ ...envelope, result: toHex(reverted ? 0n : 42n, { size: 32 }) });
      }
      if (rpc.method === "eth_blockNumber")
        return HttpResponse.json({ ...envelope, result: confirmed ? "0x2b" : "0x2a" });
      expect(rpc.method).toBe("eth_getLogs");
      return HttpResponse.json({
        ...envelope,
        result: [
          {
            address: contract,
            topics,
            data: encodeAbiParameters([{ type: "uint256" }, { type: "uint256" }], [2500n, 10000n]),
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
    http.post("https://api.pimlico.io/v2/base-sepolia/rpc", async ({ request }) => {
      const {
        id: rpcId,
        params: [hash],
      } = z
        .object({
          id: z.number(),
          method: z.literal("eth_getUserOperationReceipt"),
          params: z.tuple([z.string()]),
        })
        .parse(await request.json());
      return HttpResponse.json({
        jsonrpc: "2.0",
        id: rpcId,
        result: { success: false, userOpHash: hash, receipt: { blockNumber: "0x2a" } },
      });
    }),
  );

  const instance = await introspectWorkflowInstance(env.REDEMPTIONS, id);
  try {
    await instance.modify((m) => m.disableRetryDelays());
    expect((await authorize(cookie)).status).toBe(202);
    await instance.waitForStatus("errored");
    const unpaid = await db.select().from(redemptions).where(eq(redemptions.id, id)).get();
    expect(unpaid).toMatchObject({ txHash: null, paidAt: null });

    confirmed = true;
    expect((await authorize(cookie)).status).toBe(202);
    await instance.waitForStatus("complete");
    const receipt = await call(path, { headers: { cookie } });
    expect(receipt.status).toBe(200);
    const body: unknown = await receipt.json();
    expect(body).toMatchObject({
      id,
      amountCents: 2500,
      txHash: tx,
      paidAt: expect.any(String),
      custodyPayout: {
        origin: "Banco Exemplo · conta 0001-9 (fictícia)",
        endToEndId: expect.stringMatching(/^E00000000SIM/),
      },
    });
    expect(body).not.toHaveProperty("custodyPayout.custodyAccount");
    expect((await authorize(cookie)).status).toBe(202);
    expect(await (await call(path, { headers: { cookie } })).json()).toEqual(body);
    const payouts = await db
      .select()
      .from(custodyPayouts)
      .where(eq(custodyPayouts.redemptionId, id));
    expect(payouts).toHaveLength(1);
  } finally {
    await instance.dispose();
  }

  reverted = true;
  const rejectedId = crypto.randomUUID();
  await db.insert(redemptions).values({ ...draft, id: rejectedId });
  const rejectedPath = `/api/redemptions/${rejectedId}`;
  const rejectedInstance = await introspectWorkflowInstance(env.REDEMPTIONS, rejectedId);
  try {
    await rejectedInstance.modify((m) => m.disableRetryDelays());
    expect((await authorize(cookie, rejectedPath)).status).toBe(202);
    await rejectedInstance.waitForStatus("complete");
    const result = await call(rejectedPath, { headers: { cookie } });
    expect(await result.json()).toMatchObject({ rejected: true, txHash: null, paidAt: null });
    expect((await authorize(cookie, rejectedPath)).status).toBe(409);
  } finally {
    await rejectedInstance.dispose();
  }
}, 30_000);

it("refuses a redemption over the daily limit, in Portuguese", async () => {
  const { cookie, userId } = await demoSignIn();
  const db = createDb(env.DB);
  const row = (id: string, amountCents: number, signed: boolean, createdAt = new Date()) =>
    ({
      id,
      userId,
      units: amountCents,
      amountCents,
      pixPayerAccount: userId,
      holder: walletAddress,
      contract: "0x2222222222222222222222222222222222222222",
      createdAt,
      signed,
      operation: {
        sender: walletAddress,
        callData: "0x",
        nonce: "0x0",
        signature: "0x",
        callGasLimit: "0x0",
        verificationGasLimit: "0x0",
        preVerificationGas: "0x0",
        maxFeePerGas: "0x0",
        maxPriorityFeePerGas: "0x0",
      },
    }) satisfies typeof redemptions.$inferInsert;
  const pending = crypto.randomUUID();
  await db
    .insert(redemptions)
    .values([
      row(crypto.randomUUID(), 500_000, true, new Date(Date.now() - 2 * 86_400_000)),
      row(crypto.randomUUID(), 490_000, true),
      row(pending, 20_000, false),
    ]);
  const post = (path: string, body: object) =>
    call(path, {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  const message =
    "O limite de resgate é de R$ 5.000,00 por dia. Hoje você ainda pode resgatar até R$ 100,00. Escolha um valor menor ou tente amanhã.";

  const authorize = await post(`/api/redemptions/${pending}/authorize`, {});
  expect(authorize.status).toBe(409);
  expect(await authorize.json()).toEqual({ error: message });
  expect(
    await db.select().from(redemptions).where(eq(redemptions.id, pending)).get(),
  ).toMatchObject({ signed: false });

  const over = await post("/api/redemptions/prepare", {
    id: crypto.randomUUID(),
    units: 20_000,
    priceCents: 10_000,
  });
  expect(over.status).toBe(409);
  expect(await over.json()).toEqual({ error: message });
  // Within today's limit, the request moves on to the balance check.
  const within = await post("/api/redemptions/prepare", {
    id: crypto.randomUUID(),
    units: 10_000,
    priceCents: 10_000,
  });
  expect(await within.json()).toEqual({
    error: "Você não tem cotas suficientes para esse resgate.",
  });
});

function mockChain(balance?: bigint) {
  network.use(
    http.post("https://sepolia.base.org/", async ({ request }) => {
      const { id, method, params } = z
        .object({ id: z.number(), method: z.string(), params: z.array(z.unknown()).optional() })
        .parse(await request.json());
      if (method === "eth_chainId")
        return HttpResponse.json({ jsonrpc: "2.0", id, result: "0x14a34" });
      if (method === "eth_call" && balance !== undefined) {
        const rpcCall = z.object({ data: z.string() }).parse(params?.[0]);
        if (rpcCall.data.startsWith("0x70a08231")) {
          expect(rpcCall.data).toBe(`0x70a08231${walletAddress.slice(2).padStart(64, "0")}`);
          return HttpResponse.json({ jsonrpc: "2.0", id, result: toHex(balance, { size: 32 }) });
        }
      }
      if (method === "eth_call")
        return HttpResponse.json({
          jsonrpc: "2.0",
          id,
          error: {
            code: 3,
            message: "execution reverted",
            data: `0x6ca7b806${walletAddress.slice(2).padStart(64, "0")}`,
          },
        });
      throw new Error(`unexpected RPC ${method}`);
    }),
  );
}

describe("wallet API", () => {
  // The Worker imports ./wallet (ZeroDev) lazily; pay that cold import once here, not inside a
  // test's 5 s budget, where it timed out on a cold CI runner.
  beforeAll(() => import("./wallet"), 30_000);

  it("rejects requests without a session", async () => {
    expect((await call("/api/wallet")).status).toBe(401);
    expect((await call("/api/positions")).status).toBe(401);
  });

  it("reads position units from the fund contract for the signed-in wallet", async () => {
    mockChain(0n);
    const { cookie } = await demoSignIn();
    const contract = "0x2222222222222222222222222222222222222222";
    const balance = () =>
      app.request(
        `${origin}/api/positions`,
        { headers: { cookie, host } },
        {
          ...env,
          FUND_SHARE_ADDRESS: contract,
        },
      );
    const empty = await balance();
    expect(empty.status).toBe(200);
    expect(await empty.json()).toEqual({ units: "0" });
    mockChain(12_500n);
    const funded = await balance();
    expect(funded.status).toBe(200);
    expect(await funded.json()).toEqual({ units: "12500" });
  });

  it("gives a demo user one server-signed wallet, its key encrypted", async () => {
    mockChain();
    const { cookie } = await demoSignIn();
    const first = await call("/api/wallet", { headers: { cookie } });
    expect(await first.json()).toEqual({ address: walletAddress, owner: "demo" });
    const again = await call("/api/wallet", { headers: { cookie } });
    expect(await again.json()).toEqual({ address: walletAddress, owner: "demo" });

    const session = await call("/api/auth/get-session", { headers: { cookie } });
    const { user } = await session.json<{ user: { id: string } }>();
    const row = await env.DB.prepare("select demo_key from wallets where user_id = ?")
      .bind(user.id)
      .first<{ demo_key: string }>();
    // iv + 32-byte key + GCM tag; not the raw hex key.
    expect(Base64.toBytes(row?.demo_key ?? "")).toHaveLength(12 + 32 + 16);
  });

  it("gives an account that already has a passkey a passkey-owned wallet, never signed by us", async () => {
    mockChain();
    const { cookie } = await demoSignIn();
    const session = await call("/api/auth/get-session", { headers: { cookie } });
    const { user } = await session.json<{ user: { id: string } }>();
    const coseKey = CoseKey.fromPublicKey(
      P256.getPublicKey({ privateKey: P256.randomPrivateKey() }),
    );
    await env.DB.prepare(
      "insert into passkey (id, user_id, credential_id, public_key, counter, device_type, backed_up) values ('pk', ?, 'Y3JlZA', ?, 0, 'singleDevice', 0)",
    )
      .bind(user.id, Base64.fromHex(coseKey))
      .run();

    const wallet = await call("/api/wallet", { headers: { cookie } });
    expect(await wallet.json()).toEqual({ address: walletAddress, owner: "passkey" });
  });
});

describe("failures", () => {
  it("logs a thrown error and returns a handled 500 when an env var is missing", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const ctx = createExecutionContext();
    const res = await app.fetch(
      new Request(`${origin}/api/orders`),
      { ...env, BETTER_AUTH_SECRET: "" },
      ctx,
    );
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Erro inesperado. Tente novamente." });
    expect(log).toHaveBeenCalled();
  });

  it("fails any outbound call that no test mocked", async () => {
    await expect(fetch("https://example.com/")).rejects.toThrow();
  });

  it("skips the daily health check cleanly when the issuer is not configured", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const ctx = createExecutionContext();
    try {
      await worker.scheduled(
        { cron: "0 9 * * *", scheduledTime: Date.now(), noRetry() {} },
        { ...env, FUND_SHARE_ADDRESS: "" },
        ctx,
      );
      await waitOnExecutionContext(ctx);
      expect(warn).toHaveBeenCalledOnce();
    } finally {
      warn.mockRestore();
    }
  });

  it("creates and confirms a R$ 0,01 health check order on the daily cron", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const enqueue = vi.fn(async () => ({ created: [], errors: [] }));
    function createBatch(options: WorkflowBatchCreateOptions): Promise<WorkflowBatchCreateResult>;
    function createBatch(options: WorkflowInstanceCreateOptions[]): Promise<WorkflowInstance[]>;
    async function createBatch(
      options: unknown,
    ): Promise<WorkflowBatchCreateResult | WorkflowInstance[]> {
      expect(
        z.object({ instances: z.array(z.object({ id: z.uuid() })) }).parse(options),
      ).toBeDefined();
      return enqueue();
    }
    const ctx = createExecutionContext();
    try {
      await worker.scheduled(
        { cron: "0 9 * * *", scheduledTime: Date.now(), noRetry() {} },
        {
          ...env,
          FUND_SHARE_ADDRESS: "0x2222222222222222222222222222222222222222",
          ISSUER_PRIVATE_KEY: `0x${"11".repeat(32)}`,
          PIMLICO_API_KEY: "test-key",
          SUBSCRIPTIONS: {
            createBatch,
            create: env.SUBSCRIPTIONS.create.bind(env.SUBSCRIPTIONS),
            get: env.SUBSCRIPTIONS.get.bind(env.SUBSCRIPTIONS),
            deleteBatch: env.SUBSCRIPTIONS.deleteBatch.bind(env.SUBSCRIPTIONS),
          },
        },
        ctx,
      );
      await waitOnExecutionContext(ctx);
      expect(enqueue).toHaveBeenCalledOnce();
      const row = await createDb(env.DB)
        .select()
        .from(orders)
        .where(eq(orders.userId, "health-check-demo"))
        .get();
      expect(row?.amountCents).toBe(1);
      expect(row?.pixPaidAt).not.toBeNull();
      expect(log).toHaveBeenCalledOnce();
    } finally {
      log.mockRestore();
    }
  });
});
