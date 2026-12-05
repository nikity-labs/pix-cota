# pix-cota

**Do Pix à cota tokenizada em menos de 60 segundos:** login sem fricção (demonstração em um toque ou biometria via passkey), carteira inteligente invisível com gás patrocinado, Pix simulado confirmado por webhook HMAC idempotente, emissão verificável na Base Sepolia e recibos e auditorias assinados com ML-DSA-65, com estado de verificação visível no navegador.

Solução da equipe **Nikity Labs** para o desafio **D-8 ("Do Pix à cota em 60 segundos")** do [Hacklab Glina 2026](https://hacklabglina.com).

- **Demo publicada (abre em janela anônima, sem instalar nada):** [https://pix-cota.luizfneves.com](https://pix-cota.luizfneves.com)
- **Vídeo pitch (2m47s, YouTube):** [https://youtu.be/up_OMO1FYbo](https://youtu.be/up_OMO1FYbo)
- **Recibo público de exemplo (Base Sepolia):** [https://pix-cota.luizfneves.com/recibo/43eb6ef1-cfb1-47ed-914b-56be56cfee6d](https://pix-cota.luizfneves.com/recibo/43eb6ef1-cfb1-47ed-914b-56be56cfee6d)
- **Painel para avaliadores (casos de falha ao vivo e tempos):** [https://pix-cota.luizfneves.com/avaliadores](https://pix-cota.luizfneves.com/avaliadores)
- **Repositório público:** [https://github.com/nikity-labs/pix-cota](https://github.com/nikity-labs/pix-cota)
- **Regras do desafio que orientam este projeto:** [docs/hacklab.md](docs/hacklab.md)
- **Explicação em português simples para banca e vídeo:** [docs/como-funciona.md](docs/como-funciona.md)

> **Aviso importante:** todos os dados, fundos, contas bancárias, documentos, cobranças Pix e valores exibidos na aplicação são **100% FICTÍCIOS**, operando exclusivamente na rede de teste **Base Sepolia**.

---

## O problema e o impacto

Para que uma cota tokenizada seja de fato do investidor, ele precisa controlar a própria carteira e assinar suas decisões. Porém, o cliente típico descrito no desafio — **55 anos, usa iPhone e nunca vai instalar MetaMask nem anotar 12 palavras num papel** — abandona o fluxo no primeiro termo técnico.

A distância entre a adoção de pagamentos digitais e o acesso a investimentos estruturados no Brasil mostra o tamanho da oportunidade:

- O **Pix** já ultrapassa **170 milhões de usuários** (pessoas físicas e jurídicas) e **1 bilhão de chaves cadastradas**, tendo movimentado **80 bilhões de transações** e **R$ 35 trilhões em 2025** (fontes: [Banco Central do Brasil — Relatório de Gestão do Pix 2023–2025](https://www.bcb.gov.br/content/estabilidadefinanceira/pix/relatorio_de_gestao_pix/relatorio_gestao_pix_2026.pdf) e [Agência Brasil / BCB, out/2026](https://agenciabrasil.ebc.com.br/economia/noticia/2026-10/pix-ultrapassa-1-bilhao-de-chaves-cadastradas-no-brasil)).
- Em contraste, apenas **36% da população adulta brasileira (~60,6 milhões de pessoas)** possui aplicações financeiras — ainda fortemente concentradas na poupança — e somente **12% dos brasileiros que pouparam em 2025** converteram essa reserva em investimentos, indicando um potencial de mais de **35 milhões de novos investidores** (fonte: [ANBIMA / Datafolha — 9ª edição do Raio X do Investidor Brasileiro, 2026](https://anbima.com.br/pt_br/noticias/anbima-lanca-a-nona-edicao-do-raio-x-do-investidor-brasileiro-36-da-populacao-aplica-em-produtos-financeiros.htm)).

No contexto da Glina, a tokenização reduz o custo operacional que historicamente restringiu estruturas de investimento a grandes patrimônios. O **pix-cota** conecta o trilho mais familiar do Brasil (Pix) à autocustódia invisível por passkey/conta inteligente: nenhuma frase de recuperação, nenhum termo como _gas_ ou _blockchain_ nas telas do investidor e liquidação verificável em segundos.

---

## Como testar (sem instalar nada)

Abra [https://pix-cota.luizfneves.com](https://pix-cota.luizfneves.com) em uma **janela anônima** (desktop ou celular):

1. **Entrar em 1 toque:** clique em **Entrar como demonstração** (não pede cadastro nem dados pessoais). Para testar a biometria do aparelho em HTTPS, use **Criar acesso com biometria** ou **Entrar com biometria**.
2. **Comprar cotas (Pix simulado → Base Sepolia em ~7–9 s):**
   - Toque em **Investir** em **Meus investimentos**.
   - Digite `2500` (`R$ 25,00`) e toque em **Revisar compra** (mostra `0,25 cota`, `25% de uma cota`, a `R$ 100,00` por cota).
   - Toque em **Prosseguir para o Pix** e depois em **Simular pagamento Pix**.
   - Acompanhe o status **Pix confirmado** até o **Comprovante da aplicação**. **Conferir** abre o recibo público em `/recibo/<id-do-pedido>`, onde ficam o link para o BaseScan e, quando disponível, a conferência local da assinatura ML-DSA e dos dados exibidos.
3. **Resgatar cotas (autorização em português → verificador determinístico → custódia simulada):**
   - Volte para **Meus investimentos** e toque em **Resgatar** se houver cotas disponíveis.
   - Escolha o valor (ou toque em **Resgatar tudo**), clique em **Revisar resgate** e leia exatamente o que está sendo autorizado: quantidade de cotas, valor a receber, conta de destino fictícia e confirmação de que não há custo.
   - Toque em **Autorizar resgate** (em contas passkey, a biometria do aparelho assina a `UserOperation`; em conta demonstração, o servidor assina com a chave dedicada da sessão após a mesma confirmação).
   - Aguarde a queima na Base Sepolia e a validação do serviço verificador. O comprovante exibe **Pix simulado enviado** e o código do comprovante da conta de custódia fictícia. O link para o BaseScan fica em **Para avaliadores**.
4. **Verificar falhas ao vivo no painel dos avaliadores:**
   - Abra [https://pix-cota.luizfneves.com/avaliadores](https://pix-cota.luizfneves.com/avaliadores) (ou clique em **Para avaliadores** em qualquer recibo).
   - Confira os endereços da carteira inteligente e do contrato `FundShare`, a linha do tempo cronometrada (_Automático_ vs. _Sua decisão_), a trilha de auditoria do verificador de resgate e dispare os 3 casos de falha ao vivo:
     - **Simular pagamento não confirmado:** webhook divergente é recusado e nenhuma cota é emitida.
     - **Reenviar webhook:** reentrega idempotente é ignorada sem duplicar pagamento nem emissão.
     - **Simular rede fora do ar:** o Pix fica confirmado sem nova cobrança e a emissão é retomada automaticamente pelo Workflow até confirmar na Base Sepolia.

---

## Jornada cronometrada (medida na demo publicada)

Medição real executada em `https://pix-cota.luizfneves.com` contra a Base Sepolia (meta do desafio: **< 60 s**):

| Etapa                                                                                               | Tipo                         | Tempo observado                                              | Evidência verificável                                                                                                                                                                                                                                       |
| --------------------------------------------------------------------------------------------------- | ---------------------------- | ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Entrada na conta (demonstração / passkey)                                                        | _Sua decisão_                | ~1,5 s                                                       | Sessão criada sem frase de recuperação                                                                                                                                                                                                                      |
| 2. Escolha do valor e revisão da fração                                                             | _Sua decisão_                | imediato                                                     | Ex.: R$ 10,00 → 0,10 cota / R$ 25,00 → 0,25 cota                                                                                                                                                                                                            |
| 3. Confirmação do Pix simulado (webhook HMAC idempotente)                                           | _Automático_                 | < 0,3 s                                                      | Atualização atômica em D1 (`WHERE pix_paid_at IS NULL`)                                                                                                                                                                                                     |
| 4. Carteira inteligente + emissão `subscribe` patrocinada na Base Sepolia + 2 confirmações + recibo | _Automático_                 | **~7,1 s a 7,4 s** (total desde o login: **~8,9 s a 9,3 s**) | [Tx de emissão R$ 25,00](https://sepolia.basescan.org/tx/0xeb2b2d7847c04fcfe5e27c2851956ac2da8d742fecc7a70dcb7b3b23c7eb18b5) · [Tx de emissão R$ 10,00](https://sepolia.basescan.org/tx/0x7ee04847b923a875bab1cf64abcbc8a8f20a7a70014368f1de0616113fdad8e7) |
| 5. Resgate assinado + verificação on-chain + liberação na custódia simulada                         | _Sua decisão_ → _Automático_ | **~13,2 s**                                                  | [Tx de resgate R$ 10,00](https://sepolia.basescan.org/tx/0xa5bd39d5ae6fc6657f88693b9986c8c5a307d7db7d5f054ca2e54c08b6dc9f58) · saldo final `0`                                                                                                              |
| 6. Recuperação após falha simulada de rede                                                          | _Automático_                 | confirmado via Workflow                                      | [Tx recuperada](https://sepolia.basescan.org/tx/0xa3e312c9d62b36262ae6a70637d5a7d101f10007127b30839b7aef3e7ae69a91)                                                                                                                                         |

---

## Tecnologias e arquitetura

- **Runtime único na borda:** Cloudflare Workers servindo a API Hono (`/api/*`) e a SPA React + TanStack Router/Query, com banco relacional **Cloudflare D1** (Drizzle ORM) e **Cloudflare Workflows** (`SubscribeOrder` e `RedeemShares`) para retentativas duráveis. O domínio publicado é um Custom Domain de Worker; a Cloudflare gerencia o DNS e emite o certificado TLS para esse domínio ([documentação](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/)).
- **Monitoramento de disponibilidade:** Cron Trigger diário (`0 9 * * *` UTC) executando uma operação de saúde com Pix simulado de R$ 0,01 e emissão real na Base Sepolia, de ponta a ponta (D1, webhook HMAC, Pimlico, RPC Base Sepolia e emissor), com logs no Workers Observability.
- **Autenticação e carteira invisível:** Better Auth (sessão anônima de demonstração + WebAuthn Passkey) integrado a contas inteligentes **ZeroDev Kernel 0.3.1** (ERC-4337 / EntryPoint 0.7) na **Base Sepolia**, com gás 100% patrocinado via **Pimlico**.
- **Assinaturas pós-quânticas nos comprovantes:** a passkey permanece WebAuthn P-256. Em paralelo, o Worker assina o payload de cada emissão confirmada e de cada resgate pago com **ML-DSA-65 (FIPS 204)**. A semente do signatário é gerada com CSPRNG e cifrada em D1 com AES-GCM; cada prova inclui algoritmo, contexto, chave pública, fingerprint e assinatura. O navegador confere a assinatura e os campos exibidos no recibo. A origem do assinante só é autenticada quando o fingerprint da chave está fixado no código; sem essa correspondência, a interface informa que a assinatura é válida, mas a origem não está autenticada. Provas antigas continuam matematicamente verificáveis se preservarem a chave pública e a assinatura; autenticar a origem após rotação também exige manter os fingerprints antigos no código.
- **Contrato inteligente (`contracts/FundShare.sol`):** ERC-20 OpenZeppelin (`COTA`, 4 casas decimais) não transferível entre terceiros (`TransfersDisabled`), emissão restrita ao emissor (`UnauthorizedIssuer`) com proteção on-chain contra dupla emissão por `paymentId` (`PaymentAlreadyUsed`) e resgate exclusivo do cotista (`redeem(units, requestId)`) protegido contra replay.
- **Verificador determinístico de custódia (`src/worker/redemption.ts`, `src/worker/custody.ts`):** antes de liberar o Pix simulado da conta de custódia fictícia, valida 2 confirmações na Base Sepolia, elegibilidade do cotista por aplicação Pix anterior ao bloco do resgate, integridade do evento `Redeemed`, correspondência exata com `sharePriceCents()` naquele bloco e grava pagamento único (`custody_payouts`) + trilha de auditoria (`redemption_audit_logs`).

---

## Testes executados

- **Verificação estática, testes do Worker e contratos (`vp run verify`):**
  - Checagem de tipos do Worker (`wrangler types --check`), formatação/lint (`vp check`) e TypeScript (`tsc -b`).
  - **Testes do Worker (Vitest + Cloudflare `workerd` + MSW):** pedidos, webhook Pix HMAC e idempotência, reconciliação após falha de RPC, autenticação passkey P-256, verificador de custódia (cotista inelegível, divergência de preço no bloco, replay, reversão on-chain), limite diário de resgate, painel dos avaliadores, Cron Trigger diário de saúde e provas ML-DSA-65 (validade, adulteração, metadados de chave e rotação).
  - **Testes do contrato Solidity (Hardhat):** emissão fracionada, bloqueio de pagamento duplicado, restrição ao emissor, bloqueio de transferências entre terceiros e proteção contra replay no resgate.
- **Testes ponta a ponta em navegador (`vp run e2e`):**
  - As jornadas Playwright no build de produção cobrem compra e recibo público, resgate com verificação de conta de destino e custódia, painel dos avaliadores e os cenários de falha ao vivo, resiliência a falha temporária de API e React Compiler.
- **Validação ao vivo na Base Sepolia:** compra, recibo público, resgate com saldo zerado e os 3 cenários de falha validados diretamente em `https://pix-cota.luizfneves.com`.

---

## Dados fictícios

Todos os nomes, contas bancárias (`Banco Exemplo · conta 0001-9 (fictícia)`), fundos (`Fundo Exemplo (fictício)`), cobranças Pix, identificadores `EndToEndId` (`E00000000SIM...`) e chaves de teste são inteiramente fictícios. Nenhum dado pessoal real (CPF, conta bancária ou dinheiro real) é solicitado, armazenado ou trafegado.

---

## Limitações conhecidas

1. **Pix e conta de custódia simulados:** a cobrança Pix, o banco pagador e o envio do resgate pela conta de custódia são simulados pelo próprio serviço com assinatura HMAC-SHA256; não há liquidação financeira real no SPI/BCB.
2. **Visibilidade pública na rede de teste:** embora nenhum CPF ou dado pessoal vá para a Base Sepolia, os endereços das contas inteligentes, quantidades de cotas e hashes das transações são publicamente visíveis no explorador da testnet (BaseScan).
3. **Resgate e liquidação atômica:** no contrato implantado hoje (`contracts/FundShare.sol`), `redeem()` queima as cotas na Base Sepolia e o serviço verificador valida determinísticamente elegibilidade, bloco e preço antes de liberar o Pix simulado na custódia (bloqueando e auditando o pagamento se a validação falhar). A representação on-chain do dinheiro (`BRLT`) para liquidação atômica na mesma transação com testes de invariantes, preço dinâmico publicado por administrador e recuperação de acesso por guardiões permanecem mapeados no roadmap (issues `#17`, `#18` e `#20`).
4. **Limite diário de resgate:** R$ 5.000,00 por cliente por dia (horário de Brasília), aplicado pelo servidor e não pelo contrato. Acima disso, o resgate é recusado com a explicação em português.
5. **Conta de demonstração vs. passkey:** na sessão **Entrar como demonstração**, a chave privada da carteira temporária é mantida criptografada com AES-GCM no servidor para permitir testes sem cadastro. Na rota **passkey**, a credencial privada é usada pelo autenticador do usuário para assinar; o Worker armazena a credencial pública, não a chave privada da passkey. A sincronização entre aparelhos depende do gerenciador de passkeys da plataforma.
6. **Alcance das assinaturas pós-quânticas:** navegadores atuais não oferecem "passkey PQC nativa"; autenticação e controle da conta inteligente continuam baseados em WebAuthn P-256. A assinatura ML-DSA-65 permite detectar alterações no payload quando a chave pública confiável é conhecida; ela não autentica sozinha a identidade do assinante. Isso não transforma retroativamente P-256, Base Sepolia ou o Pix simulado em sistemas pós-quânticos. A biblioteca `@noble/post-quantum` anuncia testes ACVP/Wycheproof; a versão instalada é 0.7.1, enquanto a auditoria interna citada pelo projeto cobre a 0.6.1. Não há auditoria criptográfica independente dessa versão, e JavaScript não oferece garantia formal de execução em tempo constante.
7. **TLS da conexão com o site:** a documentação da Cloudflare inclui Custom Domains de Workers entre os produtos com suporte a acordo de chaves híbrido `X25519MLKEM768` na conexão visitante → edge ([produtos Cloudflare com suporte PQC](https://developers.cloudflare.com/ssl/post-quantum-cryptography/pqc-cloudflare-products/)). Em observações ao domínio publicado em **2026-12-04**, uma conexão Node.js via HTTPS a `/cdn-cgi/trace` negociou TLS 1.3 com `X25519MLKEM768`; o `curl` padrão do Windows negociou `X25519`. A negociação depende do cliente: isso não garante que todo visitante use o acordo híbrido. Essa proteção de transporte é distinta da assinatura ML-DSA dos comprovantes e da passkey WebAuthn P-256.

---

## Componentes de terceiros e licenças (regras 9.4, 9.5 e 13.5)

**Zero componentes sob licença copyleft na solução entregue.** Todas as bibliotecas embarcadas no Worker, no frontend e no contrato inteligente utilizam licenças permissivas (`MIT`, `Apache-2.0`, `BSD-3-Clause`, `ISC`, `0BSD`, `Unlicense`). A interface usa exclusivamente fontes nativas do sistema operacional (sem arquivos de fonte ou ativos gráficos de terceiros).

### Componentes embarcados na solução (produção + contrato on-chain)

| Componente                                                                                        | Licença      | Uso na solução                                                         |
| ------------------------------------------------------------------------------------------------- | ------------ | ---------------------------------------------------------------------- |
| `@openzeppelin/contracts`                                                                         | `MIT`        | Contrato `ERC20` herdado por `contracts/FundShare.sol` na Base Sepolia |
| `hono`, `@hono/standard-validator`                                                                | `MIT`        | Roteamento HTTP e validação de entrada da API no Worker                |
| `drizzle-orm`                                                                                     | `Apache-2.0` | Acesso tipado ao banco Cloudflare D1                                   |
| `better-auth`, `@better-auth/passkey`                                                             | `MIT`        | Sessões de demonstração e autenticação WebAuthn passkey                |
| `@zerodev/sdk`, `@zerodev/ecdsa-validator`, `@zerodev/passkey-validator`, `@zerodev/webauthn-key` | `MIT`        | Contas inteligentes Kernel 0.3.1 (ERC-4337) com passkey e ECDSA        |
| `permissionless`                                                                                  | `MIT`        | Cliente bundler e paymaster ERC-4337 (Pimlico)                         |
| `viem`, `ox`                                                                                      | `MIT`        | RPC Base Sepolia, ABI, assinatura WebAuthn P-256 e criptografia        |
| `@noble/post-quantum`                                                                             | `MIT`        | Assinatura e verificação ML-DSA-65 (FIPS 204) dos envelopes de prova   |
| `react`, `react-dom`                                                                              | `MIT`        | Interface web da aplicação                                             |
| `@tanstack/react-router`, `@tanstack/react-query`                                                 | `MIT`        | Navegação tipada e estado assíncrono no cliente                        |
| `@base-ui/react`                                                                                  | `MIT`        | Primitivos acessíveis de interface                                     |
| `class-variance-authority`                                                                        | `Apache-2.0` | Variantes de estilo dos componentes                                    |
| `cn`                                                                                              | `MIT`        | Composição de classes CSS                                              |
| `zod`                                                                                             | `MIT`        | Validação de esquemas no Worker e no cliente                           |

_Dependências transitivas efetivamente embarcadas no bundle de runtime auditadas: exclusivamente licenças permissivas (`MIT`, `Apache-2.0`, `0BSD`, `ISC`, `BSD-3-Clause` e `Unlicense`)._

### Ferramentas de build e teste (não embarcadas na solução entregue — `devDependencies`)

- **Build / CSS / bundling:** `vite-plus` (`MIT`), `vite` / `@voidzero-dev/vite-plus-core` (`MIT`), `@vitejs/plugin-react` (`MIT`), `@cloudflare/vite-plugin` (`MIT`), `@tanstack/router-plugin` (`MIT`), `tailwindcss` (`MIT`), `@tailwindcss/vite` (`MIT`), `tw-animate-css` (`MIT`), `shadcn` (`MIT`), `oxc-transform-react` (`MIT`), `typescript` (`Apache-2.0`), `wrangler` (`MIT OR Apache-2.0`), `drizzle-kit` (`MIT`), `auth` (`MIT`). _(Inclui compiladores/ferramentas transitivas não embarcadas como `lightningcss` `MPL-2.0` e `sharp` `Apache-2.0 AND LGPL-3.0-or-later` usadas apenas localmente no build/simulador.)_
- **Compilação e testes:** `hardhat` (`MIT`, invoca o compilador não embarcado `solc` `GPL-3.0-only`), `@cloudflare/vitest-plugin` (`MIT`), `@playwright/test` (`Apache-2.0`), `msw` (`MIT`), `@msw/cloudflare` (`MIT`).
- **Serviços de infraestrutura em testnet:** Cloudflare Workers/D1/Workflows, Base Sepolia RPC e Pimlico ERC-4337 bundler/paymaster.

---

## Declaração de uso de inteligência artificial

Durante o desenvolvimento, a equipe utilizou assistentes de código com IA (**Claude**, **OpenAI Codex** e **Google Gemini**) para apoio na estruturação inicial, geração e refatoração de código TypeScript/Solidity, escrita de testes automatizados (Vitest, Hardhat e Playwright), revisão de segurança/conformidade de licenças e elaboração da documentação em português. Todo o código, arquitetura, decisões de produto, deploys e validações na Base Sepolia foram revisados, testados e aprovados pela equipe.

---

## Desenvolvimento e teste local

Com o [Vite+](https://viteplus.dev/guide/) instalado, rode no PowerShell:

```powershell
vp install
```

Crie `.dev.vars` na raiz do projeto (ignorado pelo Git):

```powershell
if (-not (Test-Path .dev.vars)) {
  $auth = node -p "require('node:crypto').randomBytes(32).toString('base64')"
  $wallet = node -p "require('node:crypto').randomBytes(32).toString('base64')"
  @("BETTER_AUTH_SECRET=$auth", "WALLET_KEY_SECRET=$wallet", "PIMLICO_API_KEY=local-demo") |
    Set-Content -Encoding ascii .dev.vars
}
vp exec wrangler d1 migrations apply DB --local
vp dev
```

Abra [http://localhost:5173](http://localhost:5173) e clique em **Entrar como demonstração**.

Para ativar a emissão real na Base Sepolia em ambiente local ou hospedado:

1. Configure `ISSUER_PRIVATE_KEY` (chave exclusiva de teste `0x…`) e uma `PIMLICO_API_KEY` válida. A chave ML-DSA é criada pelo próprio Worker e a semente fica cifrada sob `WALLET_KEY_SECRET`.
2. Se necessário publicar um novo contrato: `vp exec hardhat run scripts/deploy-fund.ts` e copie `FUND_SHARE_ADDRESS=…` para `.dev.vars` (ou `vp exec wrangler secret put FUND_SHARE_ADDRESS` em produção).
3. Rode `vp run verify` e `vp run e2e` para validar toda a suíte.

## Licença

[MIT](LICENSE).
