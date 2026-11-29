# pix-cota: plan to the 4 Dec deadline

_Drafted Sun 29/11. Rules are cited by edital item; [docs/hacklab.md](hacklab.md) summarises them. Unverified points are marked._

**Contributing:** to claim an item, open a draft PR titled with its number (e.g. "2: Pix charges…") so others see it's taken. Ship it with the `shipping` skill. When a decision changes the plan, update this file in the same PR.

## 1. What winning requires

**Disqualifiers (9.2-A), all mandatory:**

- A public repo.
- A demo that opens from a link, with no install, no account and no personal data. D-8 requires ready test access, and passkey cannot be the only way in.
- A public video of at most 3 minutes.
- Links that open in an incognito window.
- No offensive language.
- Every project-page field filled in, licenses of third-party components included, and the "Projeto enviado" badge.

**Ranking floor (Anexo III):** a Validação or Relevância average below 12 means the project is not ranked. Ties break on Impacto, then Criatividade, then Validação. _Unverified: what "Validação" means. I read it as evidence that the product works (tests, timed video). Ask at Monday's mentoring._

**Relevância means the D-8 Medium tier in full:**

- Passkey login, no recovery phrase.
- Background wallet.
- Simulated Pix with an idempotent webhook.
- Testnet mint.
- A Portuguese message before every signature.
- A receipt.
- A video timing the journey at 60 s or less.
- Failure tests for an unconfirmed payment, a network outage and a repeated webhook.
- A screen separating what is invisible from what the user decides.

**Hard-tier items worth taking, because they are cheap on top of the existing code:**

- Passkey smart account with sponsored gas (done).
- A redemption signed after a Portuguese message.
- A verifier that releases simulated custody payment only after validating the contract's event, with idempotency and an audit trail.

**Deliberately not built:**

- Guardians and the daily limit: Kernel recovery is a new validator.
- Atomic settlement: it needs a payment token and a swap.
- E-mail login: the rule says e-mail _or_ passkey.
- Multiple funds, KYC, admin.

## 2. Where the code stands (verified)

- `vp run verify` is green with 11 Worker tests, and `vp run e2e` passes 4 browser tests.
- Production answers 200, and the JSON 404 works.
- Login works three ways: anonymous demo, passkey sign-in, and passkey sign-up (rpID `luizfneves.com`, user verification required).
- Each user gets a Kernel 0.3.1 wallet (EntryPoint 0.7, Base Sepolia), stored in D1. A demo wallet is owned by a server key under AES-GCM. A passkey wallet is owned by the passkey.
- Gas is sponsored by Pimlico through the `/api/bundler` proxy.
- A sponsored empty userOp works for both owner types. _I did not re-send one on-chain today._
- `orders` holds only an amount. Pix, the contract, minting, the receipt and redemption do not exist yet.
- **Scaffolding to delete inside the items that replace it:**
  - Item 3 turns `POST /api/wallet/test-transaction` into the issuer mint.
  - Item 4 replaces the "Criar pedido" button and the test card.
- **Licenses**, from `vp pm licenses list -- --prod --json`:
  - `lightningcss` is MPL-2.0, which is weak copyleft. It shows up as production only because `tailwindcss`, `@tailwindcss/vite` and `shadcn` sit in `dependencies`, although they are build tools.
  - `@img/sharp-libvips` (LGPL-3.0) is installed only through wrangler and miniflare.
  - Hardhat's tree is all MIT/ISC (checked in a scratch install). The `solc` compiler it downloads is GPL-3.0, but it is a tool, not a dependency.

## 3. Architecture for what's missing

**`FundShare`, an ERC-20 on OpenZeppelin Contracts 5 (MIT), built with Hardhat 3.23 (MIT).**

- _Verified in a scratch dir: `vp add -D hardhat` and `vp exec hardhat build` compile._ Hardhat stays on `vp`, unlike Foundry's curl-installed second toolchain.
- `mint(to, amount, orderId)` is issuer-only and reverts on a repeated `orderId`. "Never mints twice" then holds on-chain, beneath every retry.
- `redeem(shares)` requires an eligible holder (one that was ever minted to), burns the shares and emits `Redeemed(holder, shares, navCents)`.
- `navCents` is set by the issuer: a fictional R$ 10,00.

