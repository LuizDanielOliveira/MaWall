import assert from "node:assert/strict";
import test from "node:test";
import {
  loadComponent,
  deferred,
  waitFor,
} from "./test-support/component-harness.mjs";

const contracts = loadComponent("lib/platform-api-contract.ts");
const http = loadComponent("lib/http-contract.ts");
const errors = loadComponent("lib/api-error.ts", {
  "./http-contract.ts": http,
});
const at = "2026-10-24T08:00:00.000Z";
const tenantId = "tenant-a";
const live = {
  openCashRegisters: 0,
  openTableSessions: 0,
  paidPublicOrderTickets: 0,
  paidDeliveriesInFlight: 0,
};
const access = {
  effective: true,
  state: "ACTIVE",
  blockedBy: null,
  blockedAt: null,
  repairable: true,
};
const refusal = {
  code: "TENANT_DELETE_REFUSED",
  message: "retained records",
  restrictedModels: ["Order"],
  closestAvailableStep: "ANONYMIZE",
};
const remainder = {
  model: "FiscalEmissionDispatch",
  disposition: "PRESERVE",
  fields: ["requestBody"],
  reason: "Fiscal evidence",
};
function result(status = "SUSPENDED") {
  return {
    tenantId,
    lifecycleStatus: status,
    changedAt: at,
    changedBy: "fixture@example.invalid",
    reason: "Fixture requested change",
    alreadyAtStep: false,
    lockedUsers: 2,
    revokedSessions: 1,
    cancelledSubscriptions: 0,
    subscriptionRestored: false,
    nextStep: null,
    ...live,
  };
}
function preview() {
  return {
    tenant: {
      id: tenantId,
      name: "Fixture",
      slug: "fixture",
      lifecycleStatus: "SUSPENDED",
      lifecycleReason: null,
      lifecycleChangedAt: null,
      lifecycleChangedBy: null,
      anonymizedAt: null,
      anonymizedPolicyVersion: null,
    },
    live,
    users: { active: 0, lockedByPlatform: 2 },
    legalHolds: [],
    steps: ["SUSPEND", "RESUME", "DEACTIVATE", "ANONYMIZE"].map((action) => ({
      action,
      available: true,
      reversible: action !== "ANONYMIZE",
      confirmation: `${action}|tenant-a|fixture`,
      blockedBy: [],
      warnedBy: [],
      overridable: action === "SUSPEND",
      warning: "Server consequence",
    })),
    anonymizationRemainders: [remainder],
    deletionRefusal: refusal,
    policyVersion: "fixture-policy",
  };
}
function client(contractGetter) {
  const stubs = {
    "./config": { config: { apiUrl: "http://fixture.invalid" } },
    "../i18n": { __esModule: true, default: { t: (key) => key } },
    "./payment-intent-idempotency.js": {},
    "./cursor-page.js": {},
    "./auth-refresh-policy.js": {},
    "./http-contract": http,
    "./api-error.ts": errors,
  };
  if (contractGetter)
    Object.defineProperty(stubs, "./platform-api-contract", {
      enumerable: true,
      get: contractGetter,
    });
  return loadComponent("lib/api.ts", stubs);
}
const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

test("Platform schemas stay lazy at API boot and an aborted import continuation sends no POST", async (t) => {
  let evaluations = 0;
  const { api } = client(() => {
    evaluations++;
    return contracts;
  });
  assert.equal(evaluations, 0);
  const original = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = original;
  });
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, ...init });
    return json(result());
  };
  const controller = new AbortController();
  const pending = api.platformSuspendTenant(
    "cookie",
    tenantId,
    { confirmation: "SUSPEND", reason: "Synthetic initial reason" },
    { idempotencyKey: "lazy-attempt-001", signal: controller.signal },
  );
  assert.equal(calls.length, 0);
  controller.abort();
  await assert.rejects(pending, (error) => error.name === "AbortError");
  assert.equal(evaluations, 1);
  assert.equal(calls.length, 0);
  const draft = {
    confirmation: "SUSPEND",
    reason: "Synthetic original reason",
    force: false,
  };
  const transport = {
    idempotencyKey: "lazy-attempt-002",
    signal: new AbortController().signal,
  };
  const submitted = api.platformSuspendTenant(
    "cookie",
    tenantId,
    draft,
    transport,
  );
  draft.reason = "Changed after wrapper called";
  draft.force = true;
  transport.idempotencyKey = "changed-late-key";
  await submitted;
  assert.deepEqual(JSON.parse(calls[0].body), {
    confirmation: "SUSPEND",
    reason: "Synthetic original reason",
    force: false,
  });
  assert.equal(calls[0].headers["Idempotency-Key"], "lazy-attempt-002");
});

