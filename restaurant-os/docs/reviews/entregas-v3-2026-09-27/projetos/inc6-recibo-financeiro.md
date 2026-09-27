<!-- Projeto produzido por leitura do codigo (sem alteracoes) no HEAD indicado no texto. Os numeros de linha citados valem para aquele HEAD. Escrito em ingles pelo agente projetista; as decisoes adotadas estao em ../execucao.md. -->

# Increment 6 design (Entregas V3): canonical run receipt, financial history, portal summary

I only read code for this; nothing was changed. The citations are against HEAD `7730d4a`. Increments 2 through 5 are designed but not yet in the tree. Where this plan depends on them, it says so.

---

## 0. Where the code is today

### 0.1 Where the receipt can be reached today

| Consumer | Current behaviour | Evidence |
|---|---|---|
| API | `GET /delivery/runs/:runId/receipt` works for any persisted run, including after it leaves the snapshot. It gives 404 for a legacy key or a run that was never collected. `closed`/`settlement`/`settlementPendingReason` are read from the run row on top of the stored JSON. | `delivery-run.service.ts:282-325`, `delivery.controller.ts:522-526` |
| Snapshot | `runs[]` only holds open runs: DISPATCHED stops, or DELIVERED stops without `returnedAt` or `settledAt`. A closed run drops out. | `delivery.service.ts:1365-1373`, `:1316-1325` |
| Dock card | "Ver recibo" comes only from the in-memory `collectState`, not from the server's `dock.collectionReceiptId`. After a reload, a run with a pending settlement shows the pending note but no "Ver recibo". Its CTA reads "Recolher R$…" instead of "Acertar agora". | `RunCard.tsx:401-405`, `:427-442`, `:175-179` |
| Dock history | "Entregues" shows only today's stop rows, with no link to the run. "Recolhidas nesta sessão" is kept only in React state and is lost on reload. | `RoutesDeliveries.tsx:4603-4628`, `:459-473`, `:4555-4586` |
| Inspector | Receipt mode exists but shows only expected cash, electronic and prepaid. It does not show counted cash, the difference, the reason, the settlement state, stops, payment references or earlier counts. "Recebido por {{name}}" renders the operator's **user UUID**. The query is cached forever under `(runId, receiptId)`, so a later closure through the unit path is never shown. | `RunInspector.tsx:258-330` (`:284`, `:271`), `pt-BR.delivery.ts:622`, `delivery-run.service.ts:320` |
| Web type | `DeliveryRunReceipt.summary` is typed as the pre-collect `DeliveryRunCollectSummary`, but the server returns `CollectionSummaryJson`. `unknown[]` is also missing `reason`/`declaredTenderedCents`. | `api.ts:6408-6414`, `:6338` vs `delivery-run.service.ts:124-171`, `delivery-run-collect.ts:95-100` |
| Cash screen | No delivery consumer at all. | `CashCenter.tsx` (only unrelated `:171`) |
| Portal | The return card shows counts only ("the expected cash is the store's number"). There is no custody data, no receipt and no run history. | `model.ts:608-623`, `render.ts:767-777` |
| Printing | Documents exist for bills, payment receipts and cash summaries only. | `documents.controller.ts:46-75` |

### 0.2 Defects that block FIN/U22 (found by reading; each needs a red test first)

- **D-A. Resolving an unknown payment method from the dock always fails.** When there is an unknown method, the web sends the *projected* number in `expectedCashCents` (`run-collect.ts:188-213`). The server compares that number with the pre-resolution summary, which is `null` whenever unknowns exist (`delivery-run-collect.ts:728-729`), and answers 409 `DELIVERY_RUN_SUMMARY_CHANGED` (`delivery-run.service.ts:586-596`). Server tests always send `null` (`delivery-run.service.spec.ts:931-942`, integration `:597`), so the mismatch is never exercised. This breaks FIN01's single gesture on the resolution path.
- **D-B. The history is rewritten in place.** Each new collect overwrites `collectionSummary` and `collectionReceiptId` (`delivery-run.service.ts:944-956`). Earlier counts survive only as a header summary in `previousCollections`; their stops, electronic parts and payments are lost (`:900-914`). An earlier receipt id can no longer be looked up. `recoverCollect` searches by `collectionReceiptId`, so retrying the *first* key after a second collect cannot find its own receipt (`:397-410`).
- **D-C. Closure through the unit path leaves no receipt trace.** `refreshRunClosureWithin` closes the run and clears the pending reason without recording how the pending item was settled (`delivery-run-return.ts:236-250`).
- **D-D. Only the first payment part is linked.** `SettlementOutcome` keeps only the first payment-record id (`delivery.service.ts:4260`, type `:238-262`). A receipt cannot list the references for split payments.
- **D-E. The fund-return rule lives in a service response builder**, not in the pure summary module (`delivery-run.service.ts:1273-1276`).
- **D-F (FIN07).** The portal shows earnings only for stops the store has **settled** (`courier-link.service.ts:661-680`, `:818-850`). The central report pays on `deliveredAt` (`delivery.service.ts:2269-2274`, `:2440-2471`). So remuneration visibility is tied to cash settlement, and the two screens use different cohorts. There is no payout ledger (`CourierPayModel`, `schema.prisma:2510-2523`; no payout model exists), so "pago" can never be supported.

### 0.3 What is correct and must stay

- One core computes the summary: `buildCollectSummary` for the panel, `GET runs/:id` and the collect command (`delivery-run-collect.ts:616-739`), plus the `summaryVersion` hash (`:570-604`).
- The collect lock order and CAS (`delivery-run.service.ts:458-470`, `:944-963`).
- A closed register gives 200 PENDING with no payment (`:665-695`). Everything prepaid needs no register (`:665-677`).
- A difference is recorded, never adjusted (`:1077-1095`).
- The web's only arithmetic is `projectedExpectedCashCents`, and the server re-checks it (`run-collect.ts:79-84`).

### 0.4 Constraints I found

