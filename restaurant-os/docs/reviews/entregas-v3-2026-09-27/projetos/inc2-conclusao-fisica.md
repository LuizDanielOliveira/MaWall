<!-- Projeto produzido por leitura do codigo (sem alteracoes) no HEAD indicado no texto. Os numeros de linha citados valem para aquele HEAD. Escrito em ingles pelo agente projetista; as decisoes adotadas estao em ../execucao.md. -->

The design below is based on reading the code at HEAD `0ce2530`. No files were changed.

# Increment 2: canonical physical completion

## 0. Decisions

1. **One core for the physical fact and its effects.** It concludes tickets, items and the order, and consumes `ON_ITEM_DELIVERED` stock. It runs inside the transaction that accepts the fact. The courier's "Entreguei" is the normal trigger. Unit settle and collect call it as an idempotent consumer; after that they only handle money.
2. **Who concludes is decided by the existing pass matrix**, `passReleaseVerdict` (`src/kitchen/pass-release-policy.ts`). The core concludes only when the verdict is `ROUTE_OWNS_CONCLUSION`. The pass refuses that same case, so the two stay complementary.
3. **The actor is a narrow `DomainActor`** (`courier:<courierId>`, a user id, or `system:<job>`). It is not a JWT. `StockService` only reads `sub`, `tenantId` and `branchId`, and every `createdBy` or `userId` it touches is a plain `String?` with no foreign key: `StockMovement` (`schema.prisma:4270`), `AuditLog` (4846), `EventStoreEntry` (5007).
4. **No migration.**
   - "Pending" is derived from existing columns written in the same commit as the fact.
   - The reason is stored in an append-only domain event plus an `OperationalAlert`. That table already has a partial unique index for active alerts (migration `20260714004100`).

## 1. The primitive

**Where it lives:** `src/delivery/physical-completion.ts`, class `DeliveryPhysicalCompletion`.
- It is built inside the `DeliveryService` constructor and exposed as `delivery.physical`, the same way `CourierLinkService` builds `CourierJourneyService` (`courier-link.service.ts:326-336`).
- Its dependencies are the ones `DeliveryService` already has: `prisma`, `stock`, `domainEvents`, `realtime`. It also needs a new `@Optional() alerts?: OperationalAlertsService` as the last constructor parameter. `DeliveryModule` imports `OperationalAlertsModule`; I checked the imports and this creates no cycle.
- `grafo-de-injecao.spec.ts` should require `alerts` and `stock` in production.

Supporting files:
- `src/auth/domain-actor.ts`:
  - `DomainActor = {kind:'USER'|'COURIER'|'SYSTEM'; sub; tenantId; branchId}`
  - `courierDomainActor(run)`, `userDomainActor(jwt)` (throws `ACTIVE_BRANCH_REQUIRED`), `systemDomainActor(t, b, name)`
- `src/delivery/physical-completion-selector.ts`: a pure query with no DI. It holds the pending predicate shared by the alert detector, the repair CLI and the recovery endpoint.
- `StockService`: add `type StockActor = Pick<JwtPayload,'sub'|'tenantId'|'branchId'>` and use it in:
  - `consumeOrderItems` (383), `lockPendingIngredientsWithin` (688), `freezeConsumptionSnapshot` (791), `consumeOrderItemsAtTiming` (899), `auditConsumption` (998), `syncLowStockAlert` (1074), `getBranchId` (1265)
  - This is type-only; every existing `JwtPayload` caller still compiles. The courier actor cannot reach `bills.closeBillWithin`, which still demands a full `JwtPayload`, so the compiler blocks that path.
- `StockService`: extract phase 1 of `consumeOrderItems` (425-498) into `resolvePendingConsumptionWithin`, and add:

```ts
planOrderItemsAtTimingWithin(tx, actor, itemIds, event): Promise<{
  dueItemIds: string[]; enforceFloor: boolean;
  shortages: {ingredientId; ingredientName; required: string; available: string|null}[] }>
// aggregates per ingredient, reads currentStock of rows ALREADY locked by the pre-lock
```

**Signatures:**

