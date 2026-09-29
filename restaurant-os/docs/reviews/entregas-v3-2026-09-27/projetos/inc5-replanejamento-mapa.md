<!-- Projeto produzido por leitura do codigo (sem alteracoes) no HEAD indicado no texto. Os numeros de linha citados valem para aquele HEAD. Escrito em ingles pelo agente projetista; as decisoes adotadas estao em ../execucao.md. -->

# Increment 5 design: one run identity through the map, the operational reference point, and a real replan command

I only read code; nothing was modified. HEAD is `7730d4a`, branch `permis/gracious-albattani-ej9gob`, clean tree. Increments 2 and 3 are still designs, not code: `retomada.md:21-23` lists inc3's server steps 3.0, 3.1, 3.3, 3.4 and 3.6 as "a fazer". Where this design depends on them it says so.

---

## 0. What the code does today

### 0.1 Run identity: every place that groups by `courierId + dispatchedAt` or by courier

The server has persisted `DeliveryRun` since V2. It is created at dispatch (`delivery.service.ts:3631-3645`) and every stop is stamped with `runId` (`:3653`). But these consumers still derive the trip another way:

| # | Site | What it does | Is it a real legacy adapter? |
|---|---|---|---|
| S1 | `delivery.service.ts:1375-1384` (`readRunSources`) | Groups rows with `runId = null` by `courierId@dispatchedAt` | Yes. Server legacy adapter. |
| S2 | `delivery-run-collect.ts:763-788, 855-873` | Legacy key codec (`legacy:<c>@<iso>`) and a synthetic head | Yes |
| S3 | `delivery-run.service.ts:239-268` (`readRun`, LEGACY branch) | Selects stops by courier + `dispatchedAt` | Yes |
| S4 | `delivery-run.service.ts:482-526` (collect) | Materializes a legacy group into a real `DeliveryRun` on the first collect | Yes. This is the retirement path. |
| C1 | `geo-sim.ts:907-911` `runKeyOf`, `:943-956` `groupRuns`, `:993-1009` `indexRunStops` | Groups **every** run on the map and in the dock slots by `courierId@dispatchedAt` | **No.** It applies to all runs, not just legacy ones, and violates §5. |
| C2 | `delivery-dock-views.ts:116-150`, `:287-290` | Client-side fallback grouping when the server sends no `runs[]` or a stop is uncovered | A compatibility adapter for old servers |
| C3 | `RoutesDeliveries.tsx:1556-1570` | The "2/3" pills come from `indexRunStops` | Not legacy-scoped |
| M0 | `LeafletDeliveryMap.tsx:76-79`, `RoutesDeliveries.tsx:1632-1640, 2136-2162` | Neither map engine receives `runs[]` at all | — |
| P1 | `courier-link.service.ts:605-614` | The portal reads **all** open stops of the courier, across runs, plus ASSIGNED reservations | Per-courier grouping (inc3 step 3.4 fixes it) |
| P2 | `courier-link.service.ts:1365-1373` | `stillOut`, which decides `returnDueAt`, counts across all of the courier's runs | Per courier |
| P3 | `courier-journey.service.ts:137-173` | Picks the GPS trace target per courier | Per courier |
| A1 | `arrival-data.service.ts:602-619` | Sinapse treats the courier's "most recent open run" as the current one | Not the physically active run |
| D1 | `delivery.service.ts:5234-5256` (`unassign`) | Nulls `runId` and `dispatchedAt` | Destroys the record of which run the stop was in |

Other identity gaps:
- **Two simultaneous runs are allowed.** Dispatch never checks for an open run of the same courier: it takes every ASSIGNED stop (`:3177-3200`) and creates a run (`:3631`). The integration spec even seeds a second run directly (`delivery-run-collect.integration.spec.ts:1343-1383`). This is V2-C07.
- **Name collision.** `CourierRunContext.runId` is the id of the courier's link token, not `DeliveryRun.id` (inc3 §0, `courier-link.guard.ts:95`).
- **`DeliveryRun.version` is only the collect lock.** Nothing else bumps it (`schema.prisma:3032`). The optimizer writes stops without bumping `version` (`delivery.service.ts:5540-5547`).
- **Sinapse decisions don't carry the run.** They carry `stopIds` and `courierId` only (`arrival.service.ts:225-243`), and dispatch ignores them: the client sends only `routeIndex` (`apps/web/src/lib/api.ts:10110`).

### 0.2 The A→B anchor (preserve it)

- **Map (both engines, shared code in `geo-sim.ts`).**
  - The first leg starts at `departedAt` (`:1170`). Each later leg starts at `completionStamp(previous)` (`:1241`), which is the earlier of `deliveredAt` and `courierReportedDeliveredAt`, and never `settledAt` (`:1353-1359`).
  - `movementStart` uses that fact (`:1417-1440`). It falls back to the planned offset only when there is no stamp (`:1441-1446`).
  - The lead stop is the first one not DELIVERED (`:967-970`).
  - Both engines call the same `planRuns` (Leaflet `:564-567`, Mapbox `:1240-1243`).
- **Portal.** It has no leg clock. The active stop is the first open stop in `routeSeq` order (`model.ts:68-77, 462-468`). Navigation opens Maps/Waze to the destination only (`navigation.ts:20-52`), so a replan never has to push geometry to the phone.
- **Server.** `returnDueAt` = the report time of the last reported stop + **that stop's** `returnRouteDurationSec` (`courier-link.service.ts:1375-1408`; `courier-run.ts:512-524`).

### 0.3 Cancel, out of order, filters, F5

**Cancel B in store→A→B→C.**
- `applyDeliveryCancellation` clears only B's own leg and keeps `runId` (`cancel-delivery-within.ts:201-220`, `ROUTE_LEG_RESET` at `:71-88`).
- C keeps its B→C `routeGeometry` from dispatch (`delivery.service.ts:3584`). The code admits it at `:4989-4994`.
- On the map, B drops out of `groupRuns`: CANCELLED is not "on the road" (`geo-sim.ts:881-886`) and is not in the snapshot (`ACTIVE_STATUSES`, `delivery.service.ts:134`). So C's stored B→C leg is drawn and animated **starting at B**, clocked from A's completion. This is the residual line in V3-RUN06.
- In the portal, B just disappears with no notice (`courier-link.service.ts:605-614`).
- The re-optimization after cancel (`delivery.service.ts:4996-4998`) runs inside the class-level ambient transaction (`delivery.controller.ts:63`). If it throws, for example "Filial sem coordenadas" (`:5394-5396`), the cancel itself rolls back.

**Cancel the last stop, C, after A and B were delivered.**
- B is a middle stop, so it has no return: `returnGeometry` is null and `returnRouteDurationSec` is null (`:3551-3556`).
- No line and no moto for the return (`geo-sim.ts:1206-1207`). `returnDueAt` is never computed, so the screens say "sem previsão" indefinitely.

