<!-- Projeto produzido por leitura do codigo (sem alteracoes) no HEAD indicado no texto. Os numeros de linha citados valem para aquele HEAD. Escrito em ingles pelo agente projetista; as decisoes adotadas estao em ../execucao.md. -->

I have enough to write the design. Here it is, built on the inc-2 and inc-3 contracts.

# Increment 4 design: door payments, occurrences ("Tive um problema") and the mobile flow

I read the code at HEAD `7730d4a` on branch `permis/gracious-albattani-ej9gob`, which has a clean tree. I changed nothing. File references are relative to `restaurant-os/`: `api/` means `services/api/src/`, `menu/` means `apps/menu/src/courier/`, and `web/` means `apps/web/src/`.

## 0. What the code does today

**How door payment is declared**
- The declaration is one method plus an optional banknote amount, stored in three columns on `DeliveryOrder`: `courierDeclaredPaymentMethod`, `courierDeclaredTenderedCents` and `courierDeclaredAt` (`prisma/schema.prisma:2963-2966`).
- It is written in the same CAS as `DELIVERED` (`api/delivery/courier-link.service.ts:1277-1283`, CAS at `:1288-1329`, tie branch at `:1347-1363`).
- The first write wins and a repeat tap rewrites nothing (`:1223-1227`). There is no revision, no split, no partial payment and no "not received".
- Validation:
  - A banknote amount is only allowed with CASH (`normalizeDeclaration`, `:1699-1715`).
  - The declaration is refused on prepaid or courtesy stops (`:1264-1274`).
  - The method must be one of the five `COURIER_DECLARED_PAYMENT_METHODS` (`api/delivery/courier-run.ts:380-386`; DTO at `api/delivery/courier-link.dto.ts:28-38`).
  - No store or channel policy is consulted.
- The prepaid check reads the ticket and bill without any lock (`stopPaymentOf`, `:1592-1626`), before the transaction.

**What the portal shows for payment**
- `stopPayment` (`api/delivery/courier-stop-payment.ts:90-205`) returns PREPAID in three cases (`:127-135`):
  - `paymentStatus` is PREPAID;
  - there is a bill with remaining 0;
  - **there is no bill and the ticket intent is PIX_ONLINE or CARD_ONLINE.** This last case is the PAY05 leak. The intent alone is treated as proof.
- The portal prints "Já pago" whenever `totalCents === null` (`menu/model.ts:444`; `menu/strings.ts:68, 383-385`).
- The portal asks for a declaration only when `needsDeclaration` is true (`courier-run.ts:441-456`; `menu/model.ts:504-526`; `menu/render.ts:434-492`). The declaration is optional and never blocks the tap (`menu/model.ts:582-606`).

**How the collect uses it**
- `planStop` (`api/delivery/delivery-run-collect.ts:447-563`) decides how each stop is settled:
  - Priority order: operator resolution, then courier declaration, then ticket intent, then the method on the row (`resolveMethod`, `:322-363`).
  - A declared banknote smaller than the balance becomes UNKNOWN with reason `UNDERPAID_DECLARED` (`:526-540`).
  - `NOT_RECEIVED` exists only as an operator resolution. On the wire it is encoded as "a resolution with no method" (`api/delivery/delivery-run.service.ts:423-448`) and yields pending reason `STOP_NOT_RECEIVED` (`:687-695`).
- Operator resolutions already accept split parts (`api/delivery/delivery.dto.ts:348-372`).
- The settle core requires the parts to add up **exactly** to the balance (`settlementParts`, `api/delivery/delivery.service.ts:6807-6880`) and always closes the bill (`:4270-4288`). **So a partial door payment cannot be represented anywhere.**
- The PAY08 arithmetic is already implemented and unit-pinned (`delivery-run-collect.ts:609-615`, `:716-736`).
- The change fund is custody that lives only on `DeliveryRun.changeFundCents` (`schema.prisma:3040`). No `CashMovement` is written at dispatch or at collect.

**Payments and cash**
- The bills domain supports partial payment and the PARTIALLY_PAID status (`api/bills/bills.service.ts:2832-2844`).
- `registerPayment` locks Bill first, then Delivery (`:1651-1687`).
- An online charge that settles on an already-closed bill fails inside `registerPayment`. The code then calls `markSettleFailure` and the charge lands in the `SETTLE_BLOCKED` "dinheiro preso" queue (`api/payments/payment-charges.service.ts:4528-4629`; label at `:500`).
- A manual cash movement locks the register FOR UPDATE (`api/cash-registers/cash-registers.service.ts:700-735`). A payment locks it FOR SHARE (`api/database/transaction-locks.ts:118-135`).
- Manual IN movements count toward the expected drawer amount (`cash-registers.service.ts:1182-1186`).

**Which door methods a store allows**
- The only policy is on the public link, as branch settings `publicOrderAccepts{Cash,Card,Pix}OnDelivery` and `publicOrderAcceptsVoucher` (`schema.prisma:1684-1686, 1705`).
- It is enforced only at checkout (`api/public-store/payment-intent.ts:174-218`; `api/public-store/public-order.service.ts:1049-1074`).
- Counter/phone and iFood deliveries have no door policy at all.

**Occurrences**
- There is no incident or occurrence model. The only matches are the collect's `NOT_RECEIVED` and prose in comments.
- The return report is refused while any stop is DISPATCHED without a report (`courier-link.service.ts:1439-1454`).
- The collect treats only DELIVERED or CANCELLED stops as resolved (`delivery-run-collect.ts:280-282`, `:639-644`).
- `unassign` sends a stop back to PENDING, nulls `runId` and releases the courier if idle (`api/delivery/delivery.service.ts:5182-5271`).
- `cancelDelivery` accepts DISPATCHED stops, creates a `RefundIntent` for paid bills and releases the courier (`delivery.service.ts:4815-5011`; `api/delivery/cancel-delivery-within.ts:167-266`). **Nothing tracks goods that are still on the bike.**

**How the central sees exceptions**
- Operational alerts: `OperationalAlert` (`schema.prisma:4668-4705`) with de-duplication (`api/operational-alerts/operational-alerts.service.ts:114-180`).
- Alert modules are an exhaustive record (`api/operational-alerts/alert.constants.ts:160-266`). The AlertTarget sections have **no `delivery` value** (`operational-alerts.service.ts:55-70`).
- Delivery events use the `delivery.` prefix and go to the `delivery.view` room. The web router invalidates on that prefix (`web/realtime/realtime-query-router.ts:213-215, 299-303`).
- **A bill payment emits no `delivery.*` event**, so the central's due amount stays stale until the next poll.
- The inspector shows the declaration line (`web/components/delivery/RunInspector.tsx:171-189`).
- `RunCard` and `RunInspector` are already lazy (`web/components/delivery/RoutesDeliveries.tsx:240-255`).
- The budget script ignores code that is fetched on click (`scripts/check-web-bundle-budget.mjs:212-216`). The script ceiling is 400 KiB (`:69`), and the delivery route is measured with the larger of the two map engines (`:252-285`).

---

## 1. Payments: facts, declaration and proof

### 1.1 Vocabulary

Each concept has one authority. Nothing is inferred across rows of this table.

| Concept | Authority (existing or new) | Who writes it |
|---|---|---|
| Customer intent | `PublicOrderTicket.paymentIntent`, `cashTenderedCents` | Checkout |
| Proof | `Bill.paidCents`, `ExternalPaymentRecord`, `PaymentCharge.status ∈ {PAID, SETTLED}` | Bills and payments domains |
| **Door declaration** | **New `DeliveryDoorDeclaration`** (append-only, with revisions) | The courier through the portal |
| Custody and collect | `DeliveryRun` collect, plus `ExternalPaymentRecord` and custody `CashMovement` | Operator, at collect |
| Pending item | **New `DeliveryIncident`** (category PAYMENT) | Derived from the declaration, or from the system |

**One server projection for both surfaces.** `doorPaymentView(row, ticket, bill, ticketCharge, declaration, policy)` lives in `api/delivery/door-payment.ts` and replaces the body of `stopPayment`. The portal (`readRun`) and the central (`DeliveryDto.doorPayment`) both call it (FIN06, and no second calculator). Its output:

```ts
type DoorPaymentState = 'DUE' | 'ONLINE_PENDING' | 'PAID' | 'COURTESY' | 'PARTNER' | 'UNKNOWN';
type DoorPaymentView = {
  // compat, unchanged meaning: method, changeForCents, totalCents, declared, needsDeclaration
  state: DoorPaymentState;
  dueCents: number | null;                 // canonical remaining (Bill), else order total; null when nothing due
  expected: CourierStopPaymentMethod;      // = method
  allowedMethods: CourierDeclaredMethod[]; // policy (§1.3)
  basis: { dueCents: number | null; state: DoorPaymentState; declarationRevision: number | null };
  declaration: { id; revision; outcome; parts: {method; amountCents; tenderedCents|null}[];
                 changeCents; at; correctable: boolean } | null;
  proven: { paidCents: number; online: 'NONE' | 'PENDING' | 'PAID' };
};
```

**PAY05 fix.**
- When the intent is online and the bill still has a balance, the state becomes `ONLINE_PENDING` and `dueCents` is the balance.
- When there is no bill, the state is `PAID` only if a `PaymentCharge` with `publicOrderTicketId` and status PAID or SETTLED exists. `readRun` gets one batched query for these charges. Otherwise the state is `ONLINE_PENDING`.
- The old `: onlineIntent` branch (`courier-stop-payment.ts:135`) is deleted.
- The portal renders "Já pago" **only** when `state === 'PAID'`. It stops using `totalCents === null` to decide that.

### 1.2 Declaration record (additive)

```prisma
model DeliveryDoorDeclaration {
  id String @id @default(uuid())
  tenantId String; branchId String
  deliveryId String; runId String?; attemptNo Int; courierId String?
  revision Int                    // 1..n per (delivery, attempt)
  supersedesId String?
  source String                   // 'COURIER' | 'OPERATOR' (only COURIER written in inc-4)
  actor String                    // 'courier:<id>' | userId  (DomainActor.sub, inc-2)
  intentId String                 // inc-3 envelope intent
  outcome String                  // 'RECEIVED' | 'PARTIAL' | 'NOT_RECEIVED' | 'METHOD_UNKNOWN'
  reasonCode String?              // NOT_RECEIVED/PARTIAL: CUSTOMER_REFUSED | CARD_DECLINED | CUSTOMER_CLAIMS_PAID_ONLINE | PAY_LATER | NO_CHANGE | OTHER
  parts Json                      // [{method, amountCents, tenderedCents?}] — validated by door-payment.ts
  receivedCents Int; cashAmountCents Int; cashTenderedCents Int?; changeCents Int
  basisDueCents Int?; basisState String; basisRevision Int?   // what the courier SAW (12.3)
  dueAtAcceptCents Int?           // server value under lock
  incidentId String?
  createdAt DateTime @default(now())
  @@unique([tenantId, branchId, deliveryId, attemptNo, revision])
  @@unique([tenantId, branchId, intentId])
  @@index([tenantId, branchId, deliveryId])
  // FK (tenantId, branchId, deliveryId) → DeliveryOrder RESTRICT
}
```

- **SQL CHECKs:** allowed outcome values; allowed source values; `receivedCents >= 0`; `changeCents >= 0`; `(outcome = 'NOT_RECEIVED') = (receivedCents = 0)`; `jsonb_typeof(parts) = 'array'`.
- **The declaration never writes to the ledger.** The only ledger entries come from the collect (§1.6).
- **The `courierDeclared*` columns stay as a compat projection.** A legacy body (`paymentMethod`/`tenderedCents`, sent by the old portal) keeps its exact current path (`courier-link.service.ts:1264-1283`). A new body writes the table, and also fills the columns when it is a single-part `RECEIVED` on revision 1, so the web code and old readers keep working during rollout. The collect reads the table first and falls back to the columns. The columns are retired in the contraction phase.

### 1.3 Door-method policy (PAY09): pure `doorPaymentPolicy(origin, settings, channel)`

| Origin | Allowed methods |
|---|---|
| `PUBLIC_LINK` | CASH if `publicOrderAcceptsCashOnDelivery`; CREDIT/DEBIT_MACHINE if `…CardOnDelivery`; PIX_EXTERNAL if `…PixOnDelivery`; VOUCHER if `publicOrderAcceptsVoucher` (same flags as `payment-intent.ts:174-218`) |
| `INTERNAL` (counter/phone) | The five door methods (`delivery.dto.ts:215-221`). **PO decision D1** |
| `IFOOD` with a local bill and not prepaid | The five door methods |
| `IFOOD` prepaid, or with no local bill | None. Refused with `COURIER_PAYMENT_PARTNER_AUTHORITY` |

Refusal happens in two layers:
1. **DTO layer.** Each part uses `@IsIn(COURIER_DECLARED_PAYMENT_METHODS)` and the global `forbidNonWhitelisted` stays on. `PIX_ONLINE`, `CARD_ONLINE`, `COURTESY`, `PENDING`, `CHANNEL_PREPAID` and `CARD_TERMINAL_*` can never enter; they get a 400 validation error. **There is no permissive enum.**
2. **Service layer.** A method outside the policy gets 400 `COURIER_PAYMENT_METHOD_NOT_ALLOWED {method, allowed}` with a pt-BR message ("Esta loja não recebe Pix na entrega."). This check runs before any write.

**Validation rules** (pure `validateDoorPayment(input, dueCents, policy)`):
- 1 to 4 parts, with at most one CASH part.
- `tenderedCents` is only allowed on CASH, and must be at least the amount.
- Each amount is an integer from 1 to `MAX_MONEY_INPUT_CENTS`.
- Sum of amounts per outcome:
  - `RECEIVED` requires sum == due.
  - `PARTIAL` requires 0 < sum < due.
  - A sum above due is refused with `COURIER_PAYMENT_EXCEEDS_DUE`. Extra cash is change, not revenue, and tips are not supported (**D11**).
- `NOT_RECEIVED` and `METHOD_UNKNOWN` take no parts. `METHOD_UNKNOWN` sets `receivedCents = due`.
- Declaring on a stop in state PAID or COURTESY: 400 `COURIER_DECLARATION_NOT_ALLOWED` if the basis matches, 409 `…BASIS_CHANGED` if it does not (§1.4).
- Only integer cents; no floating point anywhere.

### 1.4 "Concluir entrega" with payment (PAY01–PAY04, PAY06, PAY10)

The inc-3 v2 body for `POST /public/v1/run/:token/stops/:deliveryId/delivered` becomes:

```ts
{ runId, attempt, intentId, paymentBasis: { dueCents, state, declarationRevision },
  payment?: { outcome, parts?, reasonCode?, note? } }
```

- Sending the legacy fields together with `payment` is refused with 400 `COURIER_DECLARATION_AMBIGUOUS`.
- `intentId` must match the last segment of the `Idempotency-Key`, otherwise 400 `IDEMPOTENCY_KEY_INTENT_MISMATCH`.

This extends the inc-2 structure of `reportDelivered`. Everything happens inside the kernel's ambient transaction:

