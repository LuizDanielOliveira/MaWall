import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { loadCjs } from "./testing/load-cjs.mjs";
const { QueryClient } = createRequire(import.meta.url)("@tanstack/react-query");
import {
  React,
  act,
  click,
  mount,
  loadComponent,
  waitFor,
} from "./test-support/component-harness.mjs";
import {
  dashboardSettingsPath,
  dashboardSectionPath,
} from "./dashboard-route.js";

// A casca decide rotas, permissoes e identidade. Gravacao, conflitos,
// numeros vazios, regras cruzadas e descarte sao exercitados nos editores
// reais em settings-branches.behavior e settings-general.behavior; nao sao
// substituidos por testes de texto da antiga lista de campos.
const h = React.createElement;
const delivered = new Map();
function lazyMarker(loader) {
  const name = /require\(["'][^"']*?([A-Za-z]+)["']\)/.exec(
    String(loader),
  )?.[1];
  assert.ok(name, "o carregador deve apontar para um componente conhecido");
  return function Loaded(props) {
    delivered.set(name, props);
    return h(
      "div",
      { "data-lazy": name },
      props.settingsNav,
      props.printerRoutes,
    );
  };
}
const { SettingsCenter } = loadComponent(
  "components/settings/SettingsCenter.tsx",
  {
    "react-i18next": { useTranslation: () => ({ t: (key) => key }) },
    "../../i18n": { withLocalePart: (_part, loader) => loader },
    "../../lib/retryable-lazy": { retryableLazyComponent: lazyMarker },
    "../../ui/components/ConfirmDialog": {
      ConfirmDialog: (props) =>
        h(
          "div",
          { role: "alertdialog" },
          h("p", null, props.description),
          h("button", { onClick: props.onClose }, props.cancelLabel),
          h("button", { onClick: props.onConfirm }, props.confirmLabel),
        ),
    },
    "./PrinterRoutesPanel": {
      PrinterRoutesPanel: () => h("div", { "data-printers": true }),
    },
  },
);
const fullPermissions = {
  token: "test-session",
  canView: true,
  canManage: true,
  canManageStorefront: true,
  canViewUsers: true,
  canManageUsers: true,
  canViewRoles: true,
  canManageRoles: true,
  canViewDelivery: true,
  canManageDelivery: true,
  canViewAlerts: true,
  canManageTenant: true,
};
const destinations = [
  ["personal-security", "settings.personalSecurityTab"],
  ...[
    "general",
    "financial",
    "cash",
    "stock",
    "orders",
    "production",
    "reservations",
    "tables",
    "map",
    "print",
    "security",
  ].map((id) => [id, `settings.tabs.${id}`]),
  ["personalization", "settings.tabs.personalization"],
  ["alert-delivery", "settings.tabs.alertDelivery"],
  ["storefront", "settings.tabs.storefront"],
  ["payment-account", "settings.tabs.paymentAccount"],
  ["fiscal", "settings.tabs.fiscal"],
  ["sinapse-arrival", "settings.tabs.sinapseArrival"],
  ["users", "settings.usersTab"],
  ["subscription", "settings.subscriptionTab"],
];
async function open(
  overrides = {},
  path = dashboardSectionPath("settings"),
  initialSession = null,
) {
  window.history.replaceState({}, "", path);
  delivered.clear();
  let session = initialSession;
  let props = {
    ...fullPermissions,
    ...overrides,
    sessionScope: "tenant:branch:user:epoch",
  };
  function Harness() {
    const [draft, setDraft] = React.useState(initialSession);
    session = draft;
    return h(SettingsCenter, {
      ...props,
      editSession: draft,
      onEditSessionChange: setDraft,
    });
  }
  const view = await mount(Harness);
  return {
    ...view,
    q: (selector) => view.element.querySelector(selector),
    props: (name) => delivered.get(name),
    session: () => session,
    nav: (label) =>
      [...view.element.querySelectorAll("button")].find((button) =>
        button.textContent.includes(label),
      ),
    update: async (next) => {
      props = { ...props, ...next };
      await view.render({});
    },
  };
}

