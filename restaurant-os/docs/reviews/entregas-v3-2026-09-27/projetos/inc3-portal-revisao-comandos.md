<!-- Projeto produzido por leitura do codigo (sem alteracoes) no HEAD indicado no texto. Os numeros de linha citados valem para aquele HEAD. Escrito em ingles pelo agente projetista; as decisoes adotadas estao em ../execucao.md. -->

# Increment 3 design: run/attempt identity, portal revision, command envelope, sync channel, localized DOM

I read the code; nothing was modified. A few findings change what increment 3 has to cover.

## 0. Findings that shape the design

- **Name collision.** `CourierRunContext.runId` is the *CourierRunToken* id, not `DeliveryRun.id`. It is set at `courier-link.guard.ts:95` and used at `courier-link.service.ts:690,941,1005,1630` and `courier-link-public.controller.ts:270,487`. Rename it to `linkId` before `runId` enters the DTO.
- **`readRun` mixes runs.**
  - It selects every open stop by `courierId` (`courier-link.service.ts:605-660`) and never groups by `DeliveryOrder.runId`.
  - It runs about 6 separate statements with no snapshot.
  - Its POST path runs *inside* the idempotency kernel transaction: `return this.readRun(run, now)` at :1046, :1425, :1510.
- **Deterministic keys are shared across couriers and attempts.**
  - `IdempotencyKey @@unique([tenantId, scope, key])` (`schema.prisma:5289`) has a 24 h TTL (`idempotency.service.ts:181`).
  - The fingerprint includes `courierId` (controller :485).
  - So a stop reassigned to another courier hits `IDEMPOTENCY_FINGERPRINT_MISMATCH`, and a re-dispatched stop replays the old `{ok:true}` receipt without executing. This is V3-RUN03 in practice.
- **No existing column orders the projection.**
  - `DeliveryRun.version` (`schema.prisma:3032`) is the collect CAS and is only bumped by collect/return (`delivery-run.service.ts:954`, `delivery-run-return.ts:113,247,258`).
  - `DeliveryOrder.version` is not bumped by arrive, code verification or return report.
  - `Bill` has no version (`schema.prisma:3532`).
  - There is no attempt counter.
- **Existing infrastructure I can reuse.**
  - Precedent for DB triggers that bump a revision: `migrations/20260714120300_onda3_integration_replay_reconciliation/migration.sql:673-701`.
  - Precedent for RepeatableRead snapshot reads: `delivery.service.ts:1546`.
  - Documented lock order bill → delivery: `delivery.service.ts:4002`.
  - `pg@8.21` is already a dependency and there is no pooler, so LISTEN/NOTIFY is viable.
  - The socket.io gateway is JWT-only, websocket-only (`realtime.gateway.ts:79-93`).

## 1. Server revision contract

**Options evaluated**

- **(a) Vector `{runId, runVersion, stops:{id:version}}` from existing columns.** Wrong today: arrive, code verification, return report, Bill and ticket changes don't bump any of these. It also can't order two different runs, and can't tell a removed stop from one not yet added.
- **(b) Per-run revision column bumped in application code.** The writer list is long and crosses domains (listed below), so a forgotten bump silently lets a lagging read regress. Per-run scope also can't order run A against run B, or cover ASSIGNED stops that have no run yet.
- **(c) Recommended: a per-portal-scope revision maintained by the database.**
  - New table `CourierPortalRevision(tenantId, branchId, courierId PK, revision Int, updatedAt)`. Use `Int`, not BIGINT, so Prisma never returns a BigInt that JSON can't serialize.
  - Bumped by `CREATE CONSTRAINT TRIGGER … AFTER INSERT OR UPDATE OF <projection columns> … DEFERRABLE INITIALLY DEFERRED FOR EACH ROW`. The trigger runs `INSERT … ON CONFLICT DO UPDATE SET revision = revision + 1`, then `pg_notify('courier_portal', tenant:branch:courier:rev)`.
  - Deferred means the revision row lock is taken at commit, after every bill and delivery lock, so it can't join a cycle with the bill → delivery order.
  - When a reassign touches OLD and NEW `courierId`, lock the two rows sorted by id.
  - This is one monotonic counter per courier. It orders every projection of that portal, including the move to a new run, so a high revision on one run never blocks the next. `runId` becomes identity only, not ordering.

