import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";

// The optional harness URL lets the same tests run against the staged files
// before the settings work is integrated into the fiscal checkout.
const { React, mount, flush, loadComponent } = await import(
  process.env.SETTINGS_TEST_HARNESS ?? "./test-support/component-harness.mjs"
);
const h = React.createElement;
const source = (name) => fileURLToPath(new URL(`../${name}`, import.meta.url));
const file = (name) => source(`components/settings/sections/${name}`);
const translate = (key) => key;
const i18n = { useTranslation: () => ({ t: translate }) };
const { SPECIAL_TASKS, SPECIAL_GUIDES } = loadComponent(
  file("section-model.ts"),
);
const { default: pt } = loadComponent(
  source("i18n/locales/parts/pt-BR.settings-sections.ts"),
);
const { default: en } = loadComponent(
  source("i18n/locales/parts/en-US.settings-sections.ts"),
);
const { specialInitialTask } = loadComponent(file("section-context.ts"));

test("callback return opens only the receiving-account task, without trusting its result", () => {
  assert.equal(
    specialInitialTask("payment-account", "?mercadopago=success"),
    "account",
  );
  assert.equal(
    specialInitialTask("payment-account", "?mercadopago=failure"),
    "account",
  );
  assert.equal(specialInitialTask("payment-account", "?other=value"), null);
  assert.equal(specialInitialTask("fiscal", "?mercadopago=success"), null);
});

for (const name of ["SpecialSummary", "SpecialMobileHero"]) {
  test(`${name}: provider callback mounts the account task once and leaves verification to its panel`, async () => {
    window.history.replaceState({}, "", "/?mercadopago=success");
    const opened = [];
    const shell = { openPanel: (task) => opened.push(task) };
    const components = loadComponent(file("SpecialBoards.tsx"), {
      "react-i18next": i18n,
      "../kit/KitCard": {
        KitBoard: ({ children }) => children,
        KitCard: ({ children }) => children,
      },
      "../kit/kit-context": { useKitShell: () => shell },
      "./section-context": {
        useSpecialSettings: () => ({ sectionId: "payment-account" }),
        specialInitialTask,
      },
      "./SpecialHelp": { SpecialHelp: () => null },
      "../../../lib/retryable-lazy": {
        retryableLazyComponent: () => () => null,
      },
      "../../errors/SafeErrorBoundary": {
        SafeErrorBoundary: ({ children }) => children,
      },
    });
    const view = await mount(components[name]);
    try {
      await view.render({});
      assert.deepEqual(opened, ["account"]);
      assert.equal(
        new URLSearchParams(window.location.search).get("mercadopago"),
        "success",
      );
      assert.doesNotMatch(
        view.element.textContent,
        /Tudo salvo|Recebendo|Conectada/,
      );
    } finally {
      await view.unmount();
      window.history.replaceState({}, "", "/");
    }
  });
}

test("all tasks have useful help and an honest save description in both languages", () => {
  for (const [section, tasks] of Object.entries(SPECIAL_TASKS)) {
    for (const catalog of [pt, en]) {
      assert.ok(catalog[section].scope.length > 10);
      for (const task of tasks) {
        const panel = catalog[section].panels[task.id];
        assert.ok(panel.title && panel.question && panel.where && panel.brief);
        assert.ok(panel.saveHint.length > 20);
        for (const item of ["what", "how", "impact"])
          assert.ok(
            panel.help[item].length > 20,
            `${section}.${task.id}.${item}`,
          );
        for (const topic of SPECIAL_GUIDES[task.id] ?? []) {
          for (const field of ["title", "what", "where", "how", "impact"]) {
            assert.ok(
              catalog.guides[topic]?.[field]?.length > 5,
              `${topic}.${field}`,
            );
          }
        }
      }
    }
  }
  assert.deepEqual(
    Object.keys(pt.guides).sort(),
    Object.keys(en.guides).sort(),
  );
});

test("receiving tasks preserve account, terminal and reconciliation order", () => {
  assert.deepEqual(
    SPECIAL_TASKS["payment-account"].map((task) => task.id),
    ["account", "terminal", "reconciliation"],
  );
});

