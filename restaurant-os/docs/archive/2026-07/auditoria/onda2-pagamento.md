Investigation complete. Findings below.

---

## 1. Métodos de pagamento que o sistema já modela

`services/api/prisma/schema.prisma:82-90` — enum único, usado por `ExternalPaymentRecord.method`, `DeliveryOrder.paymentMethod` e `CashMethodReconciliation.method`:

| Valor | Semântica real no código |
|---|---|
| `CASH` | único que aceita `tenderedCents > amountCents` (`bills.service.ts:1345-1352`) e único que alimenta `expectedCashCents` da gaveta (`cash-registers.service.ts:983-993`) |
| `CREDIT_MACHINE` | maquininha externa; entra no set `externallyCaptured` para estorno (`bills.service.ts:1659`) |
| `DEBIT_MACHINE` | idem |
| `PIX_EXTERNAL` | Pix; é **também** o método que o Pix integrado PagSeguro grava ao liquidar (`payment-charges.service.ts:317`) |
| `VOUCHER` | vale/benefício |
| `COURTESY` | cortesia — gated por `BranchSettings.allowCourtesy` |
| `PENDING` | **não é dinheiro.** É excluído de `paidCents` (`bills.service.ts:2095`), do fechamento (`cash-registers.service.ts:1166`), dos relatórios (`reports.service.ts:1120`) e recusa estorno (`bills.service.ts:1654`) |

Não existe enum separado de método "prometido" vs "capturado". `PENDING` é o marcador de promessa sem dinheiro.

Trilho regulado (TEF cartão) está deliberadamente desligado: `regulated-payment-rail.ts:84-101` — `DisabledTefPaymentAdapter` nunca simula aprovação. Ou seja, **cartão pelo link não pode ser capturado online**; só declarado para ser passado na maquininha.

## 2. Troco hoje: já existe, e em três camadas

**Existe sim campo de troco.** `ExternalPaymentRecord` (`schema.prisma:1914-1935`) tem:
- `tenderedCents Int` (obrigatório) — o que a mão do cliente entregou
- `changeCents Int @default(0)` — o que voltou

Quem calcula (backend, sempre):
- `bills.service.ts:1364-1367` — `creditedCents = min(dto.amountCents, targetRemainingCents)`; `changeCents = max(0, dto.amountCents - creditedCents)`. Note a assimetria importante: **`amountCents` no DTO é o valor ENTREGUE**, não o creditado. O `ExternalPaymentRecord` grava `amountCents: creditedCents` e `tenderedCents: dto.amountCents` (`:1378-1380`).
- Guardas: sobrepagamento exige `BranchSettings.allowOverpayment` (`:1337-1344`) **e** só é permitido em `CASH` (`:1345-1352`).
- `delivery.service.ts:1172-1207` — mesma lógica na baixa da entrega, com `tenderedCents ?? remainingCents` como default e recusa explícita se `tenderedCents < remainingCents` (`:1177`).

Onde o caixa vê:
- `cash-registers.service.ts:983-993` — `expectedCashCents = abertura + Σ CASH.amountCents + IN − OUT − WITHDRAWAL + ADJUSTMENT`. **Usa `amountCents` (creditado), não `tenderedCents`** — correto: o troco saiu da gaveta de volta, então o líquido é o creditado. Não há `CashMovement` de troco, e nem deve haver.
- `documents.service.ts:290-291` — comprovante imprime `tenderedCents ?? amountCents` e `changeCents`.
- Frontend: `RegisterPaymentForm.tsx:90` e `BillPaymentsList.tsx:45-51`.

**O que NÃO existe hoje:** troco *prometido antes* do pagamento. Todo `tenderedCents` atual nasce no momento em que o dinheiro é recebido. O pedido público precisa registrar uma **intenção declarada horas antes**, para que o entregador saia com a nota certa na carteira. Isso é campo novo, em `PublicOrderTicket`.

