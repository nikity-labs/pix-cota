import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { beforeAll, describe, expect, it, vi } from "vite-plus/test";
import { http, HttpResponse } from "msw";
import { Base64, CoseKey, P256 } from "ox";
import { z } from "zod";
import app from "./index";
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
  return { cookie };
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
    expect(await list.json()).toMatchObject([{ amountCents: 10_000 }]);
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

describe("bundler proxy", () => {
  it("rejects requests without a session", async () => {
    const res = await call("/api/bundler", { method: "POST", body: "{}" });
    expect(res.status).toBe(401);
  });

  it("forwards JSON-RPC to Pimlico on Base Sepolia with the server-held key", async () => {
    let apikey: string | null = null;
    network.use(
      http.post("https://api.pimlico.io/v2/base-sepolia/rpc", async ({ request }) => {
        apikey = new URL(request.url).searchParams.get("apikey");
        return HttpResponse.json({ jsonrpc: "2.0", id: 1, result: await request.json() });
      }),
    );
    const { cookie } = await demoSignIn();
    const body = { jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] };
    const res = await call("/api/bundler", {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ jsonrpc: "2.0", id: 1, result: body });
    expect(apikey).toBe("test-pimlico");
  });
});

// Base Sepolia RPC as ZeroDev's SDK uses it to build an account: the chain id, and the EntryPoint's
// getSenderAddress, which reverts with the account's address.
const walletAddress = "0x1111111111111111111111111111111111111111";
function mockChain() {
  network.use(
    http.post("https://sepolia.base.org/", async ({ request }) => {
      const { id, method } = z
        .object({ id: z.number(), method: z.string() })
        .parse(await request.json());
      if (method === "eth_chainId")
        return HttpResponse.json({ jsonrpc: "2.0", id, result: "0x14a34" });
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
    expect((await call("/api/wallet/test-transaction", { method: "POST" })).status).toBe(401);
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
    const sign = await call("/api/wallet/test-transaction", {
      method: "POST",
      headers: { cookie },
    });
    expect(sign.status).toBe(409);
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
});