- **Route budget.** The `/app/delivery` script budget counts the **entry**, `OperationalDashboard`, the section chunk, the `pt-BR.delivery` locale part and the static closure of all of them (`check-web-bundle-budget.mjs:228-285`, `:80-99`). The latest measurement is 399.27 of 400 KiB (scratchpad `budget-final.log`). So any byte added to `lib/api.ts`, `realtime-query-router.ts`, `section-access.js` or the `delivery` locale part counts against it.
- **Lazy chunks are free.** `RunCard` and `RunInspector` are already lazy (`RoutesDeliveries.tsx:248-255`). `withLocalePart` can load a part together with a lazy chunk, as `ifoodDriver` does (`RoutesDeliveries.tsx:233-239`, `i18n/index.ts:84-93`, `:96-136`, `:232-243`).
- **Cash route headroom.** The cash route is at 352.97 KiB (47 KiB of room).
- **Realtime rooms.** `cash_register.*` events go to `cash_register.view` and `delivery.*` to `delivery.view` (`realtime.service.ts:239-241`, `:317-319`). Web cash keys include `"cash-registers"` (`realtime-query-router.ts:16-26`), so a key prefixed `["cash-registers", …]` is invalidated with **no router change**. The lazy chunk can read `useRealtime().events` (payload included) for anything finer (`RealtimeProvider.tsx:29-48`).
- **Infrastructure I can reuse:**
  - Signed keyset cursor `OpaqueCursorCodec` (`common/pagination/cursor-page.ts:62-100`).
  - `@CurrentPermissions` for shaping responses (`auth/decorators/current-permissions.decorator.ts`).
  - Append-only trigger precedent (`migrations/20260829160000_livro_do_repasse_do_canal/migration.sql:97-111`).
  - Actor-name lookup pattern (`cash-wallet.service.ts:158-162`).
  - Statement-count load test pattern (`delivery-snapshot-load.integration.spec.ts:24-40`).
  - Money-scope list (`money-command-scopes.ts`).
- **`PermissionGuard` requires all listed permissions** (`permission.guard.ts:56-62`), so an "either" rule needs two routes.

---

## 1. Product decisions (recommended defaults)

| # | Decision | Recommended default |
|---|---|---|
| P1 | Where revisions live | New **append-only** table (UPDATE/DELETE/TRUNCATE blocked by trigger). `collectionSummary` keeps being written as a v1 mirror for one release (compatibility), then removed. |
| P2 | Legacy runs (JSON only, before this increment) | Read them through an on-read adapter. **No backfill.** Report how many exist. `previousCollections` become revisions marked `partial:true`. |
| P3 | Who reads the full staff receipt | `delivery.view` (operational route) **or** `cash_register.view` (financial route). Two routes, one service, identical STAFF content. |
| P4 | What the courier sees | Expected cash, fund, counted cash, difference and state. **Not** the free-text reason (only a `hasReason` flag), the operator's identity, payment/bill/register ids, or other runs. |
| P5 | Correcting a count after it was recorded | Allowed. Count only, reason mandatory. Requires `delivery.deliver` + `cash_register.adjust`. **No automatic cash movement**; the cash module's own adjustment remains the place for drawer money. |
| P6 | Courier earnings | Estimated from the physical fact, calculated once the return is registered, independent of cash settlement. "Pago/transferido" is never shown (`paid: 'NOT_TRACKED'`; there is no payout ledger). |
| P7 | Printing | Optional last sub-step, through the existing documents pipeline and `document.print_cash`, using the same projection. No CSV. |
| P8 | Portal history | Courier's own runs from the last 30 days, paginated on demand. |
| P9 | Debt policy | Unchanged: collecting with a pending settlement still frees the courier (`delivery-run.service.ts:875-886`). No blocking without an authorised policy. |
| P10 | Compatibility for D-A | For one release, still accept `expectedCashCents:null` together with resolutions. Log it and count it with a metric. |
| P11 | History sort key | `dispatchedAt desc, id desc`. It never changes, so keyset pages are stable. |
| P12 | Deep link from Caixa to the dock's "Recolher" view | Not in this increment (route budget). Use a plain link plus an instruction; revisit in increment 7. |

---

## 2. The canonical projection

### 2.1 Persistence (additive migration `2026092xxxxxx_recibo_da_corrida`)

**New table `DeliveryRunReceiptRevision`.** Append-only. There is no `updatedAt` column.

| Column | Meaning |
|---|---|
| `id` (PK) | = receipt id. For COLLECT, SETTLEMENT and COUNT_CORRECTION it is the domain journal command id. For stop-path revisions it is a fresh UUID. |
| `tenantId`, `branchId`, `runId` | Composite FK to `DeliveryRun(tenantId,branchId,id)`, `ON DELETE RESTRICT`. |
| `seq Int` | 1…n. Unique `(tenantId,branchId,runId,seq)`. The sequence has no gaps; two concurrent writers collide on it. |
| `kind` | `COLLECT` \| `SETTLEMENT` \| `STOP_SETTLEMENT` \| `STOP_CLOSURE` \| `COUNT_CORRECTION`. Enforced with a CHECK constraint. |
| `supersedesId` | The previous revision's id (null for seq 1). |
| `commandId` | Journal id, nullable, unique. For stop-path revisions it is the unit settle's `idempotencyKeyId`. |
| `actorId` | User `sub`, or `courier:`/`system:` after increment 2. |
| `createdAt` | Server time. |
| `settlement` | `SETTLED` \| `PENDING`, plus `settlementPendingReason`. |
| `expectedCashCents?`, `countKind`, `countedCashCents?`, `differenceCents?`, `countReason?` | See `countKind` in §7. CHECK: `differenceCents` is null or `countedCashCents` is not null. |
| `cashSalesCents`, `changeFundCents?`, `prepaidCents`, `electronicCents`, `notReceivedCents` | Kept per category. There is deliberately no grand total. |
| `cashRegisterIds String[]` | GIN index, used to filter by register. |
| `body Json` | `schema: 2`. Per stop: `code`, `kind`, `remainingCents`, `parts[]`, `declared`, `declaredTenderedCents`, `settled`, `paymentStatus`, `receivedCents`, `changeCents`, **`paymentIds[]`**, `cashRegisterId`, and `declaration{id?,revision?}` (optional until increment 4). No PII. |

**New indexes and columns elsewhere:**
- `DeliveryRun.receiptSeq Int @default(0)`: latest seq, so the list needs no join to say "revisado".
- `DeliveryOrder(tenantId,branchId,code)`, for searching by stop code.
- The existing `DeliveryRun(tenantId,branchId,dispatchedAt)` and `(…,courierId,closedAt)` indexes serve the history (`schema.prisma:3080-3081`).

