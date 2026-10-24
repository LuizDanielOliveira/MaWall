import assert from "node:assert/strict";
import test from "node:test";
import { deferred, loadComponent } from "./test-support/component-harness.mjs";

const { createPlatformCommandController } = loadComponent("components/platform/platform-command-attempt.ts");
function fixture() {
  let nonce = 0;
  let time = 100;
  const pending = [];
  const calls = [];
  const invalidations = [];
  const context = { owner: { sessionVersion: 1, authorizationIdentity: 1, fingerprint: "actor-A", authenticationGeneration: 1 },
    allowed: true, token: "fixture", selectedTenantId: "tenant-A" };
  const dependencies = {
    context: () => context, key: () => `key-${++nonce}`, now: () => time,
    execute(attempt, token, request) { const wait = deferred(); pending.push(wait); calls.push({ attempt, token, request }); return wait.promise; },
    failure: (error) => ({ status: error.status ?? 0, code: error.code ?? null, requestId: "request-fixture", retryAfterSeconds: error.retryAfterSeconds ?? null }),
    confirmed: async (attempt) => { invalidations.push(attempt.target.tenantId); }, changed() {},
  };
  const controller = createPlatformCommandController(dependencies);
  return { controller, context, calls, pending, invalidations, dependencies, advance: (ms) => { time += ms; },
    review: (kind = "override.grant", body = { capability: "feature.test", enabled: false, limit: 0, reason: "fixture reason", expiresAt: null }) =>
      controller.review(kind, { surfaceKey: "plan:A", target: { tenantId: "tenant-A" }, body }),
    state: () => controller.getTenantState("tenant-A"),
  };
}

test("review copies/freezes nested values and preserves missing/null/false/zero and both key layers", async () => {
  const f = fixture();
  const body = { capability: "feature.test", enabled: false, limit: 0, reason: "before", expiresAt: null, optional: undefined };
  const review = f.review("override.grant", body);
  body.reason = "after";
  assert.equal(review.body.reason, "before");
  assert.equal(review.body.enabled, false); assert.equal(review.body.limit, 0); assert.equal(review.body.expiresAt, null);
  assert.equal(Object.hasOwn(review.body, "optional"), true);
  assert.ok(Object.isFrozen(review.body)); assert.ok(Object.isFrozen(review.owner));
  assert.notEqual(review.httpKey, review.body.operationKey);
  assert.equal(review.bodyOperationKey.value, review.body.operationKey);
  const submit = f.controller.submitReviewed(review.id);
  await f.controller.submitReviewed(review.id);
  assert.equal(f.calls.length, 1, "same-tick double confirm must be locked synchronously");
  f.pending[0].resolve({ id: "override-1" }); await submit;
  assert.equal(f.state().attempts[0].phase, "succeeded");
  assert.deepEqual(f.invalidations, ["tenant-A"]);
});

test("lost result retains exact identity; later 4xx cannot erase uncertainty and GET cannot resolve it", async () => {
  for (const status of [400, 401, 403, 409, 429]) {
    const f = fixture(); const review = f.review();
    const first = f.controller.submitReviewed(review.id);
    f.pending[0].reject({ status: 500 }); await first;
    assert.equal(f.state().conflict.id, review.id);
    assert.equal(f.review("lifecycle.suspend", { confirmation: "CONFIRM", reason: "reason" }), null);
    assert.equal(f.calls.length, 1, "reading state must never send a command");
    const retry = f.controller.retryExact(review.id);
    assert.equal(f.calls[1].attempt.body, review.body);
    assert.equal(f.calls[1].request.idempotencyKey, review.httpKey);
    assert.equal(f.calls[1].attempt.target, review.target);
    f.pending[1].reject({ status, code: "MFA_STEP_UP_CANCELLED" }); await retry;
    assert.equal(f.state().conflict.everUncertain, true);
    assert.equal(f.state().conflict.phase, "uncertain");
  }
});