```ts
applyEffectsWithin(tx, p: { tenantId; branchId; deliveryId; actor: DomainActor;
  source: 'COURIER_LINK'|'OPERATOR_SETTLE'|'RUN_COLLECT'|'OPERATOR_RECOVERY'|'LEGACY_REPAIR';
  ingredientsPreLocked?: boolean }): Promise<PhysicalEffectsOutcome>
announce(outcome): void   // self-defers via prisma.deferAfterCommit
```

**`applyEffectsWithin`.** Precondition: the caller already holds the Bill lock (if the order has one), then the `DeliveryOrder` lock.

```
d = read delivery {status, deliveredAt, runId, order{id, origin, channel, status}} (under lock)
if d.status != DELIVERED || !d.deliveredAt -> throw internal PHYSICAL_FACT_REQUIRED   // never "fix" status here
if !d.order -> return factOnly('NO_ORDER')
authority = passReleaseVerdict({origin, channel, delivery:{status:d.status}})
if authority != 'ROUTE_OWNS_CONCLUSION' || order.status == CANCELLED -> return factOnly(authority)
   // IFOOD: CON + mayApplyStockEffects keep authority; INTERNAL (counter/phone): the pass concludes
if !ingredientsPreLocked: stock.lockPendingIngredientsWithin(tx, actor, [orderId])   // superset, global order
concluded = concludeRouteOrderWithin(tx, actor, scope, orderId, d.deliveredAt)
   // MOVED verbatim from delivery.service.ts:6409-6494; deliveredAt = physical time, not now;
   // first findMany READY tickets with kitchenStation.type (for KDS scope), then updateMany CAS READY
candidates = orderItem where {orderId, tenant, branch, status: DELIVERED, stockConsumedAt: null}
plan = stock.planOrderItemsAtTimingWithin(tx, actor, candidates, 'ON_ITEM_DELIVERED')
if plan.shortages empty: stockChanges = stock.consumeOrderItemsAtTiming(tx, actor, plan.dueItemIds, 'ON_ITEM_DELIVERED')
else pending = {reason: 'STOCK_FLOOR'|'INGREDIENT_UNAVAILABLE', shortages}
if changed || pending:
  domainEvents.appendWithin(tx, {aggregateType:'DeliveryOrder', aggregateId, eventType:
     pending ? 'delivery.physical_effects.pending' : 'delivery.physical_effects.applied',
     payload:{deliveryId, orderId, runId, physicalDeliveredAt, source, concludedItemIds, consumedItemIds, pending},
     createdBy: actor.sub})
pending ? alerts.createOrUpdate({type:'DELIVERY_PHYSICAL_EFFECT_PENDING', entity:'DeliveryOrder', ...}, tx, false)
        : alerts.resolveByReference(t, b, [TYPE], 'DeliveryOrder', id, tx, false)
return {authority, concluded, stockChanges, pending}
```

- `consumeDeliveredItemsWithin` (6359) is deleted.
- One small tightening: only items that are DELIVERED get consumed. Today every non-cancelled item does (6367-6376). Since dispatch requires READY, this is the same set in practice. `delivery-pass-stock.spec.ts` has to be updated.

**Behavior per origin:**

| Origin | What the core does |
|---|---|
| `PUBLIC_LINK` + `DELIVERY` | Full effects |
| `IFOOD` | Fact only (arrival/delivered stamps feed the partner sweeper). No Order, Bill or stock writes |
| `INTERNAL` | Fact only; the pass still concludes, as `pass-release-policy` says |
| No order | Fact only |

## 2. Call sites

**Every writer of `DeliveryOrder.status='DELIVERED'`.** I checked the other `'DELIVERED'` matches in `src`; all are reads.

1. `courier-link.service.ts:1288-1329`: courier CAS `DISPATCHED→DELIVERED`. The tie branch at 1347-1363 only writes the timestamp and does not change status.
2. `delivery.service.ts:4104-4145`: `settleDeliveryWithin` claim. It is reached from the unit settle (`settleDelivery` 3953-3989, `POST /delivery/:id/deliver`, controller 569) and from collect (`delivery-run.service.ts:767`).
3. `delivery.service.ts:4499-4514`: `settlePartnerPaidWithin` (iFood paid in the app, no Bill). It is reached from 4438 and from collect (`delivery-run.service.ts:790`).

