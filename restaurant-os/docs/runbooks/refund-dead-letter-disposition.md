# Estornos mortos (DEAD_LETTER): disposição sem segunda devolução

Para **avisos OutboxEvent legados de estornos já encerrados**, use o procedimento
separado [Disposição de notificações superadas](outbox-notification-disposition.md).
A CLI deste documento concilia RefundIntent e só lista os avisos: não os publica,
não os dispõe nem substitui aprovação do lote e step-up administrativo.

Para o dono. Este runbook fecha os `RefundIntent` parados em `DEAD_LETTER`
sem mandar dinheiro a ninguém e sem deixar o sistema contando "dinheiro
devido" que não existe. Vale para os dez estornos mortos conhecidos (nove de
produção e um de sandbox) e para qualquer um que apareça depois.

**Regra de ouro:** não use "Tentar devolver de novo" (redrive) num estorno
morto antes de rodar a leitura abaixo. O redrive devolve o estorno ao worker, e
o worker devolve dinheiro se o provedor disser que ele ainda está lá.

## O que a ferramenta faz e o que ela não consegue fazer

`pnpm --filter api refunds:dead-letter-disposition` (código em
`services/api/src/payments/refund-dead-letter-disposition*.ts`):

- **Só lê o provedor.** O transporte HTTP da ferramenta recusa POST, PUT,
  PATCH e DELETE antes de sair do processo, e o token do Mercado Pago não é
  renovado. Nenhuma devolução, cobrança ou renovação parte daqui.
- **Só usa a conta que recebeu.** Se a conta ativa da filial não é a mesma
  conta e o mesmo ambiente da cobrança, o estorno sai `UNKNOWN`. Ela não
  pergunta a outra conta, que responderia "não achei" sobre dinheiro que está
  do outro lado.
- **Sem `--apply`, não escreve nada** no banco.
- **Com `--apply`**, só concilia os estornos que você nomeou, e só se forem
  `NEVER_CHARGED` ou `ALREADY_REFUNDED_AT_PSP`. Grava auditoria
  (`payment.refund.dead_letter_reconciled`, com seu nome e motivo), o desfecho
  e o comprovante lido, e fecha o alerta crítico. `NOT_REFUNDED` e `UNKNOWN`
  nunca são alterados.

## As quatro classes

| Classe | O que o provedor mostrou | O que fazer |
| --- | --- | --- |
| `NEVER_CHARGED` | Pagamento cancelado, expirado ou recusado, sem nada devolvido. Ou a busca exata pela referência veio completa e vazia na conta que recebeu. | Pode conciliar com `--apply`. Fica `SUCCEEDED/NOT_CAPTURED`, zero devolvido. |
| `ALREADY_REFUNDED_AT_PSP` | O pagamento está `refunded` pelo valor inteiro. | Pode conciliar com `--apply`. Fica `SUCCEEDED/REFUNDED`. Se a cobrança era de uma conta, o caixa recebe o estorno uma vez só. |
| `NOT_REFUNDED` | O provedor tem o dinheiro e nada foi devolvido. | **Decisão sua.** Se o cliente deve receber, use "Tentar devolver de novo" na tela. Se não deve, veja "Quando o dinheiro fica". A ferramenta não devolve. |
| `UNKNOWN` | Credencial ausente, conta ou ambiente trocados, devolução parcial, disputa, busca incompleta, erro, ou contradição com o nosso banco. | **Decisão sua.** O campo `reason` diz o motivo. Se `ownerAttestable: true`, veja "Encerrar pela sua declaração". Senão, veja "Casos UNKNOWN". |

Uma busca vazia é uma foto daquele momento, na conta que recebeu. Ela não
cobre pagamentos em outra conta. Se tiver dúvida num `NEVER_CHARGED` por busca
(`reason = PROVIDER_NO_PAYMENT_FOR_REFERENCE`), confira a atividade daquele dia
no painel do Mercado Pago antes do `--apply`.

### Quando o dinheiro fica (`NOT_REFUNDED` sem devolução)

Pode acontecer de o dinheiro ser legitimamente seu, como num pagamento de
teste feito por você mesmo. **De propósito, não existe comando, nem nesta
ferramenta, para encerrar sem devolver um estorno cujo dinheiro foi
capturado.** "Encerrar sem devolver" também recusa quando há captura. Os
motivos:

- **Não há desfecho verdadeiro para gravar.** O estorno só conhece
  `REFUNDED` (devolvido) e `NOT_CAPTURED` (nada entrou). Gravar qualquer um
  dos dois sobre dinheiro que entrou e ficou seria uma mentira no relatório.
  Um terceiro desfecho exige mudar o banco e todas as telas e relatórios que
  leem estornos.
- **Ficar com o dinheiro é uma decisão de caixa e de nota.** Num pedido do
  link recusado ou expirado, o dinheiro não está em conta nenhuma. Ficar com
  ele é reconhecer uma receita sem venda, e isso pede um lançamento conferido
  por você, não um comando de banco.
- **A tela de estorno exige confirmação reforçada (step-up).** Uma ferramenta
  que roda com a senha do banco passaria por cima dessa confirmação, justamente
  na decisão de não devolver dinheiro de cliente.
- **Hoje não há nenhum caso.** Nenhum dos dez estornos mortos conhecidos teve
  dinheiro capturado.

Se acontecer, o estorno continua na fila de mortos, com o alerta aberto, e
isso é o certo: dinheiro de cliente com pedido de devolução pendente. Registre
a decisão (quem, quando, por quê, com o comprovante do PSP) e peça ao
desenvolvimento a ação de tela com step-up e o lançamento no caixa. Não use
"Tentar devolver de novo" para isso: ele devolveria o dinheiro.

## Passo a passo em produção

Rode de um clone no commit publicado, com as variáveis do serviço `api` só em
memória (por exemplo, `railway run --service <api> -- ...`). Como no
[runbook da DLQ](../dlq-runbook.md), `railway run` roda **local**: use a URL
pública do Postgres de produção em `DATABASE_URL`. Também são necessários
`SECRETS_MASTER_KEY` e `SECRETS_MASTER_KEY_VERSION` (e a chave anterior, se
houver), para abrir a credencial da filial. Um `.env` local não sobrescreve
variáveis já definidas no ambiente. Mesmo assim, confira o banco que aparece
no relatório.

1. **Leitura (sempre primeiro):**

   ```sh
   pnpm --filter api refunds:dead-letter-disposition --output=disposicao.json
   ```

   O arquivo recebe só o relatório (sem os logs do processo), legível só pelo
   seu usuário. Opcional: `--tenant=<id>` para uma conta só. Leia `summary` e,
   em cada item, `classification`, `reason`, `applicable` e `blockedReason`.

2. **Decida item a item.** Só os `applicable: true` podem ser conciliados.

3. **Conciliar os escolhidos:**

   ```sh
   pnpm --filter api refunds:dead-letter-disposition --apply \
     --output=conciliacao.json \
     --intent=<id1>,<id2> \
     --actor="<seu nome>" \
     --reason="Disposição conferida no PSP em <data>" \
     --confirm-db=<nome do banco da DATABASE_URL>
   ```

   A ferramenta lê o provedor de novo na hora de aplicar. Se a classe mudou,
   ela não aplica. Saída com código 1 quer dizer que algum item tem
   `action = APPLY_FAILED`. O `applyError` diz qual, e nada foi alterado nele.

4. **Rodar a leitura de novo.** Os conciliados somem da lista. Os que sobrarem
   são `NOT_REFUNDED`/`UNKNOWN`, à espera da sua decisão.

O relatório traz ids crus (os do Mercado Pago, para você achar no painel). Não
versione a saída como está: em evidência, troque os ids por SHA-256, como nos
recibos de `docs/releases/evidence/`.

## Os dez estornos mortos conhecidos

> **Leitura de 10/10/2026:** hoje são nove em `DEAD_LETTER` (o Pix de R$ 12,00
> já foi encerrado em 23/09) e oito são encerráveis pela declaração, não seis:
> o Pix de R$ 1,00 e o cartão de R$ 13,00 perderam a leitura do provedor porque
> a credencial da conta que recebeu não está mais disponível. Detalhe em
> [refund-deadletter-leitura-producao-2026-10-10.md](../releases/evidence/refund-deadletter-leitura-producao-2026-10-10.md).
> A tabela abaixo é a de 23/09.