**Cancel all remaining stops while the courier is out.**
- `releaseCourierIfIdle` sets the courier to AVAILABLE, because no ASSIGNED, DISPATCHED or unreturned DELIVERED stops remain (`cancel-delivery-within.ts:248-268`). The courier is still physically on the road with the goods.
- The run vanishes from `runs[]`, because `readRunSources` only reads runs seen in snapshot rows (`delivery.service.ts:1368-1374`). It never closes (`closedAt` stays null) and cannot be collected. This is V3-RUN07.

**B delivered before A.**
- The lead stays A (`geo-sim.ts:967-970`), so the moto animates store→A from `departedAt` while the courier is at B.
- When A finishes last, the run end is correct: `runCompletedAt` is the maximum (`:1102-1116`). But the return line is B's `returnGeometry`, because B is the last stop by `routeSeq` (`:1206-1207`). The map draws the return from the wrong house.
- The server calls `returnDueFrom(now, A.returnRouteDurationSec = null)` and gets null (`courier-link.service.ts:1375-1415`).
- The GPS trace code already knows the truth: "the return belongs to the last actual delivery" (`courier-journey.service.ts:165-173`). The map and the trace disagree. This is V3-RUN05.

**Filters and culling.**
- The map gets the full snapshot, not the dock filter (`RoutesDeliveries.tsx:2142, 1638`), so V2-A07 holds.
- But `onTheRoad` excludes any stop with `returnedAt` (`geo-sim.ts:881-886`). A legacy per-stop return on A while B is still out makes B the first stop of the bucket. B then starts at `departedAt` (`:1170`) on the A→B geometry, which is the wrong clock.
- Mapbox culling removes only markers (`MapboxDeliveryMap.tsx:118-129`), which is fine.

**F5.**
- `planRuns` is deterministic for a given snapshot.
- But `runs[]` is read outside the RepeatableRead transaction that reads the deliveries (`delivery.service.ts:1386-1400` versus `:1471-1547`).
- And the client's monotonic merge is asymmetric (`snapshot-monotonic.ts:70-98`): a newer stop row can end up paired with an older run.

### 0.4 Replan, routing and fallback

- **No replan command exists.**
  - `replanRemaining` is a pure function with no trigger (`run-planner.ts:1371-1460`; V2 `matriz-rastreabilidade.md:79`).
  - `POST /delivery/courier/:id/optimize` (`delivery.controller.ts:604-615` → `delivery.service.ts:5385-5561`) only reorders the **ASSIGNED** queue (`:5445-5452`), using straight-line nearest-neighbour + 2-opt (`route-optimizer.ts:170`).
  - The write at `:5540` is `update({where:{id}})`: no tenant or branch in the WHERE, and no version bump.
- **Routing fallback.** `RoutingProvider` tries Mapbox, then OSRM (only when `OSRM_URL` is set), then a straight line (`routing-provider.ts:302-339`). Each call aborts after 6 s (`:69`), results are cached for 3 minutes (`:71`), and identical requests in flight are shared (`:256-266`). The straight line is 2 points, haversine × 1.3 at 18 km/h, with `source: 'straight'` (`:582-594`). So `routes()` never fails.
- **Straight lines are drawn as streets.**
  - A straight *outbound* leg is recognized by `geo-sim` (`:1186-1190`), then redrawn from the previous stop (`:1195-1202`) and animated like a street (`movementStart` only needs 2 points, `:1394`).
  - A straight *return* has no source column at all (`schema.prisma:2811`; `delivery.service.ts:3540-3544`), so it is drawn as a real street.
  - `returnRouteDurationSec: volta?.durationSec ?? perna.durationSec` (`:3544`) would use an unrelated duration if no return route came back.
- **Dispatch holds row locks while calling the router.** Dispatch runs inside the class-level ambient transaction (`delivery.controller.ts:63, 481-497`). It first writes the ASSIGNED rows through `optimizeCourierRoute` (`:3161-3163` → `:5538-5549`), then calls the router (`:3352-3369`) while holding those locks.
- **Existing tools I can reuse:**
  - post-commit hooks: `prisma.deferAfterCommit` (`prisma.service.ts:336`); realtime already defers its emits (`realtime.service.ts:207-214`);
  - the lock order from the inc2 design: kernel → Bill → DeliveryOrder (sorted) → … → DeliveryRun → append-only;
  - there is no DeliveryRun lock helper (`transaction-locks.ts`).

### 0.5 Movement signatures, caches and coordinate order

**What the caches are keyed on today:**
- **Route-line cache.** Keyed `${run.signature}#${level}` (Leaflet `:339`, Mapbox `:366`). `run.signature` (`geo-sim.ts:1243-1271`) includes every stop's status and timestamps, so each courier fact rebuilds the simplified geometry even when the path didn't change.
- **Vehicles.** Keyed **per delivery**: Leaflet `vehicles.current.get(d.id)` `:1353`; Mapbox `:2362, 2520`. Mapbox also creates one GL source and layer per delivery (`:2480-2507`). When the lead moves A→B, the vehicle and its GL resources are destroyed and recreated, and the store "dispatch ping" fires again (Leaflet `:1362-1370`, Mapbox `:2464-2469`).
- **Mapbox `geometrySignature`.** It hashes only `routeGeometrySignature(d)` plus a straight-line marker (`:2317-2321`). It would miss a path that comes from another row, such as the return from the stop where execution actually ended.
- **Missing everywhere:** plan revision, attempt, position certainty and the origin of the return.
- **What works:** the geometry hash is exact and cached by array identity (`geo-sim.ts:646-738`).

**Coordinate order.**
- DTO, server and router use [lng, lat] (`schema.prisma:2792`; `routing-provider.ts:29, 358, 426`).
- The math in `geo-sim` uses [lat, lng] (`:305-312`), while legs stay [lng, lat] (`:823-824`).
- The engines convert at the right places: Leaflet `:343, 1378-1380`; Mapbox `:370-372, 2392-2398, 574-575, 2510-2511`.
- `routeBounds` expects [lng, lat] (`map-viewport.ts:25-43`) and receives it. The latitude used for simplification is `path[0][1]` (Leaflet `:347`, Mapbox `:362`).
- **No inversion bug found.** The new point-origin legs still need tests.

---

## 1. Run identity end to end

### 1.1 Contract

- **Identity.** `DeliveryRun.id` is the only trip identity in DTOs, the portal, dock, inspector, map, receipt, history and Sinapse. A legacy group keeps the id `legacy:<c>@<iso>` only in S1–S4. Persisted rows never enter S1: that already holds, since S1 requires `runId = null`. Ambiguous groups are refused with `DELIVERY_RUN_SPLIT` (`delivery-run.service.ts:492-498`).
- **Physically active run.** At most one per courier. New pure helper `activeRunOf(courierId)` in a new file `delivery-run-state.ts`, reused by the portal, the dispatch guard, Sinapse (A1) and the replan command. A run is active when `closedAt` is null and it is ON_ROUTE (some stop DISPATCHED) or RETURNING: every stop concluded, **including stops cancelled after departure**, and no presence observed or reported. The phase rules stay those of `deriveRunPhase` (`delivery-run-collect.ts:748-761`), except that stops cancelled on the road with goods on board keep the run RETURNING.
- **Next reservation.** Stops ASSIGNED to a courier who has an active run. They are never part of that run.
  - Portal: a separate `reservation` block, "Próxima saída — retirar na loja". It depends on inc3 step 3.4.
  - Snapshot: `couriers[].activeRunId` and `couriers[].reservedStopIds`.
  - A reservation never proves the courier reached the store.
