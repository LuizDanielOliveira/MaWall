import assert from "node:assert/strict";
import test from "node:test";
import * as reactQuery from "@tanstack/react-query";
import {
  React,
  act,
  click,
  input,
  deferred,
  flush,
  waitFor,
  loadComponent,
  mount,
} from "./test-support/component-harness.mjs";

const errors = loadComponent("lib/api-error.ts");
const { createPlatformCommandController } = loadComponent(
  "components/platform/platform-command-attempt.ts",
);
const { invalidatePlatformTenantQueries } = loadComponent(
  "lib/platform-query-keys.ts",
);
const ui = {
  ...loadComponent("ui/components/Input.tsx"),
  ...loadComponent("ui/components/Button.tsx"),
  ...loadComponent("ui/components/Toggle.tsx"),
};
const { QueryClient, QueryClientProvider } = reactQuery;
const at = "2026-10-24T08:00:00.000Z";
function preview(id = "tenant-a", blocked = false) {
  return {
    tenant: {
      id,
      name: `Account ${id}`,
      slug: id,
      lifecycleStatus: "SUSPENDED",
      lifecycleReason: null,
      lifecycleChangedAt: at,
      lifecycleChangedBy: null,
      anonymizedAt: null,
      anonymizedPolicyVersion: null,
    },
    live: {
      openCashRegisters: blocked ? 1 : 0,
      openTableSessions: 0,
      paidPublicOrderTickets: 2,
      paidDeliveriesInFlight: 3,
    },
    users: { active: 0, lockedByPlatform: 4 },
    legalHolds: [],
    steps: ["SUSPEND", "RESUME", "DEACTIVATE", "ANONYMIZE"].map((action) => ({
      action,
      available: true,
      reversible: action !== "ANONYMIZE",
      confirmation: `${action}|${id}|${id}`,
      warning: `Server consequence ${action}`,
      overridable: action === "SUSPEND",
      blockedBy:
        blocked && ["SUSPEND", "DEACTIVATE"].includes(action)
          ? [{ code: "TENANT_LIFECYCLE_OPEN_CASH_REGISTER", count: 1 }]
          : [],
      warnedBy:
        action === "RESUME"
          ? []
          : [
              {
                code: "PAID_TICKETS",
                count: 2,
                message: "Paid orders are separate",
              },
              {
                code: "PAID_DELIVERY",
                count: 3,
                message: "Paid deliveries are separate",
              },
            ],
    })),
    anonymizationRemainders: [
      "FiscalConfigurationRevision",
      "FiscalConfigurationActivation",
      "FiscalCalculationRevision",
      "FiscalEmissionDispatch",
    ].map((model) => ({
      model,
      disposition: "PRESERVE",
      fields: ["content"],
      reason: "Preserved fiscal evidence",
    })),
    deletionRefusal: {
      code: "TENANT_DELETE_REFUSED",
      message: "Deletion unavailable",
      restrictedModels: ["Order"],
      closestAvailableStep: "ANONYMIZE",
    },
    policyVersion: "fixture-policy",
  };
}
function result(attempt) {
  return {
    tenantId: attempt.target.tenantId,
    lifecycleStatus:
      attempt.kind === "lifecycle.resume" ? "ACTIVE" : "SUSPENDED",
    changedAt: at,
    changedBy: "fixture@example.invalid",
    reason: attempt.body.reason,
    alreadyAtStep: false,
    lockedUsers: 4,
    revokedSessions: 0,
    cancelledSubscriptions: 0,
    subscriptionRestored: false,
    nextStep: "Server next step",
    openCashRegisters: 0,
    openTableSessions: 0,
    paidPublicOrderTickets: 0,
    paidDeliveriesInFlight: 0,
  };
}
async function setup(t, options = {}) {
  const auth = {
    token: "cookie",
    user: { id: "actor", isSuperAdmin: true },
    loading: false,
    sessionVersion: 1,
    authorizationIdentity: 1,
  };
  let tenantId = "tenant-a";
  let render;
  let nonce = 0;
  let mountVersion = 0;
  const reads = [];
  const writes = [];
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  const commands = createPlatformCommandController({
    context: () => ({
      selectedTenantId: tenantId,
      token: auth.token,
      allowed: Boolean(auth.user?.isSuperAdmin),
      owner: {
        sessionVersion: auth.sessionVersion,
        authorizationIdentity: auth.authorizationIdentity,
        fingerprint: auth.user.id,
        authenticationGeneration: 1,
      },
    }),
    key: () => `fixture-key-${++nonce}`,
    execute: async (attempt) => {
      writes.push(attempt);
      return options.execute ? options.execute(attempt) : result(attempt);
    },
    failure: (error) => ({
      status: error.status ?? 0,
      code: error.code ?? null,
      requestId: null,
      retryAfterSeconds: null,
    }),
    confirmed: (attempt) =>
      invalidatePlatformTenantQueries(client, {
        tenantId: attempt.target.tenantId,
        effect: "lifecycle",
        throwOnError: true,
      }),
    changed: () => render?.((version) => version + 1),
  });
  const Component = loadComponent(
    "components/platform/PlatformTenantLifecyclePanel.tsx",
    {
      "@tanstack/react-query": reactQuery,
      "react-i18next": {
        useTranslation: () => ({
          t: (key) => key,
          i18n: { language: "en-US" },
        }),
      },
      "../../auth/use-auth": { useAuth: () => auth },
      "../../lib/api": {
        api: {
          platformTenantLifecycle: async (...args) => {
            reads.push(args);
            return options.read
              ? options.read(...args)
              : preview(args[1], options.blocked);
          },
        },
      },
      "../../lib/api-error": errors,
      "../../lib/authorization-session": {
        authorizationFingerprint: (user) => user.id,
      },
      "../../lib/authentication-transition": {
        authenticationContextReady: () => true,
      },
      "../../ui/components": ui,
    },
  ).default;
  function Harness(props) {
    const [, rerender] = React.useState(0);
    render = rerender;
    return React.createElement(Component, props);
  }
  let props = { token: auth.token, tenantId, commands };
  const mounted = await mount(Harness, props, (child) =>
    React.createElement(QueryClientProvider, { client }, child),
  );
  t.after(async () => {
    await mounted.unmount();
    client.clear();
  });
  const button = (key) =>
    [...mounted.element.querySelectorAll("button")].find(
      (button) => button.textContent === `platformPage.lifecycle.${key}`,
    );
  const choose = (action) =>
    [...mounted.element.querySelectorAll("button")].find(
      (button) =>
        button.textContent ===
        `platformPage.lifecycle.choose: platformPage.lifecycle.${action}`,
    );
  const fill = async (action, reason = "Fixture change requested") => {
    await click(choose(action.toLowerCase()));
    await waitFor(() => mounted.element.querySelector("textarea"));
    await input(mounted.element.querySelector("textarea"), reason);
    await input(
      mounted.element.querySelector('input:not([type="checkbox"])'),
      `${action}|${tenantId}|${tenantId}`,
    );
  };
  return {
    ...mounted,
    auth,
    reads,
    writes,
    commands,
    client,
    button,
    choose,
    fill,
    async changeTenant(id) {
      tenantId = id;
      props = { ...props, tenantId };
      await act(() => commands.select(id));
      await mounted.render(props);
    },
    async rerender() {
      await mounted.render(props);
    },
    async remount() {
      props = { ...props, key: ++mountVersion };
      await mounted.render(props);
    },
  };
}

