import assert from "node:assert/strict";
import test from "node:test";
import { input, loadComponent, mount } from "./test-support/component-harness.mjs";

const t = (key, params) => params ? `${key} ${JSON.stringify(params)}` : key;
const { UsageMeter } = loadComponent("components/commercial/SubscriptionPanel.tsx", {
  "react-i18next": { useTranslation: () => ({ t }) },
  "../../lib/api": { api: {} },
  "./SubscriptionSelfService": { SubscriptionSelfService: () => null },
  "../../ui/formatters": { formatNumber: String },
});

test("unlimited usage displays actual consumed and active reserved amounts without a made-up progress percentage", async (context) => {
  const panel = await mount(UsageMeter, {
    entitlement: { capability: "ai.requests.monthly", enabled: true, limit: null }, consumed: 37, reserved: 4,
  });
  context.after(() => panel.unmount());
  assert.ok(panel.element.textContent.includes('"value":"41"'));
  assert.ok(panel.element.textContent.includes('"value":"37"'));
  assert.ok(panel.element.textContent.includes('"value":"4"'));
  assert.ok(panel.element.textContent.includes("commercial.subscription.noLimit"));
  assert.equal(panel.element.querySelector('[role="progressbar"]'), null);
});

test("finite usage preserves over-limit truth in text and clamps only the accessible progressbar", async (context) => {
  const panel = await mount(UsageMeter, {
    entitlement: { capability: "users.max", enabled: true, limit: 10 }, consumed: 9, reserved: 4,
  });
  context.after(() => panel.unmount());
  assert.equal(panel.element.querySelector("article > strong").textContent, "13 / 10");
  assert.equal(panel.element.querySelector('[role="progressbar"]').getAttribute("aria-valuenow"), "10");
});

test("feature entitlements show included status instead of meaningless consumption counters", async (context) => {
  const panel = await mount(UsageMeter, {
    entitlement: { capability: "feature.delivery", enabled: false, limit: null }, consumed: 0, reserved: 0,
  });
  context.after(() => panel.unmount());
  assert.ok(panel.element.querySelector("article > strong").textContent.includes("settings.businessWorkspace.plan.unavailable"));
  assert.equal(panel.element.querySelector("footer"), null);
  assert.equal(panel.element.querySelector('[role="progressbar"]'), null);
});

test("daily AI budget names the server's integer cents unit without inventing a currency", async (context) => {
  const panel = await mount(UsageMeter, {
    entitlement: { capability: "ai.cost.daily.cents", enabled: true, limit: 5000 }, consumed: 1963, reserved: 37,
  });
  context.after(() => panel.unmount());
  assert.equal(panel.element.querySelector("article > strong").textContent, 'settings.businessWorkspace.plan.cents {"value":"2000"} / settings.businessWorkspace.plan.cents {"value":"5000"}');
});

test("team directory searches actual role names and combines status filters without changing a user's access", async (context) => {
  const people = [
    { id: "a", name: "Ana", email: "ana@example.test", status: "ACTIVE", roles: [{ id: "cook", name: "Cozinha" }] },
    { id: "b", name: "Bruno", email: "bruno@example.test", status: "BLOCKED", roles: [{ id: "bar", name: "Bar" }] },
  ];
  const details = Object.fromEntries(people.map((person) => [person.id, { ...person, permissions: ["order.view", "order.create", "user.view"] }]));
  const roles = [];
  let writes = 0;
  const { AdminCenter } = loadComponent("components/admin/AdminCenter.tsx", {
    "react-i18next": { useTranslation: () => ({ t }) },
    "../../i18n": { __esModule: true, default: { t } },
    "../../lib/api": { api: {} },
    "@tanstack/react-query": {
      useQuery: ({ queryKey, enabled }) => ({ isSuccess: enabled !== false, data: enabled === false ? undefined : queryKey[0] === "admin-users" ? people : queryKey[0] === "admin-user" ? details[queryKey[1]] : roles }),
      useQueryClient: () => ({ invalidateQueries() {} }),
      useMutation: () => ({ mutate() {writes += 1;}, isPending: false }),
    },
    "../../auth/use-auth": { useAuth: () => ({ user: { id: "viewer" } }) },
    "../../ui/dialog-presence": { DialogPresence: ({ children }) => children },
    "./FeatureFlagsPanel": { FeatureFlagsPanel: () => null },
    "../privacy/PersonalDataActions": { UserPrivacyActions: () => null },
    "../../ui/components": { Modal: () => null },
  });
  const panel = await mount(AdminCenter, { token: "fixture", canViewUsers: true, canManageUsers: false, canViewRoles: true, canManageRoles: false, canManageTenant: false });
  context.after(() => panel.unmount());
  assert.equal(panel.element.querySelectorAll(".adm-list .cust-row").length, 2);
  await input(panel.element.querySelector('input[type="search"]'), "coZInha");
  assert.equal(panel.element.querySelectorAll(".adm-list .cust-row").length, 1);
  assert.ok(panel.element.querySelector(".adm-list .cust-row").textContent.includes("Ana"));
  await input(panel.element.querySelector(".adm-directory-filters select"), "BLOCKED");
  assert.equal(panel.element.querySelectorAll(".adm-list .cust-row").length, 0);
  assert.ok(panel.element.textContent.includes("settings.businessWorkspace.team.noResults"));
  assert.equal(panel.element.querySelectorAll(".adm-effective-group").length, 2);
  assert.equal(writes, 0);
});