**Other changes in the same step:**
- Trigger `deny_delivery_run_receipt_revision_mutation`, same shape as the ledger-book trigger.
- Add the table to `scripts/lib/financial-fingerprint.mjs:227-233`, with money columns `expectedCashCents`, `countedCashCents`, `differenceCents`, `cashSalesCents`.
- If increment 3 has landed, add an `AFTER INSERT` on this table to the `CourierPortalRevision` trigger set.

### 2.2 Write paths (same transaction as the fact they record)

- **`executeCollect`** (`delivery-run.service.ts:412-1143`):
  - After the run CAS (`:944-963`), insert the revision:
    - `kind = run.collectedAt ? 'SETTLEMENT' : 'COLLECT'`
    - `seq = run.receiptSeq + 1`, `id = command.commandId`
  - Update the run: `receiptSeq +1`. `collectionReceiptId` = the new id, as today. `collectionSummary` = v1 mirror (P1).
  - `countKind` as defined in §7.
  - Collect `paymentIds` from each `SettlementOutcome`, which gains `paymentIds: string[]` next to `paymentId` (`delivery.service.ts:4240-4261`).
  - `cashRegisterIds` = `[cashRegister.id]` when payments were written.
- **`recoverCollect`**: look up `DeliveryRunReceiptRevision.id = commandId` and rebuild the response from **that** revision. This returns the gesture's own receipt even after later revisions (fixes D-B). Fall back to the v1 JSON for rows from before the migration.
- **`refreshRunClosureWithin`** (`delivery-run-return.ts:175-266`): when `closed` becomes true, append a revision.
  - `STOP_SETTLEMENT` if the run already has revisions. The count carries over; the stop(s) settled in this transaction come in through a new optional parameter `settledStop?: {deliveryId, paymentIds, cashRegisterId, parts}`, passed from `settleDeliveryWithin` (`delivery.service.ts:4311`) and `settlePartnerPaidWithin` (`:4530`).
  - `STOP_CLOSURE` if the run was never collected. `countKind:'NONE'`. The composition is read under the same transaction from the stops plus their `ExternalPaymentRecord`s.
  - `confirmReturn` (`:4733`) passes nothing.
  - Fixes D-C.
- **Correction command**: see §6.
- **Unchanged:** the ledger (`ExternalPaymentRecord`), bills, stops and `settledAt`. Revisions only describe money that was already written.

### 2.3 One pure projector, one read service

**Pure module `delivery/delivery-run-receipt.ts`** (no I/O, no DI):
- `buildRunReceiptProjection(head, stops, revisions, legacyJson, names, now) → RunReceiptProjection`, which uses `buildCollectSummary` for the pre-collect state.
- `legacyRevisionsFromSummary(json)` (P2).
- `financialStateOf(head, revisions)` (§7).
- `custodyOf(revision)`, which now owns the fund-return rule moved from `delivery-run.service.ts:1273-1276`.
- `remunerationOf(stops, payConfig, deliveryConfig)`, which **only** calls `courierPayForDelivery` / `courierPayTotal` (the same functions `courierSummary` uses at `delivery.service.ts:2440-2471`, and the portal at `courier-link.service.ts:802-850`).
- `toCourierView(projection)`: a projection of the projection, which removes fields and never recomputes them.
- Import boundary: the custody builders do not import `courier-pay`.

**Service `DeliveryRunReceiptService`** (new, in `DeliveryModule`) is the **only** read path:
- `receipt(tenantId, branchId, runId, scope)`:
  1. Run head (`RUN_HEAD_SELECT` + `receiptSeq`).
  2. Revisions ordered by `seq`.
  3. Stops (`RUN_STOP_SELECT`) + `runTicketsByOrder`.
  4. Courier and actor names in **one** `user.findMany` (the `cash-wallet.service.ts:158-162` pattern), staff scope only.
  5. The pure projector.
  6. `toCourierView` when scope is COURIER.
- `list(tenantId, branchId, filters, cursor, scope)`: see §3.
- `courierCustody(tenantId, branchId, courierId, runId)`: the portal's current-run block, built with the **same** select, `toRunStopInput` and `buildCollectSummary`.
- `GET /delivery/runs/:id` (`delivery-run.service.ts:230-269`) and the map snapshot keep their `collect` block. It is the pre-collect part of the same projection, from the same function.

### 2.4 Projection shape (schema 2)

- **`run`**: `id`, `code` (last 6 uppercase, computed on the server so the web and portal stop deriving it separately), `courier{id,name}` (staff only), `dispatchedAt`, `dispatchedBy` (Actor), `phase`, `stopCount`, `version` (the If-Match value for collect and correction).
- **`times`**: `courierReportedReturnAt`, `returnedAt` + `returnSource` + `returnedBy`, `collectedAt` + `collectedBy` (the first gesture, first write wins, per `:891-896`), `settledAt` (= `closedAt` when the financial closure happened), `closedAt`. These are four separate timestamps: presence, gesture, settlement and closure.
- **`state`**: `financial` (§7), `settlement` (`SETTLED`\|`PENDING`\|`null`, kept for compatibility), `pendingReason`.
- **`current`** (the head revision, or the live `collect` block when never collected):
  - `receiptId`, `receiptCode`, `seq`.
  - `custody{expectedCashCents|null, cashSalesCents, changeFundCents|null, changeFundReturnedCents|null, count{kind, countedCashCents|null, differenceCents|null, reason|null (staff), hasReason, fromSeq}}`.
  - `electronic[{deliveryId, stopCode, method, cents, source:'COURIER_DECLARED'|'OPERATOR_RESOLVED'|'ORDER_INTENT'|'ORDER_METHOD', settled, paymentIds}]`.
  - `prepaid[{stopCode, cents, proof:'BILL_ZERO_BALANCE'|'PARTNER_APP'|'PAYMENT_STATUS'}]`.
  - `notReceived[]`, `unknown[]` (pre-collect only), `stops[]`.
  - `ledgerRefs{paymentIds, cashRegisterIds, commandId}` (staff only).