1. Take the locks: Bill FOR UPDATE, then DeliveryOrder FOR UPDATE (inc-2). Re-read under the locks. Check the attempt with inc-3's `assertCurrentAttempt`.
2. Compute `current = doorPaymentView(...)` from the **locked** bill and the ticket charge. The unlocked `stopPaymentOf` is no longer used for this.
3. **Basis check (PAY06/PAY10).** If `payment` is present, or the state is money-bearing, and `paymentBasis.{dueCents,state}` differs from `current.basis`, throw 409 `COURIER_PAYMENT_BASIS_CHANGED {current: basis, payment: current}` **before the CAS**. Nothing is written: no physical fact, no declaration. The courier's frozen intent is never reinterpreted, so a stale R$ 100 is not silently turned into R$ 60. In inc-3 terms this is a definitive refusal, and the next gesture carries a new intent.
4. Validate `payment` against `current.dueCents` and the policy (§1.3).
5. CAS `DISPATCHED → DELIVERED` (inc-2, with `attemptNo` in the WHERE clause from inc-3). The CAS now also accepts `attemptEndedAt IS NOT NULL` and clears it (§2.3, **D9**).
6. Insert `DeliveryDoorDeclaration` at revision 1.
7. If the outcome is `NOT_RECEIVED` or `PARTIAL`, insert a `DeliveryIncident` of kind `PAYMENT_NOT_RECEIVED` or `PAYMENT_PARTIAL`, source SYSTEM, linked to the attempt (§2). Auto-resolve any open incidents on this attempt as `DELIVERED`.
8. `physical.applyEffectsWithin` (inc-2). The physical effects run whatever the payment outcome was: the order is concluded and `ON_ITEM_DELIVERED` stock is consumed. There is **no `settledAt`, no ExternalPaymentRecord and no bill change** (PAY04).
9. Set `returnDueAt` and append the audit and domain events (ids only).
10. After commit: `announceCourierReport`, `physical.announce`, `delivery.incident.updated`, and alerts published post-commit.

**Correction endpoint.** `POST …/stops/:deliveryId/payment` accepts `{runId, attempt, intentId, paymentBasis (requires declarationRevision), payment}`. Rules:
- Allowed only while the stop is DELIVERED, `settledAt` is null, the run has no `collectedAt`, and fewer than 3 revisions exist (**D2**).
- Locks are Bill, then Delivery.
- The revision is compared by CAS against the latest; a mismatch returns 409 `COURIER_PAYMENT_BASIS_CHANGED`.
- It inserts revision n+1 with `supersedesId`.
- This is also the "Já recebi do cliente" path after a basis change (§1.7).

### 1.5 The PAY08 example through the full chain

- Setup: change fund 3000.
- Stop A: due 7000, the courier declares `RECEIVED [{CASH, 7000, tendered 10000}]`, so change is 3000.
- Stop B: due 5000, already paid by PIX_ONLINE (state PAID, no declaration).
- Collect: A plans as CASH with parts `[{CASH, 7000, 10000, change 3000}]`; B plans as PREPAID with 5000.
- Expected cash = 7000 + 3000 = **10000**, of which cashSales = 7000, fund = 3000, prepaid = 5000.
- Ledger: one `ExternalPaymentRecord` CASH 7000/10000/3000 for A. No new record for B. No `CashMovement`.
- The drawer's ledger grows by 7000. The fund leaves and returns outside the ledger, exactly as today.

### 1.6 Collect integration (`delivery-run-collect.ts` + `DeliveryRunService.executeCollect`)

`RunStopInput` gets three new fields: `declaration` (the latest revision for the current attempt), `attemptEndedAt`, and `openIncidents: {id, kind, status}[]`.

**New plan kinds** (additions to `StopPlanKind`, `:202-219`):

| Condition, in order after SETTLED and CANCELLED | Kind | Money effect at collect |
|---|---|---|
| `status = DISPATCHED` with `attemptEndedAt` | `GOODS_RETURN` | None. Goods are received (§2.3) |
| `status = DISPATCHED` with an open non-payment incident, and no operator outcome | blocker `INCIDENT_OPEN` | Not eligible. The operator resolves it inline (`outcome: 'GOODS_RETURNED'`) |
| Proven prepaid (`prepaidProven`) **and** the declaration has received parts | `DOUBLE_PAID` | Declared cash goes to **custody** through a `CashMovement IN` that is not revenue; incident `PAYMENT_CONFLICT` (§1.7) |
| Operator resolution present | As today (`:496-517`) | As today |
| Declaration `RECEIVED` | `CASH` or `ELECTRONIC` using the declared parts (split supported; `cashSales` gets the CASH parts, `electronic` gets the rest) | `settleDeliveryWithin` with `payments` = parts |
| Declaration `PARTIAL` | `PARTIAL` | New `settlePartialDoorPaymentWithin`. The bill stays open (PARTIALLY_PAID) and `settledAt` stays null |
| Declaration `NOT_RECEIVED` | `NOT_RECEIVED`, **automatically, with no operator resolution needed** | Nothing is recorded |
| Declaration `METHOD_UNKNOWN` | `UNKNOWN` / `NO_METHOD` | The operator resolves it (existing path) |
| No declaration | Existing path (`:469-562`) | As today |

**When the bill changed after the declaration.** If the declared RECEIVED sum is below the new balance, the stop becomes `UNKNOWN`/`UNDERPAID_DECLARED`, as today. If the sum is above the new balance (an online payment arrived in between), the excess cash goes to custody through `DOUBLE_PAID`.

**Collect block additions** (`DeliveryRunCollectBlock`; the web types get the same fields as optional):
- `custodyCents` and `custody[]`;
- `partial[]` (`receivedCents`, `openCents`);
- `notReceived[]` (auto);
- `goodsToReturn[]` (`deliveryId`, `incidentId`);
- new blocker code `INCIDENT_OPEN`.
- `expectedCashCents` = cashSales + fund + custody. The three are reported **separately**.
- `summaryVersionOf` (`:570-604`) moves to canonical `v: 2`. Per stop it adds the declaration id and revision, `attemptEndedAt`, and the open incident ids and statuses.
- `settlementPendingReason` (`delivery-run.service.ts:181`) gains `STOP_PARTIALLY_RECEIVED` and `STOP_PAYMENT_CONFLICT_OPEN`. Precedence: `CASH_REGISTER_CLOSED` > `STOP_NOT_RECEIVED` > `STOP_PARTIALLY_RECEIVED`. The incidents carry the full detail. Web text is added in `pendingReasonText`.

**Partial settle.** The new `DeliveryService.settlePartialDoorPaymentWithin(tx, …)` has these preconditions: Bill, then Delivery, locked; the register held FOR SHARE.
- It calls the new `BillsService.recordDoorPaymentsWithin(tx, actor, {billId, parts, cashRegisterId, note, idempotencyKeyId})`, which inserts one `ExternalPaymentRecord` per part and runs `recalculateBill` (`bills.service.ts:2767-2870`, which the bills domain owns).
- It does **not** close the bill, does not trigger the `ON_BILL_CLOSED` stock effect, and does not set `settledAt`.
- It sets `DeliveryOrder.paymentStatus = 'PARTIAL_AT_DOOR'`.
- Later, when the rest is paid through the bills domain, a re-collect sees PREPAID and the existing path closes the bill. In that path, if door parts exist, `paymentStatus` is set to `PAID_AT_DOOR` and `amountReceivedCents` to the sum of the door parts, so the door money is not relabelled as prepaid.

**Custody helper.** `cash-registers/cash-custody.ts` exports `recordCustodyInWithin(tx, domainEvents, {cashRegisterId, amountCents, reason:'DELIVERY_DOUBLE_PAYMENT_CUSTODY', note:<incidentId>, createdBy})`.
- It inserts a `CashMovement IN` and appends the same domain event as a manual movement.
- It **does not take FOR UPDATE on the register.** The collect already holds FOR SHARE (`delivery-run.service.ts:665-677`). Upgrading SHARE to UPDATE in the middle of a collect can deadlock against a second collect that holds SHARE and waits on our ingredients. Holding SHARE already guarantees the register stays open. This function is **not** the manual-movement path (`cash-registers.service.ts:700-735`).

**Collect DTO.** `DeliveryRunResolutionDto` gets `@IsOptional @IsIn(['NOT_RECEIVED','GOODS_RETURNED']) outcome?`. It is explicit, whitelisted and backward compatible. The old "no method means not received" encoding (`delivery-run.service.ts:436-439`) is kept for old clients.

### 1.7 Online payment versus the door

