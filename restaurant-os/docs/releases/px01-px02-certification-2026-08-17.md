# PX-01/PX-02 — Auditoria de certificação do Pix online (2026-08-17)

Escopo: a parede `PUBLIC_PIX_ONLINE: 'PX_01_PX_02_NOT_CERTIFIED'` em
`config/release-capabilities.ts`. Aceite: `BLK-PIX-001`
(`docs/program/blockers.md:136`), cuja **evidência que fecha** tem quatro itens
nomeados: *charge limitada, callback perdido, refund e reconciliação D+1*.

**Resultado: 3 dos 4 itens estão provados. O quarto não está — e não é falta de
teste, é falta de endpoint.** Este documento mapeia os três, nomeia o quarto com
a causa, e por isso **não remove a parede por si só**. As duas saídas possíveis
estão na seção final.

Caminhos relativos a `services/api/src` salvo indicação.

## Mapa aceite → teste

### 1. Charge limitada — PROVADO

Nenhuma cobrança nasce acima do que é devido, e nenhum toque repetido cria um
segundo QR para o mesmo dinheiro.

| Aceite | Evidência (arquivo:linha) |
| --- | --- |
| Cobrança acima do saldo é recusada | `payments/payment-charges.service.spec.ts:157` |
| Quinhão maior que a conta com desconto não gera QR a maior | `payments/payment-charges.service.spec.ts:238` |
| Saldo sem quinhão acima do não alocado é recusado | `payments/payment-charges.service.spec.ts:201`; parte já paga volta a exigir a escolha: `:219` |
| Conta `OPEN` não recebe no provedor antes do domínio | `payments/payment-charges.service.spec.ts:277` |
| Segundo toque reusa a MESMA cobrança, nunca um segundo QR | `payments/payment-charges.service.spec.ts:287`; isolamento por split: `:312`; sobre o ticket público: `payments/public-order-prepayment.contract.spec.ts:354` |
| Valor diferente do total do pedido é recusado em voz alta | `payments/public-order-prepayment.contract.spec.ts:391` |
| Ticket já revisado ou vencido não aceita cobrança, e nada chega ao provedor | `payments/public-order-prepayment.contract.spec.ts:370` e `:381` |
| Resposta ambígua do provedor mantém a intenção `PENDING` | `payments/payment-charges.service.spec.ts:342` |

### 2. Callback perdido — PROVADO

| Aceite | Evidência (arquivo:linha) |
| --- | --- |
| Webhook perdido: o reconciliador acha a cobrança paga e converge | `payments/pagseguro-pix.contract.spec.ts:794` (com idempotência); ciclo de vida contra Postgres real: `payments/pix-charge-lifecycle.integration.spec.ts` |
| Webhook entregue duas vezes liquida UMA vez | `payments/pagseguro-pix.contract.spec.ts:701` |
| Webhook que chega ANTES do QR existir é inócuo | `payments/pagseguro-pix.contract.spec.ts:719` |
| Timeout pós-criação: retentativa com a MESMA chave, nunca segundo QR | `payments/pagseguro-pix.contract.spec.ts:745` |
| Consulta envenenada NUNCA expira uma cobrança vencida com dinheiro dentro | `payments/pagseguro-pix.contract.spec.ts:779` |
| Corpo do webhook não tem autoridade: só aponta qual cobrança reconsultar | `payments/pagseguro-webhook.controller.spec.ts:18`; default-off sem credencial: `:5`; corpo ilegível não chama o provedor: `:36` |
| Sem token, o reconciliador é no-op absoluto — nenhuma chamada de rede | `payments/pagseguro-pix.contract.spec.ts:859`; opt-in textual (nem `auto` liga): `payments/pix-charge-reconciler.monitor.spec.ts:27` |
| Falha na varredura não derruba o monitor | `payments/pix-charge-reconciler.monitor.spec.ts:65`; consulta fora do ar conta como `failed` sem travar: `payments/pagseguro-pix.contract.spec.ts:818` |