test("fiscal overview uses the canonical readiness cache and suppresses stale status on errors or offline", async () => {
  let online = true;
  let result = {
    isPending: false,
    isError: false,
    refetch: async () => undefined,
    data: {
      state: "ENABLED",
      profile: { sefazEnvironment: "HOMOLOGACAO" },
      blockers: [],
      products: { active: 12, covered: 12 },
    },
  };
  let options;
  const keys = { readiness: ["fiscal", "readiness"] };
  const { FiscalOverview } = loadComponent(file("SpecialLiveStatus.tsx"), {
    "react-i18next": i18n,
    "@tanstack/react-query": {
      useQuery: (value) => {
        options = value;
        return result;
      },
    },
    "../../../lib/api": { api: {} },
    "../../../lib/fiscal-api": { readFiscalReadiness: async () => result.data },
    "../../remote-data/use-online-status": { useOnlineStatus: () => online },
    "../fiscal/fiscal-view": { FISCAL_QUERY_KEYS: keys },
    "./section-context": {
      useSpecialSettings: () => ({ token: "test-session" }),
    },
  });
  const view = await mount(FiscalOverview);
  try {
    assert.equal(options.queryKey, keys.readiness);
    assert.equal(
      view.element.querySelector("[data-fiscal-overview]").dataset
        .fiscalOverview,
      "ENABLED",
    );
    assert.match(view.element.textContent, /HOMOLOGACAO/);
    assert.match(view.element.textContent, /12 \/ 12/);
    result = { ...result, isError: true };
    await view.render({});
    assert.equal(view.element.querySelector("[data-fiscal-overview]"), null);
    assert.match(view.element.textContent, /live.unread/);
    result = { ...result, isError: false };
    online = false;
    await view.render({});
    assert.equal(view.element.querySelector("[data-fiscal-overview]"), null);
  } finally {
    await view.unmount();
  }
});

test("account overview follows effective linkage and never promotes ACTIVE alone or a failed read", async () => {
  let result = {
    isPending: false,
    isError: false,
    refetch: async () => undefined,
    data: {
      configured: true,
      linked: false,
      state: "ACTIVE",
      environment: "production",
      cardReady: false,
    },
  };
  const { AccountOverview } = loadComponent(file("SpecialLiveStatus.tsx"), {
    "react-i18next": i18n,
    "@tanstack/react-query": { useQuery: () => result },
    "../../../lib/api": {
      api: { paymentAccount: { mercadoPagoStatus: async () => result.data } },
    },
    "../../../lib/fiscal-api": { readFiscalReadiness: async () => undefined },
    "../../remote-data/use-online-status": { useOnlineStatus: () => true },
    "../fiscal/fiscal-view": { FISCAL_QUERY_KEYS: {} },
    "./section-context": {
      useSpecialSettings: () => ({ token: "test-session" }),
    },
  });
  const view = await mount(AccountOverview);
  try {
    assert.equal(
      view.element.querySelector("[data-account-overview]").dataset
        .accountOverview,
      "unlinked",
    );
    result = { ...result, data: { ...result.data, linked: true } };
    await view.render({});
    assert.equal(
      view.element.querySelector("[data-account-overview]").dataset
        .accountOverview,
      "linked",
    );
    assert.match(view.element.textContent, /cardPending/);
    result = { ...result, isError: true };
    await view.render({});
    assert.equal(view.element.querySelector("[data-account-overview]"), null);
    assert.match(view.element.textContent, /live.unread/);
  } finally {
    await view.unmount();
  }
});

