# Hacklab Glina 2026: rules that constrain this project

Sources: [Edital nº 01/2026](https://hacklabglina.com/assets/docs/Edital_Hacklab_Glina_2026.pdf) (revised 27 Nov 2026) and [challenge document v3](https://hacklabglina.com/assets/docs/desafios-v3.pdf), pages 22–24. If anything here disagrees with the edital, the edital wins (item 19.7).

## Deadline

- Development: 28 Nov 2026, 9h, to **Fri 4 Dec 2026, 23h59 (Brasília)**. The platform locks the project page at that time (9.3).
- Group mentoring (Brasília time): Sat 28/11 9–12h and 14–16h; Sun 29/11 10–12h and 14–16h; Mon 30/11 10–12h; Wed 2/12 18–19h; Thu 3/12 19–21h; Fri 4/12 18–21h. None on Tuesday.

## Mandatory checklist (9.2-A): missing any item disqualifies

- Public source repo (this one).
- **The demo opens in a browser from a link. The judge does not install, download or configure anything, does not create an account and does not enter personal data.** D-8 is named explicitly: the demo must offer ready test access (a demo-login button, a pre-registered fictional profile, or a built-in test wallet). The passkey flow cannot be the only way in.
- Public link to a pitch video of up to 3 minutes (unlisted is fine, private is not).
- All links open in an incognito window from submission until results.
- No profanity or offensive language anywhere.
- Every field of the project page filled in, with the "Projeto enviado" badge shown.

## Project page fields (9.2)

Name; summary; video link; repo link; demo link; details (what it does, how to test it, technologies, tests run, limitations, fictional data, third-party components **with their licenses**); AI-use declaration (which tools, for what).

## Licenses (9.5, 13.5)

Permissive open-source licenses only, each declared. **No copyleft** (GPL, AGPL, LGPL and similar). Check every dependency, including smart-contract libraries.

## Scoring (Anexo III)

Five criteria, 0–20 each: Impacto, Criatividade, Validação, Relevância, Apresentação. Ties are broken in that order. **A Validação or Relevância average below 12 means the project is not ranked.** +10 points for the opening-live check-in (already secured; keep that person on the team).

## Intellectual property (13)

Teams outside the top 3 grant Glina a non-exclusive license. Teams in the top 3 assign all rights to Glina exclusively and must make this repo private or transfer it to Glina if asked (13.8).

## D-8 deliverables

Medium tier (the baseline):

- Login by e-mail or passkey, with no recovery phrase shown.
- Wallet created or connected in the background.
- Simulated Pix (our own service) confirmed by an **idempotent** webhook: the same payment never mints twice.
- The share is minted or transferred on a testnet.
- A clear Portuguese message before **any** signature, saying exactly what is being authorized.
- A final receipt: what was paid, how many shares were received, where to verify them.
- The journey timed on video (≤ 60 s).
- Tests for the failure cases: payment not confirmed, network unavailable, repeated webhook.
- Show where the technology is invisible and where the user makes a conscious decision (for example, signing a redemption).

Hard tier:

- A smart account controlled by a passkey, with sponsored gas.
- Access recovery through guardians, and a daily movement limit.
- A redemption signed in Portuguese.
- A verifier that releases payment from a simulated custody account only after deterministically validating the contract's events (redemption signed by the right holder, holder eligible, current share value), with idempotent ordering and an audit trail.
- Beyond that: **atomic settlement** (shares and payment change hands in the same transaction or not at all), with concurrency and invariant tests.