| Timing | What the system does |
|---|---|
| The charge settles **before** the courier sends the command (PAY06) | Basis check returns 409 and nothing is written. The portal shows "Agora consta pago online. Não cobre." with two choices: **Concluir entrega** (new intent, no money) or **Já recebi do cliente** (new intent with outcome RECEIVED; basis state PAID accepted). The second creates incident `PAYMENT_CONFLICT` |
| The courier declared cash, and the charge settles **before collect** (PAY07a) | The declaration and the `ExternalPaymentRecord PIX_ONLINE` both remain. The collect plans `DOUBLE_PAID`: custody `CashMovement IN` with the declared cash, not counted as revenue. `expectedCashCents` includes it and `cashSalesCents` does not. Incident `PAYMENT_CONFLICT` is routed to BILLS. A sweep (§2.7) creates the incident as soon as it detects the conflict, before the collect |
| The charge settles **after collect** (bill already CLOSED) (PAY07b) | Existing path: `registerPayment` fails, `markSettleFailure` runs, and the charge is flagged `SETTLE_BLOCKED` (`payment-charges.service.ts:4619-4629`). The sweep links it with a `PAYMENT_CONFLICT` incident whose `resolutionRef` holds the `chargeId`. The refund happens in the payments domain (`refundSettledCharge`), never from the delivery side |

"Both facts preserved" means that no declaration and no payment record is deleted or rewritten. How the conflict is resolved (refund the online charge, or return the cash to the customer) is decided in bills/payments by someone with those permissions. The incident is then closed **with evidence** (§2.5). See **D3**.

**Central staleness.** `bills.registerPaymentInternal` already locks the delivery (`:1655-1687`). After commit it now emits `delivery.updated {transition:'payment'}` when a `DeliveryOrder` exists. The web router already handles the `delivery.` prefix, so the change costs 0 bytes on the web side.

---

## 2. Occurrences

### 2.1 Data model (same additive migration)

```prisma
model DeliveryIncident {
  id String @id @default(uuid())
  tenantId String; branchId String
  deliveryId String?            // null = run-level (COURIER_UNABLE)
  runId String?; attemptNo Int; courierId String?   // evidence that survives unassign/re-dispatch
  kind String                   // CHECK list, see 2.2
  reasonCode String?; note String?        // note ≤ 140, optional (PII, retention D10)
  requestedAction String?       // REFUND | REDELIVER | DISCARD — a request, never an effect
  source String                 // COURIER | OPERATOR | SYSTEM
  reportedBy String; intentId String?
  status String                 // OPEN | IN_REVIEW | ROUTED | RESOLVED | VOID
  severity String               // INFO | WARNING | CRITICAL (derived from kind)
  goodsCustody String?          // WITH_COURIER | RETURNED_TO_STORE | null
  notifiedAt DateTime?          // post-commit emit to the staff room
  seenAt DateTime?; seenBy String?        // explicit staff open (D5)
  instruction String?; instructionSeq Int @default(0); instructionAt DateTime?; instructionBy String?
  instructionFetchedAt DateTime?          // first portal read after instructionAt ("recebida")
  instructionAckAt DateTime?              // courier "Entendi" ("vista")
  resolution String?; resolutionRef Json? // ids only
  routedTo String?              // BILLS | INVENTORY | ORDERS | CHANNEL
  resolvedAt DateTime?; resolvedBy String?
  version Int @default(0)
  createdAt DateTime @default(now()); updatedAt DateTime @updatedAt
  @@unique([tenantId, branchId, id]); @@unique([tenantId, branchId, intentId])
  @@index([tenantId, branchId, status]); @@index([tenantId, branchId, deliveryId])
  @@index([tenantId, branchId, runId]); @@index([tenantId, branchId, courierId, goodsCustody])
}
model DeliveryIncidentEntry {   // append-only thread (text lives here, never in EventStore payloads)
  id; tenantId; branchId; incidentId; seq Int; type String  // REPORTED|REPEATED|NOTIFIED|SEEN|INSTRUCTION|INSTRUCTION_FETCHED|COURIER_ACK|ROUTED|ADDRESS_CORRECTED|RESOLVED|AUTO_RESOLVED
  actor String; body String?; data Json?; createdAt
  @@unique([incidentId, seq])
}
```

**Partial unique indexes** written as raw SQL in the migration (the same pattern as the active-alert index):
- `(tenantId, branchId, deliveryId, attemptNo, kind) WHERE status IN ('OPEN','IN_REVIEW','ROUTED') AND deliveryId IS NOT NULL`
- `(tenantId, branchId, runId, kind) WHERE deliveryId IS NULL AND status IN (…)`

**New columns on `DeliveryOrder`:** `attemptEndedAt DateTime?`, `attemptEndedBy String?`, `attemptEndIncidentId String?`. They are added to the inc-3 revision-trigger column list. No backfill is needed.

**Migration extras:**
- inc-3 constraint triggers on `DeliveryIncident` (bumping `NEW.courierId`; `instructionFetchedAt` and `seenBy` are **excluded** to avoid revision loops) and on `DeliveryDoorDeclaration` (insert).
- CHECK constraints on the value lists.
- Composite FKs with RESTRICT.
- Registration in `data-retention/retention-policy.ts`, `data-retention/tenant-offboarding-plan.ts`, `tenants/tenant-lifecycle.service.ts`, `couriers/courier-data-subject.service.ts`, `customers/data-subject.service.ts` and the LGPD inventory.
- New queries must pass `scripts/check-tenant-query-scoping.mjs`.

### 2.2 Taxonomy and state machine (pure `delivery-incident.ts`)

- **Courier kinds:** `CUSTOMER_ABSENT`, `WRONG_ADDRESS`, `ACCESS_BLOCKED`, `ORDER_PROBLEM` (reasons: `ITEM_MISSING`, `WRONG_ITEM`, `DAMAGED`, `CUSTOMER_REFUSED`), `PAYMENT_PROBLEM`, `COURIER_UNABLE` (run-level).
- **System kinds:** `PAYMENT_NOT_RECEIVED`, `PAYMENT_PARTIAL`, `PAYMENT_CONFLICT`, `STORE_CANCELLED_IN_ROUTE`.

Transitions (anything not listed is refused with 409 `DELIVERY_INCIDENT_TRANSITION`):
- `OPEN → IN_REVIEW` happens on the first `seen` or on the first instruction.
- `OPEN | IN_REVIEW → ROUTED` happens on a route action.
- `* → RESOLVED` happens on a resolution or an auto-resolution.
- `RESOLVED → OPEN` is allowed only as a courier re-report of the same kind after a `RETRY_NOW`. It adds a `REPEATED` entry.

Notified, seen and resolved are **three separate facts**, derived from three timestamps plus the status. None of them implies another.

| Portal label (courier) | Condition |
|---|---|
| "Enviado à loja" | row committed, `notifiedAt` null |
| "Loja avisada" | `notifiedAt` set, `seenAt` null |
| "Em análise pela loja" | `seenAt` set |
| Instruction bubble + "Entendi" | `instructionAt` set; after the ack, "Você confirmou às HH:MM" |
| "A loja está resolvendo" | ROUTED |
| Resolution text | RESOLVED |

Staff-side labels for their own instruction: "Enviada" (`instructionAt`), "Recebida no celular" (`instructionFetchedAt`), "Vista pelo entregador" (`instructionAckAt`) (INC04).

### 2.3 Attempt linkage, return with goods, and relaxing "only return if all delivered" (INC03, INC07)

- Every incident freezes `runId`, `attemptNo` and `courierId` at report time, so the evidence survives inc-3's unassign/re-dispatch.
- **Store authorizes return (`RETURN_TO_STORE`):** `DeliveryOrder.attemptEndedAt` is set, the status **stays DISPATCHED** (the goods are physically out with the courier), `goodsCustody = WITH_COURIER`, and the incident becomes RESOLVED with resolution `RETURN_TO_STORE`.
- **At collect, the goods are received:** the incident becomes `RETURNED_TO_STORE` and the stop is detached for a retry. This uses the transition extracted from `unassign` (`delivery.service.ts:5218-5257`) as `detachStopForRetryWithin`, minus the courier release. The stop goes to PENDING with `runId` null, `COURIER_REPORT_RESET` and `ROUTE_LEG_RESET` applied, and `attemptEndedAt` cleared. The next dispatch bumps `attemptNo` (inc-3).
- **The stop is never marked DELIVERED**, and no stock is consumed.

Consumers that must learn about `attemptEndedAt`:

| Consumer | Change |
|---|---|
| Collect `stopResolved` (`delivery-run-collect.ts:280-282`) | `GOODS_RETURN` counts as resolved |
| `deriveRunPhase` (`:748-761`) | ON_ROUTE only if some DISPATCHED stop has no `attemptEndedAt` |
| `reportReturn` guard (`courier-link.service.ts:1439-1454`) | **Relaxed:** it blocks only DISPATCHED stops that have no report, **no** `attemptEndedAt` **and no open non-payment incident**. So the courier can report "Voltei" with the goods even before the store answers. The collect then shows `INCIDENT_OPEN` and the operator resolves it inline with `GOODS_RETURNED` in the same single gesture |
| `buildCourierRunView` `canArrive`/`canDeliver` (`courier-run.ts:298-302`) | The stop state becomes `returning-goods`, which is neither active nor next. `canDeliver` stays true (**D9**) |
| `settleDeliveryWithin` claim (`delivery.service.ts:4104-4145`) | Refuse with 409 `DELIVERY_ATTEMPT_ENDED`. The operator cannot "baixar" a failed attempt |
| `releaseCourierIfIdle` (`cancel-delivery-within.ts:241-266`) | Also counts incidents with `goodsCustody = WITH_COURIER` for this courier. The courier is never marked AVAILABLE while holding goods; this also covers today's cancel-in-route gap |
| `cancelDelivery` on a DISPATCHED stop | Attaches or creates custody (`STORE_CANCELLED_IN_ROUTE`, `WITH_COURIER`) |
| Public tracking (`public-store/public-order-tracking.ts:570-574`) | New status `ENTREGA_NAO_CONCLUIDA` while `attemptEndedAt` is set (**D12**) |
| `web/components/delivery/geo-sim.ts:1093` (`stopDone`) | Treat `attemptEndedAt` as done for the remaining legs. The real replan is inc-5 |

**INC07.** The collect already registers presence even when settlement is pending (`delivery-run.service.ts:830-886`), and open runs stay in the overview (`delivery.service.ts:1365-1367`).
- inc-4 makes the release policy explicit: `COURIER_RELEASE_ON_PENDING_SETTLEMENT = 'RELEASE'` (**D7**), with a named test.
- The portal return section gets `run.settlement = { expectedCashCents, cashSalesCents, changeFundCents, custodyCents, electronic[], pending[{deliveryId, code, reason, openCents}] }`, built from the same `buildCollectSummary` (no second calculator).
- The central's RunCard shows "Recolhida · acerto pendente" with incident chips.
- A BILLS-module alert fires for payment pending items (§2.7).

### 2.4 Idempotency per intent (INC05)

There are three layers:
1. The kernel scope `courier-run.incident` with the inc-3 key `courier.v2.incident.<runId>.<deliveryId>.<attempt>.<intentId>` (about 130 characters, within the 200-character `IDEMPOTENCY_KEY_PATTERN` at `menu/api.ts:439`).
2. Domain uniqueness: `@@unique(intentId)`.
3. The partial unique index per active kind. A second, different intent for the same (delivery, attempt, kind) **does not insert**. It appends a `REPEATED` entry and returns `{outcome:'already-open', incidentId}`.

Alerts are de-duplicated per entity (`operational-alerts.service.ts:119-126`) and realtime emits once per incident version. The receipt stores `{ok, outcome, incidentId}` and never the note text.

### 2.5 Store actions and routing (INC02, INC04, INC06)

The actions are listed in §3. Principles:
- The delivery domain changes **only** operational state: instruction, retry, return of goods, destination, and routing.
- **Refunds, reversals, stock waste and write-offs are never executed from delivery.** `ROUTE` sets status ROUTED and `routedTo`, and creates an `OperationalAlert` in the owning module: BILLS (permission `bill.view`) or INVENTORY (`inventory.view`), with the new AlertTarget section `delivery` or the owner's own section.
- The incident is closed with `CLOSE_WITH_EVIDENCE {type: 'refundIntent'|'paymentReversal'|'stockMovement'|'cashMovement'|'payment', id}`. The server checks that the referenced row exists in the same tenant and branch, belongs to the same bill or order, and was created after the incident. The power is exercised in the owner's endpoint under the owner's permission.
- PAYMENT_* incidents cannot be closed with `NO_ACTION`. They close automatically when the bill balance reaches 0 and the stop is settled, or with evidence.
- The existing `cancelDelivery` refund saga (`delivery.service.ts:4921-4939`) is reused unchanged when the store cancels.

**INC02, address correction.** `POST /delivery/:id/destination` runs these steps:
1. Takes the DeliveryOrder lock and checks `expectedVersion` by CAS; refused if the stop is DELIVERED or CANCELLED.
2. Updates the address, latitude and longitude.
3. Applies `ROUTE_LEG_RESET` to this stop **and the next stop in the run**, because both legs are now invalid.
4. Keeps the charged distance and fee unchanged.
5. Stores the old and new address in an `ADDRESS_CORRECTED` entry (PII, under retention) and in the audit log (with the existing redaction).
6. Bumps `version`.
7. Resolves the incident with `ADDRESS_CORRECTED`.

The portal shows "Endereço corrigido pela loja" and the new navigation link. **The geometry replan is inc-5.** INC02 is marked `integration: partial` with `blockingReason: "replanejamento no incremento 5"`.

### 2.6 Notification and alerts

- **Post-commit** (`prisma.deferAfterCommit`): emit `delivery.incident.updated {incidentId, deliveryId, runId, status, version}` to the branch, which reaches the `delivery.view` room through the `delivery.` prefix. Then, in a tiny separate transaction, set `notifiedAt` (`WHERE notifiedAt IS NULL`) and append a `NOTIFIED` entry. `notifiedAt` means "emitted", not "received".
- **Detector** `checkDeliveryIncidentsUnattended` in `alerts-engine.service.ts`, following the inc-2 pattern:
  - it re-emits for incidents with `notifiedAt` null older than 30 s;
  - it creates `DELIVERY_INCIDENT_UNATTENDED` (module SYSTEM, severity from the kind) for incidents with `seenAt` null older than 2 min (**D6**);
  - it resolves alerts that no longer apply with `resolveStale`.
- **Sweep** `checkDoorPaymentConflicts`: finds RECEIVED declarations whose bill became paid by non-door payments, and charges with `SETTLE_BLOCKED` on door-settled bills, and creates `PAYMENT_CONFLICT` incidents. It also auto-resolves PAYMENT_* incidents whose bill balance is 0. Locks are Bill, then Delivery, then Incident; never the incident alone and then the bill.
- **Alerts:** `DELIVERY_PAYMENT_PENDING` in BILLS for NOT_RECEIVED, PARTIAL and CONFLICT after collect, and `DELIVERY_INCIDENT_ROUTED` in the owner's module. `AlertTarget.section` gains `'delivery'`, and `targetFor` deep-links to `/app/delivery?run=<id>&incident=<id>`.

---

## 3. API inventory

### Portal (public)
All portal routes are `@PublicRoute`, use `ReleaseCapabilityGuard(COURIER_LINK)` plus `CourierLinkGuard`, return the uniform 404 through `CourierPortalNotFoundFilter`, and run through `runCriticalPublicCommand` with a view read after commit (inc-3).

| Route | Scope | Throttle | Rules |
|---|---|---|---|
| `POST /public/v1/run/:token/stops/:deliveryId/delivered` (extended) | `courier-run.delivered` | 20/min | §1.4 |
| `POST …/stops/:deliveryId/payment` | `courier-run.payment` | 10/min | §1.4 correction |
| `POST …/stops/:deliveryId/incidents` | `courier-run.incident` | 10/min | `CourierIncidentDto {runId, attempt, intentId, kind∈courier kinds, reasonCode?, note≤140?, requestedAction?}`. Locks DeliveryOrder only. Checks attempt and courier ownership |
| `POST /public/v1/run/:token/incidents` (run-level) | `courier-run.incident` | 10/min | kind must be `COURIER_UNABLE` |
| `POST /public/v1/run/:token/incidents/:incidentId/ack` | `courier-run.incident-ack` | 20/min | `{intentId, instructionSeq}`. CAS `WHERE courierId = run.courierId AND instructionSeq = :seq`. Stale seq returns 409 `DELIVERY_INCIDENT_INSTRUCTION_CHANGED` |