- **New physical departure (V2-C07).** Dispatch refuses with 409 `DELIVERY_COURIER_RUN_ACTIVE {runId, openStops}` when the courier's active run is ON_ROUTE.
  - If that run is RETURNING, dispatch requires `courierPresent: true`. This records presence on the previous run (`returnedAt`, `returnSource: 'DISPATCH_ATTESTED'`, `returnedBy`) and nothing about money; that run stays open for "Recolher".
  - Product decision D7 below.
- **Credential scope.** Every portal command added here (plan received, plan ack) receives `runId` and `revision`, and the server checks them against `activeRunOf(credential.courier)`. A mismatch returns 409 `COURIER_PLAN_STALE` with the current values.
- **DTO additions** (all additive and optional for old clients):
  - `DeliveryRunDto` gets `plan{…}` and `progress{…}` (§2.3).
  - `DeliveryMapDto` gets `attemptNo`, from inc3.
  - `CourierPortalHistoryItem` gets `runId` (history, inc6).
  - Dispatch gets `expectedStopIds?` and `sinapseDecisionId?`. Plan revision 1 stores `sourceDecisionId`; inc8 joins outcomes by `runId`.

### 1.2 Retiring the adapters

- **C1–C3 and M0 are removed in step 5.4.** The map and dock read `runs[].stopIds` and `runs[].progress`. A DISPATCHED stop with no courier stays a solo run, `solo:<id>`.
- **C2 is deleted.** The server has sent `runs[]` since V2. An on-road stop that no run covers is shown solo with a diagnostic counter, never regrouped. Product decision D10.
- **P1–P3** move to per-run scope: inc3 step 3.4 plus this increment's P2 and P3 changes.
- **A1** uses `activeRunOf`.
- **S1–S4 stay until the count below reaches zero.**

### 1.3 Counting legacy records and the retirement rule

- **Read-only CLI** `delivery:legacy-runs --dry-run`, reporting per tenant and branch, with no PII:
  - **Open legacy:** `runId IS NULL AND courierId IS NOT NULL AND dispatchedAt IS NOT NULL AND (status = 'DISPATCHED' OR (status = 'DELIVERED' AND (returnedAt IS NULL OR settledAt IS NULL)))`. Report stop count, distinct groups and oldest `dispatchedAt`.
  - **Ambiguous:** groups with the same `(courierId, dispatchedAt)` that mix null and non-null `runId`.
  - **Closed historical:** read-only, never needs the adapter.
- **Metric:** a gauge `delivery_legacy_run_groups` set in `readRunSources` for each snapshot, with no labels.
- **Materialization mode** `--apply`: idempotent, and only for unambiguous groups. It uses the same rule as S4 but without collecting: create `DeliveryRun` with `dispatchedBy = null` and `planRevision = 1`, then stamp `runId` where it is null. Dry-run first. Production use needs authorization.
- **Retirement:** when "open legacy" has been 0 in all tenants for 7 days, delete the legacy branches of S1, S3 and S4. `parseRunKey` then answers `legacy:` keys with 410 plus a readable message. Record this in `execucao.md` and in the architecture doc (`arquitetura-corrida-e-recolhimento.md:41-44`).

---

## 2. The operational reference point (ORP)

### 2.1 Four separate layers

| Layer | Stored in | Written by |
|---|---|---|
| **Planned sequence** (plan revision N) | `DeliveryRunPlanRevision.sequence` and `.legs`; projected into `DeliveryOrder.routeSeq`, `routeGeometry`, the new `leg*` columns and `returnGeometry` | Dispatch (revision 1), replan apply (N ≥ 2) |
| **Observations** | Facts: `dispatchedAt`, `arrivedAt`, delivered (`deliveredAt`/`courierReportedDeliveredAt`), `returnedAt`, `courierReportedReturnAt`. **`cancelledAt` is not a visit.** GPS (`CourierRunToken.lastPosition*`, `schema.prisma:2620-2625`; the timestamp is server receive time, `courier-link.service.ts:943-945`) is an observation with age, never a fact | Existing writers |
| **Applied replan** | Revision row: `appliedAt`, `startPoint {kind, at, ageSec, accuracy?}`, `headingBefore` (which target the courier was heading to after the start fact under the old plan) | Replan apply |
| **Reference point** | Derived at read time by a pure function; never stored | `run-progress.ts` |

### 2.2 `run-progress.ts` (server, pure, the single implementation)

One implementation feeds the map snapshot, the portal, `returnDueAt` and the replan preview.

1. **Reference R** = the latest of: store departure, a stop completion, or the applied replan's start point. Latest is by fact time. Cancellations never produce R. `arrivedAt` at a stop that was later cancelled is evidence of a visit; that case is recorded, and inc4's failed-attempt path uses it.
2. **Next** = the first open stop in the applied plan order (DISPATCHED, same attempt, not reported delivered). If none is open, next is RETURN.
3. **Active leg** = R → next. The geometry is accepted only when the plan has a leg whose from-anchor equals R's anchor and whose to equals next:
   - outbound: from `legFromKind`/`legFromDeliveryId` on the target row; legacy rows are inferred from the revision-1 chain, with cancelled stops kept;
   - return: `returnGeometry` on the **end stop's** row.

   Otherwise the geometry is `null`, with status `PENDING_GEOMETRY`. **The latest timestamp tells where the courier is; it never approves a geometry that starts somewhere else.**
4. **Position state and start time.**
   - `ON_PLAN`: the target the courier was heading to after R, under the plan in force then, equals the leg's destination. The leg starts at R's time.
   - Otherwise `UNCERTAIN`: the leg starts when the plan changed (`appliedAt`, or the cancel time), with no moto animation and an age label.
   - A GPS start point that is at most 60 s old at apply time counts as `ON_PLAN` from the GPS time.
5. **Divergence** (sets `needsReview`):
   - `ORDER_DIFFERS`: a later planned stop was completed before an earlier open one;
   - `STOP_REMOVED`: a planned stop was cancelled or unassigned after dispatch;
   - `ADDRESS_CHANGED`: the stop's current lat/lng is more than 50 m from the stored `legTarget*`;
   - `LEG_ORIGIN_UNKNOWN`: a legacy leg starts at a stop that is no longer in the run;
   - `RETURN_ORIGIN_CHANGED`: the end stop is not the planned last.
6. **Return estimate** `{from, dueAt, basis: 'ROUTER' | 'PENDING' | 'UNKNOWN_ORIGIN'}`. `returnDueAt` is set **only from a routed duration** (D4).