Note também: `DeliveryOrder.paymentStatus` é `String @default("PENDING")` (`schema.prisma:1382`) — string solta, não enum, com valores `"PREPAID"` / `"PAID_AT_DOOR"` escritos em `delivery.service.ts:1253`. Dívida existente; a frente nova não deve copiar esse padrão.

## 3. Campos novos em `PublicOrderTicket`

```prisma
enum PublicOrderPaymentIntent {
  CASH_ON_DELIVERY      // dinheiro na entrega/retirada — único que gera troco
  CARD_ON_DELIVERY      // maquininha na porta; resolve em CREDIT_MACHINE/DEBIT_MACHINE no aceite
  PIX_ON_DELIVERY       // Pix na entrega, QR do lojista, conferido na porta
  PIX_ONLINE            // cobrado antes via PaymentChargesService (ver item 5)
}
```

Enum próprio, **não** reuso de `PaymentMethod`: (a) o cliente anônimo não pode escolher `COURTESY`/`PENDING` — usar o enum do domínio abriria um valor de "cortesia" para quem digita numa URL pública; (b) `CARD_ON_DELIVERY` é uma intenção que só vira `CREDIT_MACHINE` ou `DEBIT_MACHINE` quando o operador vê o que a maquininha aprovou; (c) `PIX_ONLINE` e `PIX_ON_DELIVERY` são fluxos operacionalmente opostos e ambos cairiam em `PIX_EXTERNAL`.

Campos no model (`schema.prisma:645-694`):

```prisma
  paymentIntent      PublicOrderPaymentIntent
  /// Só para CASH_ON_DELIVERY. null = "não preciso de troco" (cliente leva
  /// contado). Distinto de 0: 0 seria "vou entregar zero reais". Nullable
  /// carrega a diferença entre "não respondeu/não precisa" e "declarou valor".
  cashTenderedCents  Int?
  /// Denormalizado no INSERT, não derivado na leitura. O total pode ser
  /// recalculado no aceite (revalidação de preço, taxa de entrega); o troco
  /// que o entregador separou na carteira foi combinado com o cliente com
  /// base no total daquele instante. Guardar congela a promessa.
  cashChangeCents    Int?
  /// PIX_ONLINE: id da PaymentCharge criada antes do ticket ir para revisão.
  /// String simples e não relação: PaymentCharge exige billId e o ticket
  /// anônimo não tem Bill. Ver item 5.
  paymentChargeId    String?
  paymentIntentNote  String?  // "vou pagar com nota de 100"
```

Tipos, justificados:
- `paymentIntent` **não-nullable, sem `@default`** — o pedido do link tem que declarar. Default silencioso é como o restaurante descobre na porta que ninguém sabe como o cliente paga. Ticket antigo: a migração precisa de backfill explícito (ver abaixo).
- `cashTenderedCents Int?` — centavos inteiros, igual ao resto do schema. Nunca `Float` (dinheiro), nunca `Decimal` aqui (o sistema inteiro é `Int` de centavos; misturar quebra a soma).
- `cashChangeCents Int?` — redundante por construção e **isso é intencional**. É o valor que o entregador precisa levar. Se o total mudar entre o pedido e o aceite, quem lê esse campo precisa ver o número combinado, não um recalculado que ninguém prometeu.

Índice: nenhum novo é necessário. `@@index([tenantId, branchId, status, createdAt])` (`schema.prisma:691`) já serve a caixa de entrada.