There is no other operator path that marks "entregue".

**`reportDelivered` (1229-1426) becomes:**

```ts
const delivery = await this.findOwnDelivery(run, id);          // unchanged preflight
codigoPendente / declaration checks                            // unchanged, before locks
if (!(DISPATCHED && courierReportedDeliveredAt===null)) return this.readRun(run, now); // repeat tap: no effects
const out = await this.prisma.$transaction(async (tx) => {    // reuses ambient kernel tx
  const billId = orderId ? (await tx.bill.findFirst({where:{tenantId, branchId, orderId}, select:{id:true}}))?.id : null;
  if (billId) await lockBillForUpdate(tx, tenantId, branchId, billId);
  if (!await lockDeliveryForUpdate(tx, tenantId, branchId, id)) throw 404;
  re-read under lock (courierId=run.courierId, bill id unchanged else 409 DELIVERY_BILL_CHANGED, codigoPendente)
  CAS (same where/data as 1288-1329) ; tie CAS (1351-1362) if count 0
  effects = accepted ? await this.delivery.physical.applyEffectsWithin(tx, {..., actor: courierDomainActor(run), source:'COURIER_LINK'}) : null
  returnDueAt block (1364-1416) + touch, now on tx
  if (effects?.stockChanges.length) await stock.auditConsumption(actor, changes, {deliveryId, scope:'delivery'}) // audit inside the kernel tx
  return {accepted, tie, effects};
});
if (out.accepted || out.tie) { this.delivery.announceCourierReport(...); if (out.effects) this.delivery.physical.announce(out.effects); }
return this.readRun(run, now);
```

**`settleDeliveryWithin`:**
- Replace 4150-4183 with `const physical = await this.physical.applyEffectsWithin(tx, {..., actor: userDomainActor(actor), source: params.source ?? 'OPERATOR_SETTLE', ingredientsPreLocked: params.ingredientsPreLocked})` and set `stockChanges = physical.stockChanges`.
- If the courier already tapped, this is a no-op. If the operator settles a DISPATCHED stop, this settle is itself the acceptance by the "exception operator".
- `orderOrigin` stops gating effects.
- In `settleDelivery` (3953-3968), after the Bill and Delivery locks, add `lockSettlementStockWithin(tx, actor, [orderId])` (add `orderId` to the preflight select) and pass `ingredientsPreLocked: true`.
  - This also closes an existing gap. Today `ON_ITEM_DELIVERED` and `ON_BILL_CLOSED` (inside `closeBillWithin`, `bills.service.ts:2705`) take their ingredient locks in two separately sorted batches in the same transaction. The pre-lock covers every unconsumed item, so both batches are covered.

**Collect (`executeCollect`):**
- At 718-737, the pre-lock set also includes stops with pending effects (via the selector), even when `registerClosed`.
- Stops that will not settle (register closed or `NOT_RECEIVED`) but have pending effects call `physical.applyEffectsWithin(... 'RUN_COLLECT', ingredientsPreLocked:true)` as legacy recovery. Log when this actually applies something, because that means there was a gap.
- `settlePartnerPaidWithin` is unchanged; for iFood the core would do nothing anyway.

**Recovery endpoint:** `POST /delivery/:id/physical-effects/apply`.
- Guarded by `@RequirePermissions('delivery.deliver')` and `runCriticalBranchCommand`.
- Locks Bill, then Delivery, then calls the core with `OPERATOR_RECOVERY`.
- Register the route in `route-authority-inventory.spec.ts` and `http-idempotency-route-inventory.ts`.

**Optional, recommended for increment 4:** an operator-only "physical delivered" command with a written reason, for when the courier's phone is dead. It would be a thin entry into the same CAS plus core.

## 3. Lock order

This follows the hierarchy that already exists in the code:

**Kernel advisory/journal (per key) → Bill (sorted) → DeliveryOrder (sorted) → [CashRegister FOR SHARE] → Ingredients (sorted by `compareIngredientLockOrder`, pre-locked superset) → KitchenTicket → OrderItem → Order → DeliveryRun → append-only (event-store advisory, outbox, alert, audit)**

**Current state:**
- Settle: Bill → Delivery → ingredients → tickets/items/order → register.
- Collect: bills → deliveries → register → ingredients (`delivery-run.service.ts:458-470, 671, 731`).
- `reportDelivered` takes no row lock at all; it relies only on the CAS.

**Deadlock analysis:**

- **reportDelivered vs settle/collect/payment, same stop.** All of them take Bill first, so they serialize.
  - If collect gets the bill first, it sees `STOP_PENDING` and rolls back.
  - If `reportDelivered` gets it first, collect waits while holding only bills with smaller ids; `reportDelivered` never asks for those.
  - Payment (`bills.service.ts:1651-1670`, Bill → Delivery) is the same.
- **Order cancel** (`orders.service.ts:2262-2290`, Bill → Table → Order → Delivery) inverts Order and Delivery. Bill comes first in both paths, so it dominates. This is exactly why the courier path must take the Bill lock.
- **Two runs with crossed ingredients (X/Y).** Every writer locks the full superset in sorted order before its first consumption, so no transaction asks for an ingredient out of order. This is the same argument as the existing R1-4 comment at `delivery-run.service.ts:699-716`.
- **Kitchen `deliverTicket`** (677-703, Ticket+Order FOR UPDATE):
  - For a route order it refuses at 757-767 before touching items or ingredients, so it never waits on something the core holds.
  - For different orders, the only shared rows are ingredients. Kitchen holds ticket A and waits on X; the core holds X and needs ticket B. No cycle.
- **CashRegister:** apart from register close and refund, which take no ingredient locks, every holder takes FOR SHARE. Its position relative to ingredients therefore cannot create a cycle.

## 4. Stock timing

`consumeOrderItemsAtTiming` gates on each item's frozen snapshot (932-940), and `consumeOrderItems` skips items that already have `stockConsumedAt` or an existing movement (453, 469-478).

- `ON_BILL_CLOSED` items are not due at delivery. They are consumed only in `closeBillWithin`.
- `ON_ORDER_SENT` and `ON_ITEM_READY` items are already consumed and are never consumed again.
- The physical fact never brings the financial timing forward.
- The DB unique `(ingredientId, type, referenceType, referenceId)` (`schema.prisma:4276`) is the last safety net.

## 5. Failure policy (V3-PHY05)

**Deterministic rule refusal after the fact is accepted** (plan shortages: floor/`enforceFloor`, or an ingredient missing in the branch):
- The fact commits and the order is concluded ("uma inconsistência contábil não autoriza inventar que o cliente não recebeu").
- No stock is written: the plan runs before any write, on rows locked FOR UPDATE, so there is no partial write and no need for a savepoint (the codebase uses none).
- The pending state is recorded in the same commit in three places:
  - Derived: `stockConsumedAt` null on a due DELIVERED item.
  - Event `delivery.physical_effects.pending` with the shortages.
  - Active `OperationalAlert` `DELIVERY_PHYSICAL_EFFECT_PENDING`: severity CRITICAL, no PII, `ALERT_MODULE_BY_TYPE` → INVENTORY.
- Recovery is: stock entry or adjustment, then the recovery endpoint, collect, or the CLI. The alert then auto-resolves.
- There is no waiver. Negative stock is never released silently.

**Any other exception** (DB, deadlock, timeout, or a `consumeIfAvailable` throw despite a feasible plan):
- It propagates, and the kernel rolls back everything, including the fact.
- The journal is marked FAILED and retryable; the same deterministic key re-executes on retry.
- Nothing is caught.

**Detection:** a new detector `checkDeliveryPhysicalEffectsPending` in `alerts-engine.service.ts`, following the pattern at 2164-2224. It uses the selector and `resolveStale`, and covers pending rows older than about 2 minutes, including legacy ones.

## 6. Post-commit notifications (V3-PHY04)