### 2.3 DTO fragment (load-bearing)

```ts
progress: {
  planRevision: number;
  reference: { kind: 'STORE_DEPARTURE'|'STOP_COMPLETED'|'REPLAN_START'; deliveryId?: string; at: string };
  next: { kind: 'STOP'; deliveryId: string } | { kind: 'RETURN' } | null;
  activeLeg: null | {
    kind: 'TO_STOP'|'RETURN'; toDeliveryId: string|null;
    from: { kind: 'STORE'|'STOP'|'POINT'; deliveryId?: string };
    startsAt: string|null;
    startsAtBasis: 'DEPARTURE'|'STOP_COMPLETED'|'REPLAN_APPLIED'|'GPS_OBSERVED'|null;
    geometry: { deliveryId: string; column: 'route'|'return' } | null;
    geometryQuality: 'ROUTED'|'STRAIGHT'|'NONE';
    durationSec: number|null;
    positionState: 'ON_PLAN'|'UNCERTAIN' };
  removed: Array<{ deliveryId: string; reason: 'CANCELLED'|'UNASSIGNED'; visited: boolean; goodsOnBoard: boolean }>;
  divergence: string[]; needsReview: boolean;
  returnEstimate: { fromDeliveryId: string|null; dueAt: string|null; basis: string } | null;
}
```

Rules around it:
- `readRunSources` moves **inside** the RepeatableRead transaction of `readMapDeliveries` and reads all stops of each persisted run, whatever the map filter.
- The monotonic merge becomes symmetric: if any stop of a run is kept from the cache, the cached run is kept too.

### 2.4 Required scenarios

Store→A is 10 min, A→B is 6 min, the return from B is 9 min, departure is 20:00. The promise (`etaMinutes` and `deadlineAt`: A at 20:10, B at 20:16) is never rewritten.

| Time | Fact | R | Next | Active leg (start) | Displayed estimate | Must not happen |
|---|---|---|---|---|---|---|
| 20:00 | Dispatch | Store@20:00 | A | store→A @20:00 | A 20:10 | — |
| 20:07 | A delivered | A@20:07 | B | A→B @20:07 (`ON_PLAN`) | B 20:13 (3 min early) | Waiting until the planned 20:10 |
| alt. 20:18 | A delivered | A@20:18 | B | A→B @20:18 | B 20:24 (late against 20:16) | B shown concluded or arrived by timer |
| 20:25 | B delivered | B@20:25 | RETURN | B→store @20:25 | `returnDueAt` 20:34 (run and stop) | Any `settledAt`, payment or cash write |

**RUN05, B delivered first.**
- 20:09, B delivered: R = B@20:09, next = A. Store→A no longer matches the anchor, so the leg is `PENDING_GEOMETRY` and divergence is `ORDER_DIFFERS`. The map shows no moto on store→A and a static marker at B; "Revisar a corrida" is offered.
- A optional replan from B produces a B→A leg that is `ON_PLAN` from 20:09, because after B the old plan's next open stop was A.
- 20:30, A delivered with no replan: the end is A, and B's planned return geometry is **never** used. The return from A is derived after commit (§3.6). Until then it shows "Volta a partir de A: cálculo pendente". When it lands, `returnDueAt` = 20:30 + d(A→store).

**RUN06, cancel B in store→A→B→C.** A delivered at 20:07, B cancelled at 20:09.
- R = A@20:07, next C, the B→C leg is rejected, divergence `STOP_REMOVED`. A→B and B→C are not drawn. The moto is static at A with "último marco 20:07", or the live GPS marker is shown.
- Replan at 20:10:
  - with fresh GPS (20:09:50): leg GPS→C, `ON_PLAN` from 20:09:50;
  - without GPS: leg A→C, `UNCERTAIN` (after A the courier was heading to B), clocked from 20:10, with C's estimate labelled "a partir de A (há 3 min)".
- B keeps its `runId`; revision 1 still holds B→C for history.

**RUN07a, cancel the last stop.** B delivered at 20:15, C cancelled at 20:16. R = B@20:15, next RETURN. The planned return started at C, so it is rejected. The return from B is derived as `UNCERTAIN` from 20:16, labelled "origem aproximada: B". C is not visited (`arrivedAt` null), and its goods stay flagged `goodsOnBoard`.

**RUN07b, cancel everything while out.**
- R = store@20:00 (no visits). The return origin is unknown unless GPS is fresh; `returnDueAt` stays null.
- The courier **stays ON_ROUTE**: `releaseCourierIfIdle` ignores CANCELLED stops with `dispatchedAt` set and `returnedAt` null.
- The run stays in `runs[]` as RETURNING until presence is registered. The goods disposition is inc4 (INC03).

---

## 3. The replan command

### 3.1 Schema (additive migration, no backfill)

- `DeliveryRun`: `planRevision Int @default(1)`, `planAppliedAt DateTime?`, `planReason String?`, `planStartState String?`.
- `DeliveryOrder`: `legFromKind String?` (STORE / STOP / POINT), `legFromDeliveryId String?`, `legPlanRevision Int?`, `legTargetLatitude Float?`, `legTargetLongitude Float?`, `returnRouteSource String?`. Null means legacy, and the chain is inferred.
- New model `DeliveryRunPlanRevision`:
  - identity and scope: `id`, `tenantId`, `branchId`, `runId`, `courierId`;
  - `revision Int?` (null while a preview), `baseRevision`, `state` (PREVIEW / APPLIED / EXPIRED), `reason`, `reasonNote`;
  - document fields (Json): `startPoint`, `sequence`, `legs` (geometry included), `estimates`, `capacity`, `limitations`, `basis`, plus `basisHash`;
  - `validUntil`; `createdBy`/`createdAt`; `appliedBy`/`appliedAt`; `commandId @unique`;
  - `portalReceivedAt`, `portalAcknowledgedAt`, `acknowledgedVia`;
  - `@@unique([tenantId, branchId, runId, revision])`; composite foreign key to `DeliveryRun`, RESTRICT on delete.
- Dispatch writes revision 1 (reason DISPATCH, start point STORE) and the `leg*` columns in its existing transaction.
- **The geometry and the start coordinates are personal data.** They must be added to `retention-policy.ts` (same window as `DeliveryOrder`: redact at 730 days; non-applied previews deleted after 7 days), to `tenant-offboarding-plan.ts`, and to `docs/lgpd-inventario-dados-pessoais.md`. The `legTarget*` columns also go into the `DeliveryOrder` redaction lists.
- Inc3's revision trigger column list gains `DeliveryRun.planRevision` and `DeliveryOrder.legPlanRevision`. Portal received/ack stamps must **not** bump it.

### 3.2 Preview

`POST /delivery/runs/:runId/replan/preview`
- Permission `delivery.dispatch`. The existing `delivery.dispatch` key is reused; product decision D12.
- Method-level `@RequireIdempotency({scope: 'delivery.run.replan.preview', execution: 'domain'})`, so there is **no ambient transaction**.
- Throttle 20/min.

