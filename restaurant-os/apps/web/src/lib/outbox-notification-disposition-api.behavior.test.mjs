import assert from "node:assert/strict";
import test from "node:test";
import {
  loadComponent,
  deferred,
  waitFor,
} from "./test-support/component-harness.mjs";
import {
  scope,
  id,
  previewFixture,
  commandFixture,
  receiptFixture,
} from "./test-support/outbox-disposition-fixture.mjs";

const http = loadComponent("lib/http-contract.ts");
const errors = loadComponent("lib/api-error.ts", {
  "./http-contract.ts": http,
});
function client() {
  const central = loadComponent("lib/api.ts", {
    "./config": { config: { apiUrl: "http://fixture.invalid" } },
    "../i18n": { __esModule: true, default: { t: (key) => key } },
    "./payment-intent-idempotency.js": {},
    "./cursor-page.js": {},
    "./auth-refresh-policy.js": {},
    "./http-contract": http,
    "./api-error.ts": errors,
  });
  return {
    central,
    module: loadComponent("lib/outbox-notification-disposition-api.ts", {
      "./api": central,
    }),
  };
}
const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

test("exact scope accepts complete 1–8 pairs and rejects discovery, invalid/duplicate UUIDs and odd counts", () => {
  const { module: api } = client();
  assert.deepEqual(
    api.parseOutboxDispositionScope(
      scope.tenantId,
      scope.branchId,
      scope.eventIds.join("\n"),
    ),
    scope,
  );
  for (const ids of [
    "*",
    "",
    id(3),
    [id(3), id(3)].join(","),
    [id(3), id(4), id(5)].join(" "),
    Array.from({ length: 18 }, (_, i) => id(i + 3)).join(" "),
  ]) {
    assert.equal(
      api.parseOutboxDispositionScope(scope.tenantId, scope.branchId, ids),
      null,
    );
  }
  assert.equal(
    api.validOutboxDispositionScope({
      ...scope,
      eventIds: Array.from({ length: 16 }, (_, i) => id(i + 3)),
    }),
    true,
  );
  assert.equal(
    api.validOutboxDispositionApproval({
      ...commandFixture(),
      changeRecordSha256: "A".repeat(64),
    }),
    false,
  );
  assert.equal(
    api.validOutboxDispositionApproval({
      ...commandFixture(),
      reason: "short",
    }),
    false,
  );
});

test("preview validates event pairs, proof/hash schema, no-effect claims and exact requested scope", async (t) => {
  const { module: api } = client();
  const original = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = original;
  });
  let response = previewFixture();
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, ...init });
    return json(response);
  };
  assert.deepEqual(
    await api.outboxNotificationDispositionApi.preview(
      "cookie",
      scope,
      new AbortController().signal,
    ),
    response,
  );
  assert.equal(
    new URL(calls[0].url).pathname,
    "/platform/outbox/notifications/preview",
  );
  assert.deepEqual(JSON.parse(calls[0].body), scope);
  assert.equal(calls[0].credentials, "include");
  for (const corrupt of [
    (r) => {
      r.tenantId = id(40);
    },
    (r) => {
      r.branchId = id(40);
    },
    (r) => {
      r.eventIds = [id(3), id(5)];
    },
    (r) => {
      r.events[1] = r.events[0];
    },
    (r) => {
      r.events[0].status = "PUBLISHED";
    },
    (r) => {
      r.events[0].attempts = 9;
    },
    (r) => {
      r.pairs = [];
    },
    (r) => {
      r.pairs[0].requestedEventId = id(4);
    },
    (r) => {
      r.pairs[0].inbox.envelopeHash = "wrong";
    },
    (r) => {
      r.pairs[0].providerRead = true;
    },
    (r) => {
      r.providerMoneyMovement = true;
    },
    (r) => {
      r.brokerPublishes = 1;
    },
    (r) => {
      r.financialRecordsChanged = true;
    },
    (r) => {
      r.confirmation = "automatic approval";
    },
  ]) {
    response = previewFixture();
    corrupt(response);
    await assert.rejects(
      api.outboxNotificationDispositionApi.preview(
        "cookie",
        scope,
        new AbortController().signal,
      ),
      (error) => error.kind === "malformed",
    );
  }
});

for (const abort of [false, true]) {
  test(`dispose uses central MFA: ${abort ? "session cancellation blocks delayed replay" : "body and Idempotency-Key remain exact"}`, async (t) => {
    const { central, module: api } = client();
    const original = globalThis.fetch;
    t.after(() => {
      globalThis.fetch = original;
    });
    const mfa = deferred();
    let started = false;
    t.after(
      central.registerMfaStepUpHandler(() => {
        started = true;
        return mfa.promise;
      }),
    );
    const calls = [];
    globalThis.fetch = async (url, init) => {
      if (init.signal.aborted) throw new DOMException("Aborted", "AbortError");
      calls.push({ url, ...init });
      return calls.length === 1
        ? json({ code: "MFA_STEP_UP_REQUIRED" }, 403)
        : json(receiptFixture());
    };
    const controller = new AbortController();
    const result = api.outboxNotificationDispositionApi
      .dispose("cookie", commandFixture(), id(90), controller.signal)
      .then(
        (value) => ({ value }),
        (error) => ({ error }),
      );
    await waitFor(() => started);
    if (abort) controller.abort();
    mfa.resolve();
    const settled = await result;
    assert.equal(calls.length, abort ? 1 : 2);
    assert.equal(
      new URL(calls[0].url).pathname,
      "/platform/outbox/notifications/dispose",
    );
    assert.deepEqual(JSON.parse(calls[0].body), commandFixture());
    assert.equal(calls[0].headers["Idempotency-Key"], id(90));
    if (abort) assert.ok(settled.error);
    else {
      assert.deepEqual(settled.value, receiptFixture());
      assert.equal(calls[0].body, calls[1].body);
      assert.equal(
        calls[0].headers["Idempotency-Key"],
        calls[1].headers["Idempotency-Key"],
      );
    }
  });
}

test("owner-attestation accepts the backend's technical audit actor and rejects missing actors", () => {
  const { module: api } = client();
  const response = previewFixture();
  assert.equal(response.pairs[0].audit.actor, "refund-dead-letter-disposition");
  assert.deepEqual(api.outboxPreviewSchema(scope).parse(response), response);
  for (const actor of [null, "", "   ", 123]) {
    const invalid = previewFixture();
    invalid.pairs[0].audit.actor = actor;
    assert.throws(() => api.outboxPreviewSchema(scope).parse(invalid));
  }
});

test("malformed or mismatched success never becomes a disposition receipt", async (t) => {
  const { module: api } = client();
  const original = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = original;
  });
  for (const response of [
    {},
    { ...receiptFixture(), eventIds: [id(20), id(21)] },
    { ...receiptFixture(), disposed: 1 },
    { ...receiptFixture(), batchDigest: "b".repeat(64) },
    { ...receiptFixture(), brokerPublishes: 1 },
  ]) {
    globalThis.fetch = async () => json(response);
    await assert.rejects(
      api.outboxNotificationDispositionApi.dispose(
        "cookie",
        commandFixture(),
        id(90),
        new AbortController().signal,
      ),
      (error) => error.kind === "malformed",
    );
  }
});