Migração: uma pasta por mudança, seguindo a convenção do repo (`services/api/prisma/migrations/20260728023009_branch_settings_public_store_notice` é a última). Sugestão de sequência:
1. `..._public_order_payment_intent_enum` — `CREATE TYPE "PublicOrderPaymentIntent"`
2. `..._public_order_ticket_payment_intent` — coluna **nullable primeiro**, `UPDATE ... SET "paymentIntent" = 'CASH_ON_DELIVERY' WHERE "paymentIntent" IS NULL`, depois `SET NOT NULL`. Tornar NOT NULL direto quebra em base com tickets vivos.
3. `..._public_order_ticket_cash_change` — `cashTenderedCents`, `cashChangeCents`, `paymentChargeId`, `paymentIntentNote`
4. Constraint que vale a pena no banco (o gate de isolamento não cobre invariantes, mas `onda3-database-invariants.integration.spec.ts` mostra que o projeto testa invariante no nível SQL):
```sql
ALTER TABLE "PublicOrderTicket" ADD CONSTRAINT "PublicOrderTicket_change_only_cash"
  CHECK ("paymentIntent" = 'CASH_ON_DELIVERY' OR ("cashTenderedCents" IS NULL AND "cashChangeCents" IS NULL));
ALTER TABLE "PublicOrderTicket" ADD CONSTRAINT "PublicOrderTicket_change_non_negative"
  CHECK ("cashChangeCents" IS NULL OR "cashChangeCents" >= 0);
```

Também precisa nascer em `BranchSettings` (`schema.prisma:789-799`, ao lado de `publicOrderAcceptsPickup`/`publicOrderAcceptsDelivery`):
```prisma
  publicOrderAllowsCashOnDelivery Boolean @default(true)
  publicOrderAllowsCardOnDelivery Boolean @default(false)  // exige maquininha na moto
  publicOrderAllowsPixOnDelivery  Boolean @default(false)
  publicOrderAllowsPixOnline      Boolean @default(false)  // exige PAGSEGURO_TOKEN
  /// Teto do troco aceito pelo link. Entregador não sai com R$ 500 na carteira
  /// por causa de um pedido de R$ 30.
  publicOrderMaxChangeCents       Int     @default(20000)
```
Sem isso o link oferece um método que a loja não opera — é o mesmo erro que `publicOrderAcceptsPickup` já previne em `public-order.service.ts:96-98`.

## 4. Quem calcula o troco: **o backend**, e só ele

O cliente informa **uma coisa só**: `cashTenderedCents` — quanto vai entregar em dinheiro. Nada além.

Por quê: o cliente não conhece o total. `public-order.service.ts:105-142` é explícito — o corpo da requisição nunca informa valor, senão "o cliente escolheria quanto pagar". Se o cliente mandasse `changeCents`, ele estaria declarando o total por via indireta, e um `tendered: 10000 / change: 9900` num pedido de R$ 50 seria uma tentativa de fazer o entregador sair com R$ 99 de troco.

O frontend (`apps/menu`) **pode exibir** a prévia do troco — ele sabe o subtotal do carrinho — mas esse número é decorativo e nunca é enviado. É exatamente o padrão de `RegisterPaymentForm.tsx:90`, que calcula troco na tela mas manda só `amountCents` para o servidor.

Onde validar — dentro de `PublicOrderService.create`, **depois** de `subtotalCents` ser somado a partir do catálogo (`public-order.service.ts:139-142`) e depois de somada a taxa de entrega, **antes** do `publicOrderTicket.create` (`:157`):

```ts
// public-order.service.ts, após o cálculo de totalCents
private resolveCashChange(
  intent: PublicOrderPaymentIntent,
  totalCents: number,
  tenderedCents: number | undefined,
  maxChangeCents: number,
): { cashTenderedCents: number | null; cashChangeCents: number | null }
```
Regras:
- `intent !== CASH_ON_DELIVERY && tenderedCents != null` → `BadRequestException('Troco só existe em pagamento em dinheiro')` — espelha `bills.service.ts:1345-1352` e `delivery.service.ts:1181-1188`.
- `tenderedCents == null` (não preciso de troco) → grava `(null, null)`. Válido.
- `tenderedCents < totalCents` → `BadRequestException` com o total. Mesma regra de `delivery.service.ts:1177`.
- `tenderedCents - totalCents > settings.publicOrderMaxChangeCents` → recusa com o teto na mensagem.
- Senão → `(tenderedCents, tenderedCents - totalCents)`.