Request:
```ts
{ baseRevision: number,
  reason: 'STOP_CANCELLED'|'ADDRESS_CORRECTED'|'FAILED_ATTEMPT'|'GOODS_RETURN'|'ORDER_DIFFERS'|'OPERATOR',
  order?: 'KEEP' | string[],
  startPoint?: 'AUTO'|'LAST_FACT'|'GPS' }
```

Steps:
1. RepeatableRead read, no locks.
2. The run must be physically active, else 409 `DELIVERY_RUN_NOT_ACTIVE`. `baseRevision` must equal `planRevision`, else 409 `DELIVERY_RUN_PLAN_REVISION_CONFLICT {current}`. Legacy runs get 409 `DELIVERY_RUN_LEGACY` ("materialize first").
3. Compute the ORP. Terminal stops **leave automatically**. Removed stops still in the bag default to `RETURN_GOODS`.
4. Sequence: `KEEP` preserves the relative order (D1). An explicit array must be a permutation of the open stops.
5. Start point: GPS when fresh (at most 3 min, `COURIER_POSITION_FRESH_MS`, `courier-run.ts:69`) and newer than the last fact; otherwise the last fact. Compute `headingBefore`.
6. Routes: start→s1 → … → sn→store, all in parallel through the cache and the in-flight sharing, with an overall 8 s budget. `source: 'straight'` or an error gives `geometry: null` with an estimate basis `STRAIGHT_LINE_ESTIMATE` or `NONE`. **No row locks are held.**
7. Compute ETAs against `promisedDeadlineAt`, a capacity line (replan in this increment never adds stops), and money flags.
8. Insert the PREVIEW row in a short `idempotency.run` transaction, `validUntil = now + 5 min` (D9).

Response:
```ts
{ previewId, runId, baseRevision, validUntil, reason,
  startPoint: { kind, deliveryId?, observedAt, ageSec, accuracyMeters: number|null, label },
  keep: [{deliveryId, code, attemptNo, sequence}],
  remove: [{deliveryId, code, status, disposition}],
  legs: [{ from, to, geometry: [number,number][]|null,
           geometrySource: 'mapbox'|'osrm'|'unavailable',
           durationSec: number|null, distanceMeters: number|null,
           estimateBasis: 'ROUTER'|'STRAIGHT_LINE_ESTIMATE'|'NONE' }],
  estimates: [{deliveryId, etaAt, promisedAt, lateSec}], returnEtaAt,
  capacity: {stops, maxStops, ok, violations: []},
  money: { priceChanged: false, remunerationChanged: false, notes: [...] },
  routerAvailable, limitations: string[], basisHash }
```

### 3.3 Apply

`POST /delivery/runs/:runId/replan/apply`
- Headers: `Idempotency-Key` (mandatory) and `If-Match: "<baseRevision>"`. Body: `{previewId, basisHash}`.
- `@RequireIdempotency({scope: 'delivery.run.replan.apply', execution: 'domain'})`.
- The service runs `IdempotencyService.run`. The fingerprint is {runId, previewId, basisHash, ifMatch}. `recoverResult` looks the result up by `commandId`.

Inside **one** transaction, with **no routing calls**:
1. Load the preview; it must be PREVIEW and not expired (else 409 `DELIVERY_RUN_REPLAN_EXPIRED`).
2. Lock every stop in the basis with `lockDeliveryForUpdate`, **sorted by id**, then `SELECT … FOR UPDATE` on `DeliveryRun` (new helper `lockRunForUpdate`). This matches collect (`delivery-run.service.ts:458-470`) and inc2's order: DeliveryOrder before DeliveryRun, no Bill.
3. Re-read the basis under lock and recompute the hash. The basis is:
   - per stop: `status`, `runId`, `courierId`, `attemptNo`, lat/lng, delivered/reported/arrived/cancelled stamps, `routeSeq`;
   - per run: `planRevision`, `closedAt`, `returnedAt`, `courierReportedReturnAt`;
   - the id of the start fact.

   A later GPS sample alone does not invalidate the basis. On mismatch, **throw** 409 `DELIVERY_RUN_REPLAN_STALE` with `{changes: [{deliveryId?, field, before, after, label}], current: {planRevision}, retry: 'PREVIEW_AGAIN'}`. The rollback leaves nothing partially applied.
4. CAS `planRevision = base` → `base + 1`; set `version + 1`, `planAppliedAt`, `planReason`, `planStartState`.
5. For each kept open stop, `updateMany` with a WHERE of `id`, tenant, branch, `status = DISPATCHED`, `attemptNo` and `runId`. It writes `routeSeq`, `routeGeometry`, `routeDurationSec`, `routeSource`, `plannedLegMeters`, `routeComputedAt`, the `leg*` columns and `version + 1`. The new last stop gets `returnGeometry`, `returnRouteDurationSec` and `returnRouteSource`.
   - **Never written:** `distanceMeters`, `returnDistanceMeters`, `totalTravelMeters` (courier pay reads these, `courier-pay.ts:142, 164`), `deliveryFeeCents`, `etaMinutes`, `promised*`, Bill, `settledAt`.
   - If any count is not 1, throw STALE.
6. Mark the revision APPLIED, with `revision` and `commandId`. Write the audit entry `delivery.run.replanned` with ids and kinds only.
7. After commit, via `deferAfterCommit`: `delivery.run.updated` and `delivery.updated{transition: 'replan'}` for each touched stop. The portal revision bumps through the inc3 trigger.

Other rules:
- **Concurrency.** Two applies with different keys produce exactly one revision; the loser gets `PLAN_REVISION_CONFLICT`. The same key replays the same result.
- **Portal commands are never blocked.** `reportDelivered` waits at most for this short transaction. If a stop was delivered meanwhile, apply returns STALE, and the client **automatically asks for a new preview but never applies it by itself**.
- **No silent composition change.**
  - Apply writes exactly the preview's sequence.
  - Dispatch gains `expectedStopIds`; a mismatch gives 409 `DELIVERY_DISPATCH_COMPOSITION_CHANGED {current, skipped}` with zero writes (V2-U05).
  - Dispatch's queue ordering is split into a pure `planQueueOrder()` and a `persistQueueOrder(tx)`, so the ASSIGNED rows are locked only after routing.
- **Out of scope here:** adding or swapping stops (D2). The contract field `add` is reserved for inc8, which applies Sinapse plans through the run planner.

### 3.4 Cancelled stops stay in history

- The CANCELLED row keeps `runId`, as today.
- Revision N lists it under `remove` with its disposition.
- `DeliveryRunDto.stopIds` still contains it.
- `progress.removed` exposes it.
- The receipt and collect summary already ignore CANCELLED money (`delivery-run-collect.ts:702-703`).

### 3.5 Route inventory

