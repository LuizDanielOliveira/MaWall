<!-- Projeto produzido por leitura do codigo (sem alteracoes) no HEAD indicado no texto. Os numeros de linha citados valem para aquele HEAD. Escrito em ingles pelo agente projetista; as decisoes adotadas estao em ../execucao.md. -->

I have enough evidence. Below is the complete design.

# Increment 8: Sinapse Chegada completion (V3-AI01 to AI10), design

**Baseline read:** branch `permis/gracious-albattani-ej9gob`, HEAD `7730d4a`, clean tree. Increments 2 (canonical physical completion) and 3 (identity and portal revision) are "em implementação" according to `docs/reviews/entregas-v3-2026-09-27/retomada.md`. Increments 4 to 9 have not started. Nothing below was executed. Every finding comes from reading the code, and I label each one as confirmed in code or inferred.

**Path legend.** I cite locations as `TAG:line`. Every tag resolves to an absolute path:

| Tag | Absolute path |
|---|---|
| ARR-SVC | /home/user/MaWall/restaurant-os/services/api/src/core-ai/arrival/arrival.service.ts |
| ARR-DATA | /home/user/MaWall/restaurant-os/services/api/src/core-ai/arrival/arrival-data.service.ts |
| ARR-CTL / ARR-DTO | /home/user/MaWall/restaurant-os/services/api/src/core-ai/arrival/arrival.controller.ts / arrival.dto.ts |
| ARR-Q / DLOG | /home/user/MaWall/restaurant-os/services/api/src/core-ai/arrival/arrival-quality.ts / decision-log.ts |
| MATRIX / PLANNER / CONTRACT | /home/user/MaWall/restaurant-os/services/api/src/core-ai/routing/directional-matrix.ts / run-planner.ts / plan-contract.ts |
| ORACLE | /home/user/MaWall/restaurant-os/services/api/src/core-ai/routing/run-planner.oracle.spec.ts |
| ROUTER | /home/user/MaWall/restaurant-os/services/api/src/delivery/routing-provider.ts |
| DSVC / DCTL | /home/user/MaWall/restaurant-os/services/api/src/delivery/delivery.service.ts / delivery.controller.ts |
| CANCEL / RUNSVC | /home/user/MaWall/restaurant-os/services/api/src/delivery/cancel-delivery-within.ts / delivery-run.service.ts |
| LOCKS | /home/user/MaWall/restaurant-os/services/api/src/database/transaction-locks.ts |
| SCHEMA | /home/user/MaWall/restaurant-os/services/api/prisma/schema.prisma |
| FF / FFS | /home/user/MaWall/restaurant-os/services/api/src/feature-flags/feature-flags.constants.ts / feature-flags.service.ts |
| ENV / RELCAP | /home/user/MaWall/restaurant-os/services/api/src/config/env.schema.ts / release-capabilities.ts |
| OUT / JOBS | /home/user/MaWall/restaurant-os/services/api/src/core-ai/outcomes/outcome.service.ts / services/api/src/background-jobs/background-jobs.types.ts |
| QUOTA | /home/user/MaWall/restaurant-os/services/api/src/public-store/quote-quota.store.ts |
| CARD / PROJ / DOCK | /home/user/MaWall/restaurant-os/apps/web/src/components/delivery/SinapseDepartureCard.tsx / sinapse-departures.ts / RoutesDeliveries.tsx |
| I18N-DEL / I18N-CORE | /home/user/MaWall/restaurant-os/apps/web/src/i18n/locales/parts/pt-BR.delivery.ts / apps/web/src/i18n/locales/pt-BR.ts |
| KDS-H | /home/user/MaWall/restaurant-os/apps/web/src/kds/kds-departure-hints.ts |
| SETTINGS | /home/user/MaWall/restaurant-os/apps/web/src/components/settings/SettingsCenter.tsx |
| BUDGET | /home/user/MaWall/restaurant-os/scripts/check-web-bundle-budget.mjs |

---

## 0. What V2 got right and must be preserved

- **Pure core.** The pure planner, matrix, quality, forecast and decision-log code stays. PLANNER already handles directional costs with full re-evaluation (PLANNER:43-50). It treats a null arc as a hard `MISSING_ARC` (PLANNER:578-604) and has a brute-force oracle (PLANNER:1473-1534). `evaluateAssignment` (PLANNER:1541-1577) can be reused for revalidation at apply time.
- **Honest data layer.** The data layer separates fact, forecast and absence. Null availability never becomes "now" (ARR-DATA:678-685). Scheduled and partner-logistics exclusions reuse the dispatch's own rules (ARR-DATA:294-328).
- **Decision log.** Dedupe by digest, reason codes, PII redaction (DLOG:118-136), and computation shared per branch (ARR-SVC:718-734).
- **Kitchen hints.** KDS hints never reorder the kitchen queue (KDS-H:15-18).

Everything below is additive. The pure core receives only optional inputs. When they are absent, behaviour is unchanged, so no existing spec changes.

---

## 1. Gaps per requirement

### V3-AI01: directed matrix, unreachable legs, null is not zero

**What exists.**
- `DirectionalMatrix` keeps both directions and allows `null` cells (MATRIX:17-42).
- The planner treats a null arc as a hard violation.
- The oracle exists, but its instances have **no null cells** (ORACLE:58-73).

**What is missing or defective.**
1. **There is no provider matrix at all.** The production matrix is a symmetric haversine estimate. Only cell `[0][j]` can come from the order's stored leg (ARR-DATA:1008-1058). The note even says "sem API de matriz no provedor" (ARR-DATA:1021-1025). `RoutingProvider` has only Directions and Isochrone, no Matrix call (ROUTER:218-390). In production, one-way streets therefore never reach the plan.
2. **"Unreachable" and "unknown" are the same thing.** `mergeWithEstimates` fills **every** provider null with a haversine estimate (MATRIX:187-229). When the provider says a leg has no route, that evidence turns into an invented number. Confirmed in code.
3. **Null becomes zero in the output (replan path).** On a null arc, `evaluateRun` sets `legSec = 0` and still emits `arriveAt` values (PLANNER:580-604). `planRuns` never keeps such runs, because construction rejects any candidate with a hard violation. `replanRemaining` does keep them for couriers already on the road. `PlannedStop.arriveAt` is non-nullable (CONTRACT:43), so the DTO shows "chegada ~HH:MM" computed with a zero-second leg. This is confirmed in code and matters for increment 5.
4. **Estimated arcs are not labelled per cell.** `ARC_ESTIMATED` is reserved and never emitted (CONTRACT:78-80). The decision digest includes only `matrixSource`, not a matrix version (ARR-SVC:809).
5. **Estimate speeds disagree.** The Sinapse estimate uses 25 km/h (ARR-DATA:102-103); the router's straight-line fallback uses 18 km/h (ROUTER:23-24).

### V3-AI02: router unavailable or quota exhausted

**What exists.**
- Directions uses a 6 s abort with no retry, falls back to a straight line labelled `straight`, deduplicates in-flight requests, and logs failures throttled once per minute per host (ROUTER:256-290 and 450-548).
- An atomic windowed quota store (Memory or Redis) already exists (QUOTA:43-74), used by public quotes.

**What is missing.**
- No budget, circuit breaker or 429/`Retry-After` handling for provider calls.
- No per-branch or per-day allowance.
- No `dataQuality` field that tells the operator why the matrix is estimated (disabled, unavailable, quota, circuit open).
- Nothing guarantees that provider latency stays off the 150 ms GET path; that becomes a real risk once a matrix API is added.

### V3-AI03: per-courier capacity

**What exists.** The planner honours per-courier `capacityUnits` and `maxStops` (PLANNER:68-81 and 522-535).