**Tables and columns the triggers cover.** Each writer below is covered structurally, and each needs a table-driven test row:

- **DeliveryOrder**
  - Columns: status, courierId, runId, attemptNo, routeSeq, address/customer fields, items, totals, payment*, arrivedAt, courierReported*, deliveredAt, settledAt, returnedAt, returnDueAt, cancelledAt, deliveryCode*, courierDeclared*.
  - Writers: `delivery.service.ts` assign :2830, reassign :2963, dispatch :3647, settle :4104/:4290, settlePartnerPaid :4499/:4518, waive :5091, unassign :5219, optimize :5540, create :5865.
  - More writers: `delivery-run.service.ts:516`, `delivery-run-return.ts:100`, `cancel-delivery-within.ts:201`, courier-link :1022/:1103/:1138/:1288/:1351/:1380/:1455.
  - External writers: `channel-order-review.service.ts:707/942/1171/3028/3523`, `integration-sync.service.ts:6183`, `public-order-inbox.service.ts:1773`, `tenant-lifecycle.service.ts:943`.
- **DeliveryRun** (returnDueAt, courierReportedReturnAt, returnedAt, collectedAt, closedAt, settlementPendingReason, changeFundCents): `delivery.service.ts:3634`, `delivery-run.service.ts:503/944`, `delivery-run-return.ts:137/237/252`, courier-link :1398/:1495.
- **Bill** (totalCents, paidCents, status), resolved through `orderId` → DeliveryOrder in scope. This is what captures V3-PAY06.
  - Writers: `bills.service.ts:773/963/1158/2672/2860`, `delivery.service.ts:4284`, `orders.service.ts:2534/3048`, `integration-sync.service.ts:6394`.
  - For `table-sessions.service.ts:1018/1476/1486` the trigger is a no-op, because no DeliveryOrder matches.
- **PublicOrderTicket** (paymentIntent, cashTendered/Change, customerNote, addressReference): `public-order-inbox.service.ts:599/730/997/1465/1929/2134`, `public-order-expiry.service.ts:309`, `tenant-lifecycle.service.ts:937`.
- **Courier** (name, status, isActive).
- **Increment 4:** DeliveryIncident.
- **Deliberately excluded, because GPS must evolve separately (V3-SYN09):**
  - CourierRunToken: lastLatitude, lastSeenAt, tracking. Tracking keeps its own client `trackingRevision` guard.
  - CourierDeliveryTrace.

**Consistent reads.** Wrap the operational part of `readRun` (:573-737 plus the revision row) in `$transaction(…, { isolationLevel: RepeatableRead })`. That makes (revision, content) exact. Move the `lastSeenAt` write (:689) outside the snapshot and throttle it.

In the controller, `command()` (:470-499) should:
- have the handler return only `{outcome}` and store `{ok:true, outcome}` as the receipt;
- after the kernel resolves (committed), call `readRun` post-commit for both first response and replay;
- return the view plus `command`.

This also stops the heavy read from holding the write transaction.

**Lagging read (V3-SYN03).** A snapshot started later but served stale carries a lower revision, and the client drops it. The rule applies no matter which instance, retry or cache produced the read.

**DTO additions** to `CourierPortalView` (`courier-link.service.ts:208-235`) and `CourierPortalStop` (:139-190):

```ts
sync: { revision: number; channel: 'changes-v1' | null };
run: { id: string | null; dispatchedAt: string | null; legacy: boolean; … };
stop.attempt: { runId: string | null; no: number };
command?: { outcome: 'applied' | 'already-applied' | 'replayed'; target: {…} };  // POST responses only
```

**Parsing** in `apps/menu/src/courier/api.ts`:
- Extend `CourierRunView` (:283-305), `parseStop` (:592-647) and `parseRunView` (:736-787).
- Every new field is optional (`null` when absent), matching the existing compatibility rule.
- Add an `int()` helper that rejects non-integers.
- `runViewSchema` (:789) stays an object with the same parse function; bump the id to `v2` if you like, since only api.ts references it.

