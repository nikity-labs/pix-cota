# pix-cota

Do Pix à cota tokenizada em menos de 60 segundos: login por e-mail ou passkey, carteira invisível, Pix simulado confirmado por webhook idempotente, cota emitida em rede de teste e recibo em português.

Solução da equipe **Nikity Labs** para o desafio **D-8 "Do Pix à cota em 60 segundos"** do [Hacklab Glina 2026](https://hacklabglina.com).

> Em construção (28/11 a 4/12/2026). Todos os dados, usuários, documentos e valores são **FICTÍCIOS**.

Regras do evento que restringem o projeto: [docs/hacklab.md](docs/hacklab.md).

## Teste local

Com o [Vite+](https://viteplus.dev/guide/) instalado, rode no PowerShell:

```powershell
vp install
```

Se ainda não existir um arquivo `.dev.vars`, crie-o com o trecho abaixo. As chaves locais são geradas automaticamente e o arquivo é ignorado pelo Git.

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

Abra [localhost:5173](http://localhost:5173), entre como demonstração, digite `25,00` e revise a compra de 0,25 cota. Prossiga para o Pix simulado, confirme e recarregue a página para conferir se o pagamento continua registrado.

O Pix continua simulado. Com o emissor configurado, o servidor entrega as cotas na Base Sepolia após confirmar o Pix. A tela informa que a emissão está em andamento até o comprovante ficar disponível. Sem o emissor, a compra local fica com Pix confirmado e emissão pendente. O login com passkey usa o domínio HTTPS configurado para o projeto.

### Ativar a emissão na Base Sepolia

1. No arquivo local `.dev.vars`, configure `ISSUER_PRIVATE_KEY` com uma chave **exclusiva de teste** no formato `0x…` e substitua `PIMLICO_API_KEY` por uma chave de desenvolvimento válida. A publicação e a emissão de cotas usam a conta Kernel do emissor com patrocínio do Pimlico na Base Sepolia.
2. Rode `vp exec hardhat run scripts/deploy-fund.ts` e copie a linha `FUND_SHARE_ADDRESS=…` que o script imprime para `.dev.vars`. Se a equipe já publicou esse contrato com o mesmo emissor, use o endereço existente.
3. Aplique as migrações locais, reinicie `vp dev` e repita a compra de R$ 25,00. Depois da emissão, o comprovante aparece na tela da compra com R$ 25,00 pagos, 0,25 cota recebida e **Conferir no BaseScan**. Se a emissão demorar, o pedido oferece **Tentar emissão novamente**.

Para o ambiente hospedado, configure `ISSUER_PRIVATE_KEY` e `FUND_SHARE_ADDRESS` nos bindings do Worker antes de implantar. O endereço do contrato e a carteira de destino são gravados no pedido no início da emissão. Use a mesma conta emissora para concluir pedidos já vinculados a esse contrato.

### Testar o resgate

Aplique as migrações locais e use em `FUND_SHARE_ADDRESS` um contrato de teste publicado com a função `redeem` deste repositório. Cotas do contrato anterior continuam visíveis na posição. Para resgatar na demonstração, faça uma nova aplicação no contrato atualizado.

Entre como demonstração, aplique R$ 25,00 e aguarde o comprovante. Em **Meus investimentos → Fundo Exemplo → Sua posição**, toque em **Resgatar** e informe R$ 25,00 digitando `2500`. A tela mostra o preço por cota e a fração correspondente, 0,25 cota. Revise o valor e a conta fictícia usada no pagamento. Após a autorização e a confirmação na Base Sepolia, o comprovante informa **Pix simulado enviado**. Confira o saldo e reabra o comprovante pelo histórico.

O teste de navegador `vp run e2e` também cobre essas telas com respostas simuladas, sem publicar ou enviar transações na Base Sepolia. A assinatura com passkey usa o domínio HTTPS configurado para o projeto.

`vp run verify` também testa o contrato localmente. O contrato usa OpenZeppelin Contracts (MIT) e é compilado com Hardhat (MIT).

O recibo público abre em `/recibo/<id-do-pedido>` após a confirmação da emissão, sem precisar de login. O ID do pedido aparece no parâmetro `order` da tela da compra. Os tempos ficam na seção **Tempos da demonstração** do recibo público. Em desenvolvimento, `localhost` só abre na máquina que executa o site. Use o endereço da implantação para compartilhar o recibo com a banca.

## Licença

[MIT](LICENSE).
