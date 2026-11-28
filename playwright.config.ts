import { defineConfig, devices } from "@playwright/test";

// Runs against the production build (`vp run e2e` builds first) through wrangler's test harness.
export default defineConfig({
  testDir: "./e2e",
  forbidOnly: Boolean(process.env["CI"]),
  reporter: process.env["CI"] ? "github" : "list",
  use: { trace: "retain-on-failure" },
  // A phone, because the demo is a phone app.
  projects: [{ name: "mobile", use: { ...devices["Pixel 7"] } }],
});
