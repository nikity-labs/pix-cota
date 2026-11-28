import { setupNetwork } from "@msw/cloudflare";
import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterAll, afterEach, beforeAll } from "vite-plus/test";

// Mock outbound calls with network.use(...); any unmocked call fails the test.
export const network = setupNetwork();
network.configure({ onUnhandledFrame: "error" });

beforeAll(async () => {
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
  network.enable();
});
afterEach(() => network.resetHandlers());
afterAll(() => network.disable());