test("os vinte destinos autorizados usam a mesma navegacao e URL sem perder o caminho canonico de Geral", async () => {
  const env = await open();
  try {
    assert.equal(env.q("[data-lazy]").dataset.lazy, "GeneralSettingsTab");
    for (const [id, label] of destinations) {
      const button = env.nav(label);
      assert.ok(button, `destino ${id} presente`);
      await click(button);
      assert.equal(env.q("[data-settings-active]").dataset.settingsActive, id);
      assert.equal(
        window.location.pathname,
        id === "general"
          ? dashboardSectionPath("settings")
          : dashboardSettingsPath(id),
      );
      assert.equal(env.nav(label).getAttribute("aria-current"), "page");
      if (id !== "storefront")
        assert.equal(env.q("[data-settings-kit]").dataset.settingsKit, id);
    }
  } finally {
    await env.unmount();
  }
});

test("Geral recebe os campos originais, permissao de entregas e a identidade da sessao", async () => {
  const env = await open();
  try {
    const props = env.props("GeneralSettingsTab");
    assert.deepEqual(Object.keys(props.fields), [
      "timezone",
      "currency",
      "locale",
    ]);
    assert.equal(props.fields.currency.confirm, "currency");
    assert.ok(props.fields.currency.warningKey);
    assert.equal(props.canReachDelivery, true);
    assert.equal(props.sessionScope, "tenant:branch:user:epoch");
  } finally {
    await env.unmount();
  }
});

test("rascunho e indicador acompanham a troca de aba e chegam ao editor correto", async () => {
  const env = await open({}, dashboardSettingsPath("financial"));
  try {
    const draft = {
      baseline: { serviceFeePercent: 10 },
      draft: { serviceFeePercent: 12 },
    };
    await act(async () =>
      env.props("BranchSettingsTab").onSessionChange(draft),
    );
    await click(env.nav("settings.tabs.cash"));
    assert.equal(env.props("BranchSettingsTab").group.id, "cash");
    assert.deepEqual(env.props("BranchSettingsTab").session, draft);
    assert.equal(env.props("BranchSettingsTab").draftElsewhere, true);
    assert.ok(env.nav("settings.tabs.financial").querySelector(".set-nav-dot"));
    await click(env.nav("settings.tabs.general"));
    assert.equal(env.props("GeneralSettingsTab").draftElsewhere, true);
    await click(env.nav("settings.tabs.fiscal"));
    assert.equal(env.props("SpecialSettingsTab").draftElsewhere, true);
    await click(env.nav("settings.tabs.financial"));
    assert.deepEqual(env.session(), draft);
    assert.equal(env.props("BranchSettingsTab").draftElsewhere, false);
  } finally {
    await env.unmount();
  }
});

test("leitura de configuracoes nao concede gravacao, usuarios nem contrato comercial", async () => {
  const env = await open(
    {
      canManage: false,
      canManageTenant: false,
      canViewUsers: false,
      canManageUsers: false,
      canViewRoles: false,
      canManageRoles: false,
    },
    dashboardSettingsPath("orders"),
  );
  try {
    assert.equal(env.props("BranchSettingsTab").canManage, false);
    assert.equal(env.nav("settings.usersTab"), undefined);
    assert.equal(env.nav("settings.subscriptionTab"), undefined);
    await click(env.nav("settings.tabs.fiscal"));
    assert.equal(env.props("SpecialSettingsTab").canManage, false);
    assert.equal(env.props("SpecialSettingsTab").canManageTenant, false);
  } finally {
    await env.unmount();
  }
});

