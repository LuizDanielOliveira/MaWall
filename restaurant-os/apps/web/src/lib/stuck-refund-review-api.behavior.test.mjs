import assert from "node:assert/strict";
import test from "node:test";
import {
  deferred,
  loadComponent,
  waitFor,
} from "./test-support/component-harness.mjs";

const http = loadComponent("lib/http-contract.ts");
const errors = loadComponent("lib/api-error.ts", {
  "./http-contract.ts": http,
});
function client() {
  return loadComponent("lib/api.ts", {
    "./config": { config: { apiUrl: "http://fixture.invalid" } },
    "../i18n": { __esModule: true, default: { t: (key) => key } },
    "./payment-intent-idempotency.js": {},
    "./cursor-page.js": {},
    "./auth-refresh-policy.js": {},
    "./http-contract": http,
    "./api-error.ts": errors,
  });
}

for (const action of ["redrive", "close"]) {
  for (const abort of [false, true]) {
    test(`${action}: canonical MFA ${abort ? "aborted review never replays" : "replays exact confirmation and idempotency key"}`, async (t) => {
      const { api, registerMfaStepUpHandler } = client();
      const original = globalThis.fetch;
      t.after(() => {
        globalThis.fetch = original;
      });
      const mfa = deferred();
      let mfaStarted = false;
      const cleanup = registerMfaStepUpHandler(() => {
        mfaStarted = true;
        return mfa.promise;
      });
      t.after(cleanup);
      const calls = [];
      globalThis.fetch = async (url, init) => {
        // An already-aborted fetch cannot send bytes; mirror that browser boundary.
        if (init.signal.aborted)
          throw new DOMException("Aborted", "AbortError");
        calls.push({ url, ...init });
        return new Response(
          JSON.stringify(
            calls.length === 1
              ? { code: "MFA_STEP_UP_REQUIRED" }
              : {
                  refundIntentId: "refund-1",
                  status: action === "close" ? "SUCCEEDED" : "PENDING",
                  outcome: action === "close" ? "NOT_CAPTURED" : null,
                },
          ),
          {
            status: calls.length === 1 ? 403 : 200,
            headers: { "content-type": "application/json" },
          },
        );
      };
      const controller = new AbortController();
      const method =
        action === "close"
          ? "closeRefundDeadLetter"
          : "redriveRefundDeadLetter";
      const pending = api.payments[method]("fixture", "refund-1", {
        reason: "Provider checked",
        signal: controller.signal,
      }).then(
        (value) => ({ value }),
        (error) => ({ error }),
      );
      await waitFor(() => mfaStarted);
      if (abort) controller.abort();
      mfa.resolve();
      const result = await pending;
      assert.equal(calls.length, abort ? 1 : 2);
      assert.equal(
        new URL(calls[0].url).pathname,
        `/payments/refund-intents/refund-1/${action}`,
      );
      assert.deepEqual(JSON.parse(calls[0].body), {
        confirmation: `${action.toUpperCase()}:REFUND:refund-1`,
        reason: "Provider checked",
        ...(action === "close" ? { closeReason: "SEM_CAPTURA" } : {}),
      });
      if (abort) assert.ok(result.error);
      else {
        assert.equal(result.value.refundIntentId, "refund-1");
        assert.equal(calls[0].body, calls[1].body);
        assert.equal(
          calls[0].headers["Idempotency-Key"],
          calls[1].headers["Idempotency-Key"],
        );
        assert.ok(calls[0].headers["Idempotency-Key"]);
      }
    });
  }
}