**What is missing.**
- These values are constants: 6 units and 4 stops for everyone (ARR-DATA:100-101 and 646-651).
- `Courier` has no capacity columns, only a free-string `vehicle` (SCHEMA:2525-2580).
- No UI. The unit is "unidades" with no meaning; it is really summed item quantity (ARR-DATA:844-851).
- Neither the DTO nor the reason codes carry load or limit numbers: the `STOP_UNPLACED` params have only `violation` and `stopId` (ARR-SVC:344-358).

### V3-AI04: expired readiness forecast while the courier is still out

**What exists.**
- An overdue courier return never produces `DEPART_NOW`. The suggestion requires `availableBasis === 'now'` (ARR-SVC:215-229) and emits `COURIER_RETURN_OVERDUE`.

**Defects, all confirmed in code.**
1. **The `DEPART_NOW` rule accepts forecast readiness.** The documented rule says "readyAt observado ou previsto ≤ agora" (ARR-SVC:72-78). `waitingStopIds` ignores `readyBasis` (ARR-SVC:181-191). An expired forecast is clamped to `ceilToMinute(max(forecast, now))` (ARR-DATA:997-1003). When `now` falls exactly on a minute boundary, `readyAt == now`, the stop counts as ready, and `DEPART_NOW` is offered on a forecast. The deeper problem is the rule itself: readiness must be *observed*. I have not reproduced this in a test.
2. **A present courier is not recognised.** After Recolher, a courier who already has ASSIGNED stops stays `ON_ROUTE`: `releaseCourierIfIdle` counts ASSIGNED as not idle (CANCEL:248-260, called from RUNSVC:875-886). `loadFleet` reads only open runs (`closedAt: null`, ARR-DATA:604-613). So the courier gets `availableAt: null` and drops out of the plan as "unknown", even though Recolher recorded their presence (`DeliveryRun.returnedAt`).
3. **Two readiness predicates.** Sinapse "observed" means all KitchenTickets are READY or DELIVERED (ARR-DATA:899-921). The dispatch guard checks `Order.status ∈ {READY, DELIVERED}` (DSVC:3124-3127). They can disagree.
4. **The canonical dispatch has no presence guard.** `dispatch()` never checks whether the courier is still on an open run (DSVC:3056-3667). This is also the V2-C07 gap.
5. **The screens do not say why the run is waiting.**
   - The card reads "pronto ~HH:MM" for a forecast, including a clamped expired one (I18N-DEL:426).
   - The KDS hint has `blocking` but no basis, and cannot say whether the courier or the kitchen is holding the run (ARR-DTO:127-135).
   - `WAIT_FOR_READY` is also used for a courier wait (ARR-SVC:298-306).

### V3-AI05: packaging and quality profiles reach the planner

**What exists.** `riskIndicator` supports profiles, incompatibilities and observed bands (ARR-Q:117-247).

**What is missing.**
- Production calls it with `packagingIds: []`, `profiles: []`, `observed: []`, permanently (ARR-SVC:957-971, note at ARR-SVC:154-155).
- There is no packaging or profile model in the schema (no "packag" model found).
- Load incompatibility between *different stops of the same run* is not evaluated anywhere. `riskIndicator` checks one stop at a time.

### V3-AI06: no quality sample

**What exists.** The core is honest: no profile gives UNKNOWN, `NONE`, `INSUFFICIENT`, and no rate below `minSamples` (ARR-Q:218-234).

**What is missing.**
- The DTO exposes only `quality: QualityLevel` (ARR-DTO:101-107). It has no limit, no minutes after ready, no sample size and no source.
- **Web label bug.** The card prints "confiança da previsão: {{quality}}" (I18N-DEL:459). The value is a *risk* level. Once profiles are wired, `LOW` risk would read as "low confidence", which inverts the meaning. It is hidden today only because the value is always UNKNOWN.

### V3-AI07: applying a suggestion vs a concurrent manual assignment

**What exists.** `ACCEPTED` writes only a JSON "reservation", checked under a per-branch advisory lock and only against other ACCEPTED decisions (ARR-SVC:614-688).

**What is missing.**
- **Manual assign and dispatch ignore that reservation completely.** Assign locks only its own row (DSVC:2747-2866). Dispatch does not check versions and uses a status-only CAS (DSVC:3646-3660).
- **No transactional application exists.** "Preparar despacho" records ACCEPTED and moves focus to the first card (CARD:483-503, DOCK:2765-2767).
- The existing batch assign is exactly the forbidden pattern: `Promise.allSettled(assign…)` in the browser (DOCK:1644-1670).
- **The planner ignores manual assignments.** Candidates are `PENDING|ASSIGNED`, but `courierId` is not read (ARR-DATA:183-229, 386). A plan can therefore move a stop that is already assigned to courier Y, and any honest apply would always conflict.
- **Deadlock risk.** Dispatch writes rows in `routeSeq` order (DSVC:3646-3660), while Recolher locks by id (RUNSVC:452-470). A new apply would lock by id. Overlapping sets in different orders can deadlock. Inferred, not reproduced.
- **ACCEPTED on OBSERVE decisions.** `recordAction` has no mode check (ARR-SVC:599-709). `decisionId` is returned even in OBSERVE (ARR-SVC:515). So an OBSERVE decision can be ACCEPTED and reserve stops.

### V3-AI08: accepted preview vs the run actually dispatched

**What is missing.**
- `ACCEPTED` never links to a run.
- `DeliveryRun` has no plan or decision columns (SCHEMA:3023-3082).
- **Manual dispatch re-orders the run.** It first calls `optimizeCourierRoute` (DSVC:3161-3163), which uses the *symmetric haversine* `optimizeRoute` (DSVC:5472). It then takes the courier's **whole** ASSIGNED set (DSVC:3177-3200) and silently skips non-ready stops (DSVC:3285-3332). Even if the operator reproduced the suggestion by hand, the dispatched order and composition can differ from what was approved.

### V3-AI09: two branches with different modes, plus a global kill switch

**What is missing.**
- The mode comes only from the environment: `SINAPSE_ARRIVAL_MODE`, where anything other than `ASSIST` means OBSERVE (ARR-SVC:486-491). The variable is not even declared in ENV (grep: no match).
- There is no per-branch mode and no OFF state. OBSERVE still writes `AiDecisionLog` rows.
- Tenant flags are a closed list without Sinapse (FF:1-7), and they are tenant-level booleans (FFS:77-94).
- `AI_MODE` (RELCAP:30) governs the LLM surfaces and must not be reused for the deterministic planner.
- No test proves that ASSIST changes nothing commercial or financial.

### V3-AI10: outcome linking a decision to physical facts

**What is missing.**
- `DecisionRecord.outcome` is always null. `withOutcome` and `arrivalOutcomeMetrics` exist (DLOG:218-226 and 316-329) but have no production caller.
- **The record lacks the predictions needed to score it.** Stored predictions are only plan and suggestion (ARR-SVC:880-906). Per-stop `readyAt` and `readyBasis` go only into the hashed inputs (ARR-SVC:788-815). P80 is dropped (ARR-DATA:998 uses only `readyAtP50`).
- **A reusable job pattern exists.** `OutcomeService` does CAS `jsonb_set` only for `operational_briefing` (OUT:413-467), under the scheduled `SinapseOutcomeEvaluate` job with a lease (JOBS:167-175).
- **Collection time is not a delivery time.** `DeliveryRun.returnedAt` is stamped with the Recolher `now` (RUNSVC:866-873), so it is an upper bound on the return, not the physical return time.

### Where Sinapse is wired in the web app

