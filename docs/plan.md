# pix-cota: the product we are building

The best version of this entry we can imagine, described as it will be when finished, followed by the order to build it in. There are no dates. [hacklab.md](hacklab.md) holds the rules and the D-8 text verbatim; where this file disagrees with them, they win. Anything not described here is out. To change this file, change it on `main`, in the same commit as the code.

## The person

D-8's typical client "tem 55 anos, usa iPhone e nunca vai instalar MetaMask nem guardar 12 palavras num papel". In the challenge's own words, "cada termo técnico que aparece na tela é um ponto de abandono".

So the investor never sees a seed phrase, gas, the word blockchain, a wallet address or any other technical term. The app reads like an ordinary banking app on an iPhone in Safari: system fonts, large plain Portuguese, one decision per screen. The receipt and judges' panel provide an optional link to verify the transaction.

## How it scores (Anexo III)

| Criterion                                                                             | How the product earns it                                                                                                                                                                                                  |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Relevância** (complete, usable; below 12 the project is not ranked)                 | Every D-8 deliverable at every tier, usable by the person above.                                                                                                                                                          |
| **Validação** (delivers, works in the real world; below 12 the project is not ranked) | Every claim can be checked on-chain from the judges' panel. Judges can trigger the failure cases themselves. Eligibility comes from the Pix payer, as at a real bank. The journey is timed in the app.                    |
| **Impacto**                                                                           | Pix rails let ordinary savers own a tokenised fund, with no crypto knowledge and no one else holding their shares. The pitch and the project page give the numbers: Pix users and fund investors in Brazil, with sources. |
| **Criatividade**                                                                      | A verified Pix payer becomes an eligible holder. Shares and cash settle atomically. Access recovery runs through a person you trust.                                                                                      |
| **Apresentação**                                                                      | The video and the project page tell one story: the 55-year-old's problem, the timed journey, and why it matters.                                                                                                          |

## The journey

1. **Sign in.** "Entrar como demonstração" signs in with one tap and asks for no data. The passkey route is "Criar conta com passkey" or "Entrar com passkey". A plain line before each passkey prompt says what it does and doesn't authorise. There is no recovery phrase and no wallet setup screen.
2. **Choose.** One fund, "Fundo Exemplo (fictício)", with its current share price. Before paying, the screen shows the amount, how many shares it buys and the price.
3. **Pay.** A simulated Pix charge that looks like a real one: a QR code and a copia-e-cola code. Their payload is clearly fictional, so no real bank app can pay it. A "Pagar (simulado)" button plays the bank, paying from a fictional user's CPF.
4. **Issuance and receipt.** After the Pix is confirmed, show "Pix confirmado" and explain that the shares are being issued. When issuance is confirmed, show "Aplicação concluída" with the receipt immediately below it. It shows the amount paid, the shares received and "Conferir no BaseScan". A separate public receipt remains available by URL for third-party verification. Its optional "Tempos da demonstração" section provides the duration of each step and the total from sign-in for judging and the video.
5. **My investment.** The balance and its value, read from the shares themselves, not from our database.
6. **Redeem.** First, a plain authorisation of exactly what gets signed: the number of shares, the price, the total, the account the money goes to, and that it costs nothing. Then the passkey signs. For a demo account, the server signs after the same confirmation. The reais arrive by Pix, and a receipt closes it. The timings are available to judges.
7. **Protect access.** "Adicionar uma pessoa de confiança" names a guardian.
   - **Lost phone:** on a new phone, "Recuperar acesso" creates a new passkey and a recovery link to send to the guardian. The guardian opens it in their own account and approves. The wallet then belongs to the new passkey and account, shares included.
   - **Everyday device changes** need none of this, because passkeys sync through iCloud and Google.
   - **Where it's shown:** in the video, on two phones. A judge can try it with two browser profiles.

The judges' panel and the presentation show which steps are _automático_ (the technology works out of sight) or _sua decisão_ (a conscious decision by the user), with their times.

## What a judge can check without trusting us

Each order and redemption has a "Para avaliadores" panel. It shows:

- a link to the timing details for the operation;
- the webhook log and the verifier's audit trail;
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
  - **`BRLT`** is a fictional tokenised real. It stands for the reais held in the simulated custody account.
  - **`FundShare`** is the fund's share token.
    - **Subscribing.** `subscribe(holder, amount, paymentId)` is issuer-only. In one transaction it mints the shares to the holder, mints the matching `BRLT` into the fund's reserve, and marks the holder eligible.
    - **No double mint.** A repeated `paymentId` reverts, so "the same payment never mints twice" holds on-chain.
    - **No transfers.** Shares cannot be transferred: they leave only by redemption. That is how real open-ended fund shares work in Brazil: CVM Resolution 175, art. 16, bars assigning or transferring them outside narrow exceptions such as succession. It also means shares never reach an ineligible address. Guardian recovery changes the wallet's owner and moves no shares.
    - **Redeeming.** `redeem(shares)` reverts unless the holder is eligible and within the daily movement limit. In one transaction or not at all, it burns the shares, moves the matching `BRLT` from the reserve to the custody account, and emits `Redeemed(holder, shares, price)`.
    - **Price changes.** The issuer updates the share price, minting or burning `BRLT` in the reserve to match, which models the fund's return.
    - **Invariant:** the reserve always equals the shares in circulation times the share price.
    - **Privacy:** only an eligibility flag goes on-chain, never a CPF or its hash.
- **The issuer** is a server-held Kernel account with sponsored gas, and the only account that can subscribe.
- **Simulated Pix** is served by the same Worker and reached through a service binding to itself, so the webhook is a real HTTP request:
  - a charge;
  - a simulated bank that signs its webhook with HMAC and sends the payer's fictional CPF;
  - the payment recorded once, keyed by its end-to-end ID.
- **The subscription** runs as a Cloudflare Workflow, retried until it lands. A transaction that reverts as "already minted" counts as done.
- **The verifier** pays out by Pix from the simulated custody account only after it deterministically validates the `Redeemed` event:
  - it comes from our contract;
  - the right holder signed it;
  - the holder was eligible;
  - the price matches the contract's price at the event's block.

  It works through events in a fixed order and pays once per event, writing an audit row.

- **The demo stays up until results.** A daily Cron Trigger runs one real subscription end to end, which exercises sponsorship, the RPC and the issuer, and logs any failure. Sponsorship credits are checked against the expected judging traffic.

## Robust means

- **Tests cover every failure case.** That includes those the rules name (an unconfirmed payment, the network down, a repeated webhook). It also includes:
  - concurrent webhooks;
  - a double mint;
  - a redemption by the wrong or an ineligible holder;
  - a replayed redemption;
  - a price that doesn't match the event's block;
  - a redemption over the daily limit;
  - a guardian recovery.
- **Contract tests check concurrency and the reserve invariant** under random sequences of subscriptions, redemptions and price changes.
- **A browser test runs the whole journey** on the production build.
- **Every failure has a clear Portuguese state**, such as "sem conexão, tentando de novo".

## Deliberately not in the product

Each was weighed against the criteria above and adds nothing they reward:

- **More than one fund.** It proves nothing the first doesn't, and a choice screen slows the journey.
- **E-mail login.** D-8 accepts "e-mail ou biometria", and the passkey is the biometrics option. E-mail would add a code step.
- **A KYC flow.** The Pix payer already identifies the investor.
- **Transfers between investors.** D-8 doesn't ask for them, and the regulation above bars them for open-ended funds. A secondary market is a different challenge (D-9).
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
2. The purchase journey: choose → simulated Pix → idempotent webhook → `subscribe` on Base Sepolia → receipt, with timings available for judging.
3. The three named failure cases, tested, each with its Portuguese state.
4. The README and project page, with licences and AI use.
5. The timed pitch video.

**Then by score gained per effort:**

6. The _automático_ / _sua decisão_ labels alongside per-step times for judging.
7. The judges' panel with its failure buttons.
8. Redemption: plain authorisation, passkey signature, and a receipt.
9. The verifier, the custody account and the audit trail.
10. `BRLT` atomic settlement, with concurrency and invariant tests.
11. The daily movement limit.
12. The daily Cron Trigger health check.
13. Guardian recovery.