- **View additions:** `stop.payment` becomes `DoorPaymentView`; `stop.incidents[]` = `{id, intentId, kind, status, label facts: notifiedAt/seenAt/instruction{text, seq, at, acked}/resolution{code, at}, goodsCustody}`; `stop.attemptEndedAt`; `run.goodsToReturn[]`; `run.settlement`; `capabilities: {incidents: true, doorPaymentV2: true}`. The new portal only shows the new UI when the capabilities flags say so, which covers a new portal talking to an old API (inc-3 rule).
- In `readRun`, `instructionFetchedAt` is stamped after the snapshot, outside the RR transaction, and throttled. It then emits `delivery.incident.updated`.

### Central (JWT)
All central routes use the class-level `@RequireTransactionalMutations('delivery')` HTTP receipts, `ReleaseCapabilityGuard`, and literal tenant and branch scoping.

| Route | Permission | Notes |
|---|---|---|
| `GET /delivery/incidents?scope=active\|recent&runId&deliveryId` | `delivery.view` | Ids, kind, status, times, stop code, courier name |
| `GET /delivery/incidents/:id` | `delivery.view` | Detail and thread |
| `POST /delivery/incidents/:id/seen` | `delivery.view` | First write wins, CAS `seenAt IS NULL`. Moves OPEN to IN_REVIEW |
| `POST /delivery/incidents/:id/instruction` | `delivery.dispatch` | `{text 3..280, expectedVersion}`. Increments `instructionSeq` |
| `POST /delivery/incidents/:id/resolve` | `delivery.dispatch` | `{action: RETRY_NOW\|RETURN_TO_STORE\|NO_ACTION\|ROUTE\|CLOSE_WITH_EVIDENCE, routeTo?, evidence?, note?, expectedVersion}` |
| `POST /delivery/:id/destination` | `delivery.dispatch` | §2.5 |
| `POST /delivery/:id/cancel` (existing) | `delivery.cancel` | `CancelDeliveryDto.incidentId?` resolves the incident in the same transaction |
| `POST /delivery/runs/:runId/collect` (existing) | `delivery.deliver` + `delivery.return` | `resolutions[].outcome?` |

Permission gating is **D8**.

### Inventories to update
- `api/auth/route-authority-inventory.spec.ts`: public rows next to `:820-830` and `:446-447`; JWT rows next to `:674-703` and `:315-316`.
- `api/auth/route-authentication-contract.spec.ts:187-208`: the 4 public routes.
- `api/domain-events/http-idempotency-route-inventory.ts` and its spec: the domain scopes map (`:517-528`), plus `total`, `required` and `sha256` (`:357-361`) for the 6 unsafe JWT routes and 4 public routes.
- `api/delivery/courier-portal-404.spec.ts`: uniform 404 on the new routes.
- `grafo-de-injecao.spec.ts`: `DeliveryIncidentService` goes in `DeliveryModule`.
- web `src/lib/api-routes-exist-contract.test.mjs`: the new client functions.
- `criterios.json`: PAY01–10 and INC01–07.

---

## 4. Portal UX (vanilla TypeScript, inc-3 envelope, sync and localized DOM)

The card hierarchy follows §14: destination, the action now, payment or instruction, then the rest. Nothing is modal. Both panels are inline disclosures (`<button aria-expanded>` plus a region) inside the active stop card. They are patched by inc-3's `patch.ts` and keyed `payment:<deliveryId>:<attempt>` and `incident:<deliveryId>:<attempt>`, so a GPS update or a sync event never resets the panel, the input or the focus.

**1. Normal case, one tap.** The payment block shows "Receber **R$ 70,00** · Dinheiro · nota combinada R$ 100,00". The primary button states exactly what it declares: **"Concluir · recebi R$ 70,00 em dinheiro"**, with the banknote prefill labelled as "combinada no pedido", which is not proof. For a card intent there are two primary buttons, "Concluir · Crédito" and "Concluir · Débito". For PAID the button is "Concluir entrega" and no amount is shown.

**2. "Pagou de outra forma"** (secondary link) opens:
- the allowed methods only (`allowedMethods`);
- **Dividir em duas formas**: a cash row (amount and banknote) plus an electronic row pre-filled with the remainder and a sum meter "R$ 70,00 de R$ 70,00 ✓";
- **Recebi só uma parte**: amount and method, then "faltam R$ 40,00", with reason chips;
- **Não recebi o pagamento**: reason chips, then a danger-styled "Concluir sem receber" with the hint "A entrega fica registrada; a loja trata o pagamento";
- **Não sei a forma**.

Every choice rewrites the primary button label, and there is still only one send. Tap counts: 3 for a changed method, 3 for not received, about 5 plus typing for a split.

**3. ONLINE_PENDING.** The card says "Pix online não confirmado · R$ 70,00". The payment choice is required here: pick a door method, or "Cliente diz que já pagou" (NOT_RECEIVED with `CUSTOMER_CLAIMS_PAID_ONLINE`). A live sync to PAID switches the card with an in-card note and drops the draft (inc-3 SYN06). **D4**.

**4. PAY10.**
- On `pointerdown`, the portal captures `{deliveryId, attempt, basis}`.
- On click, if the displayed basis changed, it sends nothing and shows "O valor mudou — confira" in the card.
- The envelope freezes `paymentBasis`.
- A 409 `BASIS_CHANGED` is treated as refused. The draft is kept and flagged, and the next gesture needs a new `intentId`.

**5. "Tive um problema"** is always present on the active card (and in the header overflow for run-level problems).
- Six large reason buttons (at least 48 px), then optional sub-reason chips and an optional note (140 characters, labelled "opcional"), then **"Enviar à loja"** and "Ligar para a loja". That is 2 to 3 taps.
- After sending, a status strip stays in the card and follows §2.2. It is not a toast.
- The instruction bubble has an optional "Entendi" button. Nothing requires interaction while riding.
- "Concluir entrega" stays available. If the customer shows up, completing the delivery auto-resolves the incident.

**6. Uncertain states** follow inc-3 exactly: "Sem confirmação do envio" plus "Conferir envio". The panel's inputs are locked to the values that were sent. Reconciliation matches `incidents[].intentId` in the view. The receipt includes `incidentId`, which covers the `already-open` case.

**7. Returning goods.** The stop state becomes "Voltar com a mercadoria", with navigation to the store. The "Voltei" button is enabled under the relaxed rule. The return section lists `goodsToReturn` and the server's `settlement` (FIN06), including "Acerto pendente com a loja".

**8. Copy.** Remove "o restaurante confirma" where the delivery axis is already closed (`menu/strings.ts:60, 212-213`). Use the four axes: entregue, retorno informado, aguardando recolhimento, acerto pendente.

---

## 5. Central UX and the bundle constraint (399.25 of 400 KiB, never raised)

**Where the store sees the exception**
- **Dock pill (route chunk).** "⚠ N ocorrências" in the dock header, from `summary.openIncidents` (a new integer in the overview). Clicking it switches to "Na rua", selects the run and opens the inspector. **The inspector never opens automatically on mount**, so no lazy chunk is fetched at mount and the browser gate stays unaffected.
- **RunCard (already lazy).** Severity chips ("Cliente não atende · 2 min"; "Entregue sem pagamento · R$ 42,00"). Runs with an unseen incident sort first. The collect block shows custody, partial, not-received and goods-to-receive lines. The resolution editor gains the "Mercadoria recebida" outcome.
- **RunInspector (already lazy).** A `DeliveryIncidentPanel` per stop is loaded through `retryableLazyComponent(withLocalePart("deliveryIncident", () => import("./DeliveryIncidentPanel")))`, the same pattern as `IfoodDriverModal` (`RoutesDeliveries.tsx:233-239`). The panel holds:
  - the thread and quick-reply instructions;
  - actions gated by permission;
  - AddressPicker, pulled into the lazy chunk;
  - "Ver conta" and "Ver estoque" deep links.
  It fires `seen` when it mounts with the document visible (**D5**). `StopFacts` shows the declaration parts and outcome.

