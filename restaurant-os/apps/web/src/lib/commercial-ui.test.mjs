import assert from "node:assert/strict";
import test from "node:test";
import { clampUsageForAria } from "./commercial-ui.js";
import { loadComponent } from "./test-support/component-harness.mjs";

test("keeps progressbar aria-valuenow inside its declared range", () => {
  assert.equal(clampUsageForAria(40, 100), 40);
  assert.equal(clampUsageForAria(140, 100), 100);
  assert.equal(clampUsageForAria(-2, 100), 0);
  assert.equal(clampUsageForAria(40, null), undefined);
});

test("keeps header and domain idempotency keys across explicit commercial retries", async () => {
  const { createPlatformCommandController } = loadComponent("components/platform/platform-command-attempt.ts");
  for (const [kind, body, bodyKey] of [
    ["subscription.assign", { planCode: "FOUNDATION" }, "idempotencyKey"],
    ["override.grant", { capability: "users.max", enabled: false, limit: 0, reason: "Fixture", expiresAt: null }, "operationKey"],
  ]) {
    let nonce = 0;
    const calls = [];
    const controller = createPlatformCommandController({
      context: () => ({ owner: { sessionVersion: 1, authorizationIdentity: 1, fingerprint: "actor-A", authenticationGeneration: 1 }, allowed: true, token: "fixture", selectedTenantId: "tenant-A" }),
      key: () => `key-${++nonce}`, now: () => 100, changed() {}, confirmed: async () => {},
      failure: () => ({ status: 503, code: null, requestId: null, retryAfterSeconds: null }),
      execute: async (attempt, _token, request) => {
        calls.push({ attempt, request });
        if (calls.length === 1) throw new Error("lost response");
        return { id: "confirmed" };
      },
    });
    const review = controller.review(kind, { surfaceKey: "plan:A", target: { tenantId: "tenant-A" }, body });
    await controller.submitReviewed(review.id);
    assert.equal(calls.length, 1, "uncertainty must not trigger an automatic retry");
    assert.equal(controller.getTenantState("tenant-A").conflict.everUncertain, true);
    await controller.retryExact(review.id);
    assert.equal(calls.length, 2);
    assert.equal(calls[1].attempt.body, calls[0].attempt.body);
    assert.equal(calls[1].attempt.target, calls[0].attempt.target);
    assert.equal(calls[1].request.idempotencyKey, calls[0].request.idempotencyKey);
    assert.equal(calls[1].attempt.body[bodyKey], calls[0].attempt.body[bodyKey]);
    assert.ok(calls[0].attempt.body[bodyKey]);
    assert.notEqual(calls[0].attempt.body[bodyKey], calls[0].request.idempotencyKey);
    assert.equal(controller.getTenantState("tenant-A").attempts[0].phase, "succeeded");
  }
});