Fonte: [recibo de 23/09](../releases/evidence/refund-deadletter-provider-audit-2026-09-23T19-13-59-663Z.json)
(ids em SHA-256 no recibo). Todas as dez cobranças estão `EXPIRED` no MaWall,
sem `paidAt`/`settledAt` e sem pagamento no razão. São tentativas abandonadas
de pedidos do link público, e não devoluções que o cliente esteja esperando.

| Intent (SHA-256) | Ambiente | Trilho | Valor | Erro final | Prova no provedor | Classe esperada |
| --- | --- | --- | ---: | --- | --- | --- |
| `f939d6cd…` | produção | Pix | R$ 1,00 | `REFUND_CHARGE_TARGET_CHANGED` | GET: `cancelled/expired`, sem aprovação, nada devolvido | `NEVER_CHARGED` |
| `b2eabf69…` | produção | Pix | R$ 12,00 | `REFUND_CHARGE_TARGET_CHANGED` | GET: `cancelled/expired`, sem aprovação, nada devolvido | `NEVER_CHARGED` |
| `24572819…` | produção | cartão | R$ 13,00 | `REFUND_PROVIDER_CHARGE_PENDING` | busca exata: zero resultados na conta original | `NEVER_CHARGED` (busca) |
| `b7bb92ce…` | sandbox | cartão | R$ 1,00 | `REFUND_PROVIDER_CHARGE_PENDING` | busca exata: zero resultados na conta sandbox | `NEVER_CHARGED` (busca) |
| `ed133ab5…` | produção | cartão | R$ 16,00 | `REFUND_PROVIDER_CHARGE_PENDING` | nenhuma: credencial do recebedor original ausente | `UNKNOWN` |
| `00a1e06c…`, `96ed4729…`, `6edba330…`, `fb92a939…` | produção | cartão | R$ 8,00 cada | `REFUND_PROVIDER_CHARGE_PENDING` | nenhuma: credencial do recebedor original ausente | `UNKNOWN` |
| `dea29342…` | produção | cartão | R$ 1,00 | `REFUND_PROVIDER_CHARGE_PENDING` | nenhuma: o recebedor gravado é o usuário de teste, sem credencial de produção | `UNKNOWN` |

Por que morreram:

- **Os dois Pix:** o provedor já dizia "cancelado". O código da época só
  fechava o estorno se a cobrança local ainda estivesse `PENDING`/`PAID`/
  `SETTLED`, e ela já estava `EXPIRED`. Foram oito tentativas sem saída. A
  correção é de 22/09 (`36abee4b`).
- **Os oito cartões:** a cobrança nunca recebeu id do provedor. O worker não
  tinha o que consultar (`REFUND_PROVIDER_CHARGE_PENDING`). A ferramenta usa a
  busca exata pela referência (`external_reference = id da cobrança`), que é
  como o MaWall cria todo pagamento.

### Casos UNKNOWN

Os seis `UNKNOWN` acima, e qualquer outro por credencial ausente
(`ORIGINAL_CREDENTIAL_UNAVAILABLE`) ou conta trocada
(`ORIGINAL_RECEIVER_OR_ENVIRONMENT_UNAVAILABLE`), têm dois caminhos. Prefira o
primeiro, se ainda for possível:

1. Reautorizar a conta original do Mercado Pago na filial e rodar a leitura de
   novo. Aí o estorno sai `NEVER_CHARGED` com prova do provedor.
2. Encerrar pela sua declaração, explicado abaixo.

Não use outra conta para decidir.

### Encerrar pela sua declaração (`OWNER_ATTESTED_NO_CHARGE`)

Este caminho existe para **exatamente os seis cartões** da tabela acima:
`ed133ab5…`, `00a1e06c…`, `96ed4729…`, `6edba330…`, `fb92a939…` e
`dea29342…`. É para eles, e para qualquer caso futuro igual: a conta que recebeu
não pode mais ser lida no Mercado Pago. Em 09/10/2026 você afirmou que recebeu
todos os estornos reais. Estas seis tentativas nunca foram cobradas pelo
MaWall.

A ferramenta só encerra quando **tudo** abaixo é verdade. Ela confere de novo,
sob trava, na hora de gravar:

- o relatório mostra `ownerAttestable: true`, ou seja, o PSP não pode ser lido
  na conta que recebeu (`providerReadBlockedBy`);
- a cobrança está `EXPIRED`, `FAILED` ou `CANCELLED`, sem `paidAt`, sem
  `settledAt` e sem pagamento no caixa;
