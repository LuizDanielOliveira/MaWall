import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { React, act, click, loadComponent, mount, waitFor } from "./test-support/component-harness.mjs";
const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
const { onboardingDestination, readOnboardingReturn, returnMatchesRun } = loadComponent("components/onboarding/onboarding-navigation.ts");
const scope = "tenant:branch:session:auth";
const permissions = ["settings.manage", "settings.view", "product.view", "product.manage", "user.view", "user.manage", "table.view", "floor_map.view", "floor_map.edit"];
const context = { scope, runId: "run-1", stepKey: "catalog", createdAt: Date.now() };
test("destinations require current section and exact write/read permissions", () => {
  assert.equal(onboardingDestination("catalog", { permissions }, ["menu"]).target.section, "menu");
  assert.equal(onboardingDestination("catalog", { permissions: ["product.view"] }, ["menu"]).reason, "permission");
  assert.equal(onboardingDestination("catalog", { permissions }, []).reason, "permission");
  assert.equal(onboardingDestination("team_access", { permissions: ["user.manage", "settings.view"] }, ["settings"]).reason, "permission");
  assert.equal(onboardingDestination("payments_setup", { permissions }, ["settings"]).target.panel, "financial");
  assert.equal(onboardingDestination("fiscal_setup", { permissions }, ["settings"]).reason, "external");
  assert.equal(onboardingDestination("business_profile", { permissions }, ["settings"]).reason, "external");
  assert.equal(onboardingDestination("__proto__", { permissions }, ["settings"]).target, null);
});
test("return context rejects changed identity, stale/future values and untrusted destinations", () => {
  assert.deepEqual(readOnboardingReturn(JSON.stringify(context), scope), context);
  for (const invalid of [null, "invalid", JSON.stringify({ ...context, scope: "another-branch" }), JSON.stringify({ ...context, stepKey: "https://other.invalid" }), JSON.stringify({ ...context, createdAt: Date.now() - 7_200_001 }), JSON.stringify({ ...context, createdAt: Date.now() + 999999 })]) {
    assert.equal(readOnboardingReturn(invalid, scope), null);
  }
  assert.equal(returnMatchesRun(context, scope, { id: "other", steps: [{ key: "catalog" }] }), false);
});
const run = { id: "run-1", status: "IN_PROGRESS", createdAt: "2026-10-13T12:00:00Z", startedAt: null, targetAt: null,
  steps: [
    { id: "catalog-1", key: "catalog", label: "Catálogo", status: "PENDING", required: true, evidence: { summary: "Nenhum produto ativo" } },
    // Desde 15/10/2026 a API devolve a nota fiscal como opcional (decisao do dono).
    { id: "fiscal-1", key: "fiscal_setup", label: "Fiscal", status: "BLOCKED", required: false, evidence: null, blockedReason: "Nota fiscal opcional, ainda nao ligada" },
  ] };
let online = true;
let refetchPending = false;
let calls = [];
const { OnboardingChecklist } = loadComponent("components/onboarding/OnboardingChecklist.tsx", {
  "react-i18next": { useTranslation: () => ({ t: key => key }) },
  "../../lib/api": { api: {
    onboardingCurrent: async () => refetchPending ? new Promise(() => {}) : structuredClone(run),
    verifyOnboardingStep: async (...args) => { calls.push(args); return structuredClone(run); },
  } },
  "../remote-data/use-online-status": { useOnlineStatus: () => online },
  "../remote-data/RemoteDataBoundary": { RemoteDataBoundary: ({ children }) => children },
  "../../ui/formatters": { formatDate: x => x, formatDateTime: x => x },
  "../../lib/operator-error": { operatorErrorMessage: (_error, _t, fallback) => fallback },
});
async function render(overrides = {}) {
  calls = []; online = overrides.online ?? true; refetchPending = false;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false, gcTime: Infinity } } });
  const navigations = []; let handled = 0;
  const view = await mount(OnboardingChecklist, { token: "fixture", canManage: true, scope, accessContext: { permissions }, visibleSections: ["menu", "settings"], onConfigure: (...args) => navigations.push(args), onReturnHandled: () => handled++, ...overrides },
    child => React.createElement(QueryClientProvider, { client }, child));
  await waitFor(() => view.element.querySelector(".onboarding-next"));
  return { ...view, client, navigations, handled: () => handled, async close() { await view.unmount(); client.clear(); } };
}
test("configuration opens with same run/key but never completes or creates a run", async () => {
  const view = await render();
  try {
    await click(view.element.querySelector(".onboarding-next button"));
    assert.equal(view.navigations.length, 1);
    assert.deepEqual(view.navigations[0].slice(0, 2), ["run-1", "catalog"]);
    assert.equal(calls.length, 0);
    assert.match(view.element.textContent, /Nenhum produto ativo/);
    const fiscal = view.element.querySelectorAll(".onboarding-step")[1];
    assert.match(fiscal.textContent, /onboarding.navigation.external/);
    // Opcional: o restaurante pode ignorar a nota e seguir operando.
    assert.match(fiscal.textContent, /onboarding.optional/);
    assert.match(fiscal.textContent, /onboarding.stepSkip/);
  } finally { await view.close(); }
});
test("offline and unsaved configuration disable navigation without losing evidence", async () => {
  for (const overrides of [{ online: false }, { navigationBlocked: true }]) {
    const view = await render(overrides);
    try {
      assert.equal(view.element.querySelector(".onboarding-next button").disabled, true);
      assert.equal(view.navigations.length, 0);
      assert.equal(calls.length, 0);
    } finally { await view.close(); }
  }
});
test("return highlights same step and verification reuses the server run; stale run never highlights", async () => {
  const view = await render({ returnContext: context });
  try {
    const returned = view.element.querySelector('[data-onboarding-returned="true"]');
    assert.ok(returned);
    const verify = [...returned.querySelectorAll("button")].find(e => e.textContent.includes("onboarding.stepVerify"));
    await click(verify); await waitFor(() => view.handled() === 1);
    assert.deepEqual(calls[0], ["fixture", "run-1", "catalog"]);
  } finally { await view.close(); }
  const other = await render({ returnContext: { ...context, runId: "run-old" } });
  try { assert.equal(other.element.querySelector('[data-onboarding-returned="true"]'), null); assert.match(other.element.textContent, /onboarding.navigation.runChanged/); }
  finally { await other.close(); }
});

test("stale refetch blocks configuration until current authority returns", async () => {
  const view = await render();
  try {
    refetchPending = true;
    await act(async () => view.client.setQueryData(["onboarding", "current", scope], structuredClone(run), { updatedAt: Date.now() - 6 * 60_000 }));
    await click(view.element.querySelector(".onboarding-refresh"));
    await waitFor(() => view.element.querySelector(".onboarding-next button").disabled);
    await click(view.element.querySelector(".onboarding-next button"));
    assert.equal(view.navigations.length, 0);
    assert.equal(calls.length, 0);
  } finally { await view.close(); refetchPending = false; }
});
