import assert from "node:assert/strict";
import test from "node:test";
import {
  fixture,
  ApiError,
  findButton,
  submitForm,
  click,
  input,
  act,
  deferred,
} from "./test-support/platform-page-fixture.mjs";

test("email uncertainty survives a later 409 and retries the same key", async (t) => {
  const calls = [];
  const f = fixture({
    platformUpdateEmail: async (...args) => {
      calls.push(args);
      throw new ApiError("fixture refusal", calls.length === 1 ? 503 : 409, {
        code: "IDEMPOTENCY_OUTCOME_UNKNOWN",
      });
    },
  });
  const { PlatformPeoplePage } = f.load("pages/PlatformPeoplePage.tsx");
  const view = await f.open(PlatformPeoplePage, {
    token: "fixture",
    tenantId: "A",
    users: [
      {
        id: "user-A",
        name: "A",
        email: "a@fixture.example",
        status: "ACTIVE",
        roles: [],
      },
    ],
    supportAccessEnabled: false,
  });
  t.after(async () => {
    await view.unmount();
    f.dispose();
  });
  await click(findButton(view, "drawer.email"));
  await input(
    view.element.querySelector('input[type="email"]'),
    "new@fixture.example",
  );
  await submitForm(view);
  await submitForm(view);
  assert.equal(calls[0][3].idempotencyKey, calls[1][3].idempotencyKey);
  assert.equal(
    view.element.querySelector('input[type="email"]').disabled,
    true,
  );
  await submitForm(view);
  assert.equal(calls[1][3].idempotencyKey, calls[2][3].idempotencyKey);
});

async function rollbackSubject(t) {
  const calls = [];
  let lookupFails = false;
  const f = fixture({
    platformProvisionRun: async () => {
      if (lookupFails) throw new ApiError("fixture read error", 503);
      return {
        onboardingRunId: "run-fixture",
        tenantId: "A",
        tenantName: "A",
        ownerEmail: "a@fixture.example",
        status: "CREATED",
      };
    },
    platformRollbackProvisionRun: async (...args) => {
      calls.push(args);
      throw new ApiError("fixture refusal", calls.length === 1 ? 503 : 409, {
        code: "IDEMPOTENCY_OUTCOME_UNKNOWN",
      });
    },
  });
  const { PlatformProvisioningPage } = f.load(
    "pages/PlatformProvisioningPage.tsx",
  );
  const view = await f.open(PlatformProvisioningPage, {
    token: "fixture",
    active: true,
    navigate() {},
    requestedRunId: "run-fixture",
  });
  t.after(async () => {
    await view.unmount();
    f.dispose();
    window.sessionStorage.clear();
  });
  await click(findButton(view, "provision.runCheck"));
  await input(
    view.element.querySelector("#pa-rollback-reason"),
    "Synthetic authorized rollback reason",
  );
  await click(findButton(view, "provision.rollbackCta"));
  await click(findButton(view, "provision.rollbackConfirmAction"));
  return {
    view,
    calls,
    failLookup() {
      lookupFails = true;
    },
  };
}
test("rollback uncertainty survives 409 and keeps the exact attempt", async (t) => {
  const { view, calls } = await rollbackSubject(t);
  await click(findButton(view, "redesign.retryExact"));
  assert.equal(calls[0][3].idempotencyKey, calls[1][3].idempotencyKey);
  assert.equal(view.element.querySelector("#pa-rollback-reason"), null);
  await click(findButton(view, "redesign.retryExact"));
  assert.equal(calls[1][3].idempotencyKey, calls[2][3].idempotencyKey);
});
test("failed journal read cannot remove exact rollback recovery", async (t) => {
  const { view, failLookup } = await rollbackSubject(t);
  assert.ok(findButton(view, "redesign.retryExact"));
  failLookup();
  await click(findButton(view, "provision.runCheck"));
  assert.ok(findButton(view, "redesign.retryExact"));
  assert.equal(view.element.querySelector("fieldset").disabled, true);
});
test("blocked filter includes operational suspension despite paid commercial access", async (t) => {
  const f = fixture();
  const { PlatformClientsPage } = f.load("pages/PlatformClientsPage.tsx");
  const data = [
    {
      id: "suspended-A",
      name: "Suspended account",
      slug: "suspended",
      lifecycleStatus: "SUSPENDED",
      account: { canOperate: false, state: "SUSPENDED" },
      subscription: {
        effective: true,
        status: "ACTIVE",
        state: "ACTIVE",
        planCode: "PAID",
      },
      _count: { branches: 1, users: 1 },
    },
  ];
  const query = {
    data,
    dataUpdatedAt: Date.now(),
    isSuccess: true,
    isFetching: false,
    isError: false,
    isPending: false,
    error: null,
    refetch() {},
  };
  const view = await f.open(PlatformClientsPage, {
    query,
    queryKey: ["fixture-tenants"],
    filters: { q: "", condition: "blocked", sort: "az" },
    navigate() {},
  });
  t.after(async () => {
    await view.unmount();
    f.dispose();
  });
  assert.equal(view.element.querySelectorAll("tbody tr").length, 1);
});
test("malformed rollback success remains uncertain rather than claiming deletion", async (t) => {
  const f = fixture({
    platformProvisionRun: async () => ({
      onboardingRunId: "run-fixture",
      tenantId: "A",
      tenantName: "A",
      ownerEmail: "a@fixture.example",
      status: "CREATED",
    }),
    platformRollbackProvisionRun: async () => ({}),
  });
  const { PlatformProvisioningPage } = f.load(
    "pages/PlatformProvisioningPage.tsx",
  );
  const view = await f.open(PlatformProvisioningPage, {
    token: "fixture",
    active: true,
    navigate() {},
    requestedRunId: "run-fixture",
  });
  t.after(async () => {
    await view.unmount();
    f.dispose();
    window.sessionStorage.clear();
  });
  await click(findButton(view, "provision.runCheck"));
  await input(
    view.element.querySelector("#pa-rollback-reason"),
    "Synthetic authorized rollback reason",
  );
  await click(findButton(view, "provision.rollbackCta"));
  await click(findButton(view, "provision.rollbackConfirmAction"));
  assert.doesNotMatch(view.element.textContent, /rollbackDone/);
  assert.ok(findButton(view, "redesign.retryExact"));
});
test("late run A response cannot populate the journal after URL changes to B", async (t) => {
  const pending = deferred();
  let request;
  const f = fixture({
    platformProvisionRun: async (_token, _id, options) => {
      request = options;
      return pending.promise;
    },
  });
  const { PlatformProvisioningPage } = f.load(
    "pages/PlatformProvisioningPage.tsx",
  );
  const props = {
    token: "fixture",
    active: true,
    navigate() {},
    requestedRunId: "run-fixture-A",
  };
  const view = await f.open(PlatformProvisioningPage, props);
  t.after(async () => {
    await view.unmount();
    f.dispose();
    window.sessionStorage.clear();
  });
  await click(findButton(view, "provision.runCheck"));
  await view.render({ ...props, requestedRunId: "run-fixture-B" });
  assert.equal(request.signal.aborted, true);
  await act(async () =>
    pending.resolve({
      onboardingRunId: "run-fixture-A",
      tenantId: "A",
      tenantName: "Account A",
      ownerEmail: "a@fixture.example",
      status: "CREATED",
    }),
  );
  assert.doesNotMatch(view.element.textContent, /runFound Account A/);
  assert.ok(
    [...view.element.querySelectorAll("input")].some(
      (input) => input.value === "run-fixture-B",
    ),
  );
});