- nenhum centavo consta como devolvido nesse estorno;
- a sua declaração cita o **id completo** do estorno.

Qualquer sinal de pagamento no nosso banco recusa, com declaração ou sem. O
resultado é `SUCCEEDED/NOT_CAPTURED`, zero devolvido, **sem** comprovante do
provedor (a declaração não é recibo do PSP). A auditoria
`payment.refund.dead_letter_owner_attested` guarda o SHA-256 do arquivo, o
tamanho, seu nome, o motivo e por que o PSP não pôde ser lido. Nada vai ao
provedor e nada muda no caixa.

**Como escrever a declaração.** Use um arquivo de texto simples (até 64 KB),
com os ids completos copiados da leitura (`refundIntentId`), um por linha:

```text
DECLARAÇÃO DO TITULAR — estornos mortos sem cobrança
Data: 09/10/2026
Titular: <seu nome completo>

Declaro que recebi todos os estornos reais dos meus pagamentos de teste e que
as tentativas de cartão abaixo nunca foram cobradas. Conferi a atividade da
conta que recebia em cada dia e não há cobrança desses valores.

<refundIntentId completo> — R$ 16,00 — 27/08/2026
<refundIntentId completo> — R$ 8,00 — 27/08/2026
<refundIntentId completo> — R$ 8,00 — 27/08/2026
<refundIntentId completo> — R$ 8,00 — 27/08/2026
<refundIntentId completo> — R$ 8,00 — 27/08/2026
<refundIntentId completo> — R$ 1,00 — 21/09/2026

Assinado: <seu nome>
```

Guarde o arquivo exatamente como foi usado: o SHA-256 gravado só confere com
ele, byte a byte. Ele tem seu nome, então não o versione. Para ver antes quem
seria encerrado, rode a leitura com a declaração: nada é gravado.

```sh
pnpm --filter api refunds:dead-letter-disposition \
  --owner-statement-file=declaracao.txt --output=previa.json

pnpm --filter api refunds:dead-letter-disposition --apply \
  --owner-statement-file=declaracao.txt \
  --intent=<os seis ids> \
  --actor="<seu nome>" \
  --reason="Declaração do titular de 09/10/2026" \
  --confirm-db=<nome do banco da DATABASE_URL> \
  --output=declaracao-aplicada.json
```

Se um id da lista não estiver na declaração, ele sai com
`APPLY_FAILED / OWNER_STATEMENT_DOES_NOT_NAME_INTENT` e não muda. Se o PSP
voltar a ser legível para um deles, a ferramenta usa a prova do provedor, não a
declaração.

Para os demais motivos de `UNKNOWN` (devolução parcial, disputa, busca
incompleta, erro do provedor ou contradição com o nosso banco), não há
declaração que sirva: abra o pagamento no painel do Mercado Pago e decida com o
desenvolvimento. Para os demais motivos (devolução parcial,
disputa, busca incompleta, erro do provedor ou contradição com o nosso banco),
não concilie: abra o pagamento no painel do Mercado Pago e decida com o
desenvolvimento.

## Os 16 avisos de outbox

Há oito `payment.refund.requested` em `DEAD_LETTER` e oito
`payment.refund.dead_lettered` em `PENDING`
([pré-voo de 23/09](../releases/evidence/financial-sweep-preflight-2026-09-23T19-21-20-349Z.json)).
Pelos horários, eles são os avisos dos oito primeiros estornos mortos, criados
entre 27 e 28/08. O recibo não guarda os ids dos agregados, então o pareamento
é por horário. Os avisos foram enviados para um tópico que nunca existiu (o
defeito está descrito em `refund-intent.service.ts`). Os sucessores ficaram
presos atrás do primeiro aviso da mesma partição.

**Eles não movem dinheiro.** São notificações do tópico de faturamento, e
nenhum consumidor deles chama o provedor. A ferramenta só os lista
(`outbox` em cada item e `unpublishedRefundOutbox`). Não os redirija: o redrive
publicaria avisos velhos de um estorno já conciliado. O descarte deles segue o
bloqueio `BLK-DLQ-AUTH-001`.

## Conferir o estorno Pix real de 25/09 (pagamento 180817615060)

O estorno Pix que você mostrou em captura de tela ainda não tem leitura do
PSP nem do banco. A ferramenta tem uma verificação de **um** pagamento, só de
leitura: um GET no Mercado Pago, na conta que recebeu, e leituras no banco.
Ela não escreve nada, nem no PSP nem no banco.