**Issuer: a Kernel account owned by `ISSUER_KEY`.** It sends sponsored userOps, reusing the demo-wallet code path, so no ETH is needed beyond the one-time deploy. Rejected: a funded EOA, which adds a second gas path.

**Simulated Pix, in the same Worker:**

- `POST /api/pix/charges` creates the order.
- `POST /api/psp/pay` signs an HMAC webhook (`PIX_WEBHOOK_SECRET`) and delivers it in-process with `app.request`, so the real check always runs.
- The webhook makes a unique insert on the end-to-end ID and sets the order to `paid` in one `db.batch`, then starts the mint.
- Rejected: a separate PSP Worker, and a third-party sandbox.

**Mint: Cloudflare Workflows, instance id = order id.** Step 1 sends the userOp and returns its hash. Step 2 waits for the receipt and stores the transaction hash. Workflows' built-in step retries cover "network unavailable".

The simplest alternative is `waitUntil`. It would need a hand-built lease (a conditional `paid → minting` update), retry, and recovery when a Worker dies mid-mint. That is more of our code, not less. The vendor gives this as durable steps with retries, and a duplicate instance id is refused, which adds a second idempotency layer. Rejected: Queues, which add a consumer and a dead-letter queue for no gain.

Verified:

- The installed `@cloudflare/vitest-plugin` exports `introspectWorkflow` for tests.
- `wrangler workflows list` answers on this account.

_Unverified: Free-plan limits. The step-start latency fits the 60 s budget, but that is measured in item 3._

**User interface, one route `/carteira`:** amount → Pix screen → status (polled) → receipt. The receipt shows:

- Amount paid.
- Shares received.
- A BaseScan link.
- "Pix confirmado → cota em N s".

An "automático / sua decisão" label sits beside every step.

**Redemption and verifier:**

- A Portuguese confirmation ("Resgatar X cotas a R$ 10,00 = R$ Y, crédito na conta de custódia simulada; gás pago por nós").
- Then a passkey userOp in the browser, using the existing `wallet.ts`, or a server-signed one for a demo wallet.
- `POST /api/redemptions/:txHash` accepts only a `Redeemed` log from our contract, holder = caller's wallet and NAV = current, keyed on (txHash, logIndex).
- The payout and its audit row are written in one `db.batch`.

## 4. Every signature in the journey

| Moment          | Who signs                                                     | Portuguese message before it                                                 | Item |
| --------------- | ------------------------------------------------------------- | ---------------------------------------------------------------------------- | ---- |
| Demo login      | nobody (cookie)                                               | none needed                                                                  | —    |
| Passkey sign-up | WebAuthn registration                                         | "Sua passkey protege sua conta e sua carteira; nenhuma frase de recuperação" | 7    |
| Passkey login   | WebAuthn assertion                                            | "A passkey só confirma que é você; nada é pago ou movido"                    | 7    |
| Wallet creation | nobody (counterfactual address; deployed by the first userOp) | none needed                                                                  | —    |
| Pix payment     | the user's decision (simulated)                               | amount, shares, NAV, fund                                                    | 4    |
| Webhook         | server HMAC                                                   | invisible; shown on the transparency labels                                  | 2    |
| Mint            | issuer key (server)                                           | invisible; shown on the receipt                                              | 3    |
| Redemption      | passkey or demo key                                           | the confirmation above                                                       | 5    |

## 5. Work items (one PR each)