test("email retry metadata survives leaving and reopening people without retaining a password or link", async (t) => {
  const calls = [],
    store = new Map();
  const f = fixture({
    platformUpdateEmail: async (...args) => {
      calls.push(args);
      throw new ApiError("lost response", 503);
    },
  });
  const { PlatformPeoplePage } = f.load("pages/PlatformPeoplePage.tsx");
  const props = {
    token: "fixture",
    tenantId: "A",
    users: [
      {
        id: "user-A",
        name: "A",
        email: "a@fixture.example",
        status: "ACTIVE",
        roles: [],
      },
    ],
    supportAccessEnabled: false,
    emailAttempts: store,
  };
  const first = await f.open(PlatformPeoplePage, props);
  await click(findButton(first, "drawer.email"));
  await input(
    first.element.querySelector('input[type="email"]'),
    "new@fixture.example",
  );
  await submitForm(first);
  await first.unmount();
  const second = await f.open(PlatformPeoplePage, props);
  t.after(async () => {
    await second.unmount();
    f.dispose();
  });
  assert.equal(
    second.element.querySelector('input[type="email"]').disabled,
    true,
  );
  assert.equal(
    second.element.querySelector('input[type="email"]').value,
    "new@fixture.example",
  );
  await submitForm(second);
  assert.equal(calls[0][3].idempotencyKey, calls[1][3].idempotencyKey);
  assert.equal(calls[1][1], "user-A");
  assert.doesNotMatch(JSON.stringify([...store]), /password|actionUrl/);
});

test("rollback exact recovery retains its original target when journal context changes while hidden", async (t) => {
  const { view, calls } = await rollbackSubject(t);
  await view.render({
    token: "fixture",
    active: false,
    navigate() {},
    expectedTenantId: "B",
    requestedRunId: null,
  });
  await view.render({
    token: "fixture",
    active: true,
    navigate() {},
    expectedTenantId: "B",
    requestedRunId: "different-run",
  });
  assert.match(view.element.textContent, /run-fixture/);
  await click(findButton(view, "redesign.retryExact"));
  assert.equal(calls[0][1], "run-fixture");
  assert.equal(calls[1][1], "run-fixture");
  assert.equal(calls[0][2], calls[1][2]);
  assert.equal(calls[0][3].idempotencyKey, calls[1][3].idempotencyKey);
});
