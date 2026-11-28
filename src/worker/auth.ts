import { betterAuth, type BetterAuthOptions } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { anonymous } from "better-auth/plugins/anonymous";
import { z } from "zod";
import { createDb } from "./db";
import * as schema from "./db/schema";

// Options shared with the schema generator (`vp run db:generate`), which can't see Worker bindings.
export const authOptions = {
  // The request's host must match; localhost:* covers dev (vp dev) and the e2e harness's random port.
  baseURL: { allowedHosts: ["pix-cota.luizfneves.com", "localhost:*"] },
  // "Entrar como demonstração": every click creates a fresh fictional user, so judges never share state.
  plugins: [anonymous({ generateName: () => "Cliente de demonstração" })],
} satisfies BetterAuthOptions;

const authEnv = z.object({ BETTER_AUTH_SECRET: z.string().min(32) });

export function createAuth(env: Env) {
  const { BETTER_AUTH_SECRET } = authEnv.parse(env);
  return betterAuth({
    ...authOptions,
    secret: BETTER_AUTH_SECRET,
    database: drizzleAdapter(createDb(env.DB), { provider: "sqlite", schema }),
  });
}

export type SessionUser = ReturnType<typeof createAuth>["$Infer"]["Session"]["user"];