test("cargo somente de entregas ve Geral sem campos da filial nem abas protegidas", async () => {
  const env = await open({
    canView: false,
    canManage: false,
    canManageStorefront: false,
    canViewUsers: false,
    canManageUsers: false,
    canViewRoles: false,
    canManageRoles: false,
    canViewAlerts: false,
    canManageTenant: false,
    canManageDelivery: false,
    canViewDelivery: true,
  });
  try {
    assert.equal(env.props("GeneralSettingsTab").canView, false);
    assert.equal(env.props("GeneralSettingsTab").canReachDelivery, true);
    assert.equal(env.props("GeneralSettingsTab").canManageDelivery, false);
    assert.equal(env.nav("settings.tabs.fiscal"), undefined);
    assert.equal(env.nav("settings.tabs.financial"), undefined);
    await click(env.nav("settings.personalSecurityTab"));
    assert.equal(
      env.props("SpecialSettingsTab").sectionId,
      "personal-security",
    );
    await click(env.nav("settings.tabs.general"));
    assert.ok(env.q('[data-lazy="GeneralSettingsTab"]'));
  } finally {
    await env.unmount();
  }
});

test("revogacao de permissao desmonta o destino protegido e troca para um permitido", async () => {
  const env = await open({}, dashboardSettingsPath("users"));
  try {
    assert.equal(env.props("SpecialSettingsTab").sectionId, "users");
    await env.update({
      canViewUsers: false,
      canViewRoles: false,
      canManageUsers: false,
      canManageRoles: false,
    });
    await waitFor(() => env.q('[data-lazy="GeneralSettingsTab"]'));
    assert.equal(env.nav("settings.usersTab"), undefined);
  } finally {
    await env.unmount();
  }
});

test("callback de recebimento chega ao painel certo com autoridades separadas", async () => {
  const env = await open(
    { canManageTenant: false },
    `${dashboardSectionPath("settings")}?mercadopago=connected`,
  );
  try {
    assert.equal(env.props("SpecialSettingsTab").sectionId, "payment-account");
    assert.equal(env.props("SpecialSettingsTab").canManage, true);
    assert.equal(env.props("SpecialSettingsTab").canManageTenant, false);
    assert.equal(
      new URLSearchParams(window.location.search).get("mercadopago"),
      "connected",
    );
  } finally {
    await env.unmount();
  }
});

test("impressoras sao entregues em slot independente da leitura das regras", async () => {
  const env = await open({}, dashboardSettingsPath("print"));
  try {
    assert.ok(env.props("BranchSettingsTab").printerRoutes);
    assert.ok(env.q("[data-printers]"));
    await click(env.nav("settings.tabs.stock"));
    assert.equal(env.props("BranchSettingsTab").printerRoutes, undefined);
  } finally {
    await env.unmount();
  }
});

test("voltar pela URL restaura o destino permitido sem gravacao implicita", async () => {
  const env = await open({}, dashboardSettingsPath("production"));
  try {
    await act(async () => {
      window.history.replaceState({}, "", dashboardSettingsPath("security"));
      window.dispatchEvent(new window.PopStateEvent("popstate"));
    });
    assert.equal(env.props("BranchSettingsTab").group.id, "security");
    assert.equal(env.session(), null);
  } finally {
    await env.unmount();
  }
});

test("configuracao salva em OUTRO aparelho tambem rele a regionalizacao desta tela", async () => {
  const router = loadCjs("realtime/realtime-query-router.ts", {
    stubs: {
      "./delivery-query-invalidation": {
        invalidateDeliveryQueries: () => Promise.resolve(),
        invalidateCourierPositionQueries: () => Promise.resolve(),
      },
    },
  });
  const client = new QueryClient({
    defaultOptions: { queries: { gcTime: Infinity } },
  });
  try {
    for (const key of ["branch-settings", "branch-regionalization"])
      client.setQueryData([key], {});
    router.invalidateOperationalQueries(["settings.updated"], client);
    for (const key of ["branch-settings", "branch-regionalization"]) {
      assert.equal(client.getQueryState([key]).isInvalidated, true, key);
    }
  } finally {
    client.clear();
  }
});

