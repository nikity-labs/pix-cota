import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { describe, expect, it, vi } from "vite-plus/test";
import { http, HttpResponse } from "msw";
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