- **Dock.** The card is lazily imported (DOCK:256-266). It is mounted on the "Saídas" view **whatever the mode** (DOCK:2754-2770), so in OBSERVE the chunk still downloads and fetches, then renders nothing (CARD:46-58). This matters for the budget; see §2.7.
- **KDS.** `/kitchen/departure-hints` (ARR-SVC:537-592) feeds a badge. Its strings live in the **core** catalogue, which is in the entry bundle (I18N-CORE:672).

---

## 2. Data and config model (additive migrations)

All migrations are new tables, new enums, or nullable or defaulted columns. There is no backfill: a missing config row means today's constants. Every query carries literal `tenantId` and `branchId`, as `check-tenant-query-scoping` requires.

### 2.1 Mode and branch config (AI09, AI03 defaults, 20.2 policies)

```prisma
enum SinapseArrivalMode { OFF OBSERVE ASSIST }          // no AUTO, by construction
enum SinapseQualityPolicy { WARN ENFORCE }
enum SinapseLoadPolicy { WARN SEPARATE }
enum SinapseQualityObservation { OFF OCCURRENCES }
enum SinapseMatrixProvider { OFF MAPBOX }

model SinapseArrivalBranchConfig {
  id String @id @default(uuid())
  tenantId String
  branchId String
  revision Int @default(1)                    // If-Match
  mode SinapseArrivalMode @default(OBSERVE)
  defaultCapacityUnits Int @default(6)        // unit: ITEMS_APPROX (label, see PD8)
  defaultMaxStops Int @default(4)
  waitAtStoreForReadyMaxSec Int @default(900)
  serviceSec Int @default(180)
  pickupSlackSec Int @default(120)
  returnToStore Boolean @default(true)
  stationParallelism Int @default(2)
  prepFallbackMinutes Int @default(15)
  estimateSpeedKmh Int @default(25)
  qualityLimitPolicy SinapseQualityPolicy @default(WARN)
  loadCompatibilityPolicy SinapseLoadPolicy @default(WARN)
  qualityObservation SinapseQualityObservation @default(OFF)
  matrixProvider SinapseMatrixProvider @default(OFF)
  matrixDailyElementBudget Int @default(0)
  updatedBy String?
  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt
  branch Branch @relation(fields:[tenantId, branchId], references:[tenantId, id], onDelete: Cascade)
  @@unique([tenantId, branchId])
}
```

Add SQL `CHECK` ranges: capacity 1..50, stops 1..10, wait 0..3600, service 30..1200, slack 0..900, parallelism 1..20, fallback 1..120, speed 5..80, budget 0..100000.

**Effective mode.** The effective mode is the minimum of three layers (OFF < OBSERVE < ASSIST):

- **Global ceiling (environment).** `SINAPSE_ARRIVAL_MODE` is declared in ENV as `z.enum(['OFF','OBSERVE','ASSIST']).default('OBSERVE')`. This preserves today's behaviour when the variable is absent. OFF is the kill switch.
- **Tenant gate (existing flags mechanism).** A new key `SINAPSE_ARRIVAL_ASSIST_ENABLED` in FF, default `false`, audited through `recordMutation`. In `globalmentePermitida` (FFS:48-71) it is permitted only when the environment ceiling is ASSIST. If it is false, the tenant is capped at OBSERVE.
- **Branch.** `SinapseArrivalBranchConfig.mode`.

A pure function `resolveArrivalMode({env, tenantAssist, branchMode}) → {mode, limitedBy: 'ENV'|'TENANT'|'BRANCH'|null}` goes in a new `core-ai/arrival/arrival-mode.ts`. A Prisma loader lives next to it, taking the client as a parameter, so both `CoreAiModule` and `DeliveryModule` can use it without a DI cycle (the reason ArrivalController stayed in core-ai; see `core-ai.module.ts:94-101`). Read one row per compute; no cache, so no cross-instance staleness.

**Behaviour of each mode.**
- **OFF.** `departures` returns `{mode:'OFF', plan:null, suggestion:null, decisionId:null, stops:[], missing:['sinapse:off']}`. Hints return `[]`. **Nothing is written.** Apply and action are refused.
- **OBSERVE.** As today, plus `/action` now refuses decisions whose `record.mode !== 'ASSIST'` with 409 `SINAPSE_DECISION_NOT_SHOWN`.
- **ASSIST.** Suggestions and apply are enabled.

**Config endpoints** (in ArrivalController):

| Route | Permission | Behaviour |
|---|---|---|
| `GET /delivery/sinapse/config` | `delivery.view` | Returns effective values, the three layers, `revision`, and `source` (DEFAULT or BRANCH). |
| `PUT /delivery/sinapse/config` | `delivery.config.manage` | Partial body. `If-Match: "<revision>"` (428 if missing, 412 if stale). A `reason` of at least 3 characters is required when `mode` changes. Idempotency REQUIRED. |

On PUT:
- **Refusal.** Setting ASSIST above the ceiling returns 400, naming the limiting layer.
- **Audit.** In the same transaction, write `sinapse.arrival.config.changed` with before and after values (the `AuditLogService.createWithin` pattern; see `settings.service.ts:190-200`).
- **Notify.** After the real commit, emit realtime `delivery.sinapse.config.changed {revision}`. The prefix `delivery.` routes it to the delivery.view room.

### 2.2 Courier capacity (AI03)

- **Schema.** Add `Courier.capacityUnits Int?` and `Courier.maxStops Int?`. Null means "inherit the branch default". Add the same CHECK ranges.
- **API.** `UpdateCourierDto` and `CreateCourierDto` gain two optional fields with `@IsInt @Min @Max`, plus `null` to clear. The existing `PATCH /delivery/couriers/:id` path keeps its `delivery.courier.manage` permission.
- **Pay isolation.** The update must not touch `pay*` fields. The audit metadata lists the changed fields.

### 2.3 Quality and packaging (AI05 and AI06)

```prisma
enum SinapseQualityTarget { CATEGORY PRODUCT }

model SinapsePackagingProfile {
  id String @id @default(uuid())
  tenantId String
  branchId String
  name String
  maxMinutesAfterReady Int?          // null = no time rule
  tags String[] @default([])         // normalised upper-case, ≤8, ≤24 chars
  incompatibleTags String[] @default([])
  isActive Boolean @default(true)
  revision Int @default(1)
  updatedBy String?
  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt
  @@unique([tenantId, branchId, name])
}

model SinapseQualityRule {
  id String @id @default(uuid())
  tenantId String
  branchId String
  targetType SinapseQualityTarget
  targetId String                    // validated against Category/Product in the same tenant+branch
  packagingProfileId String?
  maxMinutesAfterReady Int?
  tags String[] @default([])
  isActive Boolean @default(true)
  revision Int @default(1)
  updatedBy String?
  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt
  @@unique([tenantId, branchId, targetType, targetId])
}
```

**Precedence per item:** PRODUCT rule, then CATEGORY rule, then none.
- Effective limit is the minimum of the non-null values in `rule.max` and `packaging.max`.
- Tags are the union of rule and packaging tags. Incompatible tags come from the packaging profile.
- A rule whose target was deleted is ignored and reported as `missing: quality:rule:<id>:target-missing`.

**Mapping to the pure core, with no change to `riskIndicator`.** The data layer resolves an effective profile per item and gives it a synthetic id, `profile:<hash(limit,tags,incompat)>`.
- `stop.packagingIds` is the set of those ids.
- `profiles` are `QualityProfile{packagingId: syntheticId, maxMinutesAfterReady, incompatibleWith: [ids of profiles whose tags intersect incompatibleTags]}`.

**Endpoints.** CRUD under `/delivery/sinapse/quality/packaging` and `/delivery/sinapse/quality/rules`. Reads need `delivery.view`; writes need `delivery.config.manage`, with If-Match revision, audit and idempotency.

### 2.4 Plan linkage on the run (AI07, AI08, AI10)