test("suspension fetches a fresh preview, requires exact confirmation and explicit force, and submits only the reviewed snapshot", async (t) => {
  const pending = deferred();
  const page = await setup(t, {
    blocked: true,
    execute: () => pending.promise,
  });
  await waitFor(() => page.choose("suspend"));
  await page.fill("SUSPEND");
  assert.equal(page.reads.length, 2);
  await click(page.button("review"));
  assert.equal(page.commands.getTenantState("tenant-a").attempts.length, 0);
  await click(page.element.querySelector('[role="switch"]'));
  await input(
    page.element.querySelector('input:not([type="checkbox"])'),
    "wrong literal",
  );
  await click(page.button("review"));
  assert.equal(page.commands.getTenantState("tenant-a").attempts.length, 0);
  await input(
    page.element.querySelector('input:not([type="checkbox"])'),
    "SUSPEND|tenant-a|tenant-a",
  );
  await click(page.button("review"));
  const prior = page.commands.getTenantState("tenant-a").attempts[0];
  await input(
    page.element.querySelector("textarea"),
    "Changed reviewed reason",
  );
  assert.equal(page.commands.getTenantState("tenant-a").attempts.length, 0);
  await click(page.button("review"));
  const reviewed = page.commands.getTenantState("tenant-a").attempts[0];
  assert.notEqual(reviewed.id, prior.id);
  const submit = page.button("submit");
  await act(() => {
    submit.click();
    submit.click();
  });
  await flush();
  assert.equal(page.writes.length, 1);
  assert.deepEqual(page.writes[0].body, {
    confirmation: "SUSPEND|tenant-a|tenant-a",
    reason: "Changed reviewed reason",
    force: true,
  });
  assert.equal(page.element.querySelector("textarea"), null);
  pending.resolve(result(reviewed));
  await flush();
});

test("resume has no force control and reports restored users without restoring subscription", async (t) => {
  const page = await setup(t);
  await waitFor(() => page.choose("resume"));
  await page.fill("RESUME");
  assert.equal(page.element.querySelector('[role="switch"]'), null);
  await click(page.button("review"));
  await click(page.button("submit"));
  await waitFor(() =>
    page.element.querySelector(".platform-lifecycle-receipt"),
  );
  assert.ok(
    page.element.textContent.includes("platformPage.lifecycle.restoredUsers"),
  );
  assert.ok(
    page.element.textContent.includes(
      "platformPage.lifecycle.subscriptionNotRestored",
    ),
  );
  assert.equal(page.writes.length, 1);
  assert.equal(page.writes[0].body.force, undefined);
});

