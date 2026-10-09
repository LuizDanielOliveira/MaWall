# Estornos mortos (DEAD_LETTER): disposição sem segunda devolução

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
| `UNKNOWN` | Credencial ausente, conta ou ambiente trocados, devolução parcial, disputa, busca incompleta, erro, ou contradição com o nosso banco. | **Decisão sua.** O campo `reason` diz o motivo. Veja "Casos UNKNOWN". |

Uma busca vazia é uma foto daquele momento, na conta que recebeu. Ela não
cobre pagamentos em outra conta. Se tiver dúvida num `NEVER_CHARGED` por busca
(`reason = PROVIDER_NO_PAYMENT_FOR_REFERENCE`), confira a atividade daquele dia
no painel do Mercado Pago antes do `--apply`.

### Quando o dinheiro fica (`NOT_REFUNDED` sem devolução)

Pode acontecer de o dinheiro ser legitimamente seu, como num pagamento de
teste feito por você mesmo. Hoje o produto não tem comando para encerrar sem
devolver um estorno cujo dinheiro foi capturado. "Encerrar sem devolver" recusa
de propósito quando há captura. Nesse caso, o estorno continua na fila de
mortos, com o alerta aberto. Registre a decisão (quem, quando, por quê) e peça
ao desenvolvimento o caminho de encerramento com o lançamento correspondente
no caixa. Não use "Tentar devolver de novo" para isso: ele devolveria o
dinheiro.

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
(`ORIGINAL_RECEIVER_OR_ENVIRONMENT_UNAVAILABLE`), têm dois caminhos:

1. Reautorizar a conta original do Mercado Pago na filial e rodar a leitura de
   novo.
2. Conferir no extrato dessa conta que não houve cobrança daquele valor no
   dia. Depois, encerrar pela tela com "Encerrar sem devolver" (motivo
   `SEM_CAPTURA`). Esse comando continua recusando se houver qualquer sinal
   local de pagamento.

Não use outra conta para decidir. Para os demais motivos (devolução parcial,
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

## Como confirmar o fechamento

- A leitura não traz mais nenhum dos conciliados, e `summary` mostra só o que
  ficou para a sua decisão.
- Cada conciliado tem uma linha de auditoria
  `payment.refund.dead_letter_reconciled` com `providerMoneyMovement: false`,
  seu nome e o motivo.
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
