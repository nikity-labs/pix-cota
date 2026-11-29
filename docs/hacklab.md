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

## Licenses (9.4, 9.5, 13.5)

Every third-party component employed in the solution ("componente de terceiro nela empregado, incluindo bibliotecas, bases de dados, ativos gráficos e conteúdos gerados por ferramentas de inteligência artificial", 9.4) must be under a permissive licence and declared in the project details. Copyleft components are banned: "vedados os componentes sob licença de reciprocidade obrigatória (copyleft)" (9.5). Build tools that never ship, such as the Solidity compiler, are not components of the solution; declare them anyway. Glina may audit the licences before using a winning solution (13.5).

## Scoring (Anexo III)

Five criteria, 0–20 each, averaged across judges. Ties are broken in this order. **A Validação or Relevância average below 12 means the project is not ranked.** +10 points for the opening-live check-in (already secured; keep that person on the team). What each one judges, verbatim:

- **Impacto:** "Quanto impacto, em qualidade e quantidade, o projeto pode alcançar; se a solução resolve um problema grande ou pequeno; e se inspirará ou ajudará muitas ou poucas pessoas."
- **Criatividade:** "Quão criativa e inovadora é a solução: se o projeto é uma novidade, que busca resolver o problema de um jeito nunca antes tentado, ou uma melhoria incremental sobre uma solução já existente."
- **Validação:** "Se a solução é cientificamente viável, se entregará o que promete e se pode funcionar no mundo real."
- **Relevância:** "Se o projeto responde ao desafio para o qual foi submetido; se a solução está completa ou ainda tem um longo caminho de desenvolvimento; se é tecnicamente viável; e quão amigável e usável é para o usuário."
- **Apresentação:** "Quão bem a Equipe comunicou o projeto, em particular na página do projeto e no vídeo pitch de até 3 (três) minutos, e se contou com eficácia a história do projeto: desafio, solução e por que ela é importante."

## Intellectual property (13)

Teams outside the top 3 grant Glina a non-exclusive license. Teams in the top 3 assign all rights to Glina exclusively and must make this repo private or transfer it to Glina if asked (13.8).

## D-8, verbatim (challenge document v3, pp. 22–24)

The challenge text itself, so no summary can drop a requirement. It wins over anything else in this repo except the edital.

> Para a cota ser mesmo do investidor, é ele quem precisa ter a carteira e assinar, mas o cliente típico tem 55 anos, usa iPhone e nunca vai instalar MetaMask nem guardar 12 palavras num papel. Seu desafio é simular a jornada completa: a pessoa entra com e-mail ou biometria, paga com Pix (simulado) e recebe a cota tokenizada na carteira em menos de 60 segundos, sem ver seed phrase, gás ou a palavra blockchain. Depois, o caminho de volta: um resgate assinado em português.

Tags: Passkey, Carteira invisível, Pix simulado, Webhook, Liquidação atômica.

**Como poderíamos…** fazer alguém pagar com Pix e receber a cota tokenizada em menos de 60 segundos, com login por e-mail ou biometria, sem nunca ver termos técnicos?

**O problema.** A infraestrutura Web3 costuma expor detalhes importantes para engenheiros e confusos para usuários comuns. Para ter uma cota tokenizada de verdade, a pessoa precisa de uma carteira. Criar a carteira, guardar uma frase de 12 palavras, pagar gás e assinar mensagens técnicas cria uma barreira alta, e o cliente típico, que tem 55 anos, usa iPhone e nunca instalou nada de cripto, para no primeiro passo. São duas exigências que puxam em direções opostas. A cota precisa ser da pessoa, controlada por ela, e a experiência precisa parecer um app financeiro comum. Cada termo técnico que aparece na tela é um ponto de abandono.

**Sua missão.** Construir uma jornada de até 60 segundos: login simples, pagamento simulado via Pix, criação ou uso de carteira em segundo plano, recebimento da cota na rede de teste e recibo final, mantendo o controle nas mãos do usuário. Publique um contrato de cotas em rede de teste e simule o Pix com um serviço próprio que confirma o pagamento por webhook, com usuários fictícios e casos de falha. Meça o tempo da jornada e mostre onde a tecnologia fica invisível e onde o usuário precisa tomar uma decisão consciente, como assinar um resgate.

**O que é esperado na solução.**

- Login por e-mail, passkey ou mecanismo equivalente, sem frase de recuperação visível.
- Carteira criada ou conectada em segundo plano, sem que o usuário precise entender o que é uma carteira.
- Pix simulado confirmado por webhook idempotente (o mesmo pagamento nunca emite cotas duas vezes) e cota emitida ou transferida na rede de teste em seguida.
- Mensagem legível, em português, antes de qualquer assinatura, dizendo exatamente o que está sendo autorizado.
- Recibo final com o que foi pago, quantas cotas foram recebidas e onde conferir, com a jornada cronometrada em vídeo.
- Testes dos casos de falha (pagamento não confirmado, rede indisponível, webhook repetido) e, no nível difícil, recuperação de acesso, limites, a ponte com a conta de custódia (pagamento só sai após validação on-chain) e liquidação atômica com testes de concorrência.

**Níveis de solução.**

- **Fácil, explorar:** Protótipo da jornada inteira mostrando onde a tecnologia fica invisível e onde o usuário toma uma decisão consciente, com o tempo estimado de cada passo.
- **Médio, construir:** Fluxo funcional em rede de teste: login com e-mail ou passkey, carteira criada em segundo plano, Pix simulado confirmado por webhook idempotente, cota emitida e recibo, com vídeo cronometrado e testes dos casos de falha.
- **Difícil, ir além:** Conta inteligente com passkey, gás patrocinado, recuperação de acesso por guardiões e limite diário de movimentação. E a ponte com o dinheiro fora da blockchain: um serviço verificador que só libera o pagamento de um resgate em uma conta de custódia simulada depois de validar, de forma determinística, os eventos do contrato (resgate assinado pelo cotista certo, cotista elegível, valor da cota vigente), com ordem idempotente e trilha de auditoria. Para ir mais além ainda, liquidação atômica: cotas e pagamento trocam de mãos na mesma transação ou nada acontece, com testes de concorrência e invariantes.
