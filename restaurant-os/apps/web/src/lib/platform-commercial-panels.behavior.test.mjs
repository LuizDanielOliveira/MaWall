import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { act, click, deferred, input, loadComponent, mount, React, waitFor } from "./test-support/component-harness.mjs";

const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");

const translate = (key, values) => `${key}${values ? ` ${Object.values(values).join(" ")}` : ""}`;
const errors = loadComponent("lib/api-error.ts");
const prefix = "platformPage.tenant.plan.";
const line = { id: "sub-A", status: "SUSPENDED", planCode: "FOUNDATION", periodStart: "2026-10-01T00:00:00.000Z", periodEnd: "2026-11-01T00:00:00.000Z", trialEndsAt: null, graceEndsAt: null };
const summary = () => ({ subscription: null, current: { ...line, access: { effective: false, state: "SUSPENDED", blockedBy: "status", blockedAt: null, repairable: true } },
  entitlements: [{ capability: "users.max", enabled: true, limit: 20, config: null, source: "PLAN" }],
  overrides: [{ id: "override-A", capability: "users.max", enabled: null, limit: 20, reason: "Fixture exception", expiresAt: null }], scale: null });
const usage = () => ({ periodStart: line.periodStart, periodEnd: line.periodEnd, metrics: [{ metric: "users.max", consumed: 7, activeReserved: 3 }] });
async function panel(overrides = {}, kind = "plan") {
  const calls = [];
  const handlers = { platformTenantSubscription: summary, platformTenantUsage: usage,
    platformCommercialPlans: () => [{ id: "plan-A", code: "FOUNDATION", name: "Foundation", isActive: true, versions: [{ id: "version-A", version: 1, monthlyPriceCents: 1000, currency: "BRL" }] }],
    platformAssignTenantSubscription: () => ({ id: "sub-new", status: "ACTIVE" }),
    platformUpdateTenantSubscription: (_token, _tenant, body) => ({ id: "sub-A", status: body.status }),
    platformReactivateTenantSubscription: () => ({ reactivated: false, created: false, subscription: { id: "sub-A", currentPeriodEnd: line.periodEnd }, access: { effective: true } }),
    platformGrantTenantOverride: () => ({ id: "override-new" }),
    platformRevokeTenantOverride: () => ({ id: "override-A", revokedAt: "2026-10-24T10:00:00.000Z" }), ...overrides };
  const api = new Proxy({}, { get: (_target, method) => async (...args) => { calls.push({ method, args }); return handlers[method](...args); } });
  const i18n = { t: translate, language: "en-US", resolvedLanguage: "en-US" };
  const panels = loadComponent("components/platform/PlatformTenantPanels.tsx", {
    "../../lib/api": { api }, "../../lib/api-error": errors,
    "../../i18n": { __esModule: true, default: i18n },
    "react-i18next": { useTranslation: () => ({ t: translate, i18n }) },
    "../../app/use-effective-feature-flags": { useEffectiveFeatureFlags: () => ({}) },
  });
  let key = 0;
  const hooks = loadComponent("components/platform/use-platform-command-attempt.ts", {
    "../../lib/api": { api, newIdempotencyKey: () => `fixture-${++key}`, onAuthExpired: () => () => {} },
    "../../auth/use-auth": { useAuth: () => ({ token: "fixture", sessionVersion: 1, authorizationIdentity: 1, authorizationRevision: 1, loading: false, user: { id: "actor-A", isSuperAdmin: true, roles: [], permissions: [] } }) },
    "../../lib/authentication-transition": { authenticationContextReady: () => true },
  });
  function Harness() { const commands = hooks.usePlatformCommandAttempts({ selectedTenantId: "tenant-A" }); return React.createElement(kind === "billing" ? panels.PlatformTenantBillingPanel : panels.PlatformTenantPlanPanel, { token: "fixture", tenantId: "tenant-A", tenantLabel: "Account A", commands }); }
  let generation = 0;
  function Remountable({ instance = 0 }) { return React.createElement(Harness, { key: instance }); }
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const view = await mount(Remountable, {}, (child) => React.createElement(QueryClientProvider, { client }, child));
  await waitFor(() => !client.isFetching());
  return { view, client, calls, handlers,
    remount: () => view.render({ instance: ++generation }),
    button: (key) => [...view.element.querySelectorAll("button")].find((node) => node.textContent.trim() === prefix + key),
    async close() { await view.unmount(); client.clear(); },
  };
}
async function confirm() {
  const dialog = document.querySelector(".ds-confirm"); assert.ok(dialog);
  await click([...dialog.querySelectorAll(".ds-confirm-foot button")].at(-1));
}