**Correção aplicada nesta auditoria.** O callback nunca sairia: `createPixCharge`
não declarava `notification_urls` no pedido, e o painel de sandbox do PagBank não
tem cadastro de webhook. Na prática o único caminho de descoberta era a varredura
— funciona, mas troca segundos por um ciclo inteiro e deixa o caminho do webhook
sem exercício algum até produção. Agora a URL viaja no pedido
(`PAGSEGURO_WEBHOOK_URL`, opcional; ausente, o corpo sai como antes):
`payments/pagseguro-pix.contract.spec.ts:98`, `:117` (nunca adivinha uma URL) e
`:182` (texto claro é ignorado).

### 3. Refund — PROVADO

| Aceite | Evidência (arquivo:linha) |
| --- | --- |
| Estorno aceito devolve o comprovante `CANCELED` | `payments/pagseguro-pix.contract.spec.ts:223` |
| Comprovante com valor divergente é `MISMATCH`, nunca comprovante | `payments/pagseguro-pix.contract.spec.ts:358` |
| Cancel parcial que mantém a charge `PAID` vale quando o valor bate | `payments/pagseguro-pix.contract.spec.ts:379`; `PAID` sem nada estornado não vira comprovante: `:396` |
| 2xx sem `summary.refunded` legível é desfecho não validável (retryable) | `payments/pagseguro-pix.contract.spec.ts:417` |
| Request de estorno é durável e não toca o PSP | `payments/refund-intent.service.spec.ts:60`; pedido recusado enfileira com ZERO chamada: `payments/public-order-prepayment.contract.spec.ts:525` |
| Crash entre PSP e commit não faz segundo refund | `payments/refund-intent.service.spec.ts:154` |
| Esgotar tentativas vai para DLQ com alerta crítico | `payments/refund-intent.service.spec.ts:259` |
| Estorno interrompido em `SETTLED` entra na fila como `requiresManual` | `payments/pagseguro-pix.contract.spec.ts:832` |
| 401/429/5xx/poison/drift no estorno saem CLASSIFICADOS | `payments/pagseguro-pix.contract.spec.ts:274`, `:296`, `:317`, `:339`, `:479` |

### 4. Reconciliação D+1 — **NÃO PROVADO**

Não é lacuna de teste. É lacuna de **capacidade**, e a auditoria encontrou a
causa em dois lugares que se explicam:

- `payments/pagseguro.client.ts` expõe três operações — criar, consultar,
  estornar. **Não há endpoint de extrato.** Sem extrato não existe o outro lado
  da conciliação: dá para afirmar o que o sistema registrou, não o que o
  PagSeguro depositou.
- A resposta de consulta que o sistema já faz devolve `amount.summary` com
  `total`, `paid` e `refunded` — e **nenhum campo de taxa ou de liquidação**
  (golden versionado: `test/fixtures/providers/pagseguro/order-paid.json`).

O reconciliador existente (`payments/pix-charge-reconciler.monitor.ts`) é
frequentemente confundido com este item e **não é ele**: ele converge o *estado
local* contra o provedor (cobrança paga lá, pendente aqui). Conciliação D+1 é
outra pergunta — casar o *depósito* com a *venda*.

O que esta auditoria entregou para quando o endpoint existir: as colunas
`feeCents`, `netCents` e `settlementDate` em `PaymentCharge`
(`prisma/migrations/20260817233000_taxa_e_liquidacao_da_cobranca`), preenchidas
na liquidação **somente com o que o provedor afirmar**. Nascem nulas e é isso
que os testes travam — `payments/pagseguro-pix.contract.spec.ts:139` e
`payments/payment-charges.service.spec.ts:426` provam que taxa ausente **não**
vira zero nem líquido derivado do bruto. Zero afirmaria "o gateway não reteve
nada", que é exatamente o significado de `PIX_EXTERNAL` e exatamente o que esta
cobrança não é.

## Separação do dinheiro — pré-requisito que não estava no aceite

O aceite do `BLK-PIX-001` não pede, mas nenhuma das três provas acima teria
valor operacional sem isto: até esta data a cobrança liquidava como
`PIX_EXTERNAL`, que significa *o cliente transferiu para a chave da casa* — cai
na conta bancária do dono, no mesmo dia, sem taxa. Como `PIX_EXTERNAL` está em
`reconciliationMethods` (`cash-registers/cash-registers.service.ts:61`), o
operador fechava o turno conferindo, contra um extrato onde o valor não aparece,
dinheiro que nunca tocou.