- **Columns.** Add to `DeliveryRun`: `planSource String?` (`'MANUAL'|'SINAPSE'`), `planDecisionId String?`, `planId String?`, `planStopIds String[] @default([])` (approved order), and `planDigest String?`.
- **Uniqueness.** Add a partial unique index in raw SQL: `(tenantId, branchId, planDecisionId) WHERE planDecisionId IS NOT NULL`. One run per decision.
- **Coordination with increment 5.** If increment 5 introduces a plan-revision table, these columns become revision 1's origin. The two owners must agree the names before either migration.
- **No preview table and no persisted preview geometry** (PD13). This avoids new personal-data columns in the retention scan (the `routeGeometry` precedent in `retention-policy.ts:1220-1225`).

### 2.5 Outcome (AI10)

```prisma
enum SinapseOutcomeStatus { OPEN FINAL }
enum SinapseOutcomeFollowed { APPLIED MANUAL_SAME MANUAL_DIFFERENT NOT_DISPATCHED UNKNOWN }

model SinapseArrivalOutcome {
  id String @id @default(uuid())
  tenantId String
  branchId String
  decisionId String @unique          // FK AiDecisionLog onDelete Cascade (inherits its retention)
  runId String?                      // actual run, no FK (composite SET NULL hazard, see SCHEMA:2971-2975)
  followed SinapseOutcomeFollowed
  status SinapseOutcomeStatus @default(OPEN)
  finalReason String?                // RUN_COMPLETED|RUN_CANCELLED|NOT_DISPATCHED|WINDOW_ELAPSED
  revision Int @default(1)
  factsDigest String
  stops Json                         // per stop: predicted / observed{at,basis} / absent / errors
  run Json                           // predicted vs actual courier and order; return {reportedAt, collectAt, basis}
  evaluatedAt DateTime
  finalizedAt DateTime?
  @@index([tenantId, branchId, finalizedAt])
}
```

The table holds only ids, times and numbers, with no PII. Declare it in `retention-policy.ts`, cascading from `AiDecisionLog`.

### 2.6 Decision record v2 (JSON only, no DDL)

- Bump `INPUTS_VERSION` to `sinapse.arrival.run-plan.v2` (ARR-SVC:153).
- `recommendation.stops[]` gains: `{id, version, readyAt, readyAtP80, readyBasis, forecastExpired, units, pinnedCourierId}`.
- `suggestion` gains `applicable: boolean` and `blockers[]` (§3.6).
- After an apply, the record gains `application: {runId, appliedAt, appliedBy, planDigest}`.
- The input digest adds `matrixDigest` and stop `version`.
- `storedRecommendation` (ARR-SVC:434-472) stays tolerant of v1 records.

### 2.7 Where the config UI lives, and bundle rules

**Settings route, not delivery.** Add a "Sinapse Chegada" tab to SETTINGS, loaded lazily as `lazy(withLocalePart("sinapse", () => import("./SinapseArrivalPanel")))`. This is the `ifoodDriver` pattern (DOCK:231-239).
- **Visibility.** The tab shows with `delivery.config.manage`. The courier-capacity table is editable only with `delivery.courier.manage`.
- **Sub-sections:**
  - Modo: three layers explained, mode radio, reason.
  - Regras de espera: wait, service, slack, return, parallelism, fallback, speed.
  - Capacidade: unit label, branch defaults, courier table with an "herdar" toggle and read-only vehicle.
  - Qualidade: packaging, rules, policies, observation.
  - Roteirizador: provider, budget, live status and usage read-only.
  - Resultados: read-only summary.
- **Settings bytes.** The only additions to the settings route at mount are the tab button and one string in the `settings` part.

**Delivery route: 0.75 KiB of headroom, and it must not rise.** The model counts only the static closure (BUDGET:201-217). The browser gate counts everything fetched at mount, and the card is fetched at mount on "Saídas". Rules:
1. No new static import in DOCK.
2. **Gate the card mount by mode.** The server adds `sinapse: {mode}` to the map snapshot (DSVC `readOverview`). The dock mounts `<SinapseDepartureCard>` only when `data.sinapse?.mode === 'ASSIST'`. OBSERVE and OFF branches, which I assume is the gate fixture, stop downloading the card chunk and its request.
3. Move `delivery.sinapse.*` (I18N-DEL:410-510, plus en-US) into new `pt-BR.sinapse.ts` and `en-US.sinapse.ts` parts, loaded with the card through `withLocalePart`. Keys stay the same; the delivery part shrinks.
4. The new apply dialog is a **click-time** chunk (`SinapseDispatchDialog`) imported from inside the card chunk. It reuses the `sinapse` part.
5. **No new methods on the shared `api` object.** Export `apiFetch` (`apps/web/src/lib/api.ts:217`) and write the calls inside the lazy chunks.
6. KDS additions go in the entry bundle (I18N-CORE). Limit them to two short strings and measure `entry JS`.

Measure with `scripts/check-web-bundle-budget.mjs` and the browser gate. Add a browser-gate ASSIST scenario (PD14) so ASSIST branches also stay at or under 400 KiB.

---

## 3. Applying a plan through the same canonical dispatch command (AI07, AI08)

### 3.1 Extract the canonical cores from DSVC; the manual paths delegate to them