for (const kind of ["assign", "changeStatus", "reactivate", "newOverride", "revoke"]) {
  test(`commercial ${kind} reviews before dispatch and sends its own exact contract`, async () => {
    const subject = await panel();
    try {
      await click(subject.button(kind));
      const form = subject.view.element.querySelector("form");
      if (kind === "changeStatus") await input(form.querySelector("select"), "ACTIVE");
      if (kind === "newOverride") {
        await input(form.querySelector("select"), "false");
        await input(form.querySelector('input[type="number"]'), "0");
        await input(form.querySelector("textarea"), "Reviewed fixture exception");
      }
      if (kind !== "revoke") await click(form.querySelector('button[type="submit"]'));
      assert.equal(subject.calls.some(({ method }) => /Assign|Update|Reactivate|GrantTenant|RevokeTenant/.test(method)), false);
      await confirm();
      const method = ({ assign: "platformAssignTenantSubscription", changeStatus: "platformUpdateTenantSubscription", reactivate: "platformReactivateTenantSubscription", newOverride: "platformGrantTenantOverride", revoke: "platformRevokeTenantOverride" })[kind];
      await waitFor(() => subject.calls.some((call) => call.method === method));
      const { args } = subject.calls.find((call) => call.method === method);
      assert.equal(args[1], "tenant-A"); assert.ok(args[3].idempotencyKey); assert.equal(args[3].signal.aborted, false);
      if (kind === "assign") { assert.equal(args[2].planCode, "FOUNDATION"); assert.notEqual(args[2].idempotencyKey, args[3].idempotencyKey); }
      if (kind === "changeStatus") assert.equal(args[2].status, "ACTIVE");
      if (kind === "reactivate") {
        assert.ok(args[2].currentPeriodEnd);
        await waitFor(() => subject.view.element.textContent.includes(prefix + "reactivateNoopBody"));
        assert.equal(subject.view.element.textContent.includes(prefix + "reactivateDoneBody"), false);
      }
      if (kind === "newOverride") { assert.equal(args[2].enabled, false); assert.equal(args[2].limit, 0); assert.notEqual(args[2].operationKey, args[3].idempotencyKey); }
      if (kind === "revoke") assert.equal(args[2], "override-A");
    } finally { await subject.close(); }
  });
}

test("contract, usage and catalogue fail independently; resources remain searchable with reserved usage", async () => {
  const subject = await panel({ platformCommercialPlans: () => { throw new errors.ApiError("", 503, null); } });
  try {
    assert.ok(subject.view.element.textContent.includes("FOUNDATION"));
    assert.ok(subject.view.element.textContent.includes("commercial.subscription.reserved 3"));
    assert.equal(subject.button("assign").disabled, true);
    await input(subject.view.element.querySelector('input[type="search"]'), "absent-resource");
    assert.ok(subject.view.element.textContent.includes(prefix + "resources.noMatches"));
    await input(subject.view.element.querySelector('input[type="search"]'), "users.max");
    assert.equal(subject.view.element.querySelectorAll(".pt-entitlement-list li").length, 1);
    subject.handlers.platformTenantUsage = () => { throw new errors.ApiError("", 503, null); };
    await act(async () => { await subject.client.invalidateQueries({ queryKey: ["platform-tenant", "tenant-A", "commercial", "usage"] }); });
    await waitFor(() => subject.view.element.textContent.includes("platformPage.tenant.read.previous"));
    assert.ok(subject.view.element.textContent.includes("FOUNDATION"));
    assert.ok(subject.view.element.textContent.includes("commercial.subscription.reserved 3"));
    subject.handlers.platformTenantSubscription = () => { throw new errors.ApiError("", 403, null); };
    await act(async () => { await subject.client.invalidateQueries({ queryKey: ["platform-tenant", "tenant-A", "commercial", "subscription"] }); });
    await waitFor(() => subject.view.element.textContent.includes("platformPage.tenant.read.denied"));
    assert.equal(subject.view.element.textContent.includes("FOUNDATION"), false);
    assert.ok(subject.view.element.textContent.includes("commercial.subscription.reserved 3"));
  } finally { await subject.close(); }
});

test("paid invoices and payment timestamps render with the explicit UTC zone", async () => {
  const subject = await panel({ platformTenantBilling: () => [{ id: "invoice-A", status: "PAID", currency: "BRL", amountCents: 49000,
    periodStart: line.periodStart, periodEnd: line.periodEnd, dueAt: line.periodStart, paidAt: line.periodStart, chargeAttempts: 1,
    provider: "FIXTURE", pendingChargeId: null, payments: [{ id: "payment-A", status: "SUCCEEDED", amountCents: 49000, occurredAt: line.periodStart, failureCode: null }] }] }, "billing");
  try {
    assert.equal(subject.view.element.querySelectorAll(".pt-invoice-list > li").length, 1);
    assert.match(subject.view.element.textContent, /UTC/);
    assert.equal(subject.view.element.querySelector(".pt-payment-list time").getAttribute("datetime"), line.periodStart);
  } finally { await subject.close(); }
});

test("commercial denial survives remount and an outage until a new authorized subscription read", async () => {
  const subject = await panel();
  const queryKey = ["platform-tenant", "tenant-A", "commercial", "subscription"];
  try {
    for (const status of [403, 503]) {
      subject.handlers.platformTenantSubscription = () => { throw new errors.ApiError("Fixture", status, null); };
      await act(async () => { await subject.client.refetchQueries({ queryKey }); });
      await waitFor(() => !subject.client.isFetching());
      await waitFor(() => !subject.view.element.textContent.includes("FOUNDATION"));
    }
    assert.ok(subject.client.getQueryData(queryKey), "retain old cache to exercise the denial barrier");
    const recovery = deferred();
    subject.handlers.platformTenantSubscription = () => recovery.promise;
    await subject.remount();
    assert.equal(subject.view.element.textContent.includes("FOUNDATION"), false);
    assert.equal(Boolean(subject.button("changeStatus")), false);
    await act(async () => recovery.resolve(summary()));
    await waitFor(() => subject.view.element.textContent.includes("FOUNDATION"));
  } finally { await subject.close(); }
});