test("secret-adjacent receipts reject malformed rollback and foreign email targets", () => {
  const valid = {
    onboardingRunId: "run-a",
    tenantId,
    status: "ROLLED_BACK",
    rolledBackAt: at,
    alreadyRolledBack: false,
    deleted: { users: 1, onboardingRuns: 1, subscriptions: 0, branches: 1 },
  };
  const schema = contracts.platformProvisionRollbackSchema("run-a");
  assert.deepEqual(schema.parse(valid), valid);
  for (const invalid of [
    {},
    { ...valid, onboardingRunId: "run-b" },
    { ...valid, rolledBackAt: null },
    { ...valid, deleted: {} },
    { ...valid, alreadyRolledBack: true },
  ])
    assert.throws(() => schema.parse(invalid));
  assert.equal(
    schema.parse({ ...valid, deleted: null, alreadyRolledBack: true })
      .alreadyRolledBack,
    true,
  );
  const email = contracts.platformUserEmailSchema(
    "user-a",
    " Owner@Example.invalid ",
  );
  assert.equal(
    email.parse({ id: "user-a", email: "owner@example.invalid" }).id,
    "user-a",
  );
  assert.throws(() =>
    email.parse({ id: "user-b", email: "owner@example.invalid" }),
  );
  assert.throws(() =>
    email.parse({ id: "user-a", email: "other@example.invalid" }),
  );
});

test("aggregate list accepts explicit null and both commercial warning states; rejects missing authority and unknown states", () => {
  const row = {
    id: tenantId,
    name: "Fixture",
    slug: "fixture",
    createdAt: at,
    _count: { users: 0, branches: 0 },
    lifecycleStatus: "ACTIVE",
    lifecycleChangedAt: null,
    anonymizedAt: null,
    subscription: null,
    account: {
      state: "NO_SUBSCRIPTION",
      canOperate: false,
      decidedBy: "SUBSCRIPTION",
      terminal: false,
      lifecycleStatus: "ACTIVE",
      subscriptionState: null,
    },
  };
  assert.deepEqual(contracts.platformTenantsSchema.parse([row]), [row]);
  for (const corrupt of [
    (r) => {
      delete r.account;
    },
    (r) => {
      delete r.subscription;
    },
    (r) => {
      r.lifecycleStatus = "UNKNOWN";
    },
    (r) => {
      r.account.canOperate = "yes";
    },
  ]) {
    const changed = structuredClone(row);
    corrupt(changed);
    assert.throws(() => contracts.platformTenantsSchema.parse([changed]));
  }
  for (const state of ["LIMITED", "SUSPENSION_SCHEDULED"]) {
    const changed = structuredClone(row);
    changed.subscription = {
      id: "sub",
      status: state,
      planCode: "FULL",
      periodStart: at,
      periodEnd: at,
      trialEndsAt: null,
      graceEndsAt: null,
      ...access,
      state,
    };
    changed.account = {
      ...changed.account,
      state: "OPERATING",
      canOperate: true,
      subscriptionState: state,
    };
    assert.equal(
      contracts.platformTenantsSchema.parse([changed])[0].subscription.state,
      state,
    );
  }
});

test("lifecycle boundary validates all four steps, exact target and dynamic retained fields", () => {
  const payload = preview();
  assert.deepEqual(
    contracts.tenantLifecyclePreviewSchema(tenantId).parse(payload),
    payload,
  );
  for (const corrupt of [
    (p) => {
      p.tenant.id = "other";
    },
    (p) => {
      p.steps.pop();
    },
    (p) => {
      p.steps[1].overridable = true;
    },
    (p) => {
      p.steps[0].warnedBy = [{ code: "WARN", count: 1 }];
    },
  ]) {
    const changed = structuredClone(payload);
    corrupt(changed);
    assert.throws(() =>
      contracts.tenantLifecyclePreviewSchema(tenantId).parse(changed),
    );
  }
  assert.throws(() =>
    contracts
      .tenantLifecycleResultSchema(tenantId, "RESUME")
      .parse({ ...result("ACTIVE"), subscriptionRestored: true }),
  );
  assert.throws(() =>
    contracts
      .tenantLifecycleResultSchema(tenantId, "SUSPEND")
      .parse({ ...result(), tenantId: "other" }),
  );
});