- **`revisions[]`**: `{receiptId, receiptCode, seq, kind, at, actor, supersedes, settlement, pendingReason, custody, stopsChanged[], partial}`, oldest first, never merged together.
- **`remuneration`**: `{state:'ESTIMATED'|'CALCULATED'|'PARTIAL'|'UNAVAILABLE'|'NOT_APPLICABLE', cents|null, perStop[{stopCode, cents|null, reasonCode}], paid:'NOT_TRACKED'}`. It is a separate top-level block. Nothing ever combines it with `custody`.
- **Actor**: `{kind:'USER'|'COURIER'|'SYSTEM', id, name|null}`. In the courier scope it is reduced to `{kind}`.
- **v1 compatibility fields** (`receiptId`, `runId`, `collectedAt`, `collectedBy`, `closedAt`, `settlementPendingReason`, `summary`) stay for one release, so a cached old web bundle keeps working.

---

## 3. API

| Route | Guards / permissions | Notes |
|---|---|---|
| `GET /delivery/runs/:runId/receipt` | class guards (`delivery.controller.ts:63-65`), `delivery.view` | Returns v2 plus the v1 fields. 404 for a legacy key or a persisted run that was never collected and is not closed (same as today). 200 for collected, pending, closed, stop-closure and legacy-JSON runs. |
| `GET /delivery/runs` | `delivery.view` | History (below). |
| `GET /delivery/finance/runs` and `GET /delivery/finance/runs/:runId/receipt` | `cash_register.view` (P3) | Same service and scope; adds a `cashRegisterId` filter. Lives in `DeliveryController`, because a cash-registers controller importing the delivery module would create a cycle: Delivery imports Bills, which imports CashRegisters (`delivery.module.ts` imports). |
| `POST /delivery/runs/:runId/receipt/corrections` | `delivery.deliver` + `cash_register.adjust` (P5). `Idempotency-Key` required (400), `If-Match: "<run.version>"` (428/400 via `deliveryVersion`, `:643-665`) | See §6. Inherits the HTTP receipt from `@RequireTransactionalMutations('delivery')`, like collect. |
| `POST /delivery/runs/:runId/collect` | unchanged | Two changes: the D-A fix (below) and the revision insert. |
| `GET /public/v1/run/:token/runs` and `GET /public/v1/run/:token/runs/:runId/receipt` | `CourierLinkGuard`, 404 filter (`courier-link-public.controller.ts:195-215`), `@Throttle` 20/min | COURIER scope. `runId` must belong to `run.courierId`, otherwise the uniform 404. Relies on increment 3's `linkId` rename, so `runId` means `DeliveryRun.id`. |

**History DTO `RunHistoryQueryDto`:**
- `state?: 'ALL'|'PENDING'|'CLOSED'`. Default `ALL` means collected or closed. `PENDING` means `collectedAt` set and `closedAt` null, across all days.
- `courierId?: uuid`.
- `from?`, `to?` as `YYYY-MM-DD`, interpreted in the branch timezone with the existing `courierRangeBoundary` (`delivery.service.ts:2089-2097`).
- `q?`: up to 40 characters, `^[#A-Za-z0-9 -]+$`. Matches a stop code (the new index, joined through `runId`), or a 6-character run or receipt code with `endsWith`, bounded by the date window.
- `cursor?`, `limit?` 1…100 (default 30).
- Implementation:
  - `OpaqueCursorCodec.prepare` with scope `{tenantId, branchId, resource:'delivery-runs', filters}`, so a cursor cannot be replayed under other filters.
  - Keyset on `(dispatchedAt, id) < after`, with `dispatchedAt <= asOf`, `take: limit+1`.
  - Select: run columns, `_count.stops`, `courier.name`, and the latest revision header (`receiptRevisions: {orderBy:{seq:'desc'}, take:1}`, one batched query).
  - A `count` of PENDING for the badge.
  - A **fixed number of statements** (target ≤ 5) no matter how many rows exist.
- Items carry no stops and no PII: `{runId, code, courier{id,name}, dispatchedAt, returnedAt, collectedAt, closedAt, stopCount, financialState, pendingReason, expectedCashCents, countedCashCents, differenceCents, revisionCount, latestReceiptId, legacy}`.

**D-A fix (collect):**
1. Keep the `summaryVersion` check before resolutions (`:586-596`).
2. Move the `expectedCashCents` comparison to **after** `planned = buildCollectSummary(…, {resolutions})` (`:615`), comparing against `planned.collect.expectedCashCents`.
3. Compatibility (P10): accept `null` only when `current.collect.expectedCashCents === null`, and log `collect.legacy_null_expected`.

**Other API changes:**
- **Journal and inventories:** add `correctDeliveryRunReceipt: 'delivery.run.receipt.correct'` to `MONEY_COMMAND_SCOPES` with a permanent expiry, like collect (`delivery-run.service.ts:76-78`). Register the new routes in `auth/route-authority-inventory.spec.ts` (next to `:315-316`, `:703`), `domain-events/http-idempotency-route-inventory.spec.ts` (+1 `required`, the correction) and `auth/route-authentication-contract.spec.ts` (public portal routes, next to `:187-191`).
- **Events after commit:**
  - Existing `delivery.run.updated {runId, version}` (`delivery.service.ts:6632-6647`) after collect, correction and closure revisions.
  - **New** `cash_register.delivery_run.updated {runId, receiptId, seq}` through `realtime.emitToBranch`. It goes to the `cash_register.view` room, carries ids only, and is deferred when an ambient transaction is active.
  - No outbox: the receipt is a read model over rows that were committed together.

---

## 4. Web (admin): where the receipt opens, without raising `/app/delivery`

### 4.1 New lazy module `components/delivery/run-receipt/`