| Core | Extracted from | Used by |
|---|---|---|
| `assignWithin(tx, {deliveryId, courierId, expectedVersion, actor, source})` | DSVC:2747-2866 (guards, CAS, audit) | manual `assign`, Sinapse apply |
| `departureEligibility(stops, facts, now)` (pure) | DSVC:3083-3129 and 3241-3332 (Order READY, partner logistics, scheduled window) | manual (skip semantics), Sinapse (all-or-nothing), **and ARR-DATA readiness** (fixes AI04 #3) |
| `measureRunLegs(origin, orderedStops)` | DSVC:3334-3400 | manual dispatch, Sinapse apply (called **before** locks) |
| `dispatchRunWithin(tx, {courierId, orderedStops, expectedVersions?, legs, changeFundCents, actor, plan?})` | DSVC:3427-3667 (door codes, `DeliveryRun`, per-stop CAS, courier ON_ROUTE, audit) | both paths |
| `assertCourierNotOnActiveRun(tx, courierId)` | new (PD4) | both paths |

**Rules inside `dispatchRunWithin`.**
- **Lock order.** Lock all composition rows `FOR UPDATE` sorted by **id** (LOCKS:51-67), then the courier row `FOR UPDATE` (new `lockCourierForUpdate` in LOCKS). This matches the Bill → Delivery (by id) hierarchy of Recolher (RUNSVC:452-470), because dispatch locks no Bill. It also removes the routeSeq-ordered write hazard (§1 AI07).
- **CAS.** Include `version` whenever `expectedVersions` is given.
- **routeSeq.** Write it explicitly from the given order.
- **Plan columns.** Fill the §2.4 columns when `plan` is given.

**What the manual `dispatch()` keeps:** its current phase-A behaviour (optimize, the courier's ASSIGNED set, skip-and-name), then it calls `dispatchRunWithin`.

**Manual `assign`** additionally takes the courier row `FOR SHARE` after the delivery row, in the same order. This serialises it with the apply's composition check without creating a cycle.

**Regression suites that must stay green:** `o-despacho-respeita-agenda-e-parceiro.spec.ts`, `a-rota-de-quem-ja-saiu-nao-muda.spec.ts`, `delivery-assign-cas.spec.ts`, `delivery-ambient-transaction.spec.ts`, and the collect integration specs.

### 3.2 Endpoint

`POST /delivery/sinapse/decisions/:decisionId/dispatch`

It lives in a new small `SinapsePlanDispatchController` inside **DeliveryModule**, because Delivery owns dispatch and importing CoreAi would risk a cycle.

- **Guards:** `JwtAuthGuard`, `PermissionGuard`, `ReleaseCapabilityGuard('DELIVERY_ENABLED')`.
- **Permissions:** `@RequirePermissions('delivery.assign','delivery.dispatch')`. The guard requires all keys (`delivery.controller.ts:508-510`).
- **Idempotency:** `@RequireIdempotency({scope:'delivery.sinapse-plan-dispatch', execution:'domain', receiptVersion:1})`. With `domain`, routing runs outside the transaction, and announcements go out after the *real* commit (roadmap 4.3).
- **Body:** `{ planId: string; courierId: string; stopIds: string[] /* ordered, 1..10, unique */; changeFundCents?: int 0..MAX_MONEY_INPUT_CENTS }`.
- **200 response:** `{ runId, decisionId, courierId, stops:[{id, sequence, legSource}], planDigest, replayed }`.
- **Errors:**
  - 404: the decision is not in this branch.
  - 409 `SINAPSE_MODE_NOT_ASSIST`, `SINAPSE_PLAN_EXPIRED` (existing code), `SINAPSE_PLAN_MISMATCH` (the body differs from the stored suggestion or plan order), `SINAPSE_NOT_APPLICABLE`.
  - 409 `SINAPSE_APPLY_CONFLICT {conflicts:[{stopId?, courierId?, code, current?}]}`. Codes:
    - stop state: `STOP_TAKEN`, `STOP_VERSION_CHANGED`, `STOP_CANCELLED`
    - readiness and logistics: `ORDER_NOT_READY`, `SCHEDULED_NOT_DUE`, `PARTNER_LOGISTICS`, `PARTNER_DRIVER_LIVE`
    - load: `CAPACITY`, `MAX_STOPS`
    - courier: `COURIER_NOT_PRESENT`, `COURIER_INACTIVE`, `COMPOSITION_CHANGED`
  - 409 `SINAPSE_ALREADY_APPLIED {runId}`: the partial unique index fired (P2002).

### 3.3 Flow

**Phase A: no transaction, no locks.**
1. Resolve the effective mode; it must be ASSIST.
2. Load the decision row (tenant, branch, type) and check:
   - `record.mode === 'ASSIST'`;
   - not expired (`createdAt + PLAN_TTL_SEC`);
   - `suggestion.kind === 'DEPART_NOW' && suggestion.applicable`;
   - the body equals `plan.id`, `suggestion.courierId`, and the order of `plan.runs[0].stops`.
3. If a completed receipt exists for the key, return it before spending on routing.
4. Call `measureRunLegs` for store→s1→…→sN→store in the **approved order**. Results come from the router cache or dedupe; on failure a leg becomes `straight` and is labelled.

**Phase B: kernel transaction.**

5. Take the advisory lock `sinapse-plan-dispatch-v1:tenant:branch`.
6. Lock the stops by id, then lock the courier.
7. Revalidate, all or nothing:
   - version equals `record.recommendation.stops[].version`;
   - status is PENDING, or ASSIGNED to the same courier;
   - `departureEligibility` is clear (strict mode, never skip);
   - there is no live partner driver;
   - the courier is active, not OFFLINE, and **present** (`courierPresence`: AVAILABLE, or no open run with DISPATCHED stops and a last run with `returnedAt` set);
   - the courier's ASSIGNED set is a subset of the composition, otherwise `COMPOSITION_CHANGED` (PD2);
   - `evaluateAssignment` with current units and the current effective capacity has no CAPACITY or MAX_STOPS violation;
   - no run already has this `planDecisionId`.
8. Call `assignWithin` for the PENDING stops, with audit `source: 'SINAPSE'`.
9. Call `dispatchRunWithin` with `plan: {source:'SINAPSE', decisionId, planId, stopIds, digest}`. The digest is sha256 of courierId, ordered stopIds, versions and the legs' geometry hashes.
10. Update the decision JSON with a CAS: `withOperatorAction('ACCEPTED')` plus `application`.

**Phase C: after commit.** Announce `delivery.updated` per stop and `delivery.run.updated`. Increment 2's post-commit hook applies here if it lands first.

**Idempotency semantics.**
- The kernel fingerprints the body.
- A domain error rolls back and the journal row is marked retryable (`idempotency.service.ts:762-829`). A retry re-executes and revalidates, so it is safe.
- A different key for an already-applied decision hits the partial unique index and returns 409 with the existing runId.

### 3.4 Planner pins, so plans respect manual assignments (PD5)

- **Snapshot.** Add `status` and `courierId` to `STOP_SELECT` (ARR-DATA:183-229).
- **Input.** `PlanStopInput.pinnedCourierId?: string`, an optional additive field.
- **In PLANNER:**
  - `buildCtx` sets `lockedToCourier` for pinned stops on non-onBoard couriers too.
  - `emptySolution` seeds pinned stops into their courier's sequence (PLANNER:837-853).
  - `freeGroups` already excludes locked stops.
  - relocate and swap already skip them (PLANNER:1020, 1081).
  - `evaluateRun` adds a hard violation when a pinned stop sits under another courier. **The oracle then honours pins automatically**, through the single cost function.
  - If the pinned courier is not in the input, the stop is unassigned with `NO_COURIER` and a detail.

This is an extension, not a rewrite: when the field is absent, behaviour is identical.

### 3.5 Legacy `ACCEPTED`

- `/action ACCEPTED` stays for older clients (V3-MIG01). It keeps its reservation check and is now refused on non-ASSIST decisions.
- The new card never calls it.
- The outcome derives `followed` from facts, never from ACCEPTED alone.

### 3.6 Suggestion contract additions (AI04)

- **`applicable` is true only when all of these hold:** mode ASSIST, `DEPART_NOW`, every stop's `readyBasis === 'observed'` (from the shared eligibility predicate: Order READY with the time taken from tickets), courier presence observed, and the plan not expired.
- **`DEPART_NOW` never comes from a forecast.** A forecast at or before now becomes `WAIT_FOR_READY` with blocker `KITCHEN_FORECAST_EXPIRED`.
- **`blockers[]`:** `{kind: KITCHEN_FORECAST | KITCHEN_FORECAST_EXPIRED | KITCHEN_UNKNOWN | COURIER_RETURN_FORECAST | COURIER_RETURN_OVERDUE | COURIER_UNKNOWN, stopId?, courierId?, at?}`.
- **KDS hint** gains `blockedBy: 'KITCHEN'|'COURIER'|'UNKNOWN'`.
- **Presence basis.** `availableBasis` gains `'returned'`, observed from the latest `DeliveryRun.returnedAt` when there is no open run with DISPATCHED stops. This fixes AI04 #2. `courierReportedReturnAt` alone yields `'reported'`: it is shown, but not treated as presence.
- **Other flags.** The stop DTO gains `forecastExpired`, and `SinapsePlannedStopDto.arriveAt` becomes `string|null`, null from the first `ARC_MISSING` onward. PROJ already handles a null `arriveAt`.

### 3.7 Web flow

- **Card (mount chunk).** When `applicable`, the primary button is **"Despachar esta corrida"**, which opens the click-time dialog. Otherwise it shows **"Ver na fila"** (focus only, **no ACCEPTED**) and "Agora não".
- **Dialog.** Shows courier, ordered stops (codes from the snapshot), load against the limit with its unit, stops against max, leg sources after the response, and an optional change-fund field.
- **Confirm.** POST with a stable per-gesture `Idempotency-Key`.
- **On 409.** Show the named conflicts, invalidate `["delivery","sinapse"]`, and offer the fresh suggestion. The client never falls back to per-stop assigns.

---

## 4. Provider matrix, budget, and directed tests with an oracle (AI01, AI02)

### 4.1 Pure-core additions (MATRIX)

- `DirectionalMatrix.cellSource?: ('provider'|'estimate'|'unreachable'|null)[][]` and `quality.unreachableArcs?`, both optional.
- A new `mergeProviderBlocks(estimate, blocks[])`:
  - a cell *covered* by a provider response with `null` stays `null` and becomes `unreachable`;
  - a cell *not covered* gets the labelled estimate;
  - counts are exact.
  
  `mergeWithEstimates` stays for backward compatibility, but ARR-DATA stops using it for provider data.
- Run provenance is computed in the service after planning: count estimated legs per run and emit `ARC_ESTIMATED {count}` in parallel `reasons` and `reasonCodes`. The planner itself is not touched.
- `dataQuality` gains `providerArcs`, `estimatedArcs`, `unreachableArcs`, and `matrixProvider:{status: DISABLED|OK|PARTIAL|UNAVAILABLE|QUOTA_EXHAUSTED|CIRCUIT_OPEN, until?, oldestCellAgeSec}`.

### 4.2 Adapter

`core-ai/arrival/arrival-matrix-provider.ts`: a Nest injectable with network access, kept outside the pure `routing/` directory. It sits in CoreAiModule next to ArrivalDataService, so there is no DeliveryModule import.

**Mapbox Matrix.** Request `annotations=duration,distance` with `sources` and `destinations` sub-blocks. **Never** send `fallback_speed`: it silently turns null into an estimate.

**Account checks, blocked until credentials are available.** Record these as a blocked verification, not an approval (V3-MIG06):
- profile availability (`driving` vs `driving-traffic`);
- coordinate limit per request (documented as 25, or 10 for traffic);
- rate limit;
- per-element billing;
- caching and storage terms.

Label the profile **"perfil carro; estimativa para moto"**. No motorcycle profile will be claimed.

**v1 scope:** the full matrix when there are no more points than the per-request coordinate limit. Otherwise request only the origin row and column, and estimate the rest.

### 4.3 Budget, circuit breaker, retries, cache

| Mechanism | Rule |
|---|---|
| Global ceiling | Environment `SINAPSE_MATRIX_MAX_ELEMENTS_PER_MINUTE` (default 0, meaning off) |
| Branch opt-in | `matrixProvider=MAPBOX` and `matrixDailyElementBudget>0` |
| Reservation | Atomic reservation of **elements** before each call, on the QUOTA `reserve()` contract, keyed `sinapse-matrix:<tenant>:<branch>:<day>` and `…:global:<minute>`. Move the store to a neutral `common/` file, because `scripts/check-public-store-isolation.mjs` likely forbids importing from public-store. |
| Retries | At most **1** retry, only for network errors or 5xx, with 250-750 ms jitter. Never retry 4xx. |
| 429 | No retry. The circuit opens for `Retry-After`, clamped to 60 s-15 min. |
| Circuit | Opens after 3 consecutive failures for 60 s, doubling up to 15 min. Half-open allows one probe. |
| Timeout | 6 s abort, as in ROUTER:450-472 |
| Concurrency | Single-flight per branch; process semaphore of 2 |
| Cache | Per directed cell, keyed by coordinates rounded to 4 decimals. TTL 10 min for traffic, 60 min otherwise. Age stored per cell. |
| Off the request path | GET `departures` builds the matrix only from cached cells plus estimates, then triggers a background refresh. The next poll picks up provider cells, and `matrixDigest` changes, so a new decision is written. Provider latency never touches the 150 ms planning budget (ARR-SVC:142). |
| Manual operation | Unaffected. Manual dispatch and apply use Directions with the labelled straight fallback. If Sinapse itself fails, the dock continues. |

### 4.4 Directed oracle test

A new `run-planner.directed-oracle.spec.ts`, pure and seeded, with 40 instances: n ≤ 6, m ≤ 2, asymmetric cells as in ORACLE:48-73, **plus 10-20% null cells**, including a forced one-way pair and an isolated unreachable stop.

Assertions:
1. **Feasibility agreement.** If `enumerateOptimal` returns a full feasible assignment, `planRuns` is FEASIBLE with every stop assigned and within 10% on travel. If the oracle returns null, the plan is not FEASIBLE and `unassigned` names `MISSING_ARC` or a capacity code.
2. **No leg crosses a null cell,** and every `travelSecFromPrev` equals the matrix cell exactly. It is never 0 between distinct points unless the provider said 0.
3. **Transposed matrix:** the order changes and the oracle agrees.
4. **Pins and capacity:** oracle and planner agree when pins and per-courier capacities are added.

In addition:
- MATRIX spec: `mergeProviderBlocks` distinguishes unreachable from unknown.
- Replan spec: `arriveAt` is null after `ARC_MISSING`.

---

## 5. Outcome recording keyed to physical facts (AI10)

**Service.** `core-ai/arrival/arrival-outcome.service.ts`, run as a fourth settled sub-cycle of `OutcomeEvaluationRunner.run` under the existing `SinapseOutcomeEvaluate` job (JOBS:167-175), with its lease and 5 min cadence. It does not depend on anyone opening a screen.

**Candidates** (bounded, batch cap 200): `sinapse.arrival.run_plan` decisions created between 48 h and 2 min ago where *any* of these holds:
- `operatorAction` is not null;
- a run has `planDecisionId = id`;
- the decision was **in force at dispatch**: the latest branch decision with `createdAt ≤ run.dispatchedAt` and `createdAt > dispatchedAt − PLAN_TTL`. This is the OBSERVE counterfactual.

Skip FINAL rows unless their facts changed within 7 days.

**Facts per predicted stop, each with a basis.** Read from DeliveryOrder, DeliveryRun and KitchenTicket, scoped by tenant and branch, with no Delivery module import.

| Fact | Source and rule |
|---|---|
| Ready | Observed: the time from tickets (the shared predicate) |
| Departed | `DeliveryRun.dispatchedAt` |
| Arrived | `arrivedAt`, basis `courier_report` |
| Delivered | **Increment 2's canonical physical completion time**: accepted time plus source (courier "Entreguei", or operator exception). **Never** `settledAt` and **never** `DeliveryRun.collectedAt`. If the only evidence is a legacy settlement without a physical report: `deliveredAt: null, absent: 'PHYSICAL_TIME_UNKNOWN'`. |
| Cancelled | `cancelledAt`, with `absent: 'CANCELLED'`. Cancellation time is not a visit. |
| Return | `courierReportedReturnAt` (basis `reported`) and `DeliveryRun.returnedAt` (basis `collect_upper_bound`) |

**`followed`.** Compare the suggested courier, composition and order with the actual run:

| Value | Meaning |
|---|---|
| APPLIED | The run carries this decision's `planDecisionId` |
| MANUAL_SAME | A manual run with the same courier, composition and order |
| MANUAL_DIFFERENT | The stops left in a different run, courier or order |
| NOT_DISPATCHED | None of the suggested stops departed |
| UNKNOWN | Not enough facts to decide (for example a legacy run without identity) |

**Metrics.** Reuse the currently unused DLOG helpers: `readyErrorSec`, `readyWithinP80`, `arriveErrorSec` split by matrix source, and `holdAfterReadySec`. The spec also asks for `departErrorSec` (planned `departAt` vs the actual dispatch), which is new.

**Idempotency.**
1. Serialise the facts canonically and hash them into `factsDigest`.
2. `INSERT … ON CONFLICT (decisionId) DO UPDATE … WHERE factsDigest <> EXCLUDED.factsDigest AND revision = $expected`, then `revision+1`. The same facts produce no write, and concurrent evaluators race on the CAS (OUT:434-467 pattern).
3. At FINAL, mirror a compact `outcome` into `AiDecisionLog.decisionData` with the same CAS `jsonb_set`.

**When a row is FINAL.** Every predicted stop is terminal (physically delivered or cancelled) and the actual run has returned, or 6 h have elapsed. Absences are listed. Late facts revise the row once per changed digest.

**Read side.** `GET /delivery/sinapse/outcomes/summary?from&to` (`delivery.view`) returns aggregates only:
- n and the `followed` breakdown;
- error P50 and P90 by `readyBasis` and by matrix source;
- P80 coverage `{covered, total, rate|null}`.

It makes **no savings or causal claims**, and the map snapshot never reads outcomes.

---

## 6. Test plan per requirement

- **Integration specs** run against the disposable Postgres and must be registered in `services/api/test/jest-integration.json`.
- **HTTP tests** follow `services/api/test/onda3-http.e2e-spec.ts` (AppModule, supertest, real guards, idempotency interceptor, ValidationPipe, `DELIVERY_ENABLED=true`) in a new `test/sinapse-arrival-http.e2e-spec.ts`.
- **Provider tests** use `services/api/test/provider-harness/scripted-transport.ts` and `harness-clock.ts`.

### V3-AI01: directed matrix
- Pure: the directed oracle spec (§4.4); MATRIX spec for `mergeProviderBlocks`, provenance and counts; replan spec for `arriveAt` null after a missing arc.
- Integration (`arrival-matrix.integration.spec.ts`): with an asymmetric scripted provider, the plan order follows the one-way costs; an unreachable leg leaves the stop unassigned with `MISSING_ARC` and `dataQuality.unreachableArcs=1`; the digest changes when cells arrive.

### V3-AI02: router down, quota exhausted
- Unit (scripted transport and clock):
  - a 429 with `Retry-After` opens the circuit and no call is made until it resets;
  - a 503 is retried at most once;
  - three consecutive failures open the circuit;
  - a timeout does not cause a retry storm;
  - an exhausted budget means zero calls and `QUOTA_EXHAUSTED`;
  - a malformed body gives `UNAVAILABLE` and never throws;
  - 100 concurrent `departures` calls produce at most one fetch in flight per branch.
- Integration and e2e (provider scripted to fail):
  - `departures` returns 200, labelled estimate, with `missing` naming `matrix:provider:*`;
  - **manual dispatch returns 200**;
  - apply returns 200 with `legSource:'straight'` shown.

### V3-AI03: per-courier capacity
- Unit: courier value, then branch default, then system default, with `capacitySource`; DTO ranges.
- Integration: couriers with capacity 2 and 8 and a 5-unit stop; the plan puts the stop on the 8-unit courier.
- e2e: `PATCH /delivery/couriers/:id` (guarded by `delivery.courier.manage`, 403 without it) changes the next plan; the run DTO shows `{unit:'ITEMS_APPROX', load, limit, stops, maxStops}`; pay fields are unchanged; the audit lists only capacity fields.
- Web pure: the dialog projection renders "5 de 8 itens (aprox.) · 1 de 4 paradas".

### V3-AI04: expired forecast, courier still out
- Pure `deriveSuggestion`:
  - a forecast with `readyAt ≤ now`, including `now` exactly on a minute boundary, is never `DEPART_NOW` and has `applicable:false`;
  - basis `returned` counts as present;
  - blockers are correct.
- Integration:
  - ticket IN_PREPARATION for 40 min against a 10-min rule, plus a courier ON_ROUTE whose return was due 5 min ago: the result is WAIT with `[KITCHEN_FORECAST_EXPIRED, COURIER_RETURN_OVERDUE]`, apply returns 409 `SINAPSE_NOT_APPLICABLE`, and the KDS hint says `blockedBy:'COURIER'`;
  - a courier collected with an ASSIGNED next stop is present in the plan.
- Web pure: the card reads "previsão vencida, ainda em preparo", never "pronto ~".

### V3-AI05: quality profile reaches the planner
- Integration:
  - a category rule of 10 min with a predicted 18 min after ready: quality goes from UNKNOWN to HIGH and a reason code is added;
  - a PRODUCT rule overrides the CATEGORY rule;
  - two stops tagged HOT and FROZEN in one run: WARN annotates, SEPARATE splits the run or leaves a stop unplaced with a named code;
  - `ENFORCE` changes the plan;
  - an assertion that `profiles` and `packagingIds` are non-empty whenever rules exist.
- Pure: planner enforcement flags, with the oracle respecting them.

### V3-AI06: no quality sample
- DTO and service: no profile gives `{level:'UNKNOWN', source:'NONE', limitMinutes:null, observedIssueRate:null, minSamples:20}`; a profile with fewer than 20 samples gives a rule-based level with no rate.
- Web pure: the label reads "risco na chegada", not "confiança".
- Extend `scripts/check-scientific-language.mjs` for the `sinapse` locale parts: forbid `°C`, "temperatura", and `%` (rates render as "N de M").

### V3-AI07: apply vs concurrent manual assignment (real Postgres, two connections, deterministic)
The test transaction holds a row lock to force the interleaving.
- (a) Manual assign of A commits first: apply returns 409, and nothing is written (A and B untouched, no `DeliveryRun`, courier AVAILABLE, decision action unchanged).
- (b) Apply commits first: manual assign gets the existing refusal.
- (c) Two overlapping applies: exactly one returns 200.
- (d) Manual assign of C to courier X during the apply: serialised on the courier lock; either 409 `COMPOSITION_CHANGED`, or C stays ASSIGNED and appears in no run. There is never a half-applied composition.
- (e) 50 iterations of apply vs manual dispatch on the same rows: no `40P01`.
- e2e: missing `Idempotency-Key` is refused; a replay returns the same body and one run; a user without `delivery.assign` gets 403; an OBSERVE decision gets 409.

### V3-AI08: accepted preview vs the dispatched run
Integration, after an apply:
- `DeliveryRun{courierId, planSource:'SINAPSE', planDecisionId, planStopIds == approved order}`, all stops share the same `runId`, and `routeSeq` runs 1..n in plan order;
- each stop's `routeGeometry` starts at the previous stop (or the origin) and ends at itself (scripted Directions keyed by from→to); the last stop's `returnGeometry` ends at the origin;
- `planDigest` equals the response digest;
- a spy proves `optimizeCourierRoute` is **not** called;
- `buildCourierRunView` (the portal) shows the same order.

Negative cases: a stop that stops being ready gives 409 and no run; a legacy ACCEPTED only gives `followed != APPLIED`.

### V3-AI09: two branches, different modes, kill switch
- Pure: truth table of `resolveArrivalMode` (18 combinations).
- Integration: branch A ASSIST and branch B OBSERVE; suggestions and hints only for A; apply on B returns 409; config revisions and audits are scoped per branch; a global OFF writes **zero** `AiDecisionLog` rows.
- e2e: `PUT` without `delivery.config.manage` gives 403; a stale If-Match gives 412; ASSIST above the ceiling gives 400.
- **No accidental automation.** Snapshot these before and after enabling ASSIST and running departures and apply; they must be unchanged:
  - release capabilities;
  - `BranchSettings` (`publicOrderAcceptsDelivery`, auto-accept);
  - `Branch.deliveryConfig`;
  - order `promisedAt` and prices;
  - `ChannelDriverRequest` rows, integration outbox rows, payments.
- Architecture spec (the `release-capability-boundaries.spec.ts` style): `core-ai/arrival/*` and `delivery/sinapse-*` do not import payments, integration writers or public-store price or promise writers.

### V3-AI10: idempotent outcome keyed to physical time
Integration:
- apply; "Entreguei" for A at 20:07 through the canonical increment-2 command; Recolher at 20:40. The outcome says `deliveredAt=20:07` with basis `courier_report`, and the return is basis `collect_upper_bound`;
- running the evaluator twice leaves one row and the same revision;
- cancelling B gives `absent:'CANCELLED'`;
- an IGNORED decision gives `NOT_DISPATCHED` or `MANUAL_DIFFERENT`;
- a late fact after FINAL raises the revision once;
- two concurrent evaluators produce one write.

**Regression.** Existing `arrival.service.spec.ts` (its `stop()` helper defaults to `observed` at spec line 44, so the AI04 rule change keeps it green), `arrival.integration.spec.ts`, and the dispatch, assign and collect suites.

---

## 7. Ordered sub-steps, each shipped green

Each sub-step ships its tests with the fix, plus updates to `criterios.json` and `rastreabilidade.md` (`node scripts/check-delivery-v3-criteria.mjs --write-trace`), the route-authority and idempotency inventories, and `execucao.md`.

1. **8.1 Pure-core honesty.** No migration.
   - `mergeProviderBlocks` and provenance; the directed oracle spec.
   - The `DEPART_NOW` rule requires observed readiness; `blockers` and `applicable`; `arriveAt` null after a missing arc.
   - Optional planner inputs `pinnedCourierId` and the enforcement flags, off by default.
   - Covers AI01 (pure) and AI04 (pure).
2. **8.2 AI04 data wiring.**
   - Shared `departureEligibility` predicate, used by both dispatch and ARR-DATA.
   - Presence from the returned run; `forecastExpired`; KDS `blockedBy`.
   - Readiness samples labelled `ticket-duration-approx` (20.3).
   - Card strings moved to the `sinapse` part, and the card mount gated by `sinapse.mode` in the snapshot. Measure the budget here.
3. **8.3 AI09 mode and config.**
   - Migration for `SinapseArrivalBranchConfig`; the ENV enum; the FF key; the resolver.
   - OFF writes nothing; `/action` refuses non-ASSIST decisions.
   - Config endpoints with audit and realtime.
   - Settings lazy panel, Mode and Regras sections.
4. **8.4 AI03 capacity.**
   - Courier columns migration; DTO; data layer; run capacity in the DTO; capacity reason params.
   - Settings capacity section.
5. **8.5 AI05 and AI06 quality.**
   - Profile migrations and CRUD; effective-profile resolution; `riskIndicator` fed; `qualityDetail` DTO.
   - WARN annotations and ENFORCE/SEPARATE in the planner.
   - Web label fix; language-check extension; Settings quality section.
6. **8.6 AI02 and AI01 integration.**
   - Matrix adapter, budget store moved to `common/`, circuit breaker, cache, background refresh.
   - `dataQuality.matrixProvider`; Settings router section. Default OFF.
7. **8.7 AI07 and AI08 apply.**
   - Extract the canonical cores; manual paths delegate, with id-ordered locks and the courier lock.
   - `DeliveryRun` plan-columns migration; the apply controller and service.
   - Card button and click-time dialog.
   - Concurrency, e2e and match tests.
   - Decide PD4 before this sub-step.
8. **8.8 AI10 outcomes.**
   - Outcome migration; evaluator sub-cycle; summary endpoint; Settings results section.
   - **Needs increment 2's canonical physical-completion contract merged.** If it is not, ship with the `PHYSICAL_TIME_UNKNOWN` rule and a blocked verification.
9. **8.9 Closure.**
   - A V3 Sinapse document that supersedes the V2 limits (R10).
   - Browser gate in OBSERVE and ASSIST; full `pnpm gate:local`.
   - Live-provider verification marked `blocked` without credentials.
   - Section 20.6 (capacity at intake, OBSERVE-only) recorded as deferred, with its reason (PD15).

---

## 8. Product decisions (recommended defaults)

| # | Decision | Recommended default |
|---|---|---|
| PD1 | Apply flow | A single gesture, **"Despachar esta corrida"**, when `applicable`. **"Preparar saída" (early assignment and pinned reservation) is deferred** until increment 3/5 define the "próxima reserva" contract. |
| PD2 | The courier gained an extra ASSIGNED stop after the decision | 409 `COMPOSITION_CHANGED` and a fresh suggestion. Never dispatch or skip it silently. |
| PD3 | A stop is not ready at apply time | All or nothing (409). The manual path keeps its skip-and-name behaviour. |
| PD4 | Presence guard in the **shared** dispatch core, for manual dispatch too (V2-C07) | Yes: 409 `COURIER_ON_ACTIVE_RUN` when the courier has an open run with DISPATCHED stops. **Needs owner sign-off; this changes manual behaviour.** |
| PD5 | Sinapse respects manual assignments | Yes, with pins. |
| PD6 | Mode layering: environment ceiling × tenant flag × branch | Environment default OBSERVE; tenant flag false; branch OBSERVE. **Rollout note:** any environment currently on `ASSIST` drops to OBSERVE until the tenant flag and branch mode are both set. |
| PD7 | Paid matrix calls | OFF globally and per branch. Opt-in with a daily element budget; car profile, labelled; never `fallback_speed`. |
| PD8 | Capacity unit | `ITEMS_APPROX`, labelled as an approximation. `BAG_SLOTS` later, from packaging slots. |
| PD9 | Quality and load policy | WARN (annotate). ENFORCE and SEPARATE are opt-in. |
| PD10 | Quality observation | OFF. When on, based on occurrences (depends on increment 4) and shown as "N de M", never %, never temperature. |
| PD11 | Outcome scope and windows | Applied, answered, or in force at dispatch; 6 h to finalise; 7 days for late facts. |
| PD12 | Permissions | Apply: `delivery.assign` + `delivery.dispatch`. Config and profiles: `delivery.config.manage`. Courier capacity: `delivery.courier.manage`. Summary: `delivery.view`. |
| PD13 | What "approved geometry" means | Courier, composition and order are approved. Legs are measured at apply time for exactly that order and labelled by source. No persisted preview geometry, so no new personal-data column. |
| PD14 | Budget gate | Add an ASSIST browser-gate scenario. |
| PD15 | Section 20.6 (capacity at quote and accept) | Defer; later OBSERVE-only logging; never change price, radius or promise. |
| PD16 | Estimate speed | Per-branch `estimateSpeedKmh`, default 25. Do not change the router's 18 km/h straight line (it is a money path) without a separate decision. |

---

## 9. Risks and dependencies

- **Increment 2** defines the physical-time and post-commit contract that AI10 and the Phase C announcements rely on. Coordinate the field names before 8.8.
- **Increment 5** owns plan revisions. Agree on the `DeliveryRun` plan columns before either migration.
- **Ambient transaction.** Keep routing out of the transaction (`execution:'domain'`). Verify that the kernel's receipt lookup can short-circuit a replay before legs are measured.
- **Budget.** The actual byte deltas cannot be verified without a build. The mount gating in §2.7 is expected to free several KiB in OBSERVE fixtures, but this must be measured.
- **Multi-instance.** The matrix cache and in-flight dedupe are per process. The shared Redis budget bounds the spend. A Redis cell cache is an optional follow-up.
- **Unverified findings.** The minute-boundary `DEPART_NOW`, the deadlock ordering and the replan zero-leg display are confirmed in code but not yet reproduced. Each sub-step's tests should reproduce them before claiming a fix.

### Critical Files for Implementation
- /home/user/MaWall/restaurant-os/services/api/src/core-ai/arrival/arrival.service.ts
- /home/user/MaWall/restaurant-os/services/api/src/core-ai/arrival/arrival-data.service.ts
- /home/user/MaWall/restaurant-os/services/api/src/delivery/delivery.service.ts
- /home/user/MaWall/restaurant-os/services/api/src/core-ai/routing/run-planner.ts
- /home/user/MaWall/restaurant-os/services/api/prisma/schema.prisma