**Keeping the route under budget**

| Item | Cost to `/app/delivery` |
|---|---|
| New endpoints' client (`components/delivery/incident-api.ts`, imported only by the lazy panel; **not** in `lib/api.ts`, which ships with the shell) | 0 |
| Incident strings (new locale part `deliveryIncident`) | 0 |
| `delivery.incident.*` realtime (existing `delivery.` prefix) | 0 |
| Types | 0 |
| Dock pill + 2 keys in the `delivery` part + `run-collect` `outcome` field + geo-sim `attemptEndedAt` | about 0.3–0.4 KiB |
| **Offset, done first (4.8a):** split `run-collect.ts`. Only `IDLE_COLLECT_STATE`, `collectBaseChanged`, `collectFailure` and `createRunCollectAttempts` stay in the route (`RoutesDeliveries.tsx:144-151`). `paymentMethodText`, `resolutionsReady`, `projectedExpectedCashCents`, `buildCollectBody`, `runCodeOf`, `runPhaseLabel` and `collectCta` move to `run-collect-view.ts`, imported only by RunCard and RunInspector | estimated −1 to −2 KiB brotli (to be measured) |
| No map-engine code in inc-4. The larger engine is what counts (`check-web-bundle-budget.mjs:252-285`) | 0 |

**Gates**
- Run `pnpm --filter web build && node scripts/check-web-bundle-budget.mjs` before and after every web sub-step, and record both numbers in `performance.md`.
- Add a closure test in the style of `scripts/tests` that fails if `DeliveryIncidentPanel-*` or `run-collect-view-*` appears in the delivery route's static closure.
- The courier page is covered by `scripts/check-menu-browser-quality.mjs` (courier-portal path) and is also measured.

---

## 6. Lock order (extends inc 2; never inverted)

**Kernel advisory/journal → Bill (sorted) → DeliveryOrder (sorted) → DeliveryIncident (sorted) → [CashRegister FOR SHARE, never upgraded] → Ingredients (pre-locked superset) → KitchenTicket → OrderItem → Order → DeliveryRun → Courier → append-only (DeliveryDoorDeclaration, IncidentEntry, CashMovement/ExternalPaymentRecord inserts, EventStore advisory, Outbox, Alert, Audit, RefundIntent) → deferred CourierPortalRevision (at commit, inc-3)**

