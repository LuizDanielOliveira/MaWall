# Resposta perdida no checkout — navegador controlado

Em 23/09/2026, `scripts/check-menu-payment-recovery.mjs` executou **3/3 percursos**
com sucesso sobre o build atual de `apps/menu`, servido pelo servidor SPA de
produção, em Chromium `153.0.8010.53`, viewport **390 × 844**:

1. Pix: o backend dublado cria o pedido/cobrança, a resposta é perdida e o cliente
   toca em recuperar.
2. Pix: o mesmo ponto de falha, seguido de recarregamento do documento.
3. Cartão: tokenização no provedor dublado, resposta perdida depois da criação,
   seguida de recarregamento do documento.

Nos três casos, a interface mostrou incerteza antes da recuperação; o comando
estava durável, a segunda tentativa preservou a chave e o corpo original (sem o
token de uso único do cartão) e a confirmação final foi alcançada. O journal do
backend dublado contém duas tentativas e uma única criação de pedido/cobrança.
O token de cartão não apareceu no armazenamento do produto nem foi reenviado.
Nenhum storage foi limpo entre a perda da resposta e a recuperação. O estado de
cada caso é isolado **antes** do início da jornada.

O aplicativo protege a navegação com `beforeunload` quando o resultado é incerto.
O primeiro harness parou esperando a confirmação desse diálogo. O harness final
aceita somente esse diálogo no navegador de teste, registra
`beforeUnloadConfirmed=true` e aguarda o carregamento do documento. Não foi
removida a proteção do produto. O próprio boot retoma o comando salvo, sem
obrigar um segundo clique quando a resposta já está disponível.

[Recibo sanitizado](menu-payment-recovery-2026-09-23.json), com hash do HTML e
do harness, horários e resultado por caso.

```text
pnpm --filter @restaurant-os/menu build
node scripts/check-menu-payment-recovery.mjs --report=.tmp/menu-payment-recovery.json
```

**Limite:** navegador, build, digitação/toques e storage são reais; backend,
Mercado Pago e perda de resposta são doubles controlados. Isso comprova a
recuperação do cliente com a mesma identidade de comando. A deduplicação no
servidor real é coberta separadamente pelas suites PostgreSQL, e este ensaio não
faz nem comprova uma nova transação no PSP. Também não equivale a Safari em
iPhone físico, queda de rádio ou comportamento do teclado de um aparelho real.
Nenhum arquivo de produto `apps/menu` nem baseline visual foi alterado.
