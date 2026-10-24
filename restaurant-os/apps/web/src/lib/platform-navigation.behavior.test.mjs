import assert from "node:assert/strict";
import test from "node:test";
import {
  fixture,
  React,
  act,
  click,
  input,
  flush,
} from "./test-support/platform-page-fixture.mjs";
import { waitFor } from "./test-support/component-harness.mjs";
const h = React.createElement;
const no = () => null;
const tenant = {
  id: "fixture-A",
  name: "Cafe Alpha",
  slug: "cafe-alpha",
  lifecycleStatus: "ACTIVE",
  account: { canOperate: false, state: "NO_SUBSCRIPTION" },
  subscription: null,
  _count: { branches: 1, users: 1 },
};
async function shell(t, path = "/platform/clients?q=Cafe&condition=review") {
  window.history.replaceState({}, "", path);
  let y = 0;
  Object.defineProperty(window, "scrollY", {
    configurable: true,
    get: () => y,
  });
  const originalScroll = window.scrollTo;
  window.scrollTo = (_x, value) => {
    y = value;
  };
  const calls = [],
    controller = {},
    mounts = { commands: 0, outbox: 0 },
    selected = [];
  const record = (kind, value) => async () => {
    calls.push(kind);
    return value;
  };
  const f = fixture({
    platformTenants: record("tenants", [tenant]),
    platformOverview: record("overview", { tenants: 1, branches: 1, users: 1 }),
    platformBackgroundDeadLetterSummary: record("queue", {
      total: 0,
      awaitingHumanGroups: 0,
      scanExhausted: true,
    }),
    platformTenantDetail: record("detail", {
      ...tenant,
      users: [],
      stats: { users: 1, branches: 1, openSessions: 0, openRegisters: 0 },
    }),
  });
  const pane = () => h("p", null, "Fixture detail");
  const Outbox = () => {
    React.useEffect(() => {
      mounts.outbox++;
      return () => mounts.outbox--;
    }, []);
    const [value, setValue] = React.useState("");
    return h("input", {
      "aria-label": "fixture outbox review",
      value,
      onChange: (event) => setValue(event.target.value),
    });
  };
  Object.assign(f.stubs, {
    "../app/use-effective-feature-flags": {
      useEffectiveFeatureFlags: () => ({ releaseCapabilities: {} }),
    },
    "../lib/platform-query-keys": {
      platformQueryKeys: {
        tenants: () => ["platform-tenants"],
        overview: () => ["platform-overview"],
        tenant: (id) => ["platform-tenant", id],
      },
    },
    "../design-system/v2/BrandMark": { RestaurantOsMark: no },
    "../design-system/v2/theme": {
      useTheme: () => ({ preference: "light", setPreference: no }),
    },
    "../components/help/StandaloneHelpEntry": { StandaloneHelpEntry: no },
    "../components/platform/BackgroundJobsDeadLetterPanel": {
      BackgroundJobsDeadLetterPanel: no,
    },
    "../components/platform/PlatformTenantPanels": {
      PlatformTenantPlanPanel: pane,
      PlatformTenantBillingPanel: pane,
      PlatformTenantOnboardingPanel: pane,
      PlatformTenantIntegrationPanel: pane,
      PlatformTenantImpactPanel: pane,
    },
    "../components/platform/PlatformTenantIfoodOrdersPanel": {
      PlatformTenantIfoodOrdersPanel: pane,
    },
    "../components/platform/PlatformTenantLifecyclePanel": {
      __esModule: true,
      default: pane,
    },
    "../components/platform/use-platform-command-attempt": {
      usePlatformCommandAttempts: ({ selectedTenantId }) => {
        React.useEffect(() => {
          mounts.commands++;
          return () => mounts.commands--;
        }, []);
        selected.push(selectedTenantId);
        return controller;
      },
    },
    "../components/platform/OutboxNotificationDispositionPanel": {
      __esModule: true,
      default: Outbox,
    },
    "./PlatformActivityPage": { PlatformActivityPage: no },
    "./PlatformPeoplePage": { PlatformPeoplePage: no },
    "./PlatformProvisioningPage": { PlatformProvisioningPage: no },
  });
  const { PlatformAccountsPage } = f.load("pages/PlatformAccountsPage.tsx");
  const view = await f.open(PlatformAccountsPage, {});
  await flush();
  t.after(async () => {
    await view.unmount();
    f.dispose();
    window.scrollTo = originalScroll;
    window.history.replaceState({}, "", "/");
  });
  return {
    f,
    view,
    calls,
    mounts,
    selected,
    setScroll: (value) => {
      y = value;
    },
  };
}
const anchor = (view, href) =>
  [...view.element.querySelectorAll("a")].find(
    (el) => el.getAttribute("href") === href,
  );