## 2. Client state machine (`state.ts`)

Replace `busy` (:126) and `app.ts`'s `loading` flag (:134) with:

```ts
sync: { generation; loadingSnapshot; connection: 'connecting'|'live'|'polling'|'reconnecting'|'offline';
        revision: number|null; runId: string|null; lastSyncedAt: number|null; commandEpoch: number };
commands: readonly ActiveCommand[];  // ≤1 unresolved per target
ActiveCommand = { envelope: Readonly<CommandEnvelope>; phase: 'sending'|'confirmed'|'refused'|'uncertain'|'reconciling';
                  tries: number; error: {kind, code}|null };
CommandEnvelope = { intentId; kind: 'arrive'|'deliver'|'code'|'return';
                    target: { deliveryId|null; runId|null; attempt|null; code: string /* for notices */ };
                    key; body /* frozen */; baseRevision; generation };
```

"Preparing" is the pure `buildEnvelope()` step. `busy` becomes the derived selectors `commandFor(state, kind, id)` and `canStart(state, kind, target)`. `canStart` is false when any command is sending or reconciling, or when an unresolved command has the same target. `return` is also blocked by any unresolved deliver.

**Reducer rules** (replace `view` :409-460, `busy` :502, `action-failed` :504-515, `code-failed` :561-580):

```
admissible(s, view, startedEpoch):
  rev = view.sync?.revision ?? null; cur = s.sync.revision
  if rev !== null && cur !== null → rev >= cur          // across runIds too (courier-scope counter)
  if rev === null && cur !== null → false               // older API answered after a newer one
  return startedEpoch >= s.sync.commandEpoch            // legacy fallback only (old API during deploy)

'snapshot' {view, generation, startedEpoch}:
  if generation ≠ s.sync.generation || phase==='gone' → s                                 // SYN08
  if !admissible → {…s, sync.loadingSnapshot:false}                                        // SYN01/03
  applyView(s, view)                                     // NEVER touches s.commands        // SYN02

applyView: view, revision, runId; notice cleared only if it is a connection notice (15.1);
  drafts/errors kept per (deliveryId, attempt) via keepForStop (:661) extended;
  runId changed → drop all drafts (RUN02); stop payment basis changed while draft exists →
  drop declarationDraft + in-card "O pagamento mudou…" (SYN06/PAY06)

'command-response' {intentId, view, outcome}:
  next = admissible ? applyView(s, view) : s
  cmd missing or other generation → next
  remove cmd; commandEpoch+1; notice from cmd.envelope.target.code, never nextOpenStop(view) (CMD07)

'command-failed' {intentId, kind, code}:
  classify: 404→gone | 4xx domain code / 429 → refused (drop cmd, in-card error)
          | network/timeout/5xx/IDEMPOTENCY_COMMAND_PENDING/malformed-200 → uncertain|reconciling (envelope untouched)
```

**`app.ts` changes**
- `accept()` (:313-327) → dispatches `snapshot`. Keep the `trackingRevision` handling.
- `load()` (:419-441) → `readSnapshot(reason)`:
  - Single-flight, with a `rerun` flag so a hint that arrives mid-read triggers one more read (V3-SYN04).
  - Captures `{generation, startedEpoch}` and uses an AbortController.
- `act()` (:448-501) and `verifyCode()` (:513-557) → `startCommand`, `sendEnvelope`, `reconcile(intentId)`.
- The post-success focus (:466-478) only moves if focus was still inside the target card.
- `gone()` (:329) → `generation++` and abort requests in flight.
- Click handlers (:655-726): add a `reconcile` action.

## 3. Command envelope and idempotency

