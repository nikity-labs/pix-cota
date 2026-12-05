# pix-cota: the product we are building

The best version of this entry we can imagine, described as it will be when finished, followed by the order to build it in. There are no dates. [hacklab.md](hacklab.md) holds the rules and the D-8 text verbatim; where this file disagrees with them, they win. Anything not described here is out. To change this file, change it on `main`, in the same commit as the code.

## The person

D-8's typical client "tem 55 anos, usa iPhone e nunca vai instalar MetaMask nem guardar 12 palavras num papel". In the challenge's own words, "cada termo técnico que aparece na tela é um ponto de abandono".

So the investor never sees a seed phrase, gas, the word blockchain, a wallet address or any other technical term. The app reads like an ordinary banking app on an iPhone in Safari: system fonts, large plain Portuguese, one decision per screen. The receipt and judges' panel provide an optional link to verify the transaction.

## How it scores (Anexo III)

| Criterion                                                                             | How the product earns it                                                                                                                                                                                                  |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Relevância** (complete, usable; below 12 the project is not ranked)                 | Every D-8 deliverable at every tier, usable by the person above.                                                                                                                                                          |
| **Validação** (delivers, works in the real world; below 12 the project is not ranked) | Judges can verify transactions and trigger failure cases from their panel. Eligibility comes from the Pix payer. The video measures the full purchase journey.                                                            |
| **Impacto**                                                                           | Pix rails let ordinary savers own a tokenised fund, with no crypto knowledge and no one else holding their shares. The pitch and the project page give the numbers: Pix users and fund investors in Brazil, with sources. |
| **Criatividade**                                                                      | A verified Pix payer becomes an eligible holder. Shares and cash settle atomically. Access recovery runs through a person you trust.                                                                                      |
| **Apresentação**                                                                      | The video and the project page tell one story: the 55-year-old's problem, the timed journey, and why it matters.                                                                                                          |

## The journey

1. **Sign in.** "Entrar como demonstração" signs in with one tap and asks for no data. A note above "Entrar com biometria" and "Criar acesso com biometria" explains what the device prompt authorises and that purchases and redemptions require separate confirmation.
2. **Invest.** Each mandate has one offshore investment structure. From "Meus investimentos", the client picks an amount with "Investir". Before paying, the screen shows the amount, the number of shares and the current share price for the fictional structure.
3. **Pay.** A simulated Pix charge that looks like a real one: a QR code and a copia-e-cola code. Their payload is clearly fictional, so no real bank app can pay it. A "Pagar (simulado)" button plays the bank, paying from a fictional user's CPF.
4. **Issuance and receipt.** After the Pix is confirmed, show "Pix confirmado" and explain that the shares are being issued. When issuance is confirmed, show "Aplicação concluída" with the amount paid and the shares received. "Conferir" opens the public receipt, which has its own URL and a "Conferir no BaseScan" link.
5. **My investment.** "Meus investimentos" shows the client's position directly, with the share balance read from the network and its value. "Investir" starts a purchase and "Resgatar" opens the form when there are shares available for redemption. The history below the position provides access to receipts and pending operations.
6. **Redeem.** First, a plain authorisation of exactly what gets signed: the number of shares, the price, the total, the account the money goes to, and that it costs nothing. Then the passkey signs. For a demo account, the server signs after the same confirmation. The reais arrive by Pix, and a receipt shows the amount, the shares redeemed and the payout status.
7. **Protect access.** "Adicionar uma pessoa de confiança" names a guardian.
   - **Lost phone:** on a new phone, "Recuperar acesso" creates a new passkey and a recovery link to send to the guardian. The guardian opens it in their own account and approves. The wallet then belongs to the new passkey and account, shares included.
   - **Everyday device changes** need none of this, because passkeys sync through iCloud and Google.
   - **Where it's shown:** in the video, on two phones. A judge can try it with two browser profiles.

Once the purchase journey is ready, time it from the start of sign-in until the receipt appears after confirmation on Base Sepolia. Show the measured journey in the pitch video and label the main steps _automático_ or _sua decisão_.

## What a judge can inspect