test("client route retains filters, list position and focused row; one stable controller serves all ten tenant destinations", async (t) => {
  const { view, calls, mounts, setScroll } = await shell(t);
  const row = view.element.querySelector("#pa-client-fixture-A");
  assert.ok(row);
  row.focus();
  setScroll(348);
  await click(row);
  await flush();
  assert.equal(window.location.pathname, "/platform/tenants/fixture-A/summary");
  assert.equal(document.activeElement.tagName, "H1");
  assert.equal(view.element.querySelectorAll(".pa-client-group").length, 6);
  assert.equal(view.element.querySelectorAll(".pa-client-nav a").length, 10);
  for (const tab of [
    "plan",
    "billing",
    "onboarding",
    "integrations",
    "data-health",
    "ifood-orders",
    "impact",
    "people",
    "account",
  ]) {
    await click(anchor(view, `/platform/tenants/fixture-A/${tab}`));
    assert.ok(
      view.element.querySelector(`[data-platform-page="tenant-${tab}"]`),
    );
  }
  await click(anchor(view, "/platform/clients?q=Cafe&condition=review"));
  await waitFor(() => document.activeElement.id === "pa-client-fixture-A");
  assert.equal(window.scrollY, 348);
  assert.equal(view.element.querySelector("#pa-client-search").value, "Cafe");
  assert.equal(
    view.element.querySelector("#pa-client-condition").value,
    "review",
  );
  assert.equal(mounts.commands, 1);
  assert.equal(
    calls.filter((call) => call === "detail").length,
    1,
    "only the selected tenant is queried",
  );
  assert.equal(calls.filter((call) => call === "tenants").length, 1);
});
test("Outbox retains its mounted review while navigating to clients and browser history", async (t) => {
  const { view, mounts } = await shell(t, "/platform");
  await click(anchor(view, "/platform/review/outbox"));
  await waitFor(() =>
    view.element.querySelector('[aria-label="fixture outbox review"]'),
  );
  const editor = view.element.querySelector(
    '[aria-label="fixture outbox review"]',
  );
  await input(editor, "synthetic unresolved attempt");
  await click(anchor(view, "/platform/clients"));
  assert.equal(editor.closest('[data-platform-page="outbox"]').hidden, true);
  assert.equal(mounts.outbox, 1);
  await act(async () => {
    window.history.back();
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
  assert.equal(window.location.pathname, "/platform/review/outbox");
  assert.equal(editor.closest('[data-platform-page="outbox"]').hidden, false);
  assert.equal(editor.value, "synthetic unresolved attempt");
  assert.equal(mounts.commands, 1);
});
test("unknown routes offer recovery without mounting a tenant command surface", async (t) => {
  const { view, calls } = await shell(t, "/platform/tenants/fixture-A/unknown");
  assert.match(view.element.textContent, /notFound/);
  assert.ok(anchor(view, "/platform/clients"));
  assert.equal(calls.includes("detail"), false);
  assert.equal(view.element.querySelector(".pa-client-content"), null);
});
