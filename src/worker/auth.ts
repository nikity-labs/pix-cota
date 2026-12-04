import { passkey } from "@better-auth/passkey";
import { betterAuth, type BetterAuthOptions } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthMiddleware, isAPIError } from "better-auth/api";
import { anonymous } from "better-auth/plugins/anonymous";
import { Base64 } from "ox";
import { z } from "zod";
import {
  decodeWalletPasskey,
  loginPasskeyContext,
  rpId,
  walletPasskeyAlgorithm,
} from "../shared/passkey";
import { createDb } from "./db";
import * as schema from "./db/schema";

const registrationOptions = z.looseObject({
  pubKeyCredParams: z.array(z.object({ type: z.literal("public-key"), alg: z.number() })),
});

const storedPasskeyRow = z.object({ publicKey: z.string() });
const userStatus = z.object({ isAnonymous: z.boolean().nullish() });

// Options shared with the schema generator (`vp run db:generate`), which can't see Worker bindings.
function buildAuthOptions(env?: Env) {
  return {
    // The request's host must match; localhost:* covers dev (vp dev) and the e2e harness's random port.
    baseURL: { allowedHosts: ["pix-cota.luizfneves.com", "localhost:*"] },
    hooks: {
      // The passkey plugin has no algorithm option. Only offer what the wallet validator accepts
      // for wallet enrollment; secondary login-only passkeys can negotiate any supported algorithm.
      after: createAuthMiddleware(async (ctx) => {
        if (
          ctx.path !== "/passkey/generate-register-options" ||
          isAPIError(ctx.context.returned) ||
          ctx.query?.["context"] === loginPasskeyContext
        )
          return undefined;
        const options = registrationOptions.parse(ctx.context.returned);
        const pubKeyCredParams = options.pubKeyCredParams.filter(
          ({ alg }) => alg === walletPasskeyAlgorithm,
        );
        if (pubKeyCredParams.length === 0) throw new APIError("INTERNAL_SERVER_ERROR");
        return ctx.json({ ...options, pubKeyCredParams });
      }),
    },
    // "Entrar como demonstração": every click creates a fresh fictional user, so judges never share state.
    // A passkey is added to that fresh session; the same key then signs in and owns the wallet.
    plugins: [
      anonymous({ generateName: () => "Cliente de demonstração" }),
      // Never change rpID: it would orphan every enrolled passkey and the wallet it owns.
      // residentKey "required" so "Entrar com passkey" works without typing a username.
      passkey({
        rpID: rpId,
        rpName: "Pix Cota",
        authenticatorSelection: { residentKey: "required", userVerification: "required" },
        // A passkey makes it a real account. That also keeps the anonymous plugin from deleting it
        // (its delete endpoint and link cleanup only touch anonymous users), which matters because the
        // passkey row is the only copy of the wallet owner's key.
        registration: {
          afterVerification: async ({ ctx, user, verification, context }) => {
            if (context === loginPasskeyContext) {
              const currentUser = await ctx.context.internalAdapter.findUserById(user.id);
              const existingPasskeys = await ctx.context.adapter.findMany({
                model: "passkey",
                where: [{ field: "userId", value: user.id }],
              });
              const hasWalletPasskey = (
                await Promise.allSettled(
                  existingPasskeys.map((entry) =>
                    decodeWalletPasskey(Base64.toBytes(storedPasskeyRow.parse(entry).publicKey)),
                  ),
                )
              ).some((result) => result.status === "fulfilled");
              if (
                !currentUser ||
                userStatus.parse(currentUser).isAnonymous !== false ||
                !hasWalletPasskey
              ) {
                throw new APIError("BAD_REQUEST", {
                  message: "Cadastre primeiro a passkey principal da carteira.",
                });
              }
              if (env) await (await import("./wallet")).pinWalletPasskey(env, user.id);
              return;
            }
            // Validate the authenticator's verified COSE key before persisting or promoting the user.
            try {
              const key = verification.registrationInfo?.credential.publicKey;
              if (!key) throw new Error("Missing verified public key");
              await decodeWalletPasskey(key);
            } catch {
              throw new APIError("BAD_REQUEST", {
                message: "A credencial deste aparelho não é compatível com a carteira.",
              });
            }
            await ctx.context.internalAdapter.updateUser(user.id, {
              isAnonymous: false,
              name: "Cliente",
            });
          },
        },
      }),
    ],
  } satisfies BetterAuthOptions;
}

export const authOptions = buildAuthOptions();

const authEnv = z.object({ BETTER_AUTH_SECRET: z.string().min(32) });

export function createAuth(env: Env) {
  const { BETTER_AUTH_SECRET } = authEnv.parse(env);
  return betterAuth({
    ...buildAuthOptions(env),
    secret: BETTER_AUTH_SECRET,
    database: drizzleAdapter(createDb(env.DB), { provider: "sqlite", schema }),
  });
}

export type SessionUser = ReturnType<typeof createAuth>["$Infer"]["Session"]["user"];