- `http-idempotency-route-inventory.spec.ts:355-359`: +4 required routes (preview, apply, portal received, portal ack), new sha256.
- `route-authority-inventory.spec.ts`: add the two central routes with `delivery.dispatch`.

### 3.6 Deriving the return from the reference point

`RunReturnLegService.ensure(runId)`:
- **Triggers:** registered with `deferAfterCommit` from `reportDelivered`, cancel and unassign.
- **When it acts:** next is RETURN, the geometry is null, and the end anchor is a delivered stop X.
- **What it does:** calls `routing.routes(X, store)`. If the source is mapbox or osrm, it takes a short transaction (lock X, then the run) and does a CAS write of `X.returnGeometry`, `X.returnRouteDurationSec` and `X.returnRouteSource`, then recomputes `returnDueAt` on the run and on X.
- **What it never does:** write pay columns. If the router only returns a straight line, it stores nothing (D4, D8).
- **Retries:** one retry after 5 s, then it gives up, logs and counts a metric. The fallback is the explicit replan.
- `reportDelivered` itself writes `returnDueAt` **inside** its transaction whenever the planned return starts at the actual end stop (RUN04).

---

## 4. Portal and what the central shows

### 4.1 View (extends inc3's `CourierPortalView`; all fields optional)

- `run`: `{id, planRevision, next, returnInfo{fromCode, fromNeighborhood, dueAt, basis}, stops (active run only)}`.
- `run.stops` also lists **stops removed after departure** as `{deliveryId, code, neighborhood, status: 'CANCELLED', removedByStore: true, goodsOnBoard}`, with no address or phone.
- `planUpdate`: `{revision, appliedAt, reason, removed[], reordered, ackRequired, acknowledgedAt} | null`.
- `reservation`: `{stops} | null`.
- The ORP comes from the same `run-progress.ts`.

### 4.2 UI (inc3's localized DOM region `plan:<runId>:<revision>`)

- **Banner:** "Rota atualizada pela loja · 20:10 · Próxima: C — <bairro>" with Maps/Waze links to C, and a line per removed stop: "B foi cancelada — não vá até lá. Traga o pedido de volta." when goods are on board.
- **Announced once** through `role=status`. No modal, no sound loop, reduced motion respected.
- **The next task becomes active immediately.** Acknowledgement is never needed in order to act.

### 4.3 Received and acknowledged

- **Received:** `POST /public/v1/run/:token/plan/received {runId, revision}`, sent automatically once the view with that revision is applied. Deterministic key `courier.v2.plan-received.<runId>.<rev>`.
- **Acknowledged:** `POST /public/v1/run/:token/plan/ack` from the "Entendi" button. It is emphasized only at natural stops: stop card in the "arrived" state, right after a confirmed "Entreguei", or on regaining visibility with no command in flight (D3). Deterministic key; first write wins.
- Both routes: `execution: 'domain'`, throttle 20/min, uniform 404, validated against the credential's active run, 409 `COURIER_PLAN_STALE` otherwise. Neither bumps the portal revision or `DeliveryRun.version`.

### 4.4 Central

The run's `plan` DTO carries `{revision, appliedAt, reason, receivedAt, acknowledgedAt, ackRequired, limitations}`. The RunCard and inspector show:

> Rota publicada 20:10 · recebida no celular 20:10 · ciência pendente

Tooltip: "O Maps/Waze do motoboy não é atualizado automaticamente." Pending acknowledgement is highlighted when `ackRequired` (goods on board) but never blocks anything.

---

## 5. No router available

- **Dispatch.** Still proceeds; routing is not required for it (§18.5). Straight legs keep `routeSource: 'straight'`, and the straight return now gets `returnRouteSource: 'straight'`.
- **Map.** STRAIGHT and NONE legs are drawn as a dotted, muted "sem traçado de rua" line with **no moto animation** (a static marker at the origin with a label), and the ETA is labelled as a straight-line estimate (D5). This replaces the current street-styled straight line (`geo-sim.ts:1195-1202`).
- **Replan preview without a router.** An order-only revision is allowed. The panel says: "Sem roteador agora: a revisão aplica só a ordem; o mapa não desenha rua; entregas continuam registráveis." Legs have `geometry: null`.
- **Portal.** Unaffected: navigation is destination-only, and `reportDelivered`, `arrive` and `code` never depend on geometry.
- **Return derivation.** Failure leaves a pending state, never a blocking one.

---

## 6. Map and motion signatures and caches (`geo-sim.ts` and both engines)

- **`run.pathSignature`**: runId, planRevision, the drawn legs (from-anchor, to, exact geometry hash, quality) and the junctions. It keys the line cache: `${pathSignature}#${level}`. A status or timestamp change no longer rebuilds the simplified geometry. A new revision or leg does.
- **`run.motionSignature`**: runId, planRevision, the active leg's kind, target, from-anchor, `startsAt`, `durationSec`, **hash of the actual movement path** (for a return, the end stop's return geometry), quality, `positionState`, halt stamp and reason, and the target's `attemptNo`. It keys the vehicle signature and the loop restart signature. The loop restart signatures today are Leaflet `:571-604` and Mapbox `:2936-2964`.
- **Vehicles are keyed by `runId`**, one moving entity per run (V2-A03).
  - Mapbox keeps one GL source per run and calls `setData` when the path changes, instead of removing and adding per delivery (`:2480-2507`).
  - The dispatch ping fires only for a new **run**.
- **Unchanged by design:** the live-GPS show/hide stays outside signatures (Leaflet `:1354-1359`, Mapbox `:2363-2371`).
- **Comparators:** plain string equality only. A table-driven test changes each field and expects a new signature; changing money, clock ticks or GPS freshness must leave it unchanged.
- **Coordinate order:** branded `LngLat`/`LatLng` types (types only, zero bytes) in `geo-sim` and `run-progress`. Tests cover POINT-origin legs, junctions, bounds and simplification anchors in both engines.

---

## 7. Bundle: `/app/delivery` stays at or below 399.25 KiB, budget untouched

The gate counts the section chunk, its static imports, and the **larger** of the two map engines (`check-web-bundle-budget.mjs:262-279`), plus the `delivery` locale part (`:101`). Lazily imported code is not counted (`:213-218`). The entry chunk counts for every route: 162.19/165 KiB, and the settings route was already near the ceiling (`i18n/index.ts:76-83`).

