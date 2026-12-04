# O que acontece por trás do pix-cota

Esta é a explicação sem caixa-preta para a banca e a base do roteiro do vídeo. O app mantém a tela do investidor simples, mas deixa cada etapa técnica aberta no painel **Para avaliadores**.

## A história em uma frase

O investidor escolhe um valor e confirma um Pix fictício; o sistema comprova esse pagamento, emite a cota na Base Sepolia, confere o resultado e entrega um recibo cuja assinatura e dados exibidos o próprio navegador confere.

## Compra, passo a passo

1. **A pessoa entra.** Pode usar a demonstração em um toque ou uma passkey. A passkey é WebAuthn P-256 real, compatível com Safari/iPhone. O `rpID` continua `luizfneves.com`; o domínio de produção é um Custom Domain de Worker com certificado TLS gerenciado pela Cloudflare ([documentação](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/)).
2. **A pessoa decide.** Ela vê reais, quantidade de cotas e preço antes de confirmar. Não vê carteira, gás, seed phrase ou termos de blockchain.
3. **O banco fictício confirma.** O simulador envia um webhook HMAC-SHA256. Valor, pedido e pagador precisam coincidir. Uma atualização atômica no D1 faz o mesmo webhook valer uma única vez.
4. **O Workflow emite.** `SubscribeOrder` reserva a carteira Kernel do investidor, chama `FundShare.subscribe` na Base Sepolia com gás patrocinado e espera duas confirmações.
5. **O sistema não acredita só na resposta do envio.** Ele relê o evento `Subscribed`, confere contrato, investidor, quantidade e identificador do pagamento. Só então salva os dados da emissão confirmada.
6. **A emissão concluída recebe uma assinatura adicional.** O Worker cria um payload canônico com os fatos já verificados e o assina com ML-DSA-65, padrão FIPS 204. A semente do signatário é aleatória e permanece cifrada em D1. O recibo público entrega payload, assinatura e chave pública. O navegador confere localmente a assinatura e compara valor, preço e transação exibidos com os fatos assinados; também informa se o fingerprint da chave está fixado no código.

## Resgate, passo a passo

1. A tela escreve em português a quantidade, o preço, o total, a conta fictícia de destino e a ausência de custo.
2. A passkey assina a operação da conta inteligente; na demonstração, a chave isolada daquela sessão assina somente após a mesma confirmação humana.
3. `RedeemShares` espera o evento `Redeemed` e confere contrato, cotista, quantidade, preço no bloco, aplicação Pix anterior e duas confirmações.
4. A custódia fictícia registra um pagamento único. Repetir o Workflow não paga duas vezes.
5. A trilha final também recebe um selo ML-DSA-65, incluindo bloco, preço verificado e código do pagamento simulado.

## O que “pós-quântico” quer dizer aqui

Não existe passkey pós-quântica nativa no Safari/iPhone atual. Dizer isso seria falso. A autenticação e a conta Kernel continuam usando WebAuthn P-256 porque é o padrão interoperável disponível hoje.

Há uma camada separada no transporte do site. A Cloudflare documenta suporte a acordo de chaves híbrido `X25519MLKEM768` na conexão visitante → edge, inclusive para Custom Domains de Workers ([matriz de produtos](https://developers.cloudflare.com/ssl/post-quantum-cryptography/pqc-cloudflare-products/)). Em observações ao domínio publicado em **2026-12-04**, Node.js via HTTPS a `/cdn-cgi/trace` negociou TLS 1.3 com `X25519MLKEM768`; o `curl` padrão do Windows negociou `X25519`. A negociação depende do cliente e não garante o mesmo acordo em todo acesso.

Na aplicação, recibos e trilhas de auditoria concluídos recebem uma assinatura ML-DSA-65 desenhada para resistir a computadores quânticos de grande escala. Cada prova informa algoritmo, contexto, fingerprint, chave pública e assinatura. A assinatura detecta alterações nos dados assinados quando a chave pública correta é conhecida; ela não autentica sozinha quem controla essa chave. O app só identifica a origem como confiável se o fingerprint estiver fixado no código. Sem essa correspondência, a interface informa que a assinatura confere, mas a origem não está autenticada. Chaves rotacionadas preservam a verificação matemática de provas antigas; autenticar a origem exige manter os fingerprints antigos na lista de confiança.

Essas camadas não tornam a Base Sepolia, o Pix simulado ou a passkey inteiramente pós-quânticos. A biblioteca `@noble/post-quantum` anuncia testes ACVP/Wycheproof; o upstream cita uma auditoria interna na versão 0.6.1, enquanto o projeto usa a 0.7.1. Não há auditoria criptográfica independente dessa versão, e JavaScript não promete execução formalmente constante no tempo.

## Três falhas que a banca pode provocar

- **Pagamento não confirmado:** webhook divergente é recusado e nenhuma cota é emitida.
- **Webhook repetido:** D1 e o contrato impedem pagamento ou emissão em dobro.
- **Rede fora do ar:** o Pix fica confirmado uma vez; o Workflow retoma a emissão sem nova cobrança.

## Corte sugerido para o vídeo de até 3 minutos

- **0:00–0:25 — problema:** “A cota precisa ser da pessoa, mas o cliente de 55 anos não pode receber uma seed phrase.”
- **0:25–1:10 — jornada:** login, valor, Pix fictício e recibo em menos de 60 segundos. Marcar na tela _Sua decisão_ e _Automático_.
- **1:10–1:35 — prova:** BaseScan e o estado real da assinatura no recibo. Abrir “Ver prova técnica” e explicar que o navegador compara a assinatura com os dados exibidos e mostra separadamente se a chave é reconhecida.
- **1:35–2:05 — resgate:** autorização legível, evento verificado e Pix de custódia fictício liberado uma vez.
- **2:05–2:35 — falhas:** disparar os três botões do painel.
- **2:35–2:55 — diferencial honesto:** “O TLS do site negociou X25519MLKEM768 com Node e X25519 com o curl padrão do Windows; isso varia por cliente. A passkey continua P-256, e ML-DSA-65 assina os recibos. São camadas diferentes, sem prometer passkey pós-quântica.”

## Mapa de responsabilidades

| Etapa                 | Quem decide        | Quem comprova                                                   |
| --------------------- | ------------------ | --------------------------------------------------------------- |
| Valor da aplicação    | Investidor         | Tela de revisão                                                 |
| Pagamento fictício    | Investidor         | Webhook HMAC + D1 idempotente                                   |
| Emissão               | Automático         | Workflow + evento `Subscribed`                                  |
| Posse da cota         | Investidor/passkey | Conta Kernel + Base Sepolia                                     |
| Resgate               | Investidor/passkey | Evento `Redeemed` + verificador de custódia                     |
| Integridade do recibo | Automático         | ML-DSA-65, comparação dos campos e estado da chave no navegador |
