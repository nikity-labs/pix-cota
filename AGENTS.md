# pix-cota

Hackathon entry for Hacklab Glina 2026, challenge D-8: Pix to tokenized share in under 60 seconds. The spec (rules, disqualifiers, deliverables): [docs/hacklab.md](docs/hacklab.md). Deadline: Fri 2026-12-04 23h59 Brasília. The product we're building, and what's out: [docs/plan.md](docs/plan.md).

## Extreme simplicity

The rule above all others, for the whole app and every feature, screen, file, dependency and line:

- Build only the top 1% that wins the challenge. Everything else is cut.
- Before adding anything, ask what can be deleted instead. Prefer removing code to adding it.
- Review every change, and the app as a whole, for what to cut. A smaller app that does the journey well beats a bigger one.
- No speculative abstraction, option, config or "for later". Add it when a real need shows up, not before.

## Commands

Type `vp`, never `npm`, `pnpm`, `npx` or `tsx`. `vp <name>` is a built-in; `vp run <name>` is a task in `vite.config.ts`. Docs: `node_modules/vite-plus/docs`.

- `vp install` after pulling. `vp dev` serves http://localhost:5173; seed its DB with `vp exec wrangler d1 migrations apply DB --local`.
- `vp run verify`: Worker types, format, lint, types, `tsc -b`, Worker tests. Pre-push runs it.
- `vp run e2e`: the browser journey on the production build.
- `vp run db:generate` after changing `src/worker/db/schema.ts` or the auth plugins. `vp exec wrangler types` after changing `wrangler.jsonc`.
- Ship with the `shipping` skill.

## Map

- `src/worker/`: Hono API under `/api` (`index.ts` exports `AppType`), `auth.ts`, `db/` (`auth-schema.ts` is generated).
- `src/react-app/`: file routes in `routes/` (`_authenticated/` needs a session), typed API client in `lib/api.ts`, session in `lib/session.ts`.
- `migrations/`: written by drizzle-kit, applied only by wrangler. `e2e/`: Playwright.

## Traps

- Never `staleTime: "static"`: query-core skips invalidation for it, so the cache serves stale data forever. Use `Infinity`.
- Route guards only hide screens. Every data route goes through `requireUser`.
- better-auth accepts only the hosts in `authOptions.baseURL.allowedHosts`. A new domain needs adding there; `127.0.0.1` doesn't match `localhost:*`.
- The passkey rpID is `luizfneves.com`. Changing it breaks every enrolled passkey and the wallets they own.
- D1 has no interactive transactions; use `db.batch` for atomic writes.
- The SPA's tsconfig includes the Worker types so `AppType` resolves. Worker-only globals type-check in the SPA but don't exist there.

## Deploy

Pushing to `main` deploys: Workers Builds runs `vp run deploy`. Add secrets with `vp exec wrangler secret put NAME` and list them under `secrets.required` in `wrangler.jsonc`. No secrets, real personal data, personal file paths, handoffs or local work logs in the repo; all data is fictional.