**In the transaction (outbox, durable):**
- `order.item.delivered`, `order.status.changed` (already in the moved code)
- `delivery.physical_effects.*`

**After commit** (`announce` = `prisma.deferAfterCommit(emitNow)`, `prisma.service.ts:336`):
- `delivery.updated` (existing `announceCourierReport`)
- `kitchen.ticket.delivered` or `bar.ticket.delivered` per concluded ticket, with ids only. These go to the branch room (`realtime.service.ts:320`), so kitchen staff without `delivery.view` receive them, and the web router invalidates on the `kitchen.`/`bar.` prefix.
- `order.updated` `{orderId, status}` (`order.view`)
- `stock.updated` via `auditConsumption`
- `alerts.publishUpsert`
- Public tracking needs no event: it reads `DeliveryOrder.status` (`public-order-tracking.ts:570`), which becomes ENTREGUE once the commit is visible.

**Why this is post-commit in every path:**
- The courier path runs inside the kernel ambient transaction (`idempotency.service.ts:497-509`); post-commit hooks run only after that commit (597-609).
- `RealtimeService.emitToRooms` defers on its own (207-214).
- Settle and collect call `announce` after their own `$transaction`.

**Rollback test:** run `runCriticalPublicCommand` with the real `IdempotencyService`, where the handler calls `links.reportDelivered` and then throws. Use a fake socket namespace that records emits. Assert:
- zero emits;
- no `EventStoreEntry` or `OutboxEvent` rows for the Order or `DeliveryOrder`;
- DISPATCHED / READY / no stock movement / no alert;
- journal FAILED.

Then retry with the same key: it succeeds and emits exactly once.

## 7. Legacy repair (V3-PHY08)

**Files:**
- `src/delivery/physical-completion-repair.runner.ts` (testable)
- `physical-completion-repair.cli.ts` (tsx; script `delivery:physical-repair`), following the `dead-letter-drain.cli.ts` pattern with `runWithSystemScope` per tenant/branch

**Flags:** `--dry-run` (default), `--apply --confirm-tenant <id>`, `--max`, `--delivered-before` (default now − 10 min).

**Eligible rows:**
- `DeliveryOrder` DELIVERED with `deliveredAt` not null.
- Evidence of the physical fact: `courierReportedDeliveredAt` or `settledAt`.
- Order is `PUBLIC_LINK` + `DELIVERY`, not CANCELLED.
- Something is pending: READY tickets/items, the order not DELIVERED, or a due unconsumed item.

**Dry-run report** (JSON, no PII), per delivery:
- evidence type
- counts: tickets/items that would be concluded, order status from → to
- due items and existing SALE movements (flag "partial ledger": the missing lines get completed)
- plan: `APPLY`, `PENDING_STOCK_FLOOR`, or `SKIP_*` (`OUT_OF_AUTHORITY` for iFood/INTERNAL, `NO_PHYSICAL_TIME`, `ORDER_CANCELLED`, `BLOCKED_LIVE_PRODUCTION`)

**Apply:** one transaction per delivery: Bill → Delivery locks, re-check under lock, core with `systemDomainActor(...,'delivery-physical-repair')` and `LEGACY_REPAIR`.
- It never writes `DeliveryOrder`: the physical timestamps and `version` stay byte-identical.
- Items and tickets get `deliveredAt = DeliveryOrder.deliveredAt`. Stock movements get `createdAt` = processing time, recorded as such in the event.
- A second run finds nothing to do.

## 8. Test plan

**Integration** (real Postgres; register each in `test/jest-integration.json` testMatch):
- `delivery/physical-completion.integration.spec.ts` (bring the existing red test into the repo):
  - **PHY01:** Order/item/ticket DELIVERED; one SALE movement with `createdBy` `courier:<id>`; ingredient −1; no `ExternalPaymentRecord`; bill OPEN with 0 paid; `settledAt` null; one event of each type. Then collect with the register closed, then open it and collect: still one movement, and the money lands.
  - **PHY02:** `ON_BILL_CLOSED`, already consumed at `ON_ORDER_SENT`/`ON_ITEM_READY`, and a mixed order.
  - **PHY03:** same key → replay, and the handler is spied to prove it did not run; different key → no new effects.
  - **PHY04:** the rollback test from section 6.
  - **PHY05:** floor refusal leads to pending and an alert, then stock entry + recovery → resolved; a forced technical error causes a full rollback, and a retry with the same key succeeds.
  - **PHY07:** INTERNAL (the pass can still conclude afterwards), iFood (fact only), PUBLIC_LINK.