test("specialized panels forward each authority separately and do not broaden read-only access", async () => {
  let permissions = {
    sectionId: "users",
    token: "test-session",
    canManage: false,
    canViewUsers: true,
    canManageUsers: false,
    canViewRoles: true,
    canManageRoles: false,
    canManageTenant: false,
  };
  const rendered = [];
  const marker = (kind) => (props) => {
    const [initialUserAccess] = React.useState(props.canViewUsers);
    rendered.push({ kind, props });
    return h("div", {
      "data-task-kind": kind,
      "data-initial-user-access": String(initialUserAccess),
    });
  };
  const exportedPanel = (name, kind) => ({ [name]: marker(kind) });
  const parts = loadComponent(file("SpecialPanels.tsx"), {
    "react-i18next": i18n,
    "../../../lib/retryable-lazy": {
      retryableLazyComponent: (loader) => React.lazy(loader),
    },
    "../../../i18n": { withLocalePart: (_part, load) => load },
    "../../errors/SafeErrorBoundary": {
      SafeErrorBoundary: ({ children }) => children,
    },
    "../fiscal/fiscal-locale": { withFiscalLocale: (load) => load },
    "../kit/kit-context": { useKitPanelChrome: () => undefined },
    "./section-context": { useSpecialSettings: () => permissions },
    "./SpecialHelp": { SpecialHelp: () => null },
    "../MfaSecurityPanel": exportedPanel("MfaSecurityPanel", "auth"),
    "../PersonalizationPanel": exportedPanel("PersonalizationPanel", "color"),
    "../PowerModePanel": exportedPanel("PowerModePanel", "power"),
    "../AlertDeliveryPanel": exportedPanel(
      "AlertDeliveryPanel",
      "notifications",
    ),
    "../PaymentAccountPanel": exportedPanel("PaymentAccountPanel", "account"),
    "../PagBankAccountPanel": exportedPanel("PagBankAccountPanel", "account"),
    "../TerminalSettingsPanel": exportedPanel("TerminalSettingsPanel", "terminal"),
    "../SettlementReconciliationPanel": exportedPanel(
      "SettlementReconciliationPanel",
      "reconciliation",
    ),
    "../fiscal/FiscalPanel": exportedPanel("FiscalPanel", "fiscal"),
    "../SinapseArrivalPanel": exportedPanel("SinapseArrivalPanel", "arrival"),
    "../../admin/AdminCenter": exportedPanel("AdminCenter", "team"),
    "../../commercial/SubscriptionPanel": exportedPanel(
      "SubscriptionPanel",
      "plan",
    ),
  });
  for (const [component, kind] of [
    ["TeamTask", "team"],
    ["PlanTask", "plan"],
    ["AccountTask", "account"],
    ["TerminalTask", "terminal"],
    ["ReconciliationTask", "reconciliation"],
    ["InvoicesTask", "fiscal"],
  ]) {
    const view = await mount(parts[component]);
    try {
      await flush();
      const passed = rendered.findLast((item) => item.kind === kind)?.props;
      assert.ok(passed, kind);
      if (kind === "team") {
        assert.equal(passed.canViewUsers, true);
        assert.equal(passed.canManageUsers, false);
        assert.equal(passed.canViewRoles, true);
        assert.equal(passed.canManageRoles, false);
      } else if (kind !== "plan") assert.equal(passed.canManage, false, kind);
      if (kind === "team" || kind === "plan")
        assert.equal(passed.canManageTenant, false);
    } finally {
      await view.unmount();
    }
  }
  const teamView = await mount(parts.TeamTask);
  try {
    await flush();
    assert.equal(
      teamView.element.querySelector("[data-task-kind='team']").dataset
        .initialUserAccess,
      "true",
    );
    permissions = { ...permissions, canViewUsers: false };
    await teamView.render({});
    assert.equal(
      teamView.element.querySelector("[data-task-kind='team']").dataset
        .initialUserAccess,
      "false",
      "revoking a visible area must reset the internal tab and cached selection",
    );
  } finally {
    await teamView.unmount();
  }
  permissions = {
    sectionId: "subscription",
    token: "test-session",
    canManage: true,
  };
  const view = await mount(parts.PlanTask);
  try {
    await flush();
    assert.equal(
      rendered.findLast((item) => item.kind === "plan").props.canManageTenant,
      false,
      "settings.manage never becomes tenant.manage",
    );
  } finally {
    await view.unmount();
  }
});