```sh
pnpm --filter api refunds:dead-letter-disposition \
  --verify-payment=180817615060 --output=verificacao-pix-180817615060.json
```

O relatório traz a cobrança local, o `RefundIntent` (se existir), as
compensações no caixa e o que o PSP disse. O `verdict` diz:

| Veredito | Significado | O que fazer |
| --- | --- | --- |
| `CONFIRMED_REFUNDED_ONCE` | O PSP devolveu o valor inteiro. O estorno está `SUCCEEDED/REFUNDED` e o caixa tem **uma** compensação do mesmo valor (ou nenhuma, se era pré-pago do link). | Nada. Guarde o relatório como prova. A ferramenta termina com código 0. |
| `PSP_REFUNDED_RECORDED_OUTSIDE_INTENT` | Devolvido no painel, sem estorno pedido pelo MaWall. A cobrança virou `CHARGED_BACK` e o caixa recebeu o estorno forçado uma vez (runbook de chargeback). | Nada a corrigir: o dinheiro saiu uma vez e foi registrado uma vez. O MaWall recusa pedir essa devolução de novo. |
| `PSP_REFUNDED_LOCAL_INCOMPLETE` | O PSP devolveu, mas o MaWall ainda não terminou de registrar. | Se o estorno estiver morto, rode a disposição: ele sai `ALREADY_REFUNDED_AT_PSP` e é conciliado sem POST. |
| `LEDGER_MISMATCH` | O caixa não bate com uma devolução (nenhuma ou mais de uma compensação, ou outro valor). | Não mexa. Chame o desenvolvimento com o relatório. |
| `PSP_NOT_REFUNDED` | O PSP não mostra a devolução. | Confira o painel. Contradiz a captura de tela de 25/09. |
| `UNVERIFIABLE` | Não deu para ler com segurança (`reason` diz por quê, por exemplo credencial ausente ou valor devolvido diferente do cobrado). | Resolva a causa e rode de novo. |

Qualquer veredito diferente de `CONFIRMED_REFUNDED_ONCE` termina com código 1,
para não passar despercebido. `PSP_REFUNDED_RECORDED_OUTSIDE_INTENT` também,
mas ali está tudo certo: leia a tabela.

## Como confirmar o fechamento

- A leitura não traz mais nenhum dos conciliados, e `summary` mostra só o que
  ficou para a sua decisão.
- Cada conciliado tem uma linha de auditoria
  `payment.refund.dead_letter_reconciled` com `providerMoneyMovement: false`,
  seu nome e o motivo. Cada encerrado pela declaração tem
  `payment.refund.dead_letter_owner_attested` com o SHA-256 do arquivo.
- A verificação do Pix 180817615060 deu `CONFIRMED_REFUNDED_ONCE` ou
  `PSP_REFUNDED_RECORDED_OUTSIDE_INTENT`.
- O alerta crítico "Estorno Pix exige conciliacao" daquele estorno está
  resolvido, com o motivo da conciliação.
- Em "Dinheiro preso" (`REFUND_DEAD_LETTER`), a cobrança não aparece mais.
- No painel do Mercado Pago, nenhuma devolução nova foi criada nesse período.

## O que impede a segunda devolução daqui para frente

O worker de estorno não manda devolução nos casos abaixo. Ele tenta de novo e,
se o caso não se resolver, o estorno vai para a fila de mortos e o alerta
avisa você:

- O provedor já mostra valor devolvido (inclusive parcial, feito no painel)
  ou uma devolução em andamento (`REFUND_PROVIDER_REFUND_ALREADY_STARTED`).
- O caixa já tem estorno lançado para esse pagamento, por exemplo dinheiro
  devolvido no balcão (`REFUND_LEDGER_ALREADY_REVERSED`).
- O valor do pagamento no caixa é menor que o do estorno
  (`REFUND_LEDGER_BALANCE_SHORT`).

Quando o provedor já mostra a devolução inteira, o worker só registra o que
aconteceu, sem POST. A chave de idempotência é sempre `refund-intent:<id>`, a
mesma em toda tentativa, redrive ou reinício. Se o processo cair entre o
lançamento no caixa e a conclusão, a próxima tentativa reconhece o lançamento
pela chave e não lança de novo.