| Change | Where | Counted? | Estimated Δ (brotli) |
|---|---|---|---|
| Replan panel, API client, conflict UI, preview overlay (reusing the existing `simRoute` prop in both engines) | new `RunReplanPanel.tsx` and `run-replan-api.ts`, imported only from the lazy RunInspector/RunCard | No | 0 |
| Replan and plan-status strings | new locale part `deliveryRun` with `withLocalePart` (the `ifoodDriver` precedent, `i18n/index.ts:84-92`) | No | 0 |
| Plan status chip, "Revisar a corrida" CTA | RunCard (already lazy, `RoutesDeliveries.tsx:248-255`) | No | 0 |
| `geo-sim` adapter over `runs[].progress`, minus `runKeyOf`, `groupRuns`, `indexRunStops` and the completion chain | `geo-sim.ts` | Yes | −0.4 to +0.3 |
| `runs` prop, run-keyed vehicle, pending-leg style | Leaflet chunk (the larger engine) and Mapbox wrapper | Yes | +0.3 to +0.5 |
| At most 5 map-level strings | `pt-BR.delivery` | Yes | +0.15 |
| Planner composition list (U05) and presence confirmation (C07) | `RoutePlannerPanel` (static) | Yes | +0.4 to +0.6 |
| Export `apiFetch`; options on `deliveryDispatch` | `lib/api.ts` (entry) | Yes, all routes | about +0.02 |
| Symmetric monotonic merge | `snapshot-monotonic.ts` | Yes | +0.05 |
| **Offset:** delete dock fallback C2 | `delivery-dock-views.ts` | removed | −0.25 to −0.4 |
| **Offset:** `DeliverySettlementModal` (`RoutesDeliveries.tsx:5576-5839`, click-only exception path, rendered at `:3222`) → `retryableLazyComponent` | section chunk | removed | −1.1 to −1.6 |
| **Offset:** `RouteSimulationPanel` (`:4654-4858`, rendered only with a chosen simulation address, `:2283`) → lazy | section chunk | removed | −0.7 to −1.0 |

About the estimates: I measured brotli q9 of comment-stripped source slices in this session. That is not a build, so the numbers are upper bounds. Settlement modal about 1.78 KiB, simulation panel about 1.18 KiB, the `geo-sim` 880-1286 block about 1.99 KiB, dock fallback about 0.42 KiB.

Gating rules:
- **Every sub-step records** the budget check output in `performance.md`.
- **It ships only if** `/app/delivery` is at most 399.25 KiB, the entry at most 162.24 KiB, and the settings route has not grown.
- **Lazy chunks may be prefetched on `pointerenter`, never at mount**, because the browser gate counts load-time transfers.
- **Portal budget:** at most +1.5 kB gzip over 25.00 kB for the courier JS.

---

## 8. Test plan by requirement

"Integration" means real Postgres, registered in `test/jest-integration.json`. For concurrency I use the one-sided gate pattern from `delivery-run-stock-lock.integration.spec.ts:540-610`.

| ID | Tests (all must be red first where a bug is confirmed, with the red output recorded in `execucao.md`) |
|---|---|
| **V3-RUN01** | **Integration:** two runs for the same courier with the same `dispatchedAt` stay two entries in `runs[]`, each with its own `progress`. A mixed legacy group is not merged (`DELIVERY_RUN_SPLIT`). The CLI counts exactly. **Web node test:** `planRuns` and `projectDockRuns` keep two runs apart. **Portal (inc3 3.4):** no mixing. |
| **V3-RUN02** | **Supertest:** after a new dispatch, `planUpdate` and ack from the old run don't carry over; ack with the old `runId` gets `COURIER_PLAN_STALE`. **jsdom:** drafts and the banner reset on a `runId` change. |
| **V3-RUN03** | Integration: the basis includes `attemptNo`; apply after a redispatch returns STALE. Portal: an ack for an old revision or attempt is refused. |
| **V3-RUN04** | **Unit:** `run-progress` table in §2.4. **Integration:** portal "Entreguei" through the real controller with a fake clock at 20:07 and at 20:18; the snapshot's `activeLeg.startsAt` equals A's fact; B is never marked by timer; at 20:25 `returnDueAt` = 20:34, with zero `settledAt`, `ExternalPaymentRecord` or cash rows. **Web:** Movement and `simulationArrived` for both engines' snippets, keeping `a-perna-seguinte-nasce-do-fato.test.mjs`. **jsdom:** B active right after A (V2-U18). |
| **V3-RUN05** | **Unit:** `ORDER_DIFFERS`, `PENDING_GEOMETRY`, and B's planned return never selected when the end is A. **Integration:** with a stubbed router, the return from A is derived after commit and `returnDueAt` comes from A; with a straight-only router there is no `returnDueAt` and the basis is PENDING. **Web:** no moto on store→A after B; no return line from B. **Portal:** next is A; the return legend names A. |
| **V3-RUN06** | **Integration:** dispatch A,B,C with distinct stub geometries → A delivered → cancel B through the real controller → progress next C, B→C rejected, `STOP_REMOVED`; then preview and apply give revision 2; C's leg starts at the GPS point or at A; B keeps `runId`; revision 1 retains B→C; money columns, promise and Bill are unchanged. **Web:** `run.path` contains no vertex of B→C beyond the junction, and there is no moto starting at B. |
| **V3-RUN07** | **Integration (a):** return from B, `UNCERTAIN` from the cancel time, C not visited, courier stays ON_ROUTE. **Integration (b):** after all stops are cancelled, courier status stays ON_ROUTE, the run is RETURNING in `runs[]` with `removed`, no return geometry is invented, and presence registration closes the loop (with inc4). **jsdom:** "Volte à loja com os pedidos A, B, C". |
| **V3-RUN08** | **Integration with gate**, preview then a concurrent (a) C lat/lng change, (b) unassign C, (c) A delivered, (d) another apply with a different key → each apply gets 409 STALE or PLAN_REVISION_CONFLICT with readable changes; the database is byte-identical for the run's stops and run row; a new preview then applies. Plus: replay with the same key; two applies racing produce one revision; `reportDelivered` concurrent with apply finishes with no deadlock; a dispatch with `expectedStopIds` whose readiness changed gets 409 with zero writes. **Post-commit:** a forced rollback emits no events. |
| **V3-RUN09** | **Integration:** `includeReturned` true or false, and A returned per stop, give identical `progress`. **Web:** `planRuns` fed a filtered subset plus the full `runs[]` produces the same active leg and `motionSignature`; two fresh plans from the same snapshot are identical (F5); Mapbox visibility pruning doesn't change `runPlan`. **Shared JSON fixtures** under `services/api/test/fixtures/run-progress/` are checked by jest and consumed by node tests (parity). |
| **V2-C05** | Same assertions as RUN06 and RUN07, plus: a refund goes only through `cancelDelivery`'s existing refund path; replan has no money writes. |
| **V2-U05** | Dispatch integration for `expectedStopIds`; web: the planner sends the displayed composition; Sinapse: `stopIds` from the suggestion. |
| **V2-M01, M02, M04, M09, M10, M11, M14, M15** | Node tests using the `window.__mawallMapDiag` counters: a refetch with no change gives zero `sourceGeometryRebuilds` and no ping. The leg change from A to B keeps the same vehicle entity. The return starts at the last fact, not tied to collect. GPS recent→stale→recent gives no duplicate moto. No replay after the tab was hidden. The replan panel closes when its run leaves `runs[]`. A duplicated `delivery.run.updated` gives one banner and one announcement. The pending label sits inside the marker wrapper. |
| **V2-M03, M05, M06, M07, M08, M12, M13, M16** | Regression suites re-run; replan UI respects reduced motion; captures stay separate from timing tests. |
| **Browser gate captures** | Central (`capture-delivery-evidence.mjs`): `corrida-revisar`, `replan-previa`, `replan-conflito`, `replan-sem-roteador`, `volta-fora-de-ordem`, `corrida-toda-cancelada`. Portal (`capture-courier-portal.mjs`): `rota-atualizada`, `parada-cancelada`, `reserva-proxima-saida`. Light and dark at 360×800. Fixtures (`apps/web/src/lib/testing/delivery-fixtures.mjs`) get `plan` and `progress`. |
| **Inventories and retention** | Route idempotency and authority inventories; `retention-policy.spec.ts` and the offboarding spec for the new model and columns. |