| #   | Item                                                                                                                            | Needs                                               | Produces for others                  | Done when                                                                                                    | Day                  |
| --- | ------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------ | -------------------- |
| 1a  | Contract and Solidity tests; ABI and `orderId` encoding in `src/shared/fund.ts`                                                 | none                                                | ABI (unblocks 3, 5 and 6 with mocks) | double mint and ineligible redeem revert in tests                                                            | Sun                  |
| 1b  | Deploy to Base Sepolia with the issuer as minter; address in `src/shared/fund.ts`; source verified                              | 1a; owner: `ISSUER_KEY`, a deployer with faucet ETH | contract address                     | contract readable on BaseScan                                                                                | Mon                  |
| 2   | Pix charges, simulated PSP, webhook; `orders.status` enum                                                                       | none                                                | `/api/pix/*`, status type            | Worker tests: sequential and 5 concurrent repeats give one paid order; bad HMAC gets 401; unpaid never mints | Sun–Mon              |
| 3   | Mint workflow on the issuer account; delete test-transaction                                                                    | 1a, 2; owner: secrets                               | `minted` status, transaction hash    | Worker test: bundler down then up gives exactly one mint; live mint under 60 s                               | Mon–Tue              |
| 4   | Journey UI, receipt and timer; delete the scaffold card and button                                                              | 2 (mint stubbed until 3)                            | —                                    | e2e: demo login → pay → receipt with shares and link                                                         | Tue                  |
| 5   | Redemption with confirmation, for both owner types                                                                              | 1a, 4                                               | `Redeemed` transaction               | e2e shows the confirmation; one live redemption                                                              | Wed                  |
| 6   | Verifier, payout and audit                                                                                                      | 1a (event only)                                     | —                                    | Worker tests: foreign contract, wrong holder, stale NAV and replay are rejected; one payout                  | Wed, parallel with 5 |
| 7   | Login messages, failure-state UI, transparency labels; move build tools to devDependencies; Portuguese README with license list | 4                                                   | page text                            | incognito run of the live link passes; README covers every page field                                        | Thu                  |
| 8   | Video (≤ 3 min, journey ≤ 60 s on screen), project page                                                                         | 7                                                   | —                                    | badge shown                                                                                                  | Fri before 18h       |

**What can run in parallel:**

- From Sunday: 1a ∥ 2.
- Then 3 ∥ 4.
- Then 5 ∥ 6.

The license check is a one-off in item 7, not a `verify` gate. `vp pm licenses list` only lists, so a gate would need a bespoke parser, and the dependency set is nearly frozen.

**Mentoring:**

- Mon 10–12: architecture, what "Validação" means, licenses.
- Thu 19–21: pitch dry run.
- Fri 18–21: final link check.

Code freezes Thu 23h.

## 6. Risks and decisions for the owner

- **R1, licenses (9.4, 9.5, 13.5): not a blocker.** The edital bans copyleft _components employed in the Solution_ ("componente de terceiro nela empregado, incluindo bibliotecas, bases de dados, ativos gráficos…", 9.4; "vedado o emprego de componentes sob licença de reciprocidade obrigatória (copyleft)", 13.5), not the tools that build it. Every Solidity compiler is GPL-3.0, so a ban on build tools would rule out every D-8 entry; and solc's licence doesn't pass to the bytecode it outputs. Move the build tools to devDependencies so the shipped set is all permissive, and declare MPL lightningcss, LGPL libvips and GPL solc as unshipped build tooling. A mentor's confirmation on Monday is nice to have, not a gate on item 1a.
- **R2, scope.** My recommendation: Medium tier plus redemption and the verifier. If the mentors weight the Hard tier, add the daily limit as one cap in `redeem`.
- **R3, testnet or Pimlico outage during judging.** My recommendation: the workflow retry plus a visible "rede indisponível, tentando de novo" state, and the video recorded early.
- **R4, owner actions before 1b and 3:**
  - Generate `ISSUER_KEY` and add it with `PIX_WEBHOOK_SECRET` (`wrangler secret put`, `secrets.required`).
  - Fund a deployer from a Base Sepolia faucet.
- **R5, a mint step that fails after the bundler accepted the userOp.** The retry reverts on-chain with "already minted". My recommendation: treat that revert as success and read the hash from the `Transfer` log. Don't build a lease.
- **R6, IP (13.8).** A top-3 finish assigns the rights to Glina, and the repo may have to go private. The owner should accept this knowingly.