test("eleven command wrappers preserve explicit key/signal and validate their real receipts", async (t) => {
  const { api } = client();
  const original = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = original;
  });
  const request = {
    idempotencyKey: "fixture-command-123",
    signal: new AbortController().signal,
  };
  const lifecycleBody = {
    confirmation: "SUSPENDER|tenant-a|fixture",
    reason: "Fixture change reason",
  };
  const assign = {
    planCode: "FULL",
    status: "ACTIVE",
    startsAt: at,
    currentPeriodStart: at,
    currentPeriodEnd: at,
    idempotencyKey: "domain-key",
  };
  const issue = {
    module: "ORDERS",
    expectedExecutionRevision: 3,
    clientId: "app",
    merchantId: "merchant",
    expiresAt: at,
    applicationApprovalEvidence: "proof",
    merchantAuthorizationEvidence: "proof",
    reason: "reason",
  };
  const cases = [
    [
      () =>
        api.platformAssignTenantSubscription(
          "cookie",
          tenantId,
          assign,
          request,
        ),
      { id: "sub", status: "ACTIVE" },
      assign,
    ],
    [
      () =>
        api.platformUpdateTenantSubscription(
          "cookie",
          tenantId,
          { status: "LIMITED" },
          request,
        ),
      { id: "sub", status: "LIMITED" },
      { status: "LIMITED" },
    ],
    [
      () =>
        api.platformReactivateTenantSubscription(
          "cookie",
          tenantId,
          {},
          request,
        ),
      {
        subscription: {
          id: "sub",
          status: "ACTIVE",
          currentPeriodStart: at,
          currentPeriodEnd: at,
        },
        reactivated: false,
        created: false,
        access,
      },
      {},
    ],
    [
      () =>
        api.platformGrantTenantOverride(
          "cookie",
          tenantId,
          {
            operationKey: "domain-key",
            capability: "orders",
            enabled: false,
            limit: 0,
            reason: "reason",
          },
          request,
        ),
      { id: "override" },
      {
        operationKey: "domain-key",
        capability: "orders",
        enabled: false,
        limit: 0,
        reason: "reason",
      },
    ],
    [
      () =>
        api.platformRevokeTenantOverride(
          "cookie",
          tenantId,
          "override",
          request,
        ),
      { id: "override", revokedAt: at },
      undefined,
    ],
    [
      () =>
        api.platformIssueIfoodProductionGrant(
          "cookie",
          tenantId,
          "branch",
          "connection",
          issue,
          request,
        ),
      {
        id: "grant",
        renewed: true,
        executionRevision: 3,
        expiresAt: at,
        modules: ["ORDER", "EVENTS"],
      },
      issue,
    ],
    [
      () =>
        api.platformRevokeIfoodProductionGrant(
          "cookie",
          tenantId,
          "branch",
          "grant",
          { reason: "reason" },
          request,
        ),
      { revoked: true },
      { reason: "reason" },
    ],
    [
      () =>
        api.platformSuspendTenant(
          "cookie",
          tenantId,
          { ...lifecycleBody, force: true },
          request,
        ),
      result(),
      { ...lifecycleBody, force: true },
    ],
    [
      () =>
        api.platformResumeTenant(
          "cookie",
          tenantId,
          { ...lifecycleBody, force: true },
          request,
        ),
      result("ACTIVE"),
      lifecycleBody,
    ],
    [
      () =>
        api.platformDeactivateTenant(
          "cookie",
          tenantId,
          { ...lifecycleBody, force: true },
          request,
        ),
      result("INACTIVE"),
      lifecycleBody,
    ],
    [
      () =>
        api.platformAnonymizeTenant("cookie", tenantId, lifecycleBody, request),
      {
        tenantId,
        anonymizedAt: at,
        policyVersion: "policy",
        affectedRows: { User: 2 },
        remainders: [remainder],
        deletionRefusal: refusal,
      },
      lifecycleBody,
    ],
  ];
  for (const [call, receipt, expectedBody] of cases) {
    const calls = [];
    globalThis.fetch = async (url, init) => {
      calls.push({ url, ...init });
      return json(receipt);
    };
    assert.deepEqual(await call(), receipt);
    assert.equal(calls[0].headers["Idempotency-Key"], request.idempotencyKey);
    assert.equal(calls[0].signal.aborted, false);
    assert.deepEqual(
      calls[0].body === undefined ? undefined : JSON.parse(calls[0].body),
      expectedBody,
    );
    globalThis.fetch = async () => json({});
    await assert.rejects(
      call(),
      (error) => error.kind === "malformed" && error.code === "schema_mismatch",
    );
  }
  assert.throws(
    () => api.platformSuspendTenant("cookie", tenantId, lifecycleBody),
    /explicit attempt/,
  );
});

for (const abort of [false, true])
  test(`lifecycle MFA continuation ${abort ? "aborts after context change" : "preserves the same attempt"}`, async (t) => {
    const central = client();
    const original = globalThis.fetch;
    t.after(() => {
      globalThis.fetch = original;
    });
    const mfa = deferred();
    let waiting = false;
    t.after(
      central.registerMfaStepUpHandler(() => {
        waiting = true;
        return mfa.promise;
      }),
    );
    const calls = [];
    globalThis.fetch = async (url, init) => {
      if (init.signal.aborted) throw new DOMException("Aborted", "AbortError");
      calls.push({ url, ...init });
      return calls.length === 1
        ? json({ code: "MFA_STEP_UP_REQUIRED" }, 403)
        : json(result());
    };
    const controller = new AbortController();
    const pending = central.api
      .platformSuspendTenant(
        "cookie",
        tenantId,
        {
          confirmation: "SUSPENDER|tenant-a|fixture",
          reason: "Fixture change reason",
        },
        { signal: controller.signal, idempotencyKey: "same-key-123" },
      )
      .then(
        (value) => ({ value }),
        (error) => ({ error }),
      );
    await waitFor(() => waiting);
    if (abort) controller.abort();
    mfa.resolve();
    const settled = await pending;
    assert.equal(calls.length, abort ? 1 : 2);
    if (abort) assert.ok(settled.error);
    else {
      assert.deepEqual(settled.value, result());
      assert.equal(calls[0].body, calls[1].body);
      assert.equal(
        calls[0].headers["Idempotency-Key"],
        calls[1].headers["Idempotency-Key"],
      );
    }
  });