- **Intent id.** 128-bit hex from `crypto.getRandomValues`, reusing the logic of `freshIdempotencyKey` (api.ts:497-509). It is minted once per explicit gesture.
- **Key.** `courier.v2.<kind>.<runId|legacy>.<deliveryId|run>.<attempt>.<intentId>`, about 135 characters, within `IDEMPOTENCY_KEY_PATTERN` (:439). It replaces `idempotencyKeyFor` (:462-475) and the random code key.
- **Body.**
  - arrive: `{runId, attempt}`
  - deliver: adds `paymentMethod`, `tenderedCents`, `paymentBasis`
  - code: `{runId, attempt, code}`. The code stays out of the kernel fingerprint, as it is today.
  - return: `{runId}`
  - The body is `Object.freeze`d. A resend reuses key and body byte for byte; editing a draft never touches it (V3-CMD02/03).
- **Uncertain UI** (strings.ts; stop using `actionFailed` at :323 for network outcomes):
  - "Sem confirmação do envio. Ainda não sabemos se o restaurante recebeu." plus a **Conferir envio** button.
  - Reconciling: "Conferindo com o restaurante…".
  - Stale refusal: "Esta entrega mudou (outra tentativa ou corrida). A tela foi atualizada."
  - Inputs of the target stay disabled and show the sent values.
- **Reconciliation** runs on focus, visibility, a channel wake, or the button:
  1. If the admitted view shows the effect on the same attempt → confirmed by observation (no repeated sound).
  2. If the attempt or run changed → refused-stale, no resend.
  3. Otherwise resend the identical envelope, with backoff of 1/2/4/8 s for `COMMAND_PENDING`, up to 5 tries, then stay uncertain.
- **No persistence.** Envelopes are not written to storage; the D02 test (`journey-app.test.ts:488-489`) forbids it. After F5 the server view decides, and a new tap is domain-idempotent.

**Server changes for attempts**
- Schema: `DeliveryOrder.attemptNo Int @default(0)` (additive, no backfill; 0 means legacy). `dispatch` sets `attemptNo: { increment: 1 }` in the data block (`delivery.service.ts:~3582`); increment 4's retry bumps it again. `runId` already changes per dispatch (:3632), and `unassign` nulls it (:5237).
- DTOs (`courier-link.dto.ts`): optional `runId` (uuid) and `attempt` (int) on arrived, delivered, code and a new return DTO.
- Controller: add them to the fingerprint `request` (:326, :360, :425, :453).
- Service `assertCurrentAttempt(delivery, cmd)`, called in `reportArrived` / `verifyDeliveryCode` / `reportDelivered` after `findOwnDelivery` (:1547, which also selects `attemptNo`):
  - Mismatch → 409 `COURIER_STOP_ATTEMPT_STALE {current:{runId, attempt}}`, even with a valid token (V3-RUN03).
  - No attempt sent and `attemptNo > 1` → 409 `COURIER_CLIENT_OUTDATED`, so old clients can't reach a new attempt (§22).
- Add `attemptNo` to the CAS `where` (:1288). A second device gets `already-applied` plus the view (V3-CMD08).
- Scope `reportReturn` (:1436) to `runId` when one is provided.
- Optional in this increment, required in increment 4: `paymentBasis` mismatch → 409 `COURIER_PAYMENT_BASIS_CHANGED` (V3-PAY10).

## 4. Sync channel (9.2)

**Recommendation:** long-poll `GET /public/v1/run/:token/changes?after=<revision>`. Choose it over socket.io, which needs a JWT, a second gateway and about 15 KB of client, and over SSE, which needs HTTP/1.1 slots, edge buffering care and in-stream revocation polling.

**Server**
- Add the route to the same controller behind the same guards and the uniform 404, with its own `@Throttle` of 20/min.
- `CourierPortalSignals` service: a dedicated `pg.Client` runs `LISTEN courier_portal` with reconnect backoff and a per-instance waiter cap (503 + Retry-After when full).
- If current revision > `after`, reply immediately. The cursor comes from the displayed view, so there is no snapshot/subscribe gap (V3-SYN04).
- Otherwise hold up to 25 s, with a DB re-check every 10 s in case a NOTIFY is lost. Clean up on `req.on('close')`.
- The response carries only `{revision, serverNow}`; the client then reads the view under current authorization.
- **Revocation (V3-SYN07):**
  - A trigger on `CourierRunToken` (revokedAt, expiresAt) and on `Courier.isActive` notifies `revoked:<linkId>`.
  - The waiter re-validates the token and answers 404, so the client goes to `gone` and clears everything.
  - Expiry is enforced by the guard on every cycle (≤ 25 s).
