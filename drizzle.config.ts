import { defineConfig } from "drizzle-kit";

// Generates SQL into migrations/; wrangler applies them (`wrangler d1 migrations apply DB`), never drizzle-kit.
export default defineConfig({
  dialect: "sqlite",
  schema: "./src/worker/db/schema.ts",
  out: "./migrations",
});
