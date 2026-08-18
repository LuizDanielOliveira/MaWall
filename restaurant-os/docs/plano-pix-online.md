# Plano — Pix online ponta a ponta (PagSeguro)

**17/08/2026.** Investigação fechada contra o código, não contra a memória.

---

## O que esta investigação mudou

Eu ia escrever um tutorial de integração. O código não precisa de um.

**A integração está construída e testada** — 83 testes no módulo de pagamentos,
cobrindo cliente, webhook, estorno, reconciliação, cobrança em conta e cobrança
em ticket público. Três coisas que eu tratava como bloqueio não bloqueiam mais:
`billId` virou opcional, `refundPixCharge` existe, e o ticket público tem
relação própria com a cobrança.

O que falta é outra coisa — e **duas delas eu só descobri lendo o caixa**:

| # | O que falta | Quem faz |
|---|---|---|
| 0 | A credencial PagSeguro (KYC + token) | **Você** — parede externa `BLK-PIX-001` |
| 1 | `PIX_ONLINE` não existe como forma de pagamento | Eu — código novo |
| 2 | A taxa e a data de liquidação são invisíveis | Eu — código novo |
| 3 | Certificação PX-01/PX-02 para derrubar a parede de produção | Eu — auditoria + doc |

---

## Mapa: o caminho do dinheiro hoje

| Etapa | Onde vive | Estado |
|---|---|---|
| Cobrança nasce na **loja pública** | `public-order.service.ts:1342` → `createTicketPixCharge` | OK |
| Cobrança nasce na **mesa/PDV** | `POST /payments/bills/:billId/pix-charges` | OK |
| Cliente vê QR e copia-e-cola | `PaymentPanel.tsx` (PDV) · `DoneScreen.tsx` (loja) | OK |
| Sistema descobre o pagamento | `POST /payments/webhooks/pagseguro` + reconsulta autenticada | OK |
| Rede de segurança | `pix-charge-reconciler.monitor.ts` | OK |
| Cobrança migra do ticket para a conta no aceite | `public-order-inbox.service.ts:863` (mesma transação) | OK |
| Estorno automático | `refund-intent.service.ts` (PX-02), validado por centavo | OK |
| **Dinheiro entra na contabilidade** | `payment-charges.service.ts:722` → `PIX_EXTERNAL` | **etapa 1** |
| **Taxa e depósito** | não existe | **etapa 2** |
| Parede de produção | `release-capabilities.ts:107` `PX_01_PX_02_NOT_CERTIFIED` | **etapa 3** |

O desenho do webhook merece nota: **o corpo não tem autoridade nenhuma.** Ele
entrega só uma referência, e o servidor reconsulta o PagSeguro autenticado.
Webhook forjado não marca nada como pago. Isso já está certo.

---

## Etapa 0 — A credencial (só você)

Registrada como `BLK-PIX-001`, estado `BLOCKED_EXTERNAL_TOKEN`, dono
Owner/Finance (`docs/program/blockers.md`).

1. Conta PagBank/PagSeguro com **KYC concluído** no CNPJ da empresa.
2. Gerar o token de API: PagBank → Vendas → Integrações → Token.
3. Railway → serviço da API → Variables:
   `PAGSEGURO_TOKEN=<token>` e `PAGSEGURO_ENV=sandbox`.
4. Registrar o webhook no PagSeguro:
   `https://<sua-api>/api/payments/webhooks/pagseguro`

**Não cole o token em chat nenhum — nem aqui.** Digite direto no painel.

Sandbox é o padrão do schema; produção exige opt-in explícito. Sem token o
gateway responde `ServiceUnavailable`, o reconciliador vira no-op e **nenhuma
chamada de rede sai** — falha fechada, por desenho (`pagseguro.client.ts:84-92`).

A rota do webhook responde 404 enquanto não houver credencial. Configure na
ordem acima.

---

## Etapa 1 — `PIX_ONLINE` precisa existir · a descoberta

Hoje, quando uma cobrança online liquida, ela entra na conta como
`PIX_EXTERNAL` (`payment-charges.service.ts:722`).

`PIX_EXTERNAL` significa uma coisa específica no sistema: **o cliente mandou um
Pix direto para a chave da casa.** Esse dinheiro cai na conta bancária do dono,
aparece no extrato Pix dele no mesmo dia, e não tem taxa.

Pix online pelo PagSeguro é outro dinheiro:

| | `PIX_EXTERNAL` | Pix online |
|---|---|---|
| Cai onde | conta bancária do dono | conta PagSeguro |
| Aparece no extrato Pix | sim, no dia | **não** |
| Taxa | zero | MDR do provedor |
| Confere contra | extrato Pix | extrato PagSeguro |

E `PIX_EXTERNAL` está em `reconciliationMethods`
(`cash-registers.service.ts:47`) — a lista do que o operador **confere no
fechamento**. Ou seja: ele vai conferir um total que inclui dinheiro que não
está no extrato dele.

### O sistema já resolveu esse problema uma vez

O comentário de `CHANNEL_PREPAID` no schema descreve exatamente esta falha,
para o caso do iFood:

> "Reusar `CREDIT_MACHINE` ou `PIX_EXTERNAL` injetaria na conciliação da
> adquirente e do Pix do dono um valor que nunca passou por nenhuma das duas —
> o operador fecharia o caixa com uma diferença que não existe no extrato."

Uma ressalva de honestidade: o comentário em `public-order-inbox.service.ts:851`
diz que a liquidação "soma sem resto". **Isso é verdade** — sobre o saldo da
conta, que fecha inteiro. A conciliação bancária é um problema diferente, e é
esse que continua aberto.

### O que fazer

1. `PIX_ONLINE` no enum `PaymentMethod`, com o mesmo tipo de comentário que
   `CHANNEL_PREPAID` ganhou — dizendo onde o dinheiro está.
2. Migração Prisma (adicionar valor a enum é aditivo, sem downtime).
3. Os **8 `Record<PaymentMethod, …>`** vão parar de compilar. Isso é o recurso
   funcionando: o compilador obriga cada consumidor a decidir — autoridade de
   pagamento, busca, fechamento, rótulos, documentos, relatórios.
4. `payment-charges.service.ts:722` passa a registrar `PIX_ONLINE`.
5. **Fora** de `reconciliationMethods` — não se confere na gaveta o que está
   no gateway.
6. `reports.service.ts:1210` ganha `pixOnlineCents` ao lado de `pixExternalCents`.

Conta como recebido para o saldo da conta; **não** como dinheiro da casa no
fechamento do turno — exatamente o tratamento de `CHANNEL_PREPAID`.

---

## Etapa 2 — Taxa e liquidação

`PaymentCharge` guarda `amountCents` e mais nada sobre dinheiro. O cliente lê
**um único** campo financeiro da resposta do PagBank: `amount.summary.refunded`
(`pagseguro.client.ts:26`).

Consequência: você vende R$ 100, o PagSeguro deposita menos, e o sistema não
sabe quanto nem quando. A receita bruta está certa — a taxa é despesa, não
receita a menos. O que não dá para fazer é **fechar o mês**: ninguém consegue
casar "o que o PagSeguro depositou" com "o que a gente vendeu".

**O que fazer:** `feeCents`, `netCents` e `settlementDate` em `PaymentCharge`,
preenchidos na liquidação quando a resposta trouxer. Quando não trouxer, ficam
nulos e a conciliação é pelo extrato — nulo honesto é melhor que zero mentiroso,
que é a mesma regra do `conversionPercent` do funil.

Isso responde "quanto o Pix online me custou este mês", que hoje é impossível.

---

## Etapa 3 — Certificação PX-01/PX-02

Em produção o Pix está atrás de uma parede explícita:

```ts
// release-capabilities.ts:107
PUBLIC_PIX_ONLINE: 'PX_01_PX_02_NOT_CERTIFIED'
```

Não é bug — é trava de release, e ela funciona: `public-order-inbox.service.ts:616`
recusa até uma cobrança antiga, para que aceitar não materialize comida nem
mova dinheiro sem certificação.

**Existe precedente exato.** As entregas saíram desta mesma parede em 14/08 com
um documento que mapeia cada item de aceite para um teste, com arquivo e linha
(`docs/releases/dl01-certification-2026-08-14.md`), e lista explicitamente o que
**continua** bloqueado. É o formato que eu vou copiar.

As quatro evidências que o registro do bloqueio exige — **charge limitada,
callback perdido, refund, reconciliação D+1** — batem com o que os 83 testes já
cobrem. O trabalho é auditar item a item, escrever o que faltar, e produzir o
documento.

---

## Etapa 4 — Sandbox ponta a ponta

Com sua credencial de sandbox, os cinco caminhos que importam:

1. Pedido na loja → QR aparece → paga → status vira pago sozinho
2. Pedido na mesa → QR no PDV → paga → conta fecha
3. **Webhook perdido** → reconciliador acha em até um ciclo
4. **Expiração** → cobrança morre, pedido não materializa
5. **Recusa/cancelamento** → estorno automático, validado por centavo

---

## Etapa 5 — Produção

`PAGSEGURO_ENV=production` + token de produção + parede removida com o
documento da etapa 3. Nesta ordem.

---

## Ordem e paralelismo

Sua etapa 0 **não bloqueia** as etapas 1, 2 e 3 — elas são código e auditoria,
e rodam contra o transporte falso e os goldens que já existem. A credencial só é
necessária na etapa 4.

```
VOCÊ:  [0] credencial + KYC ─────────────────────┐
                                                 v
EU:    [1] PIX_ONLINE  [2] taxa  [3] certificação → [4] sandbox → [5] produção
```

Se você começar o KYC hoje, provavelmente as etapas 1–3 estarão prontas quando
o token chegar.

---

## O que este plano NÃO faz

- **Cartão de crédito online.** O adapter é Pix. Cartão é outro escopo.
- **Split de pagamento entre filiais.** Uma conta PagSeguro por tenant.
- **Antecipação de recebíveis.** Decisão financeira, não técnica.