- Register the route in `route-authentication-contract.spec.ts:187-208`. As a GET it needs no idempotency policy.
- The channel is advertised through `view.sync.channel`. A new client talking to an old API never starts it, so it can't mistake a missing route's 404 for revocation.

**Client (new `sync.ts`, injectable timers)**
- Long-poll timeout ≈ 35 s; this needs its own timeout class because `read` is 12 s (`http-contract.ts:14-20`).
- On network errors, back off with full jitter (1 s up to 30 s). After 3 failures, go to `polling`: GET every 15 s, growing ×1.5 up to 60 s with ±20 % jitter, and retry the channel every 60 s.
- Pause while hidden.
- `pagehide` (extend :848) aborts the request and clears timers. A new `pageshow` handler with `persisted` resumes, guarded by `generation` plus a running flag so only one loop exists (V3-SYN12).
- Connection states and labels: "Conectado", "Atualizado há N min", "Reconectando…", "Sem conexão — mostrando a última leitura". Only claim "Conectado" after a revision has been observed.

**Ship as its own sub-step (3.6).** Revision, state machine and localized DOM stand on their own.

## 5. Localized DOM (15.1)

Keep full-root replacement only for phase changes (loading, ready, gone, failed) and for opening/closing the journey view (`app.ts:202`). Everything else goes through a new `patch.ts`:

- **Region tree.** `renderApp` (`render.ts:999-1037`) becomes `renderRegions(state, env)`, returning `[{key, html}]` for header, nav, sync status, notice, overview, return, and each stop keyed by `deliveryId:attempt`. Keys are validated with `SAFE_ATTR` (:657); elements are matched by comparing `dataset.key`, never by building selectors from server text.
- **Unchanged regions are skipped.** Keep the last HTML per element in a `WeakMap<Element,string>`.
- **Keyed reordering.** The stop list (`renderStops` :597-655) is reordered with `insertBefore`, and the node that holds focus is never moved.
- **Split `renderOpenStop` (:494-588)** into a stop shell (meta, address, navigation, items, payment) and an actions region.
- **Live inputs are patched, not replaced.**
  - `renderCodeField` (:347-415) and `renderDeclaration` (:434-492) get model functions plus `patchCodeForm` / `patchDeclaration`.
  - These update `disabled`, `aria-busy`, labels and error `textContent`. They never write `value` while the input is focused, so the input node, caret, IME composition and keyboard survive (V3-UX03).
- **Split the notice** (:152) into a connection-status region and in-card per-command status. Add a visually hidden `role=status` announcer for command outcomes.
- **GPS status** (`positionPill` :897) is its own region.
- **`<details>`** survive because their region isn't replaced.
- **Remove the typing suspension.** Delete `typingInCard` (:828-834) and its check (:877) only after patching lands (V3-SYN05).

## 6. Test plan

**Client: `state.test.ts` (pure reducer)**
- V3-SYN01: rev-10 read after rev-11 response is dropped.
- V3-SYN03: later-started read with a lower revision is dropped.
- V3-SYN02: a snapshot during `sending` leaves `commands` untouched and `canStart` false.
- V3-RUN02: a run change drops drafts.
- V3-CMD03: draft edits leave the frozen envelope unchanged.
- V3-CMD07: the notice names the original target.
- Legacy fallback: `commandEpoch` still orders reads when the revision is null.