| Command | Locks taken |
|---|---|
| Portal deliver + payment | Bill → Delivery → (Incident insert or auto-resolve) → ingredients… (inc-2) |
| Payment correction | Bill → Delivery |
| Portal incident report | Delivery → Incident (no Bill needed; a prefix of the order) |
| Ack, instruction, seen, `notifiedAt`/`instructionFetchedAt` stamps | Incident only |
| Resolve RETURN_TO_STORE / ROUTE / evidence | Bill → Delivery → Incident → Run (version) |
| Destination correction | Delivery (plus the next stop's Delivery, both sorted) → Incident |
| Cancel with incident | Bill → Delivery → Incident → (RefundIntent) → Courier |
| Collect | Bills → Deliveries → **Incidents** (new step, right after deliveries) → register SHARE → ingredients → settle, partial and custody inserts → detach → Run CAS → Courier |
| Bill payment, and the sweep | Bill → Delivery → Incident |

**Why there is no cycle**
- No path holds an Incident lock and then asks for a Delivery or Bill lock.
- The instruction and ack paths hold a single row lock.
- The custody movement never upgrades the register from SHARE to UPDATE (§1.6). Register close still takes UPDATE and waits for the collect to finish.

---

## 7. Test plan per requirement

- API integration specs run on real Postgres and must be registered in `test/jest-integration.json`.
- Concurrency tests reuse the one-sided gate and proxy from `api/delivery/delivery-run-stock-lock.integration.spec.ts:541-620` over two pools.
- HTTP tests go through the real guards and kernel (`test/delivery-inc4.e2e-spec.ts`, modelled on the inc-2 e2e and `onda3-http.e2e-spec.ts`).
- Portal tests use `node --test` with jsdom, reusing the `deferred`/`mount` helpers in `menu/journey-app.test.ts`.
- Web tests use `node --test src/lib/*.test.mjs`.

| ID | Tests and decisive assertions |
|---|---|
| PAY01 | **Integration:** card intent, declared `[PIX_EXTERNAL]`, collect plans ELECTRONIC PIX_EXTERNAL `declared=true` with no operator resolution. **Portal:** the chooser renders only `allowedMethods`; the button label changes; the body has the exact parts and echoes the basis |
| PAY02 | **Integration:** split `[CASH 3000 t5000, DEBIT 4000]`, then 2 `ExternalPaymentRecord`s; cashSales 3000; electronic 4000; change 2000 from the fund. **Unit:** sum ≠ due is refused unless the outcome is explicitly PARTIAL |
| PAY03 | **Integration:** PARTIAL 3000 of 7000; physical effects applied; incident `PAYMENT_PARTIAL`; collect gives bill PARTIALLY_PAID with paid 3000; `settledAt` null; pending `STOP_PARTIALLY_RECEIVED`; no discount and no revenue 7000 |
| PAY04 | **Integration and HTTP:** NOT_RECEIVED gives order DELIVERED and a SALE movement, but 0 `ExternalPaymentRecord`, bill paid 0, `settledAt` null, incident open, and a collect with **no resolutions** plans NOT_RECEIVED; BILLS alert. **Portal:** the button is "Concluir sem receber" and the card reads "Entregue · sem pagamento — loja avisada" |
| PAY05 | **Unit:** view with no bill and PIX_ONLINE with no charge gives ONLINE_PENDING; with a charge PAID gives PAID; bill balance > 0 gives ONLINE_PENDING. **Portal:** the rendered DOM never contains "Já pago" unless the state is PAID |
| PAY06 | **Concurrency, both orders:** (a) the PIX settle holds the Bill lock while deliver waits; deliver then gets 409 BASIS_CHANGED with zero writes (no declaration, no incident, no CAS); a new intent completes with no money. (b) deliver commits first and the settle follows; both facts remain; the sweep or collect creates PAYMENT_CONFLICT. **Central:** a `delivery.updated` transition 'payment' is emitted after commit |
| PAY07 | **Integration:** (a) settle before collect gives DOUBLE_PAID custody `CashMovement IN 7000` with `cashSalesCents` unchanged, expected includes the custody, and the PIX_ONLINE record is intact. (b) settle after collect gives SETTLE_BLOCKED plus a linked incident, and nothing is deleted. **Concurrency:** two collects with custody plus a register close, no 40P01 |
| PAY08 | **HTTP end-to-end:** fund 30; A declared by the portal `CASH 70 t100`; B PIX_ONLINE settled; collect returns `expected=10000, cashSales=7000, fund=3000, prepaid=5000, custody=0`; ledger delta is CASH 7000 only; no B record. The matrix variants add split, underpayment and a concurrent online payment |
| PAY09 | **HTTP:** `method:'PIX_ONLINE'` gives 400 validation; PIX_EXTERNAL with Pix-on-delivery disabled gives 400 `COURIER_PAYMENT_METHOD_NOT_ALLOWED` in pt-BR; iFood prepaid gives `…PARTNER_AUTHORITY`; the journal is not COMPLETED and no rows change. **Portal:** disabled methods are not rendered and the in-card error is shown |
| PAY10 | **Portal:** the view basis changes between pointerdown and click, so zero POSTs and a message are shown; a 409 leads to a new intentId and key. **Server:** a stale basis gets 409 |
| INC01 | **HTTP:** a CUSTOMER_ABSENT report creates a row with runId, attemptNo and courierId; `notifiedAt` is set after commit and `seenAt` stays null; the central list shows it. **Portal:** the strip progresses "Enviado", "Loja avisada", "Em análise" across views and is not a toast |
| INC02 | **Integration:** destination correction updates the portal view address and resets both legs, keeps the charged distance and fee, and writes the old address to the entry and the audit log. Geometry assertions are marked blocked until inc-5 |
| INC03 | **Integration:** RETURN_TO_STORE keeps the stop DISPATCHED with `attemptEndedAt`, never DELIVERED, with no stock or bill change; "Voltei" is allowed; collect gives GOODS_RETURN, then custody RETURNED_TO_STORE, then the stop is PENDING with runId null, and the incident keeps runId and attemptNo; the courier is not released while custody is WITH_COURIER; re-dispatch gives attempt+1. **Concurrency:** deliver versus resolve, and collect versus resolve |
| INC04 | **Integration and portal:** instruction gives `instructionAt`, then a portal read stamps `instructionFetchedAt` without a revision loop, then ack gives `instructionAckAt`; three distinct labels; a stale seq gets 409; no focus is stolen during typing (inc-3 UX06) |
| INC05 | **Concurrency:** the same key twice concurrently gives one row and one alert; two intents of the same kind give one active incident plus a `REPEATED` entry. **Portal:** a double tap gives one POST; a timeout, then resend with the identical key and body, then confirmation by observing the intentId |
| INC06 | **HTTP:** `requestedAction=REFUND` plus the store's ROUTE to BILLS gives zero RefundIntent, PaymentReversal, StockMovement, ExternalPaymentRecord and CashMovement rows; the courier token on `/delivery/incidents/*` gets 401; CLOSE_WITH_EVIDENCE with a foreign or unrelated refund id is refused; with a valid one the incident is RESOLVED |
| INC07 | **Integration:** a collect with a NOT_RECEIVED stop gives `returnedAt` set, pending reason set, courier AVAILABLE (policy constant), the run still in the overview and the portal `run.settlement.pending` listed; after the bill is paid, the sweep auto-resolves and a re-collect closes the run |

**Also:**
- **Unit:** `door-payment.ts` (validation matrix, policy table), `delivery-incident.ts` (transitions, labels), the new collect kinds, `summaryVersion` v2.
- **Integration:** the trigger rows (incident and declaration bump the courier revision; `instructionFetchedAt` and `seenBy` do not); a rollback after the handler emits nothing and inserts no incident (the inc-2 PHY04 pattern).
- **Web:** the run-collect split, the dock sort and badge, the incident label helpers (`components/delivery/delivery-incident-view.ts` imported by `lib/*.test.mjs`), and the bundle closure test.

---

## 8. Ordered sub-steps (each ships green)

1. **4.0 Contracts.** Pure `door-payment.ts`, `delivery-incident.ts` and their types, with unit tests. No behavior change.
2. **4.1 Migration and models.** Two tables plus the thread table, the `attemptEnded*` columns, partial unique indexes, CHECKs, inc-3 trigger extension (requires inc-3 3.1), retention and LGPD registration, and the scoping gate.
3. **4.2 Read projection.** `doorPaymentView` for the portal and `DeliveryDto`, the PAY05 fix, `capabilities`, optional portal parsing, and the bill-payment `delivery.updated` emit. **PAY05** green.
4. **4.3 Declaration write path.** The v2 deliver body, the basis check under the inc-2 locks, the declaration row, the system payment incidents, PAY09 refusals, the `/payment` correction, the collect kinds RECEIVED-split, PARTIAL (with `BillsService.recordDoorPaymentsWithin`) and auto NOT_RECEIVED, the new pending reasons, and the inventories. **PAY01–04, 06, 08, 09, 10 (server)** green.
5. **4.4 Conflict and custody.** `DOUBLE_PAID`, `cash-custody.ts`, `PAYMENT_CONFLICT`, and the `checkDoorPaymentConflicts` sweep. **PAY07** green.
6. **4.5 Incident core.** Portal report and ack; central list, detail, seen, instruction and resolve; cancel with an incident; the `attemptEnded` consumers table (§2.3), including the relaxed `reportReturn` and the collect `GOODS_RETURN`/`INCIDENT_OPEN`/outcome; `releaseCourierIfIdle` custody; notification and the detector. **INC01, 03, 04 (server), 05, 06, 07** green.
7. **4.6 Destination correction.** **INC02** reaches partial, pending inc-5.
8. **4.7 Portal UX** (after inc-3 3.2–3.6): the payment panel, the incident panel, the strip and ack, returning goods, the return settlement block, and the copy changes. jsdom tests for every row above.
9. **4.8 Central UX.** (a) run-collect split offset and measurement; (b) dock pill; (c) RunCard chips and collect lines; (d) lazy incident panel and locale part; (e) AlertTarget `delivery`. Budget and closure gates.
10. **4.9 Evidence.** The HTTP e2e, portal captures (payment known, changed, split, not received; occurrence waiting for an instruction; returning goods; pending settlement), and updates to `criterios.json` and `rastreabilidade.md`.

---

## 9. Product-owner decisions, with recommended defaults

1. **D1: door methods for counter/phone and iFood deliveries.** No policy exists today. Default: allow the five door methods; iFood only when there is a local bill and it is not prepaid.
2. **D2: can the courier correct a declaration?** Default: yes, until collect or settle, at most 3 audited revisions. The operator's collect resolution still wins.
3. **D3: cash received plus online payment.** Default: keep the cash as non-revenue custody (`CashMovement IN`) and route to finance. The manager with refund permission chooses between refunding the online charge and returning the cash.
4. **D4: PIX online not confirmed at the door.** Default: never make "cobrar" the default action. The courier chooses between a door method and "Cliente diz que já pagou", which creates NOT_RECEIVED with auto-resolve when the charge settles.
5. **D5: what counts as "seen".** Default: set when a staff member with `delivery.view` opens the incident panel in a visible tab. Delivery to the socket never counts.
6. **D6: escalation.** Default: an alert if the incident is unseen for 2 minutes. Severity: CUSTOMER_ABSENT is WARNING; PAYMENT_CONFLICT and COURIER_UNABLE are CRITICAL.
7. **D7: courier release when settlement is pending.** Default: RELEASE (presence and money are separate), with the pending item visible. The alternative is HOLD.
8. **D8: permissions.** Default: reuse `delivery.dispatch` for instruction, retry, return and destination; `delivery.cancel` for cancelling; each owner's permission for refunds and stock. The alternative is a new `delivery.incident.respond`, which needs an RBAC seed.
9. **D9: delivery after the store authorized a return.** Default: allowed. The physical fact wins and the store is notified.
10. **D10: free-text retention.** Default: 90 days, redacted in exports, never placed in EventStore or outbox payloads.
11. **D11: tips.** Default: not supported. A sum above the amount due is refused; extra cash is change.
12. **D12: customer-facing status for a failed attempt.** Default: new `ENTREGA_NAO_CONCLUIDA` with the text "Não conseguimos entregar; a loja vai falar com você".
13. **Photo evidence.** Not included in inc-4 (no approved policy).
14. **Run-level COURIER_UNABLE.** Default: instruction, or return all stops. Transferring goods to another courier is inc-5.

## 10. Risks
- **Consumer drift on `attemptEndedAt`.** This is the main regression risk. Mitigation: add a contract test that lists every `status === 'DISPATCHED'` reader in `delivery/` and in `web/components/delivery/` and requires each one to be classified.
- **Old frontends during rollout.** They will show a returning-goods stop as on the road. Before any rollback, resolve the goods-return stops first; the rollback note goes in `retomada.md`.
- **Cost on `readRun`.** It gains two batched queries (incidents and declarations) plus the ticket-charge query. Measure against the inc-3 snapshot budget.
- **Partial payment behavior change.** Collect now writes partial `ExternalPaymentRecord`s. Before inc-4 the operator could only choose NOT_RECEIVED. This must be called out in `execucao.md` as a financial behavior change.

### Critical files for implementation
- /home/user/MaWall/restaurant-os/services/api/src/delivery/courier-link.service.ts
- /home/user/MaWall/restaurant-os/services/api/src/delivery/delivery-run-collect.ts
- /home/user/MaWall/restaurant-os/services/api/src/delivery/delivery-run.service.ts
- /home/user/MaWall/restaurant-os/services/api/prisma/schema.prisma
- /home/user/MaWall/restaurant-os/apps/menu/src/courier/render.ts