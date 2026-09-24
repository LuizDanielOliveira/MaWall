# Recuperação financeira e observação produtiva — 23/09/2026

Base de produção observada: `6d720b20a8366733af505ab9eff321d24b9018c9`.
A correção descrita abaixo foi validada na working tree de
`codex/go-ifood-onboarding-20260923`; ainda precisa ser vinculada ao SHA publicado.
Esta evidência não concede GO financeiro externo.

## Correção com reprodução do defeito

Uma cobrança que já havia entrado em disputa só recebia o resultado final
por webhook. Se o último aviso se perdesse, ela ficava `DISPUTED`, pois esse
estado não era selecionado pelo job `payment.reconcile` e a rotina retornava
antes de consultar o provedor.

Três testes novos reproduziram o defeito contra PostgreSQL descartável:
**3 falharam e os 23 testes existentes passaram** no código anterior. A correção
inclui apenas disputas abertas na recuperação; pagamentos `SETTLED` continuam
fora do polling. A consulta usa a conta, filial e ambiente autoritativos já
validados pelo serviço. Mediação inconclusiva não gera liquidação ou reversão.
Cada tentativa de disputa atualiza o instante da linha com CAS sobre o estado e
versão lidos, para que uma disputa longa ou indisponibilidade do PSP não ocupe
sempre a primeira posição do lote. Essa atualização não altera dinheiro/status.

Resultado final: **28/28 testes PostgreSQL**, incluindo os cinco novos casos:

- Disputa ganha sem callback final, sem duplicar pagamento.
- Chargeback sem callback final, com uma única reversão; reentrega é idempotente.
- Mediação ainda aberta permanece visível, sem inventar resultado.
- Falha de transporte preserva a disputa e permite recuperação na próxima execução.
- Um lote limitado a um item avança para a próxima disputa, sem monopólio da anterior.

Também passaram **85/85 testes em seis suites unitárias** de disputa,
reconciliação de cartão, estorno, consumidor da fila e recuperação dos dois
trilhos do pedido público. ESLint passou nos dois arquivos alterados.
O recibo [financial-recovery-go-2026-09-23.json](financial-recovery-go-2026-09-23.json)
registra horários e hashes. Banco/Prisma/tenant guard foram reais; PSPs foram
doubles. O cluster privado foi encerrado e removido. Nenhuma chamada financeira
real foi feita durante esses ensaios.

## O que foi reconfirmado em produção, somente leitura

- [Mercado Pago às 08:25 UTC](payment-provider-readonly-2026-09-23T08-25-15-565Z.json):
  quatro Pix históricos de R$ 6, R$ 51, R$ 12 e R$ 13 seguem aprovados, em modo
  real, com valor, moeda, referência e recebedor corretos. O cartão de R$ 1
  está integralmente devolvido.
- [Estorno e razão às 08:30 UTC](refund-live-confirmation-2026-09-23T08-30-51-736Z.json):
  um intent `SUCCEEDED/REFUNDED`, uma tentativa e exatamente uma reversão de
  100 centavos; GET do provedor confirma `refunded`, também em 100 centavos.
  `PaymentCharge.status=SETTLED` conserva a liquidação original; a devolução é
  comprovada pelo intent e pelo lançamento de reversão, sem apagar o pagamento.
- [Fila às 08:26 UTC](payment-queue-readonly-2026-09-23T08-26-34-785Z.json):
  execuções naturais de `payment.reconcile` às 08:19 e 08:24 e de
  `public-order.expire` às 08:20. A
  [classificação às 08:28 UTC](financial-queue-classification-2026-09-23.json)
  confirma `executed=true` e zero falhas/pendências financeiras no resultado
  mais recente; zero trabalhos de estorno devidos foram reclamados naquele ciclo.

As consultas ao banco usaram transações somente leitura; no PSP, apenas GET.
Não foram iniciados novos pagamentos, estornos, contestações, jobs ou redrives.
Credenciais e respostas brutas do PSP não foram persistidas nos recibos.

## Limites e pendências externas

O bom resultado de uma fila vazia não prova processamento de uma falha real.
O [inventário do banco](payment-operations-readonly-2026-09-23T08-25-39-296Z.json)
encontra nove intents produtivos em `DEAD_LETTER` e um sandbox. Nas classes
observadas, as cobranças estão expiradas e não têm captura registrada localmente;
isso, sozinho, não autoriza afirmar ausência de captura no provedor nem encerrar
esses intents. É necessária conferência individual da origem e decisão auditada.

A DLQ geral conserva 71.042 envelopes. A amostra de cem envelopes e 118 falhas
contém outbox, projeções, alertas e captura de carga, com falhas históricas de
julho a setembro; não contém um job financeiro nessa amostra. Isso não é um
censo completo nem justificativa para apagar a fila. Nenhum registro foi removido.

Continuam sem prova externa completa: desafio 3DS, confirmação explícita de
frictionless, recusa real vinculada ao recebedor atual, replay controlado no PSP,
Pix devolvido, extrato/liquidação D+1 conciliados automaticamente, abertura e
encerramento externos de disputa e recuperação operacional da DLQ. A observação
produtiva não contém `threeDSStatus` preenchido. Uma aprovação comum não foi
rotulada como teste 3DS.

A correção recupera o **último** callback perdido de uma disputa conhecida;
não descobre uma disputa cuja primeira notificação nunca chegou. Descoberta
independente exige conciliação/extrato do provedor, ainda pendente. Ensaios locais
não são usados para declarar esses itens externos concluídos.