test("malformed success, pending and forbidden recovery preserve the attempt; 429 never schedules POST", async () => {
  const f = fixture(); const review = f.review();
  const first = f.controller.submitReviewed(review.id); f.pending[0].reject({ status: 200, code: "schema_mismatch" }); await first;
  assert.equal(f.state().conflict.phase, "uncertain");
  const pending = f.controller.retryExact(review.id); f.pending[1].reject({ status: 409, code: "IDEMPOTENCY_COMMAND_PENDING" }); await pending;
  assert.equal(f.state().conflict.phase, "pending");
  const throttled = f.controller.retryExact(review.id); f.pending[2].reject({ status: 429, retryAfterSeconds: 10 }); await throttled;
  await f.controller.retryExact(review.id); assert.equal(f.calls.length, 3);
  f.advance(10_000); assert.equal(f.calls.length, 3);
  const blocked = f.controller.retryExact(review.id); f.pending[3].reject({ status: 409, code: "IDEMPOTENCY_OUTCOME_UNKNOWN" }); await blocked;
  assert.equal(f.state().conflict.phase, "blocked"); assert.equal(f.state().conflict.retryAllowed, false);
  await f.controller.retryExact(review.id); assert.equal(f.calls.length, 4);
});

test("leaving a tenant/surface aborts MFA continuation and ignores a late response while preserving its conflict", async () => {
  const f = fixture(); const review = f.review();
  const submit = f.controller.submitReviewed(review.id);
  f.context.selectedTenantId = "tenant-B"; f.controller.select("tenant-B");
  assert.equal(f.calls[0].request.signal.aborted, true);
  f.pending[0].resolve({ id: "late" }); await submit;
  assert.equal(f.controller.getTenantState("tenant-B").attempts.length, 0);
  assert.equal(f.state().conflict.phase, "uncertain"); assert.deepEqual(f.invalidations, []);
  f.context.selectedTenantId = "tenant-A"; f.controller.select("tenant-A");
  const retry = f.controller.retryExact(review.id);
  f.controller.invalidateSurface("plan:A");
  assert.equal(f.calls[1].request.signal.aborted, true);
  f.pending[1].resolve({ id: "late-again" }); await retry;
  assert.equal(f.state().conflict.phase, "uncertain");
});

test("auth generations isolate old commands and no new actor can retry their keys", async () => {
  const f = fixture(); const review = f.review(); const submit = f.controller.submitReviewed(review.id);
  f.controller.invalidateContext();
  f.context.owner = { ...f.context.owner, authenticationGeneration: 2, fingerprint: "actor-B" };
  assert.equal(f.calls[0].request.signal.aborted, true);
  await f.controller.retryExact(review.id); assert.equal(f.calls.length, 1);
  f.pending[0].resolve({ id: "late" }); await submit;
  assert.equal(f.state().attempts.length, 0);
});

test("initial guard refusal allows a new review; confirmed result survives failed invalidation", async () => {
  const f = fixture(); const first = f.review(); const send = f.controller.submitReviewed(first.id);
  f.pending[0].reject({ status: 403, code: "MFA_ENROLLMENT_REQUIRED" }); await send;
  assert.equal(f.state().attempts[0].phase, "rejected"); assert.equal(f.state().canReview, true);
  f.dependencies.confirmed = async () => { throw new Error("read failed"); };
  const next = f.review(); const success = f.controller.submitReviewed(next.id);
  f.pending[1].resolve({ id: "confirmed" }); await success;
  const result = f.state().attempts.at(-1);
  assert.equal(result.phase, "succeeded"); assert.equal(result.result.id, "confirmed"); assert.equal(result.refreshFailed, true);
  await f.controller.retryExact(next.id); assert.equal(f.calls.length, 2);
});

test("body-less override revocation stays absent, while explicit empty reactivate body remains an object", () => {
  const f = fixture();
  const revoke = f.controller.review("override.revoke", { surfaceKey: "plan:A", target: { tenantId: "tenant-A", overrideId: "override-1" }, body: undefined });
  assert.equal(revoke.body, undefined);
  f.controller.cancelUnsentReview(revoke.id);
  const reactivate = f.review("subscription.reactivate", {});
  assert.deepEqual(reactivate.body, {});
  f.controller.invalidateSurface("plan:A");
  assert.equal(f.state().attempts.length, 0);
});
