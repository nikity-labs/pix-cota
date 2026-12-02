import { test as base } from "@playwright/test";
import { createTestHarness, type TestHarness } from "wrangler";

// Cloudflare's Playwright fixture: one harness per worker process, fresh storage per test.
export const test = base.extend<{ reset: void }, { server: TestHarness }>({
  server: [
    async ({}, use) => {
      const server = createTestHarness({
        workers: [
          {
            configPath: "./dist/pix_cota/wrangler.json",
            // Every secret the journey needs: locally .dev.vars would hide a missing one, CI has none.
            secrets: {
              BETTER_AUTH_SECRET: "e2e-Qm9xV3JpdGVyLXBpeC1jb3RhLXNrZWxldG9u",
              WALLET_KEY_SECRET: "ZTJlLXdhbGxldC1rZXktMzItYnl0ZXMtbG9uZyEhISE=",
              PIMLICO_API_KEY: "test-pimlico",
              ISSUER_PRIVATE_KEY: "",
              FUND_SHARE_ADDRESS: "",
            },
          },
        ],
      });
      await server.listen();
      await use(server);
      await server.close();
    },
    { scope: "worker", timeout: 90_000 },
  ],
  baseURL: async ({ server }, use) => {
    const { url } = await server.listen();
    // better-auth's allowedHosts lists localhost:*, not 127.0.0.1.
    url.hostname = "localhost";
    await use(url.href);
  },
  reset: [
    async ({ server }, use) => {
      await server.getWorker().applyD1Migrations("DB");
      await use();
      await server.reset();
    },
    { auto: true },
  ],
});

export { expect } from "@playwright/test";