Each order and redemption has a "Para avaliadores" panel. It shows:

- the webhook log and the verifier's audit trail;
- the server-side ML-DSA-65 signature result and public-key fingerprint for completed receipts and redemption audits; the public receipt also checks its signed fields locally, and marks the signer as trusted only when its fingerprint is pinned in the app;
- every transaction, the contracts and the wallet address, with explorer links;
- three buttons that trigger the named failure cases live, each with its Portuguese outcome:
  - **"Reenviar webhook"** resends the payment confirmation: it is ignored and nothing is minted twice;
  - **"Simular pagamento não confirmado"**: nothing is minted;
  - **"Simular rede fora do ar"**: the subscription retries, then lands.

## How it works

- **One Cloudflare Worker** serves the Hono API and the React app, with D1 as the database.
- **Wallets** are Kernel smart accounts with gas sponsored by Pimlico. A demo account's wallet is signed by a key the server keeps encrypted. A passkey account's wallet is owned by its passkey.
- **Guardians** follow ZeroDev's documented recovery for Kernel. The passkey installs the recovery module through enable mode, and the guardian's signer is held by the guardian's own account. (Verify the documented guardian types for Kernel 0.3.1 before building.) When recovery completes, the D1 wallet row moves to the new account.
- **Contracts** are built on OpenZeppelin and compiled and tested with Hardhat:
  - **`FundShare`** (`contracts/FundShare.sol`) is the fund's share token (`decimals = 4`, fixed `sharePriceCents = 10_000` in the deployed testnet version):
    - **Subscribing.** `subscribe(holder, units, paymentId)` is issuer-only. It mints the shares to the holder and records `subscriptionBlocks[paymentId]`.
    - **No double mint.** A repeated `paymentId` reverts (`PaymentAlreadyUsed`), so "the same payment never mints twice" holds on-chain.
    - **No transfers.** Shares cannot be transferred (`TransfersDisabled`): they leave only by redemption, so shares never move to an unverified address.
    - **Redeeming.** `redeem(units, requestId)` is holder-only (`msg.sender`), prevents replay per `(holder, requestId)`, burns the shares, and emits `Redeemed(requestId, holder, units, sharePriceCents)`.
    - **Privacy:** no CPF, name or hash goes on-chain; only amounts, contract events and smart account addresses appear on Base Sepolia.
  - **Planned contract extensions (tracked in issues #17, #18 and #20, outside the deployed contract):** `BRLT` on-chain atomic settlement with reserve invariant tests (#18), admin-published dynamic share price (#17), and ZeroDev guardian access recovery (#20). Until deployed on a new contract, holder eligibility and payout release are enforced deterministically off-chain by the verifier workflow below, and declared in `README.md` under limitations.
- **The issuer** is a server-held Kernel account with sponsored gas, and the only account that can subscribe.
- **Simulated Pix** is served by the same Worker with HMAC-SHA256 webhook verification:
  - a charge keyed by order ID;
  - a simulated bank that signs its webhook with HMAC and binds the payer account;
  - atomic idempotent recording (`WHERE pix_paid_at IS NULL`).
- **The subscription** runs as a Cloudflare Workflow (`SubscribeOrder`), retried until it lands with 2-block confirmation and event verification. A repeated payment recovers from `subscriptionBlocks(paymentId)` without double-minting.
- **Post-quantum evidence is hybrid, not a fictional PQC passkey.** WebAuthn P-256 and the `luizfneves.com` rpID remain unchanged for real Safari/iPhone compatibility. After the on-chain checks and, for redemptions, the custody payout succeed, the Worker seals the canonical receipt or audit with ML-DSA-65 (FIPS 204). Each proof carries its public key so its mathematical signature remains verifiable after signer rotation. Authenticating the issuer also requires pinning the fingerprint in the app and retaining previous fingerprints; without a match, the receipt reports a valid signature with an unauthenticated origin.
- **The verifier** (`RedeemShares` Workflow) pays out by simulated Pix from the simulated custody account only after it deterministically validates the `Redeemed` event with 2-block confirmation:
  - it comes from our contract and matches `requestId`, `holder` and `units`;
  - the holder has an eligible confirmed Pix subscription recorded before the redemption block;
  - the price matches the contract's `sharePriceCents()` at the event's block and the exact cent total.

  It pays once per redemption (`custody_payouts` primary key) and writes an audit trail (`redemption_audit_logs`). Note that in the deployed contract, `redeem()` burns shares before the off-chain verifier checks eligibility; if verification fails, the custody payout is blocked and audited.

- **The daily movement limit** is R$ 5.000,00 of redemptions per client per day (Brasília time), enforced by the Worker, not the contract. The redemption form offers at most what is left today; preparing and authorising both refuse anything above it with the reason in Portuguese, and authorisation signs only through a conditional update, so concurrent requests can't both pass.
- **The demo stays up until results.** A daily Cron Trigger (`0 9 * * *` UTC) runs a real R$ 0,01 health-check subscription end to end, exercising D1, HMAC webhook, Pimlico sponsorship, Base Sepolia RPC and the issuer, logging any failure to Workers Observability.

## Robust means

- **Tests cover every failure case.** That includes those the rules name (an unconfirmed payment, the network down, a repeated webhook). It also includes:
  - concurrent webhooks;
  - a double mint;
  - a redemption by the wrong or an ineligible holder;
  - a replayed redemption;
  - a price that doesn't match the event's block;
  - a redemption over the daily limit;
  - a guardian recovery.
  - a valid ML-DSA-65 proof, payload/signature tampering, bad key material and signer rotation.
- **Contract tests check concurrency and the reserve invariant** under random sequences of subscriptions, redemptions and price changes.
- **A browser test runs the whole journey** on the production build.
- **Every failure has a clear Portuguese state**, such as "sem conexão, tentando de novo".

## Deliberately not in the product

Each was weighed against the criteria above and adds nothing they reward:

- **Fund catalogue.** The mandate defines the investment structure and the client chooses the amount.
- **E-mail login.** D-8 accepts "e-mail ou biometria", and the passkey is the biometrics option. E-mail would add a code step.
- **A KYC flow.** The Pix payer already identifies the investor.
- **Transfers between investors.** D-8 covers investment and redemption. A secondary market is a different challenge (D-9).
- **Admin screens, mainnet.**

## The submission

The mandatory checklist (9.2-A); missing any item disqualifies:

- **Repository:** public.
- **Demo:** opens from its link with nothing to install, no account to create and no personal data to enter, through "Entrar como demonstração".
- **Video:** at most 3 minutes, public or unlisted but never private. It tells the story of challenge, solution and why it matters, around the timed journey.
- **Links:** every one opens in an incognito window, from submission until results.
- **Language:** no profanity or offensive language anywhere.
- **Project page:** every field of the platform page filled in, with the "Projeto enviado" badge showing. The Portuguese README mirrors it:
  - how to test;
  - the fictional data;
  - the limitations;
  - the AI-use declaration;
  - every third-party component with its licence.
- **Licences:** every component employed in the solution is permissive and declared. That includes libraries, graphic assets and AI-generated content (9.4). Copyleft components are banned (9.5, 13.5). Build tools sit in `devDependencies` and are declared as unshipped tooling; the ban covers components of the solution, not the tools that build it.

## Priority

Work top-down. Nothing lower starts while something above it is broken.

**Must work to be ranked** (the Validação/Relevância floor and the disqualifiers):

1. The checklist above, plus the persona rule on every investor screen. That includes removing the wallet address from today's screen.
2. The purchase journey: choose → simulated Pix → idempotent webhook → `subscribe` on Base Sepolia → receipt.
3. The three named failure cases, tested, each with its Portuguese state.
4. The README and project page, with licences and AI use.
5. The timed pitch video, with _automático_ and _sua decisão_ labels.

**Then by score gained per effort:**

6. The judges' panel with its failure buttons.
7. Redemption: plain authorisation, passkey signature, and a receipt.
8. The verifier, the custody account and the audit trail.
9. `BRLT` atomic settlement, with concurrency and invariant tests.
10. The daily movement limit.
11. The daily Cron Trigger health check.
12. Guardian recovery.