DTO (`public-store/dto/create-public-order.dto.ts`) ganha:
```ts
  @IsEnum(PublicOrderPaymentIntent)
  paymentIntent!: PublicOrderPaymentIntent;

  @IsOptional() @IsInt() @Min(0) @Max(500_000)
  cashTenderedCents?: number;
```
`@Max` no DTO é barreira de custo (evita overflow antes de tocar o banco); o teto real vem de `BranchSettings`.

Ponto de atenção com o gate: `scripts/check-public-store-isolation.mjs` exige `tenantId` e `branchId` **literais** em toda query do módulo. A leitura de `branchSettings` em `public-order.service.ts:87-95` já está conforme — os campos novos só entram no `select`, sem query nova. Nenhum `include`.

## 5. Pix online em pedido anônimo: **dá, mas não da forma que parece**

`createPixCharge` (`payment-charges.service.ts:50-168`) é **incompatível como está** com pedido anônimo, por três razões estruturais:

1. **Assinatura exige `JwtPayload`** (`:51`) e chama `requireBranch(user)` (`:354-359`). Visitante anônimo não tem JWT — e a autenticação é fail-closed com `JwtAuthGuard` como `APP_GUARD`.
2. **Exige `billId` de uma Bill existente** com status `PAYMENT_REQUESTED` ou `PARTIALLY_PAID` (`:82-89`). O ticket público **não tem Bill por projeto** — é a decisão central de `public-order.service.ts:42-54`. A Bill só nasce em `DirectOrderService.create` (`direct-order.service.ts:242-252`), no aceite.
3. **`PaymentCharge.billId` é FK obrigatória** (`schema.prisma:1888`, relação `Bill @relation(...)`). Não há como criar a cobrança antes da Bill sem afrouxar o schema.

E o desfecho é o pior: `settleIfPaid` (`:312-323`) chama `bills.registerPayment` com o ator-sistema `pagseguro-settlement` (`:19-27`). Se falhar, a cobrança fica `PAID` com `settleError` — dinheiro recebido, não conciliado. Num pedido que ainda nem foi aceito, isso seria o estado normal, não a exceção.

**Risco do estorno — é real e o rail não cobre.** `pagseguro.client.ts` só tem `createPixCharge` e `consultCharge`. **Não existe `refund`.** O `TefPaymentAdapter` declara `refund` (`regulated-payment-rail.ts:76-80`) mas a única implementação é `DisabledTefPaymentAdapter`, que lança. Então: pedido pago online + operador recusa (`PublicOrderInboxService.reject`, `:155-203`) = **estorno manual, fora do sistema, no painel do PagBank**, com o cliente ligando. `PaymentReversal` registra a compensação contábil mas não move dinheiro no provedor.

Recomendação concreta, em ordem:

- **v1: não implemente `PIX_ONLINE`.** Declare o enum com o valor, mantenha `publicOrderAllowsPixOnline @default(false)`, e deixe o campo `paymentChargeId` nascer nulo. Assim a v2 não precisa de migração de enum. Ofereça `PIX_ON_DELIVERY` — QR do lojista, conferido na porta, zero risco de estorno, zero código novo de provedor.
- **Se for implementar mesmo assim**, a ordem obrigatória é **aceita-depois-cobra**, nunca cobra-depois-aceita: o ticket entra `PENDING_REVIEW` sem cobrança → operador aceita → `DirectOrderService.create` cria a Bill em `PAYMENT_REQUESTED` → aí sim `createPixCharge` com um ator-sistema (mesmo padrão de `settlementActor`, `:19-27`) → o link de acompanhamento do cliente (que já existe, via `trackingTokenHash`) mostra o QR. Recusa acontece **antes** de existir dinheiro. Isso elimina o estorno inteiro, ao custo de o cliente pagar depois de pedir.
- O caminho cobra-antes exigiria: `PaymentCharge.billId` nullable + `publicOrderTicketId`, um `refund` real no `PagSeguroClient`, e uma política de estorno automático no `reject`. É uma frente própria, não um campo.