- `run-receipt-api.ts`: `fetchRunReceipt(source)`, `fetchRunHistory(source, query)`, `correctRunCount(…)`. They are **not** added to the `api` object (api.ts is in the entry; `api.ts:8107`). Instead export `apiFetch` once (`api.ts:217`, a few bytes) and keep the functions in the lazy module. Fix the `DeliveryRunReceipt` and `unknown[]` types (type-only, 0 bytes).
- `run-receipt-model.ts`: pure mapping from projection to rows, labels and timeline. **No arithmetic.** Node-testable.
- `RunReceiptView.tsx` sections, in order:
  1. Header: run and receipt codes, state chip, "Revisão N de M", courier, operator name.
  2. Times: four separate labelled entries.
  3. **Espécie**: expected = sales + fund; counted, with its kind ("confirmado como esperado", "contado", "mantido da contagem R1", "corrigido"); difference and reason; fund returned. The fund is labelled "custódia, fora do caixa".
  4. Eletrônicos, per stop and method, with declared/resolved source.
  5. Pré-pagos, with proof.
  6. Não recebidos / pendências.
  7. Paradas.
  8. Lançamentos: payment references and register.
  9. Revisões timeline, oldest first, with R1 always shown as it was.
  10. Remuneração, a separate block labelled "calculada · não descontada do dinheiro da loja", never "paga".
  11. "Corrigir contagem" inline form (gated, §6).
  
  It refreshes itself when `useRealtime().events` carries `delivery.run.updated` or `cash_register.delivery_run.updated` for its `runId`. The query key is `["cash-registers","delivery-run-receipt",runId]` (cash route) or `["delivery-run-receipt",runId]` (dock), with finite staleness. This replaces the infinite cache at `RunInspector.tsx:271`.
- `RunHistoryList.tsx`: `useInfiniteQuery`, state chips (Pendentes / Encerradas / Todas), courier select, debounced search, a date preset (Hoje / 7 dias). It loads the next page on demand and nothing when mounted hidden.
- New locale part `runReceipt` (pt-BR/en-US) holding its **own** state, reason and method labels, because the cash route does not load the `delivery` part. Add it to `LOCALE_PARTS` and `partLoaders` (`i18n/index.ts:84-136`). Load with `withLocalePart("runReceipt", () => import(...))`. This is not an `OperationalDashboard` part, so `SECTION_LOCALE_PART` is unaffected (`check-web-bundle-budget.mjs:289-324`).

### 4.2 Dock (route budget: net ≤ 0, measured)

- **Inspector** (lazy): replace `ReceiptBlock` (`RunInspector.tsx:258-330`) with the lazy `RunReceiptView`. With `dock === null` (closed run), the header is filled from the projection. Add a **history mode** that renders `RunHistoryList`; picking an item switches to receipt mode.
- **RoutesDeliveries**:
  - Inspector state becomes `{mode:'run'|'receipt', runId, receiptId}` \| `{mode:'history'}` (`:435-438`, `:1920-1947`, `:2003`, `:2319-2333`).
  - One "Histórico de corridas" button in the "Entregues" band head (`:4610-4616`) and in the "Recolher" band head.
  - **Remove** `recentReceipts` (`:465-473`, `:1267-1276`, `:1374-1395`, `:4108-4114`, `:4125`, `:4180`, `:4555-4586`). History supersedes it (newest first, highlight on `collectedAt` in the last few minutes).
- **RunCard** (lazy): `receiptId = collectState.receiptId ?? dock.collectionReceiptId` (`:401-405`). When `dock.settlementPendingReason` is set, the CTA reads "Acertar agora" even without session state (`:427-442`).
- **Move** `delivery.run.receipt.{title,short,collectedBy,collectedAt,loading,error,recentTitle}` from `pt-BR/en-US.delivery.ts:619-628` to `runReceipt`. Keep `view`.
- **Byte ledger**, measured with `check-web-bundle-budget.mjs` before and after on the same build:
  - Removed: the recent-receipts code and the moved keys.
  - Added: the button, the union state, `export apiFetch`, one key.
  - **Pass condition: delivery ≤ 399.27 KiB (the baseline), not merely ≤ 400.** If it fails, move the history button's label into the lazy part (render icon + `aria-label` from a delivery key).

### 4.3 Cash route (`CashCenter.tsx`, 47 KiB of room)

- **"O que precisa de você"** (`:902-1012`): `DeliveryRunsPendingPanel`.
  - Query `["cash-registers","delivery-runs","pending"]`, reading `GET /delivery/finance/runs?state=PENDING&limit=20`.
  - Wrapped in the `CashPanelBoundary` pattern; hidden when zero; shown only when `DELIVERY_ENABLED`.
  - Each row: courier, code, reason, pending amounts, "Ver recibo" (opens a drawer with `RunReceiptView source="finance"`).
  - When the user has `delivery.view` + `delivery.deliver` + `delivery.return`: a plain "Acertar na Central de Entregas (aba Recolher)" link (P12).
- **Current and History tabs:** in the register detail, a "Recolhimentos neste caixa" section (`cashRegisterId` filter) with the same list and drawer.
- **Realtime:** `cash_register.delivery_run.updated` refreshes these through the existing `"cash-registers"` prefix. No router bytes.

---

## 5. Portal (same projection, limited)

- `CourierPortalView.run` gains **`custody`** (`courier-link.service.ts:228-231`), filled by `DeliveryRunReceiptService.courierCustody`.
  - Present when the active run is RETURNING or AT_STORE, or was collected in the last 12 h. During the route phase it is null, so there is no cost at peak and the next stop stays the focus.
  - Shape: `{runId, runCode, state:'RETURNING'|'AWAITING_COLLECT'|'COLLECTED'|'COLLECTED_PENDING'|'CLOSED', expectedCashCents|null, cashSalesCents, changeFundCents|null, electronic[{stopCode, method, cents, declared}], prepaidStops, unknownStops, notReceivedStops, summaryVersion, collected?{at, receiptCode, countedCashCents, differenceCents, hasReason, pendingReason}}`.
  - Legacy runs without `runId`: `null`, with the phrase "resumo na loja".
- New endpoints (§3): `runs` (cursor, 30 days, P8) and `runs/:id/receipt` (the courier view: custody and remuneration in **separate** sections).
- Client (`apps/menu/src/courier`):
  - `api.ts`: optional parsing (`null` when absent), following `fetchJourney` (`api.ts:1100`).
  - `render.ts`: the return card (`:778-786`) renders the custody block **verbatim from the server**. "Esperado pela loja" is kept apart from "Contado pela loja". A null expected value becomes the phrase "A loja confere N parada(s) na volta", never a number.
  - The Today tab gains a "Corridas" list (on demand, keyed regions from increment 3 so nothing remounts) with the receipt detail.
  - `returnSummary` (`model.ts:608-623`) remains the count line.
  - `strings.ts`: copy that separates delivery, presence and money (V3-UX08).
