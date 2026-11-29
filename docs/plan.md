# pix-cota: the product we are building

A judge opens one link on a phone. They pay a fictional R$ 100 by simulated Pix, and seconds later they hold 10 shares of a fictional fund in a wallet they never had to set up. They can redeem those shares with one clearly worded, signed decision. Every claim on screen can be checked on Base Sepolia.

The product is small on purpose. A few screens do the D-8 journey well and can be verified ([hacklab.md](hacklab.md)), which beats a long feature list. Anything not described here is out. To change this file, change it on `main`, in the same commit as the code.

## What the judges score

- **Every disqualifier is met** (9.2-A). The demo works from a link with nothing to install, no account to create and no personal data to enter. There is a one-tap demo login. The video is public. Every link opens in an incognito window, and every field of the project page is filled in.
- **Validação and Relevância average at least 12.** Below that, the project is not ranked. Relevância comes from meeting the whole D-8 medium tier. Validação comes from tests of every failure case, a journey timed on video at 60 s or less, and evidence the judges can check for themselves.
- **Impacto, Criatividade and Apresentação** come from a product a judge understands in a few seconds and can audit without trusting us.

## The journey

1. **Sign in.** "Entrar como demonstração" signs in with one tap and asks for no data. The passkey route is "Criar conta com passkey" or "Entrar com passkey". A Portuguese line before each passkey prompt says what it does and doesn't authorise. There is no recovery phrase and no wallet setup screen.
2. **Choose.** There is one fund, "Fundo Exemplo (fictício)", with a share price of R$ 10,00. Before any payment, the screen shows the amount, how many shares it buys and the price.
3. **Pay.** A simulated Pix charge appears, with a QR code and a copia-e-cola code. A "Pagar (simulado)" button plays the bank.
4. **Receipt.** It shows the amount paid, the shares received, a BaseScan link to the mint transaction, and "Pix confirmado → cota em N s".
5. **Wallet.** The balance is read from the chain, not from our database.
6. **Redeem.** First, a Portuguese authorisation that states exactly what gets signed: the number of shares, the price, the total, where the money goes, and that we pay the gas. Then the passkey signs. For a demo account, the server signs after the same confirmation. A verifier checks the contract's event before it credits the simulated custody account. A receipt closes it.

Each step is labelled either _automático_ (the technology works out of sight) or _sua decisão_ (a conscious decision by the user).

## What a judge can check without trusting us

Each order has a "Para avaliadores" panel. It shows:

- the payment's webhook log;
- every transaction and the contract, with explorer links;
- a "Reenviar webhook" button that resends the payment confirmation, so the judge sees it ignored and no second mint.

## How it works

- **One Cloudflare Worker** serves the Hono API and the React app, with D1 as the database.
- **Wallets** are Kernel smart accounts with gas sponsored by Pimlico. A demo account's wallet is signed by a key the server keeps encrypted. A passkey account's wallet is owned by its passkey.
- **`FundShare`**, an ERC-20 built on OpenZeppelin, compiled and tested with Hardhat:
  - `mint(to, amount, paymentId)`: only the issuer can mint, and a repeated `paymentId` reverts. "The same payment never mints twice" is therefore guaranteed on-chain.
  - `redeem` burns the shares and emits `Redeemed(holder, shares, price)`.
  - A daily movement limit per holder covers transfers and redemptions.
  - The issuer sets the share price.
- **The issuer** is a server-held Kernel account with sponsored gas. It is the contract's only minter.
- **Simulated Pix** runs inside the same Worker:
  - a charge;
  - a simulated bank that signs its webhook with HMAC;
  - the payment recorded once, keyed by its end-to-end ID.
- **The mint** runs as a Cloudflare Workflow, retried until it lands. A mint that reverts as "already minted" counts as done.
- **The verifier** accepts a redemption only when the `Redeemed` event comes from our contract, the holder is the caller and the price matches. It pays once per event and writes an audit row.

## Robust means

- **Tests cover every failure case.** That includes the ones the rules name: an unconfirmed payment, the network down, a repeated webhook. It also includes concurrent webhooks, a double mint, a redemption by the wrong holder, a replayed redemption and a movement over the daily limit.
- **A browser test runs the whole journey** on the production build.
- **Every failure has a clear Portuguese state**, such as "rede indisponível, tentando de novo".

## Deliberately not in the product

- **Guardian recovery.** It needs a new wallet module, and a demo can't show it. Passkeys already sync through Apple and Google, which is the recovery story we tell.
- **Atomic settlement, e-mail login, more than one fund, KYC, admin screens and mainnet.**

## The submission

- **Video:** a pitch of 3 minutes or less, showing the journey with a timer.
- **README:** in Portuguese, covering every field of the project page. That includes how to test, the fictional data, the AI-use declaration, and every third-party component with its licence.
- **Licences:** everything shipped is permissive. Build tools sit in `devDependencies` and are declared as unshipped tooling. The edital bans copyleft components employed in the solution (9.4, 13.5), not the tools that build it.