---

## 9. Sub-steps, each shippable green

1. **5.0 — Inventory and reproductions.**
   - Read-only legacy CLI and metric.
   - Red tests for RUN05, 06, 07b and 09 recorded (not committed red).
   - No behavior change.
2. **5.1 — Snapshot and physical-state contract (server, additive).**
   - `readRunSources` inside the RepeatableRead transaction.
   - `activeRunOf`.
   - `releaseCourierIfIdle` fix; runs with every stop cancelled on the road stay in `runs[]`.
   - Sinapse uses `activeRunOf` (A1).
   - `optimizeCourierRoute` writes with tenant scope and a version bump.
3. **5.2 — Schema and dispatch revision 1.**
   - Migration and retention/LGPD declarations.
   - Dispatch writes provenance and revision 1, plus `returnRouteSource`.
   - Optional `expectedStopIds` check.
   - Split `optimizeCourierRoute` into `planQueueOrder` and `persistQueueOrder`.
   - Inc3 trigger columns.
4. **5.3 — `run-progress` and server consumers.**
   - DTO `plan` and `progress`.
   - Portal `next`, `returnInfo`, removed stops (server side).
   - `returnDueAt` from the ORP; post-commit return derivation.
   - Tests for RUN04 and RUN05 on the server.
5. **5.4 — Web identity switch.**
   - Engines receive `runs[]`; delete C1–C3.
   - Split signatures; run-keyed vehicles.
   - Pending and straight rendering; symmetric merge.
   - **Bundle offsets** (settlement modal and simulation panel become lazy).
   - Node tests for RUN06 and RUN09 on the client; budget recorded.
6. **5.5 — Replan API.**
   - Preview and apply, lock helper, errors, audit and events, inventories.
   - Integration tests for RUN06, 07 and 08.
7. **5.6 — Central UI.**
   - Lazy `RunReplanPanel` and the `deliveryRun` locale part.
   - Divergence chip and CTA, conflict leading to a new preview, published/received/acknowledged display.
   - Planner composition list (U05 client).
   - **The C07 dispatch guard and presence confirmation ship in this step**, together with their UI.
   - Captures.
8. **5.7 — Portal.**
   - Parsing; banner region; cancelled and removed rows; reservation block.
   - Received and ack routes with supertest; jsdom tests; captures; portal size recorded.
9. **5.8 — Retirement and regression.**
   - Materialization `--apply` (dry-run first).
   - Update the architecture doc and `rastreabilidade.md` via `--write-trace`.
   - V2 M, C05 and U05 regression; `pnpm gate:local -- --required`; browser gate; spot benchmark for P02 and P04 (the bench script requires an idle machine).

**Prerequisites**
- inc2: `reportDelivered` runs in a transaction; post-commit announcements; lock order.
- inc3: 3.0 (`linkId` rename), 3.1 (`attemptNo` and the revision trigger), 3.4 (active-run grouping), 3.6 (the channel that wakes the portal).
- inc4: goods disposition, needed for the full RUN07 and INC03.

Without inc4, `goodsOnBoard` is a flag only.

---

## 10. Product decisions (recommended default in bold)

1. Default order when replanning: **keep the relative order**; optimizing is deferred to inc8.
2. Composition changes allowed in this increment: **only dropping stops that are already terminal**; adding or swapping stops later.
3. Acknowledgement: **explicit "Entendi", never blocking, emphasized at natural stops**. An implicit acknowledgement through the next command could be recorded separately; not recommended.
4. Return estimate without a router: **"pending" label, no `returnDueAt`**. The alternative is a labelled straight-line estimate that sets no alarms.
5. Straight legs on the map: **dotted "sem traçado", no animation**.
6. Remuneration: **replan never changes pay distances**. The preview shows the difference; the existing `actualReturnMeters` override at return remains the explicit path.
7. Dispatching while the previous run is RETURNING: **confirm presence inline**, which records `DISPATCH_ATTESTED` presence with no money. Refuse outright while it is ON_ROUTE.
8. Deriving the return automatically from the actual end stop: **yes** (it is an estimate, not a replan).
9. Preview validity: **5 minutes**.
10. Delete the client grouping fallback now: **yes**. Deploy the API before the web; the web treats missing `progress` as "no moto".
11. Store full leg geometry in each revision row: **yes**, with the same retention as `DeliveryOrder`.
12. Replan permission: **reuse `delivery.dispatch`**; a dedicated key is possible later.

## 11. Risks

- **Mapbox refactor.** Keying by run touches a 3,537-line file; ship it in small commits guarded by diagnostic counters.
- **Transaction held during routing.** The class-level ambient transaction remains around dispatch's routing, but no row locks are held after the split.
- **Revision-row growth and PII.** Covered by the retention entries.
- **Legacy data with two open runs.** `activeRunOf` picks the latest and flags it for the central.
- **Stale status line.** A received/ack stamp without a version bump can briefly show an older status on a stale poll; this is cosmetic and the next poll corrects it.
- **Trigger costs.** These come from inc3's design.

### Critical files for implementation
- `/home/user/MaWall/restaurant-os/services/api/src/delivery/delivery.service.ts` (dispatch `:3056-3728`, `readRunSources` `:1349-1402`, cancel `:4815-5011`, optimize `:5385-5561`), plus new `delivery-run-replan.service.ts` and `run-progress.ts` next to it
- `/home/user/MaWall/restaurant-os/services/api/src/delivery/cancel-delivery-within.ts` and `/home/user/MaWall/restaurant-os/services/api/src/delivery/courier-link.service.ts`
- `/home/user/MaWall/restaurant-os/services/api/prisma/schema.prisma` (plus the new migration and `data-retention/retention-policy.ts`)
- `/home/user/MaWall/restaurant-os/apps/web/src/components/delivery/geo-sim.ts` (with `LeafletDeliveryMap.tsx`, `MapboxDeliveryMap.tsx`, `delivery-dock-views.ts`, `snapshot-monotonic.ts`)
- `/home/user/MaWall/restaurant-os/apps/web/src/components/delivery/RoutesDeliveries.tsx` (lazy offsets, passing `runs[]`, planner composition) and `/home/user/MaWall/restaurant-os/apps/menu/src/courier/render.ts` (portal banner, with `api.ts` and `state.ts`)