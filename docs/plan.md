# pix-cota: the product we are building

The best version of this entry we can imagine, described as it will be when finished. It is not a schedule. [hacklab.md](hacklab.md) holds the rules and the D-8 text verbatim; where this file disagrees with them, they win. Anything not described here is out. To change this file, change it on `main`, in the same commit as the code.

## The person

D-8's typical client "tem 55 anos, usa iPhone e nunca vai instalar MetaMask nem guardar 12 palavras num papel". In the challenge's own words, "cada termo técnico que aparece na tela é um ponto de abandono".

So the investor never sees a seed phrase, gas, the word blockchain, a wallet address or any other technical term. The app reads like an ordinary banking app on an iPhone in Safari: large, plain Portuguese and one decision per screen. Technical detail appears only in the judges' panel.

## How it scores (Anexo III)

| Criterion                                                                   | How the product earns it                                                                                                                                                                 |
| --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Relevância** (complete, usable; at least 12 or the project is not ranked) | It does every D-8 deliverable, the hard tier included: guardians, the daily limit, the custody bridge and atomic settlement. It is usable by the person described above.                 |
| **Validação** (delivers, works in the real world; at least 12)              | Every claim can be checked on-chain from the judges' panel. Tests cover every failure case. Eligibility comes from the Pix payer, as it would at a real bank. The journey is timed live. |
| **Impacto**                                                                 | Brazil's familiar Pix rails let ordinary savers own a tokenised fund, with no crypto knowledge and no custodian holding their shares.                                                    |
| **Criatividade**                                                            | The Pix payer's CPF becomes the on-chain eligibility proof. Shares and cash settle atomically. Recovery runs through a person you trust.                                                 |
| **Apresentação**                                                            | The video and the project page tell one story: the 55-year-old's problem, the journey under 60 s, and why it matters.                                                                    |

## The journey

1. **Sign in.** "Entrar como demonstração" signs in with one tap and asks for no data. The passkey route is "Criar conta com passkey" or "Entrar com passkey". A plain line before each passkey prompt says what it does and doesn't authorise. There is no recovery phrase and no wallet setup screen.
2. **Choose.** One fund, "Fundo Exemplo (fictício)", with a share price of R$ 10,00. Before paying, the screen shows the amount, how many shares it buys and the price.
3. **Pay.** A simulated Pix charge appears, with a QR code and a copia-e-cola code. A "Pagar (simulado)" button plays the bank, paying from a fictional CPF.
4. **Receipt.** It shows the amount paid, the shares received, a "Conferir" link to the public record, and "Pix confirmado → cota em N s".
5. **My investment.** The balance is read from the shares themselves, not from our database.
6. **Redeem.** First, a plain authorisation of exactly what gets signed: the number of shares, the price, the total, the account the money goes to, and that it costs nothing. Then the passkey signs. For a demo account, the server signs after the same confirmation. The reais arrive by Pix, and a receipt closes it.
7. **Protect access.** "Adicionar uma pessoa de confiança" lets the investor name a guardian. If they lose their phone, they sign in on a new one, the guardian approves, and access returns, shares included. Everyday device changes are already covered, because passkeys sync through iCloud and Google.

Each step is labelled either _automático_ (the technology works out of sight) or _sua decisão_ (a conscious decision by the user).

## What a judge can check without trusting us

Each order and redemption has a "Para avaliadores" panel. It shows:

- the webhook log;
- every transaction, the contracts and the wallet address, with explorer links;
- the verifier's audit trail;
- a "Reenviar webhook" button that resends the payment confirmation, so the judge sees it ignored and no second mint.

## How it works

- **One Cloudflare Worker** serves the Hono API and the React app, with D1 as the database.
- **Wallets** are Kernel smart accounts with gas sponsored by Pimlico. A demo account's wallet is signed by a key the server keeps encrypted. A passkey account's wallet is owned by its passkey.
- **Guardians:** a passkey wallet can install ZeroDev's recovery module through enable mode, signed by its passkey. The guardian is another account's passkey, and it can replace the owner's passkey.
- **Contracts** are built on OpenZeppelin and compiled and tested with Hardhat:
  - **`BRLT`**, a fictional tokenised real. It stands for the reais held in the simulated custody account.
  - **`FundShare`**, the fund's ERC-20.
    - `subscribe(holder, cpfHash, amount, paymentId)` is issuer-only. In one transaction it mints the shares to the holder and the matching `BRLT` to the fund's reserve, and marks the holder eligible.
    - A repeated `paymentId` reverts. "The same payment never mints twice" is therefore guaranteed on-chain.
    - `redeem(shares)` swaps the holder's shares for `BRLT` from the reserve into the custody account, in one transaction or not at all. It emits `Redeemed(holder, shares, price)`.
    - A daily movement limit per holder covers transfers and redemptions.
    - The issuer sets the share price.
    - **Invariant:** the reserve always equals the shares in circulation times the share price.
- **The issuer** is a server-held Kernel account with sponsored gas. It is the only account that can subscribe.
- **Simulated Pix** runs inside the same Worker:
  - a charge;
  - a simulated bank that signs its webhook with HMAC and sends the payer's fictional CPF;
  - the payment recorded once, keyed by its end-to-end ID.
- **The subscription** runs as a Cloudflare Workflow, retried until it lands. A transaction that reverts as "already minted" counts as done.
- **The verifier** pays out by Pix from the simulated custody account only after it deterministically validates the `Redeemed` event:
  - it comes from our contract;
  - the right holder signed it;
  - the holder is eligible;
  - the share price is the current one.

  It works through events in a fixed order and pays once per event, writing an audit row.

## Robust means

- **Tests cover every failure case.** That includes those the rules name: an unconfirmed payment, the network down, a repeated webhook. It also includes concurrent webhooks, a double mint, a redemption by the wrong or an ineligible holder, a replayed redemption, a stale share price, a movement over the daily limit, and a guardian recovery.
- **Contract tests check concurrency and the reserve invariant** under random sequences of subscriptions and redemptions.
- **A browser test runs the whole journey** on the production build.
- **Every failure has a clear Portuguese state**, such as "sem conexão, tentando de novo".

## Deliberately not in the product

Each was weighed against the criteria above and adds nothing they reward:

- **More than one fund.** It proves nothing the first doesn't, and a choice screen slows the 60 s journey.
- **E-mail login.** D-8 accepts "e-mail ou biometria", and the passkey is the biometrics option. E-mail would add a code step.
- **A KYC flow.** The Pix payer already identifies the investor.
- **Admin screens.** The judges' panel covers auditing.
- **Mainnet.** D-8 asks for a testnet.

## The submission

- **Video:** a pitch of 3 minutes or less, showing the journey with a timer.
- **README:** in Portuguese, covering every field of the project page. That includes how to test, the fictional data, the limitations, the AI-use declaration, and every third-party component with its licence.
- **Licences:** everything shipped is permissive. Build tools sit in `devDependencies` and are declared as unshipped tooling. The edital bans copyleft components employed in the solution (9.4, 13.5), not the tools that build it.