test("only a local delivery draft asks before leaving: Keep retains it and Discard changes the section", async () => {
  const env = await open();
  try {
    await act(async () =>
      env.props("GeneralSettingsTab").onLocalDraftChange(true),
    );
    await click(env.nav("settings.tabs.cash"));
    assert.ok(env.q('[data-lazy="GeneralSettingsTab"]'));
    assert.equal(window.location.pathname, dashboardSectionPath("settings"));
    assert.ok(env.q('[role="alertdialog"]'));
    await click(env.nav("settings.general.leave.keep"));
    assert.equal(env.q('[role="alertdialog"]'), null);
    assert.ok(env.q('[data-lazy="GeneralSettingsTab"]'));
    await click(env.nav("settings.tabs.cash"));
    await click(env.nav("settings.general.leave.discard"));
    assert.equal(env.props("BranchSettingsTab").group.id, "cash");
    assert.equal(window.location.pathname, dashboardSettingsPath("cash"));
    assert.equal(env.session(), null);
  } finally {
    await env.unmount();
  }
});

test("history navigation waits for the local draft decision before notifying the outer router", async () => {
  const env = await open();
  let router = 0;
  const observe = () => router++;
  window.addEventListener("popstate", observe);
  try {
    await act(async () =>
      env.props("GeneralSettingsTab").onLocalDraftChange(true),
    );
    const pop = async (target) =>
      act(async () => {
        window.history.replaceState(
          { target },
          "",
          dashboardSettingsPath(target),
        );
        window.dispatchEvent(new window.PopStateEvent("popstate"));
      });
    await pop("financial");
    assert.equal(router, 0);
    assert.ok(env.q('[data-lazy="GeneralSettingsTab"]'));
    await click(env.nav("settings.general.leave.keep"));
    assert.equal(window.location.pathname, dashboardSectionPath("settings"));
    await pop("financial");
    assert.equal(router, 0);
    await click(env.nav("settings.general.leave.discard"));
    assert.equal(router, 1);
    assert.equal(env.props("BranchSettingsTab").group.id, "financial");
    assert.equal(window.location.pathname, dashboardSettingsPath("financial"));
    assert.equal(env.session(), null);
  } finally {
    window.removeEventListener("popstate", observe);
    await env.unmount();
  }
});

test("permission revocation dismisses the local draft question and unmounts the protected editor", async () => {
  const env = await open();
  try {
    await act(async () =>
      env.props("GeneralSettingsTab").onLocalDraftChange(true),
    );
    await click(env.nav("settings.tabs.cash"));
    assert.ok(env.q('[role="alertdialog"]'));
    await env.update({
      canView: false,
      canManage: false,
      canManageDelivery: false,
      canViewDelivery: false,
    });
    await waitFor(() => !env.q('[data-lazy="GeneralSettingsTab"]'));
    assert.equal(env.q('[role="alertdialog"]'), null);
    assert.equal(env.props("SpecialSettingsTab").sectionId, "alert-delivery");
  } finally {
    await env.unmount();
  }
});

test("fiscal local drafts use their own exit warning and cannot block permission revocation", async () => {
  const env = await open({}, dashboardSettingsPath("fiscal"));
  try {
    await act(async () =>
      env.props("SpecialSettingsTab").onLocalDraftChange(true),
    );
    await click(env.nav("settings.tabs.cash"));
    assert.equal(env.props("SpecialSettingsTab").sectionId, "fiscal");
    assert.ok(env.q('[role="alertdialog"]'));
    await click(env.nav("settings.fiscalLeave.keep"));
    assert.equal(env.q('[role="alertdialog"]'), null);
    await click(env.nav("settings.tabs.cash"));
    await click(env.nav("settings.fiscalLeave.discard"));
    assert.equal(env.props("BranchSettingsTab").group.id, "cash");
    await click(env.nav("settings.tabs.fiscal"));
    await act(async () =>
      env.props("SpecialSettingsTab").onLocalDraftChange(true),
    );
    await click(env.nav("settings.tabs.cash"));
    assert.ok(env.q('[role="alertdialog"]'));
    await env.update({ canManage: false });
    assert.equal(env.q('[role="alertdialog"]'), null);
    await click(env.nav("settings.tabs.cash"));
    assert.equal(env.props("BranchSettingsTab").group.id, "cash");
  } finally {
    await env.unmount();
  }
});