**Client: `journey-app.test.ts` (reuse `deferred` :37-45 and `mount` :128-235)**
- Re-add the red V3-SYN01/02 tests with the exact adverse order.
- V3-CMD01: server stub records the commit, then the client times out → "Sem confirmação", the resend carries an identical key and body, then confirmed.
- V3-CMD02: double tap/Enter while sending makes one call.
- V3-CMD05: replaying a wrong code gives the same refusal; a new submission gets a new key.
- V3-CMD06: typing six digits makes no call.
- V3-CMD07.
- V3-SYN05/06 and V3-UX03: a payment change arrives while the code input is focused → same node, same caret.
- V3-UX04 / V3-SYN09: a `MutationObserver` sees only the GPS region change.
- V3-UX06: no focus or scroll steal on a background change.
- V3-SYN07: 404 from the channel → `gone`, no further calls.
- V3-SYN08: late responses after `gone`/`destroy` are ignored.
- V3-SYN12: repeated `pageshow` leaves exactly one long-poll in flight.
- V3-SYN04: a hint during a read causes a second read.

**Client: `api.test.ts` / `render.test.ts`**
- Optional new fields parse; key format; error classification.
- Keyed regions render correctly.

**API: Postgres integration**
- A table-driven check that each projection column bumps the revision and that GPS, tracking and lastSeenAt do not (V3-SYN09).
- A projection-column inventory contract comparing the exported select constants with the trigger migration.
- RR label equals content while a writer's transaction is held open with an advisory lock (V3-SYN03).
- Reassign bumps both couriers.
- A rolled-back transaction sends no NOTIFY.

**API: HTTP with the real kernel** (supertest, in the style of `courier-portal-404.spec.ts`)
- V3-RUN03: stale attempt → 409 even with a valid token.
- V3-CMD02.
- V3-CMD08: two keys concurrently → one fact.
- V3-CMD01: replay after a client-side timeout.
- V3-RUN01: two runs for the same courier with the same `dispatchedAt` stay separated.
- The changes endpoint: immediate reply, wake on commit, 404 on revocation while held, no PII in the body.

## 7. Order of sub-steps (each ships green)

1. **3.0** Rename `linkId`. Pure refactor.
2. **3.1** Migration: revision table, triggers + notify, `attemptNo` and the dispatch increment. RR `readRun`, post-commit command read, additive DTO fields. Trigger and snapshot integration tests. Old portal is unaffected.
   - As shipped after the 27/09 migration review ([note](../../../releases/evidence/migration-entregas-v3-review-2026-09-27.md)): two migrations (table and `attemptNo` first, then functions and triggers) and **no NOTIFY**. The trigger only bumps the revision; nothing is sent on `courier_portal` until 3.6.
3. **3.2** Client parsing, `sync`/`commands` split, admission rule, derived busy selectors. SYN01/02 go back in, now green.
4. **3.3** Envelope v2, server attempt validation, uncertain/reconcile UI and strings. CMD01/02/05/06/07/08, RUN03.
5. **3.4** Active-run grouping in `readRun`; return scoped by `runId`. RUN01/02.
6. **3.5** Localized DOM, then remove the typing suspension. UX03/04/06, SYN05/06/09.
7. **3.6** Changes channel, `sync.ts`, pageshow/pagehide. SYN04/07/08/12.
   - 3.6 adds the `pg_notify('courier_portal', …)` call (a new migration) together with the `LISTEN` service that consumes it, and turns the 3.1 "no notification" integration assertion into the positive one.
8. **3.7** (bridge to increment 4) `paymentBasis` check and the combined code → deliver intent. CMD04, PAY06/10.

**Risks to watch**
- Trigger cost on Bill for dine-in writes: use WHEN filters and an early exit on `orderId`.
- Deadlocks between deferred triggers bumping two couriers: lock in sorted order.
- Whether Prisma migrations handle constraint triggers.
- Whether the Railway proxy tolerates 25 s holds.

### Critical files for implementation
- /home/user/MaWall/restaurant-os/services/api/src/delivery/courier-link.service.ts
- /home/user/MaWall/restaurant-os/services/api/src/delivery/courier-link-public.controller.ts
- /home/user/MaWall/restaurant-os/services/api/prisma/schema.prisma (plus a new migration next to `migrations/20260714120300_onda3_integration_replay_reconciliation/migration.sql`)
- /home/user/MaWall/restaurant-os/apps/menu/src/courier/state.ts
- /home/user/MaWall/restaurant-os/apps/menu/src/courier/app.ts (together with `api.ts` and `render.ts` in the same folder)