- `delivery/physical-completion-concurrency.integration.spec.ts` (**PHY06**): two pools plus the gate/proxy from `delivery-run-stock-lock.integration.spec.ts:540-610`. Cases:
  - tap vs collect with crossed ingredients
  - tap vs unit settle on the same stop
  - two taps on different stops
  - tap vs bill payment
  - Assert no 40P01 and exactly one effect per item.
- `delivery/physical-completion-repair.integration.spec.ts` (**PHY08**): dry-run writes nothing (row counts/checksums); apply is idempotent; `DeliveryOrder` columns unchanged.

**Unit:**
- policy table (`passReleaseVerdict` × origin)
- `domain-actor`
- the plan's per-ingredient aggregation
- `announce` defers when ambient
- update `courier-link.service.spec.ts` mocks: `$transaction` callback plus `$queryRaw` locks

**HTTP e2e:** `test/delivery-physical-completion.e2e-spec.ts` (picked up by `jest-e2e.json`, run with `pnpm test:e2e`), modeled on `onda3-http.e2e-spec.ts`.
- Env: `DELIVERY_ENABLED=true`, `COURIER_LINK=true` (requires delivery), `PUBLIC_STORE_TOKEN_SECRET`, `PUBLIC_STORE_ORIGIN`, `BACKGROUND_JOBS_MODE=off`.
- Issue the token through `POST /api/delivery/couriers/:id/link`, then `POST /api/public/v1/run/:token/stops/:id/delivered` with `Idempotency-Key: courier.delivered.<id>`.
- Assert the DB state, a replay with no new rows, and public tracking showing ENTREGUE.

## 9. Risks, migrations, and what money paths do afterwards

- **Migrations:** none. The existing index `(tenantId, branchId, deliveredAt)` supports the selector.
- **Decision needed: R1, `unassign` of a reported-but-unsettled stop** (`delivery.service.ts:5182`, the escape hatch for a mistaken tap). After conclusion it would leave the Order DELIVERED while the stop goes back to the queue.
  - Recommended: in the same transaction, call `physical.retractWithin`. It reverts only the tickets/items/order whose `deliveredAt` equals the fact's time back to READY, emits `order.status.changed`, and keeps stock consumed (no second consumption later).
  - Alternative: refuse with 409 until increment 4 adds occurrences.
- **R2:** `cancelDelivery` on a concluded stop leaves the order DELIVERED and tracking falls back to "PRONTO" (`public-order-tracking.ts:575`). This is roadmap-compliant (no automatic reversal) and belongs to increment 4.
- **R3:** unit settle with a floor refusal will now commit the money with stock pending, where today it rolls back. `ON_BILL_CLOSED` refusals still block the settle, because that is the financial timing.
- **R4:** the refusal message in `kitchen.service.ts:765` needs new wording.
- **R5:** new code must pass `scripts/check-tenant-query-scoping.mjs` (literal `tenantId`/`branchId` in every `where`).
- **Afterwards,** settle and collect handle money, closing, return and the run. For facts already accepted, their physical call is a logged no-op. Once repair has run in every environment, the `RUN_COLLECT` recovery can be removed.
- **Also update** `criterios.json` V3-PHY01..08.

### Critical Files for Implementation
- /home/user/MaWall/restaurant-os/services/api/src/delivery/courier-link.service.ts
- /home/user/MaWall/restaurant-os/services/api/src/delivery/delivery.service.ts
- /home/user/MaWall/restaurant-os/services/api/src/delivery/delivery-run.service.ts
- /home/user/MaWall/restaurant-os/services/api/src/inventory/stock.service.ts
- /home/user/MaWall/restaurant-os/services/api/src/kitchen/pass-release-policy.ts