`PIX_ONLINE` (`prisma/migrations/20260817230000_pix_online_metodo_proprio`) é o
mesmo remédio que `CHANNEL_PREPAID` recebeu para o iFood, e fica **fora** de
`reconciliationMethods`. Provas:

- `payments/payment-charges.service.spec.ts:386` — a liquidação NUNCA registra
  `PIX_EXTERNAL` (asserção negativa deliberada: o jeito de reintroduzir a falha é
  alguém "completar" o enum no lugar errado).
- `payments/public-order-prepayment.contract.spec.ts:631` — o caminho canônico do
  aceite herda a mesma separação.
- `payments/pix-charge-lifecycle.integration.spec.ts:216` e `:877` — a separação
  atravessando Postgres real, o que também prova que a migração do enum
  acompanhou o schema.

Sem backfill, e de propósito: as cobranças já liquidadas continuam
`PIX_EXTERNAL`, porque o turno em que entraram já foi conferido e fechado com
aquele total.

## As duas saídas desta parede

O histórico em `config/release-capabilities.ts` registra que sair daqui tem duas
formas, e elas **não** são a mesma coisa:

1. **Por certificação**, com documento que mapeia aceite → teste — foi o caso de
   `DELIVERY_ENABLED` (`dl01-certification-2026-08-14.md`) e do teto de `AI_MODE`
   (`ai01-readonly-certification-2026-08-14.md`).
2. **Por decisão do dono, sem certificação**, com o risco registrado por escrito
   — foi o caso de `IFOOD_ENABLED` e `INTEGRATION_WRITES_ENABLED`
   (`int01-owner-release-2026-08-16.md`).

**Este documento sustenta a saída 1 para três dos quatro itens, e não sustenta o
quarto.** A analogia com o DL-01 não fecha: lá, a metade certificada era o módulo
*administrativo* e a metade pública seguiu na parede. Aqui `PUBLIC_PIX_ONLINE`
**é** a superfície pública, e o item aberto é justamente sobre dinheiro público —
o dono não conseguiria casar o depósito do PagSeguro com o que foi vendido.

O risco concreto da saída 2, para constar por escrito: cliente paga no link,
recebe a comida, e o dono não tem como provar contra o extrato do gateway quanto
entrou nem quando. A receita bruta permanece correta; o fechamento do mês, não.

**O que não depende desta decisão.** O Pix de mesa/PDV
(`POST /payments/bills/:billId/pix-charges`) **não** é barrado por
`PUBLIC_PIX_ONLINE` — só o link público é. O caminho inteiro do dinheiro (QR →
pagamento → conta fecha → estorno) pode ser exercido em sandbox hoje, com
credencial, sem tocar nesta parede.

## Catálogo

- `config/release-capabilities.ts`: `PUBLIC_PIX_ONLINE` **permanece** em
  `BETA_BLOCKED_CONDITIONAL_CAPABILITIES` com `PX_01_PX_02_NOT_CERTIFIED`.
- `config/env.schema.ts`: `PAGSEGURO_WEBHOOK_URL` (opcional, `https` obrigatório).
- Enum `PaymentMethod` ganha `PIX_ONLINE`; `reports.service.ts` ganha
  `pixOnlineCents` ao lado de `pixExternalCents`.
- Web: `PaymentMethod` sincronizado e os quatro `Record<PaymentMethod, …>`
  atualizados; rótulos em `pt-BR` e `en-US`. `PIX_ONLINE` não entra em nenhuma
  lista de "registrar pagamento" — ele nasce do gateway, nunca de uma escolha do
  operador.

## O que continua preso na credencial (`BLK-PIX-001`)

Nada acima substitui a homologação. Seguem sem prova até existir token real:

- **Qual é a forma real do bloco de taxa**, se é que o provedor a envia na
  consulta. O parser reconhece as formas plausíveis e devolve nulo para o resto
  — a primeira resposta de sandbox real resolve a pergunta.
- **Se o `notification_urls` declarado no pedido é honrado** pelo sandbox.
- **Qual das duas semânticas de cancel** o provedor usa de fato
  (`payments/pagseguro.client.ts`, `refundPixCharge`).
- **Reconciliação D+1**, que precisa do endpoint de extrato que não existe.
