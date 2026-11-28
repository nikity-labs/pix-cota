import type { D1Migration } from "cloudflare:test";

// Test-only binding injected in vite.config.ts.
declare global {
  namespace Cloudflare {
    interface Env {
      TEST_MIGRATIONS: D1Migration[];
    }
  }
}