## 6. Como o método chega ao `Bill` e como o caixa vê

`DirectOrderService.create` aceita um callback `extend(tx, created)` que roda **dentro da mesma transação** (`direct-order.service.ts:63-70` e `:400`). É exatamente o gancho para isso — e `PublicOrderInboxService.accept` hoje não usa (`public-order-inbox.service.ts:102-111`).

Duas rotas, e a escolha importa:

**Rota A — intenção declarada, dinheiro depois (correta para tudo que não é `PIX_ONLINE`).** O aceite **não** cria `ExternalPaymentRecord`. Nenhum dinheiro entrou. A Bill nasce `PAYMENT_REQUESTED` (`direct-order.service.ts:250`) e o pagamento é registrado quando o dinheiro aparece de fato — pelo `completeDelivery` (`delivery.service.ts:1191-1265`), que já grava `method`, `tenderedCents` e `changeCents` corretamente, ou pelo balcão na retirada.

O que o `extend` faz então é **carregar a intenção adiante**, para que o entregador saiba o troco antes de sair:
```ts
await this.directOrders.create(user, { ...input }, async (tx, created) => {
  await tx.deliveryOrder.updateMany({   // se for entrega
    where: { tenantId, branchId, orderId: created.orderId },
    data: {
      paymentMethod: intentToPaymentMethod(ticket.paymentIntent), // null p/ CARD_ON_DELIVERY
      changeCents: ticket.cashChangeCents ?? 0,
    },
  });
});
```
`DeliveryOrder.changeCents` e `paymentMethod` **já existem** (`schema.prisma:1383-1385`) e a UI do entregador já lê `delivery.changeCents` (`CourierOperationsModal.tsx:807`). Zero campo novo do lado da entrega. Cuidado: `completeDelivery` sobrescreve `changeCents` com o cálculo real no fecho (`delivery.service.ts:1252-1257`), o que está certo — a promessa vira fato.

`CARD_ON_DELIVERY` mapeia para `null`; o operador escolhe `CREDIT_MACHINE` vs `DEBIT_MACHINE` no `completeDelivery`, que já exige `input.paymentMethod` (`:1167-1171`). Não invente a resposta por ele.

**Rota B — `PENDING` como marcador.** Se você quiser que a intenção apareça na tela da Bill, dá para gravar um `ExternalPaymentRecord` com `method: PENDING`. O sistema inteiro já trata `PENDING` como não-dinheiro: fora de `paidCents` (`bills.service.ts:2095`), fora do fechamento (`cash-registers.service.ts:1166`), fora do relatório (`reports.service.ts:1120`), sem estorno (`bills.service.ts:1654`). É seguro. **Mas eu não faria** — `ExternalPaymentRecord` exige `tenderedCents` obrigatório e a linha vira ruído na lista de pagamentos da conta. A Rota A é mais limpa.

**O caixa no fechamento.** Nada muda, e é esse o ponto: o pedido do link não inventa uma trilha financeira paralela. `calculateSummary` (`cash-registers.service.ts:938-1005`) soma `ExternalPaymentRecord` por `cashRegisterId`; a entrega vincula o registro ao caixa aberto em `delivery.service.ts:1191-1200` (e recusa a baixa se não houver caixa aberto, `:1200-1204`). `expectedCashCents` usa `amountCents`, não `tenderedCents` (`:983-993`) — o troco não infla a gaveta, correto. `CashMethodReconciliation` (`schema.prisma:2012-2032`) já quebra a conferência por método, então `CREDIT_MACHINE` vindo do link aparece na mesma linha do cartão do salão.