- Earnings (P6, sub-step 6.7):
  - The portal cohort moves from `settledAt: {not:null}` (`courier-link.service.ts:661-680`) to the physical fact (`status:'DELIVERED'`, `deliveredAt` in the window).
  - Per-row state: `ESTIMATED` until the run's `returnedAt`, then `CALCULATED`.
  - `reported` stays "relatado e não acertado" (`:833-838`).
  - The earnings block never gets a "pago" label.

---

## 6. Correction flow (FIN03)

1. The operator opens a receipt and taps "Corrigir contagem" (shown with `delivery.deliver` + `cash_register.adjust` and at least one revision holding a count).
2. The inline form shows the current expected and counted amounts, a new counted amount (money input) and a reason (≥ 3 characters). The client does not compute the difference.
3. `POST …/receipt/corrections` with body `{countedCashCents, reason, baseReceiptId}`, `If-Match: "<run.version>"`, and a per-gesture key (the `createRunCollectAttempts` pattern, `run-collect.ts:271`).
4. Server, inside the domain journal:
   - `lockDeliveryRunForUpdate`: a new helper in `database/transaction-locks`. It locks **only** the run. The existing hierarchy puts the run after bills, deliveries, register and ingredients, so no cycle is possible.
   - Re-read. Checks: `version` matches the If-Match, else 409 `DELIVERY_RUN_VERSION_CONFLICT` with the current projection. `baseReceiptId` equals the head revision, else 409 `DELIVERY_RUN_RECEIPT_REVISION_CONFLICT`. A count exists, else 409 `DELIVERY_RUN_NOT_COLLECTED`. The new count differs from the current one, else 409 `…_NO_CHANGE`.
   - Append a `COUNT_CORRECTION` revision: composition copied from the head, `countKind:'CORRECTED'`, difference computed against the **head's expected value**, reason, actor.
   - Update the run: `receiptSeq+1`, `version+1`. That bump makes a stale "Acertar agora" fail cleanly. `collectedCashCents` keeps the gesture's value.
   - Audit `delivery.run.receipt_corrected` with before and after amounts. **Nothing** touches payments, bills, stops, `settledAt` or `closedAt`.
   - `recoverResult` reads the revision by `commandId`.
5. After commit: `delivery.run.updated` and `cash_register.delivery_run.updated`.
6. UI: the timeline shows R1 unchanged, R2 and the new R3 badge. An uncertain response triggers a re-read and a "Conferir envio" that resends the same key.
7. A correction on a PENDING run is allowed. A later "Acertar agora" carries over the corrected count, because the settlement collect carries the head's count (the `readPreviousSummary` semantics at `:634-645`, now read from the head revision).

---

## 7. Edge cases, stated explicitly

**`financialState`** (pure function of the run row and its revisions):

| State | Condition | Legacy `settlement` value | Screens |
|---|---|---|---|
| `NOT_COLLECTED` | `collectedAt` null, `closedAt` null | null | Dock card only; the receipt endpoint returns 404 |
| `PENDING_REGISTER_CLOSED` (**FIN05**) | collected, not closed, reason `CASH_REGISTER_CLOSED` | PENDING | Card "Acertar agora" + receipt; cash pending panel; portal "Recolhido · acerto pendente na loja" |
| `PENDING_NOT_RECEIVED` | reason `STOP_NOT_RECEIVED` | PENDING | Same, listing the stops |
| `PENDING_OTHER` | any other reason (codes coming in increment 4) | PENDING | Generic label plus the code |
| `SETTLED` | closed, at least one payment or earlier settlement | SETTLED | History, cash register section |
| `SETTLED_NOTHING_TO_RECEIVE` (**FIN04**) | closed, every stop prepaid, partner-paid or cancelled, zero payments | SETTLED | "Nada a receber na porta" |
| `CLOSED_BY_STOP_SETTLEMENT` | closed, never collected | SETTLED | "Fechada por baixas individuais · sem contagem da corrida" |

**`countKind`:**

| Kind | When |
|---|---|
| `CONFIRMED_EXPECTED` | Collect with no `receivedCashCents` and expected > 0 (the one-tap gesture) |
| `COUNTED` | Body value given |
| `NOT_APPLICABLE` | Expected = 0 and no body value (FIN04 without a fund) |
| `CARRIED` | Settlement or stop settlement without a new count |
| `CORRECTED` | Correction |
| `NONE` | Stop closure |

**FIN04:**
- All prepaid, register closed: no register lock is taken (`delivery-run.service.ts:665-677`), prepaid stops settle with `cashRegister:null` (`delivery.service.ts:4204-4218` is skipped because `prepaid`), zero `ExternalPaymentRecord`.
- No fund: `NOT_APPLICABLE`, CTA "Recolher · sem dinheiro em espécie" (`run-collect.ts:144-146`). The receipt never prints "Contado R$ 0,00".
- Fund R$30: expected 3000 is custody only (`CONFIRMED_EXPECTED`, `changeFundReturnedCents` 3000, `cashSalesCents` 0).
- Partner-paid iFood: the same through `settlePartnerPaidWithin`.

**FIN05:**
- The return is recorded (`returnedAt`, `returnSource:COLLECT`).
- Zero payments; bills OPEN; stops `settledAt` null; `closedAt` null.
- R1 is `PENDING`. The run stays in the snapshot `runs[]` (`delivery.service.ts:1365-1367`) and in `state=PENDING`.
- The courier is freed (P9).
- No surface may print SETTLED, "Encerrada" or "Pago". Enforced by a scan over the projection, the collect response, audit `settlement` and the portal state.

**FIN07:**
- `custody` and `remuneration` are sibling blocks with no combined field. Shortage and earnings are shown side by side, never netted.
- `paid:'NOT_TRACKED'` always.
- `UNSET` pay model gives `UNAVAILABLE` plus reason, and custody is unaffected.
- A run with a pending settlement still shows `CALCULATED` earnings after the return (P6).

---

## 8. Propagation (roadmap §8) for this increment's facts