test("anonymization exposes the dynamic fiscal retention inventory and never offers force", async (t) => {
  const page = await setup(t, { blocked: true });
  await waitFor(() => page.choose("anonymize"));
  await page.fill("ANONYMIZE");
  assert.equal(page.element.querySelector('[role="switch"]'), null);
  assert.equal(
    page.element.querySelector(".platform-lifecycle-remainders").open,
    true,
  );
  for (const model of [
    "FiscalConfigurationRevision",
    "FiscalConfigurationActivation",
    "FiscalCalculationRevision",
    "FiscalEmissionDispatch",
  ])
    assert.ok(page.element.textContent.includes(model));
  assert.ok(
    page.element.textContent.includes("platformPage.lifecycle.irreversible"),
  );
  assert.ok(page.element.textContent.includes("Paid orders are separate"));
  assert.ok(page.element.textContent.includes("Paid deliveries are separate"));
});

test("late reads from A cannot populate B and changing target clears the draft", async (t) => {
  const late = deferred();
  let reads = 0;
  const page = await setup(t, {
    read: (_token, id) => (++reads === 2 ? late.promise : preview(id)),
  });
  await waitFor(() => page.choose("suspend"));
  await click(page.choose("suspend"));
  await page.changeTenant("tenant-b");
  await waitFor(() => page.element.textContent.includes("Account tenant-b"));
  late.resolve(preview("tenant-a"));
  await flush();
  assert.equal(page.element.textContent.includes("Account tenant-a"), false);
  assert.equal(page.element.querySelector("textarea"), null);
  assert.equal(page.writes.length, 0);
  assert.equal(page.reads[1][2].signal.aborted, true);
});

test("authority refusal hides prior data and clears confirmation; ordinary read failure only preserves a labelled snapshot", async (t) => {
  let failure;
  const page = await setup(t, {
    read: (_token, id) => (failure ? Promise.reject(failure) : preview(id)),
  });
  await waitFor(() => page.choose("resume"));
  await page.fill("RESUME");
  failure = new errors.ApiError("", 503, null);
  await click(page.button("refresh"));
  await waitFor(() =>
    page.element.textContent.includes("platformPage.lifecycle.previous"),
  );
  assert.ok(page.element.textContent.includes("Account tenant-a"));
  assert.equal(page.element.querySelector("textarea"), null);
  failure = new errors.ApiError("", 403, null);
  await click(page.button("refresh"));
  await waitFor(() => !page.element.textContent.includes("Account tenant-a"));
  assert.equal(page.choose("resume"), undefined);
  failure = new errors.ApiError("", 503, null);
  await click(page.button("refresh"));
  await waitFor(() => !page.button("refresh").disabled);
  assert.equal(page.element.textContent.includes("Account tenant-a"), false);
  assert.equal(page.choose("resume"), undefined);
  await page.remount();
  await waitFor(() => !page.button("refresh").disabled);
  assert.equal(page.element.textContent.includes("Account tenant-a"), false);
  assert.equal(page.choose("resume"), undefined);
  failure = undefined;
  await click(page.button("refresh"));
  await waitFor(() => page.choose("resume"));
  assert.ok(page.element.textContent.includes("Account tenant-a"));
});

test("a confirmed command survives a failed refresh and cannot be resubmitted from stale state", async (t) => {
  let applied = false;
  const page = await setup(t, {
    read: (_token, id) =>
      applied
        ? Promise.reject(new errors.ApiError("", 503, null))
        : preview(id),
    execute: (attempt) => {
      applied = true;
      return result(attempt);
    },
  });
  await waitFor(() => page.choose("resume"));
  await page.fill("RESUME");
  await click(page.button("review"));
  await click(page.button("submit"));
  await waitFor(() =>
    page.element.textContent.includes(
      "platformPage.commands.confirmedRefreshFailed",
    ),
  );
  assert.equal(
    page.commands.getTenantState("tenant-a").attempts.at(-1).phase,
    "succeeded",
  );
  assert.ok(page.element.querySelector(".platform-lifecycle-receipt"));
  assert.equal(page.choose("resume").disabled, true);
  assert.equal(page.writes.length, 1);
});

test("checking current state after a lost response preserves uncertainty and never fabricates a receipt", async (t) => {
  const page = await setup(t, {
    execute: () => Promise.reject(new Error("response lost")),
  });
  await waitFor(() => page.choose("resume"));
  await page.fill("RESUME");
  await click(page.button("review"));
  await click(page.button("submit"));
  await waitFor(
    () =>
      page.commands.getTenantState("tenant-a").conflict?.phase === "uncertain",
  );
  const attempt = page.commands.getTenantState("tenant-a").conflict;
  await click(page.button("refresh"));
  await waitFor(() => !page.button("refresh").disabled);
  assert.equal(
    page.commands.getTenantState("tenant-a").conflict.id,
    attempt.id,
  );
  assert.equal(page.element.querySelector(".platform-lifecycle-receipt"), null);
  assert.equal(page.writes.length, 1);
  assert.equal(page.choose("resume").disabled, true);
});