A única visibilidade nova que vale a pena é de **operação, não de caixa**: a caixa de entrada (`StorefrontInbox.tsx`) e a lista de entregas precisam mostrar "Dinheiro — troco para R$ 100 (levar R$ 47,50)" bem visível, e o `select` de `PublicOrderInboxService.list` (`:51-62`) precisa incluir os campos novos, senão o operador aceita às cegas.

## 7. Copy pt-BR

Segue o tom declarado em `apps/menu/src/strings.ts:8-13` — imperativo na ação, erro nunca culpa o cliente e diz como resolver, número sempre com unidade, sem "Ops!". Para adicionar em `strings.ts`:

```ts
  payment: {
    title: 'Como você vai pagar',
    // Diz de saída que não se paga aqui. Sem isso o cliente procura o campo
    // do cartão e desiste achando que o site quebrou.
    hint: 'A cobrança acontece na entrega. Nada é cobrado agora.',
    hintPickup: 'Você paga na retirada. Nada é cobrado agora.',

    cash: 'Dinheiro',
    cashHint: 'O entregador leva o troco.',
    card: 'Cartão na entrega',
    cardHint: 'Débito ou crédito na maquininha, na porta.',
    pixOnDelivery: 'Pix na entrega',
    pixOnDeliveryHint: 'O entregador mostra o QR Code na porta.',

    // Só aparece depois de escolher Dinheiro.
    changeTitle: 'Precisa de troco para quanto?',
    changeHint: 'Informe a nota que vai usar. É o que o entregador separa.',
    changeLabel: 'Vou pagar com',
    changePlaceholder: 'Ex.: 100,00',
    noChange: 'Não preciso de troco',
    noChangeHint: 'Você leva o valor exato.',

    // Confirmação viva, recalculada a cada dígito. O cliente conferir o troco
    // ANTES vale mais que descobrir na porta.
    changePreview: (troco: string, nota: string) =>
      `Troco de ${troco} para ${nota}.`,
    changeExact: 'O valor é exato. Não vai ter troco.',
  },

  errors: {
    changeBelowTotal: (nota: string, total: string) =>
      `${nota} não cobre o total de ${total}. Informe um valor maior ou escolha "não preciso de troco".`,
    changeTooHigh: (teto: string) =>
      `O entregador não leva troco acima de ${teto}. Escolha uma nota menor ou pague com Pix na entrega.`,
    paymentRequired: 'Escolha como vai pagar para enviar o pedido.',
    methodUnavailable: 'A loja não está aceitando essa forma agora. Escolha outra.',
  },
```

Ajustes no que já existe:
- `strings.ts:70` — `checkout.payAtPickup: 'Você paga na retirada.'` fica redundante com a seção nova; migre para `payment.hintPickup` e remova.
- `track` — o resumo do pedido enviado precisa repetir a forma escolhida e o troco. É a última chance do cliente notar que errou a nota.

Duas decisões de tela que sustentam a copy:
1. O campo de troco só existe depois de `Dinheiro` ser escolhido. Mostrá-lo sempre, cinza, faz o cliente digitar nele com cartão selecionado.
2. `"Não preciso de troco"` é um **botão/checkbox**, não o campo vazio. Campo vazio é ambíguo entre "não precisa" e "esqueci" — e é exatamente por isso que `cashTenderedCents` é `Int?` e não `Int @default(0)` (item 3).

---

**Resumo do que precisa nascer:** 1 enum (`PublicOrderPaymentIntent`), 4 colunas em `PublicOrderTicket`, 5 colunas em `BranchSettings`, 2 campos no `CreatePublicOrderDto`, 1 método privado `resolveCashChange` em `PublicOrderService`, 1 callback `extend` em `PublicOrderInboxService.accept`, ampliação do `select` de `list`, e a seção `payment` em `strings.ts`. **Nada muda em `bills.service.ts`, `cash-registers.service.ts` ou `delivery.service.ts`** — a rota do dinheiro já está construída e correta; o pedido público só precisa entregar a intenção a ela.