| Fact | Producer (transaction) | Event after commit | Consumers, projection | Test |
|---|---|---|---|---|
| Collect (R1) | `executeCollect`: payments, stops, run CAS, revision | `delivery.updated`, `delivery.run.updated`, `cash_register.delivery_run.updated`, bill/payment events | Dock card, inspector receipt, history, cash pending/register lists, portal custody (increment 3 revision) | FIN01/02/05, U22 |
| Pending settled (R2) | Collect again, or unit settle through `refreshRunClosureWithin` | same | same; the portal goes to CLOSED | FIN03a, FIN05 |
| Count correction | Correction command, run and revision only | `delivery.run.updated`, `cash_register.…` | Receipt timeline, history difference, portal `collected` | FIN03b |
| Closure through unit path | Settle, partner settle or return, then `STOP_*` revision | `delivery.run.updated` (existing `runUpdate`, `delivery.service.ts:4420-4427`) | History, cash register list | FIN02 legacy path |

---

## 9. Test plan by requirement

"INT" means real-Postgres integration, registered in `test/jest-integration.json`, following the harness in `delivery-run-collect.integration.spec.ts:50-60`. "E2E" means `test/delivery-run-receipt.e2e-spec.ts` in the `onda3-http.e2e-spec.ts` style: real `AppModule`, `JwtAuthGuard`, `PermissionGuard`, `ReleaseCapabilityGuard`, the HTTP kernel and roles with real permission sets. "WEB" means `node --test` with jsdom and the mounted real component (`delivery-run-dock.behavior.test.mjs:1-60` pattern). "MENU" means the portal's node tests. "GATE" means the capture scripts and the browser gate.

| ID | Tests |
|---|---|
| **V3-FIN01** | **INT** `delivery-run-receipt.integration.spec.ts`: the courier's "Entreguei" through the increment 2 core, then a snapshot of StockMovement/OrderItem/ticket/Order versions, `delivery.physical_effects.*` and EventStore rows; then collect. Exactly N payment records (first `idempotencyKeyId` = journal id), bills CLOSED, **1** revision COLLECT (id = journal id), **0** new stock movements or order writes; same key gives the same receipt and no rows; another key gives 409 ALREADY_COLLECTED with `receiptId`. **E2E**: resolution with projected `expectedCashCents` gives 200. This is **red before the D-A fix**, and the body is copied from what `buildCollectBody` produces. Missing key 400, missing If-Match 428, role with only `delivery.deliver` 403. |
| **V3-FIN02** | **INT**: after close, the run is absent from `mapSnapshot(…, true).runs`; `receipt()` and the finance receipt are **deep-equal**; history page 1 has the same numbers; a JSON-only legacy run is read through the adapter (`legacy:true`, `partial` revisions). **E2E**: `delivery.view` role gets 200 on the delivery routes and 403 on finance; `cash_register.view` role the reverse; other tenant or branch gets 404; legacy key 404. **WEB**: fresh mount (run not in snapshot), open history, pick the run: the receipt shows counted, expected, difference, operator **name** (red today, it renders a UUID). The cash panel and the dock render **identical normalized text** for the same payload. **GATE**: new captures `historico-corridas` and `recibo-revisado` in `capture-delivery-evidence.mjs`, and `caixa-corridas-pendentes`; both themes. |
| **V3-FIN03** | **INT**: (a) register closed, count 9000 against 10000 with a reason gives R1 PENDING; open the register, collect with no count, gives R2 SETTLEMENT `CARRIED` 9000 with the same reason; R1 **row checksum unchanged**. (b) A correction gives R3; payments, bills and stops checksums unchanged. (c) Raw `UPDATE`/`DELETE` on revisions fails with SQLSTATE 55000. (d) Two pools, correction racing "Acertar agora" (gate/proxy from `delivery-run-stock-lock.integration.spec.ts:540-610`): one wins, the other gets 409, seqs have no gaps, no 40P01. (e) **B03 recovery**: journal K1 forced to "no response" after R2 exists; retrying K1 returns **R1** (fails with today's `recoverCollect`). **E2E**: correction without `cash_register.adjust` 403; stale If-Match 409 with current; missing key 400. **WEB**: timeline keeps R1 text; the form sends one POST with If-Match and a key; a double submit makes one call; uncertain leads to a re-read and "Conferir" with the same key. |
| **V3-FIN04** | **INT**: every stop prepaid (bill paid earlier through a payment record), no register open: 200, `SETTLED_NOTHING_TO_RECEIVE`, 0 new payments, `countKind NOT_APPLICABLE`. Fund 3000 variant: `CONFIRMED_EXPECTED`, fund returned 3000, sales 0. iFood partner-paid with no bill: 0 payments. All stops cancelled: closed with nothing to receive. **WEB**: the receipt never prints "Contado R$ 0,00". **MENU**: custody reads "Nada em espécie" or "Devolver fundo R$ 30,00". |
| **V3-FIN05** | **INT**: register closed with a CASH stop gives every assertion in §7; the run appears in snapshot `runs[]` and in the finance `state=PENDING` list; `courierSummary().awaitingSettlement` counts its stops; the no-"SETTLED" scan passes; then open, collect, SETTLED and R2. **E2E**: finance pending list as a cash role. **WEB**: after a reload the RunCard shows "Acertar agora" and "Ver recibo" from server fields (red today, `RunCard.tsx:401-405`); the cash pending panel lists the run. **MENU**: state `COLLECTED_PENDING` text, never "encerrada". |
| **V3-FIN06** | **Unit (pure)**: `toCourierView(staff)` keeps every shared number identical and omits forbidden fields (operator id/name, reason text, payment/bill/register ids, customer data). **INT**: one fixture; snapshot `runs[i].collect.expectedCashCents` = portal `readRun().run.custody.expectedCashCents` = `GET runs/:id`; `summaryVersion` equal. After collect, staff counted/difference = portal `collected`. **Contract**: source scan fails on custody arithmetic in `apps/menu/src/courier/*.ts`, and on web arithmetic outside the allow-list (`projectedExpectedCashCents`). **E2E**: portal receipt for another courier's run gives 404; revoked token 404. |
| **V3-FIN07** | **Unit**: shortage −1000 with earnings 1200: no field equals 200, `paid:'NOT_TRACKED'`, `UNSET` gives `UNAVAILABLE`. **Contract**: the custody builder does not import `courier-pay`; no expression mixes `differenceCents` with pay. **INT**: a pending-settlement run still gets `CALCULATED` earnings after the return; receipt earnings = `courierSummary` pay for the same stops (same function). **MENU**: `data-section="custody"` and `"earnings"` are separate; string scan finds no "pago" or "transferido" on earnings. |
| **V2-U22** | **INT**: after collect with the register open, `cash-registers/:id/summary` cash expected rose by exactly `cashSalesCents`; the finance list filtered by `cashRegisterId` contains the run; receipt `ledgerRefs.paymentIds` equals that register's records for these bills. **WEB**: every pending-reason and state code has a label in both `delivery` and `runReceipt`. |
| **V2-B06 / B11 / M06** | = FIN04 / FIN05. M06: **WEB**, success toast plus "Ver recibo", focus stays on the card, receipt code shown. |
| **V2-P30** | **INT**: statement count (driver `pg.Client#query`, as in `delivery-snapshot-load.integration.spec.ts`) for `list()` with 10 and 10,000 runs is **equal**; wall time recorded; map-snapshot statement count unchanged with 10k closed runs. **WEB**: no call to the history endpoint at dock mount or on snapshot polling; at most `limit` rows rendered; the next page loads only on request. |

**Also:**
- Regression runs of the existing suites: `delivery-run.service.spec.ts`, `delivery-run-collect.integration.spec.ts`, `run-collect.test.mjs`, `delivery-run-dock.behavior.test.mjs`.
- Bundle gate (`check-web-bundle-budget.mjs`) with the "≤ baseline" rule.
- `check-tenant-query-scoping.mjs`, i18n/token/design/a11y contracts.
- `scripts/check-delivery-v3-criteria.mjs --write-trace` after updating `criterios.json` rows (FIN01–07, U22, B03, B06, B11, M06, P30) with `paths`, `consumers`, `tests`, `decision` and evidence (command, SHA, result).

---

## 10. Sub-steps (each one ships green)

- **6.0 Fixes before any feature work.**
  - D-A: E2E red test, then the fix and P10 logging.
  - RunCard falls back to server fields (red WEB test, then fix).
  - Web receipt type aligned to v1.
  - Stop rendering the operator UUID: show time only until 6.2 brings names.
  - Deps: increment 2 must be in for the FIN01 "does not redo order/stock" assertion; everything else stands alone.
- **6.1 Schema and write path.** Migration (table, trigger, CHECKs, indexes, `receiptSeq`); revision insert in collect; `paymentIds` on `SettlementOutcome`; closure revisions; recovery by revision id; fingerprint entry; v1 JSON mirror kept. INT FIN03a/c/e, B03. No UI change.
- **6.2 Projection and read endpoints.**
  - Pure projector, legacy adapter, state machine, remuneration block, courier reducer.
  - `DeliveryRunReceiptService`; receipt v2 with v1 fields; `GET /delivery/runs`; finance routes.
  - Inventories; P30 statement test.
  - INT/E2E FIN02, FIN04, FIN05, FIN06 (staff side), FIN07 (pure).
- **6.3 Dock and inspector.** Lazy `run-receipt/*` and the `runReceipt` locale part; inspector history mode; recent-receipts removal; key move. Bundle measured before and after (≤ 399.27 KiB). WEB tests; GATE captures.
- **6.4 Cash route.** Pending panel, per-register section, drawer, realtime prefix. WEB and E2E; capture.
- **6.5 Corrections (P5).** DTO, route, journal scope, run lock helper, audit, events, UI form. INT concurrency, E2E, WEB.
- **6.6 Portal summary and history.** Depends on increment 3 (`run.id`, `linkId`, RR read, revision trigger on the revision table). Custody block, public routes, client parse/render/strings. MENU and E2E; `capture-courier-portal.mjs` states: return with custody, collected with pending, runs list.
- **6.7 Earnings decoupling (P6).** Portal cohort and states; FIN07 INT and MENU; update `quanto-pagar-no-periodo.spec.ts` and the portal pay tests with a written justification.
- **6.8 Evidence and records.** `criterios.json` and regenerated `rastreabilidade.md`; `execucao.md`, `performance.md` (bundle numbers before and after), `retomada.md`; gate runs; §3 of the V2 architecture doc updated to point at revisions.
- **6.9 (optional, P7) Printing.** Documents route in the delivery module plus the ESC/POS variant, `document.print_cash`, built from the same projection; `PrintButton` inside `RunReceiptView`.

---

## 11. Risks and rollback

- **Route budget.** This is the main UI risk. Mitigations: the byte ledger in §4.2, lazy-only code, the new locale part, no additions to `api`/router/section-access. If the net stays positive, the button label moves into the lazy part.
- **Append-only table vs tooling.** The ledger-book precedent works with the per-suite disposable DBs. Tenant deletion is already refused for financial tables (`tenant-lifecycle.service.ts:231-259`); this table is financial evidence and should be added to that list. `countReason` is free text and may contain names: classify it for anonymization the same way as the existing `delivery.run.difference` audit note.
- **Cross-increment coupling.**
  - Increment 3's revision trigger must include `DeliveryRunReceiptRevision` inserts. Without it the portal refreshes on its next read.
  - Increment 4's declaration identity and new pending reasons slot into `body.declaration` and `PENDING_OTHER` without a schema change.
- **Rollback.**
  - Code rollback is safe: the v1 JSON mirror and `collectionReceiptId` are still written, so old readers keep working.
  - Schema rollback (the revision table, `receiptSeq`, the new index) loses only the revision history. No payment, bill or stop data lives only there.
  - Contraction (dropping the JSON mirror and the v1 response fields) happens in a later increment, after the web and portal have migrated.

### Critical files for implementation
- `/home/user/MaWall/restaurant-os/services/api/src/delivery/delivery-run.service.ts`
- `/home/user/MaWall/restaurant-os/services/api/src/delivery/delivery-run-collect.ts`, plus the new `/home/user/MaWall/restaurant-os/services/api/src/delivery/delivery-run-receipt.ts`
- `/home/user/MaWall/restaurant-os/services/api/src/delivery/delivery-run-return.ts`, together with `delivery.service.ts` (`settleDeliveryWithin`, `SettlementOutcome`) and `delivery.controller.ts`
- `/home/user/MaWall/restaurant-os/apps/web/src/components/delivery/RunInspector.tsx`, together with `RoutesDeliveries.tsx`, `RunCard.tsx` and `apps/web/src/components/cash/CashCenter.tsx`
- `/home/user/MaWall/restaurant-os/services/api/src/delivery/courier-link.service.ts`, together with `apps/menu/src/courier/render.ts` and `api.ts`