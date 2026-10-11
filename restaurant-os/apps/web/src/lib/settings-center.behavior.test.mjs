import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import {
  React,
  act,
  click,
  flush,
  input,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";
import { createVirtualTimers, loadCjs } from "./testing/load-cjs.mjs";
import { catalogValue, loadCatalogWithParts } from "./locale-catalog.mjs";
import {
  dashboardSectionPath,
  dashboardSettingsPath,
} from "./dashboard-route.js";
import { SETTINGS_CROSS_RULES } from "./settings-cross-rules.js";

/*
 * A CASCA DE CONFIGURACOES NAO PERDE TRABALHO E DIZ O QUE VAI ACONTECER —
 * montada (auditoria de testes, item 12, fase 2, continuacao).
 *
 * `settings-center-contract.test.mjs` procurava no texto do `SettingsCenter`
 * o `changedSettingKeys(session.draft, session.baseline)`, o
 * `invalidateQueries(["branch-regionalization"])`, o `setConfirming("currency")`
 * dentro de `requestSave`, o `disabled={savePending || ... || blocked}`, o
 * `raw === "" ? null : Number(raw)`, o `aria-describedby={describedBy}` em cada
 * controle, a troca de URL por aba e o `<PrinterRoutesPanel />` fora da
 * consulta. Aqui o `SettingsCenter` real roda com react-query real e as regras
 * reais (`settings-cross-rules`, `settings-draft-session`, `dashboard-route`);
 * so os paineis vizinhos (administracao, recebimento, impressoras...) sao
 * marcadores. A fiacao do `OperationalDashboard` (rascunho por escopo,
 * `beforeunload`) e a folha de estilo continuam no contrato reduzido.
 */
const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
const h = React.createElement;
const translate = (key, values) =>
  values && typeof values === "object" && Object.keys(values).length > 0
    ? `${key}${JSON.stringify(values)}`
    : key;

const { settingGroups } = loadComponent(
  "components/settings/settings.config.ts",
);
function baseSettings() {
  const settings = {};
  for (const group of settingGroups) {
    for (const field of group.rows) {
      settings[field.key] =
        field.type === "toggle"
          ? false
          : field.type === "number"
            ? Math.max(field.min ?? 0, 10)
            : field.type === "select"
              ? field.options[0].value
              : "";
    }
  }
  return {
    ...settings,
    currency: "BRL",
    lateOrderThresholdMinutes: 15,
    criticalOrderThresholdMinutes: 30,
  };
}

let server;
const marker = (name) => (props) =>
  h("div", { "data-panel": name }, props.settingsNav ?? null);
const { SettingsCenter } = loadComponent(
  "components/settings/SettingsCenter.tsx",
  {
    "react-i18next": { useTranslation: () => ({ t: translate }) },
    "../../lib/api": {
      api: {
        branchSettings: async () => {
          server.reads += 1;
          if (server.readError) throw server.readError;
          return structuredClone(server.settings);
        },
        updateBranchSettings: async (_token, payload) => {
          server.patches.push(structuredClone(payload));
          server.settings = { ...server.settings, ...payload };
          return structuredClone(server.settings);
        },
      },
    },
    "../../lib/operator-error": {
      operatorErrorMessage: (error, _t, fallback) => error?.message ?? fallback,
    },
    "../admin/AdminCenter": { AdminCenter: marker("admin") },
    "../remote-data/RemoteDataBoundary": {
      RemoteDataBoundary: ({ children }) => children,
    },
    "../remote-data/use-online-status": { useOnlineStatus: () => true },
    "../../ui/components/ConfirmDialog": {
      ConfirmDialog: ({
        title,
        consequences = [],
        confirmLabel,
        onConfirm,
        onClose,
      }) =>
        h(
          "div",
          { role: "alertdialog", "data-confirm": title },
          h(
            "ul",
            null,
            consequences.map((line) => h("li", { key: line }, line)),
          ),
          h(
            "button",
            { type: "button", "data-confirm-yes": true, onClick: onConfirm },
            confirmLabel,
          ),
          h(
            "button",
            { type: "button", "data-confirm-no": true, onClick: onClose },
            "cancel",
          ),
        ),
    },
    "./AlertDeliveryPanel": { AlertDeliveryPanel: marker("alert-delivery") },
    "../commercial/SubscriptionPanel": {
      SubscriptionPanel: marker("subscription"),
    },
    "../delivery/DeliveryLocationCard": {
      DeliveryLocationCard: marker("delivery-location"),
    },
    "./MfaSecurityPanel": { MfaSecurityPanel: marker("mfa") },
    "./PaymentAccountPanel": { PaymentAccountPanel: marker("payment-account") },
    "./PointTerminalPanel": { PointTerminalPanel: marker("point-terminal") },
    "./PrinterRoutesPanel": { PrinterRoutesPanel: marker("printer-routes") },
    "./SettingsSectionNavigation": {
      SettingsSectionNavigation: ({ children }) =>
        h("nav", { "data-section-nav": true }, children),
    },
    "./PersonalizationPanel": {
      PersonalizationPanel: marker("personalization"),
    },
    "./PowerModePanel": { PowerModePanel: marker("power-mode") },
    "../../i18n": { withLocalePart: (_part, loader) => loader },
    "../../lib/retryable-lazy": {
      retryableLazyComponent: () => marker("lazy"),
    },
  },
);

const ALL = {
  canView: true,
  canManage: true,
  canManageStorefront: false,
  canViewUsers: false,
  canManageUsers: false,
  canViewRoles: false,
  canManageRoles: false,
  canViewDelivery: false,
  canManageDelivery: false,
  canViewAlerts: false,
  canManageTenant: false,
};

async function open(
  permissions = {},
  { path = dashboardSectionPath("settings"), readError = null } = {},
) {
  window.history.replaceState({}, "", path);
  server = { settings: baseSettings(), patches: [], reads: 0, readError };
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
      mutations: { retry: false, gcTime: Infinity },
    },
  });
  const state = { session: null };
  function Host() {
    const [session, setSession] = React.useState(null);
    state.session = session;
    return h(SettingsCenter, {
      token: "t",
      editSession: session,
      onEditSessionChange: setSession,
      ...ALL,
      ...permissions,
    });
  }
  const view = await mount(Host, {}, (child) =>
    h(QueryClientProvider, { client }, child),
  );
  const q = (selector) => view.element.querySelector(selector);
  return {
    view,
    client,
    state,
    q,
    row: (key) => q(`[data-setting-key="${key}"]`),
    control: (key) =>
      q(
        `[data-setting-key="${key}"] select, [data-setting-key="${key}"] input, [data-setting-key="${key}"] button`,
      ),
    navButton: (label) =>
      [
        ...view.element.querySelectorAll(
          "[data-section-nav] button, [data-panel] button",
        ),
      ].find((node) => node.textContent.startsWith(label)) ?? null,
    button: (text) =>
      [...view.element.querySelectorAll("button")].find(
        (node) => node.textContent === text,
      ) ?? null,
    async close() {
      await view.unmount();
      client.clear();
      window.history.replaceState({}, "", "/");
    },
  };
}

test("o rascunho sobrevive a troca de aba; a aba com rascunho e marcada e o cabecalho avisa", async () => {
  const env = await open();
  try {
    await waitFor(() => env.control("timezone"));
    await input(env.control("timezone"), "America/Manaus");
    assert.equal(
      env.q(".set-head [role=status]")?.textContent,
      "settings.draftRetention",
    );
    await click(env.navButton("settings.tabs.financial"));
    await waitFor(() => env.control("serviceFeePercent"));
    assert.ok(
      env.navButton("settings.tabs.general").querySelector(".set-nav-dot"),
      "a aba com rascunho tem o ponto",
    );
    assert.ok(
      env.navButton("settings.tabs.financial").querySelector(".set-nav-dot") ==
        null,
    );
    await click(env.navButton("settings.tabs.general"));
    await waitFor(() => env.control("timezone"));
    assert.equal(
      env.control("timezone").value,
      "America/Manaus",
      "voltar a aba devolve o que foi mudado",
    );
  } finally {
    await env.close();
  }
});

test("outro gerente grava o mesmo valor: a barra continua (compara contra o baseline) e o conflito e dito", async () => {
  const env = await open({}, { path: dashboardSettingsPath("financial") });
  try {
    await waitFor(() => env.control("serviceFeePercent"));
    await input(env.control("serviceFeePercent"), "12");
    assert.ok(env.q(".set-savebar"));
    server.settings = { ...server.settings, serviceFeePercent: 12 };
    await act(async () => {
      await env.client.refetchQueries({ queryKey: ["branch-settings"] });
    });
    await flush();
    assert.ok(
      env.q(".set-savebar"),
      "a alteracao continua na tela, com o Salvar",
    );
    assert.equal(
      env.q(".set-conflict")?.textContent,
      'settings.conflict{"count":1}',
    );
  } finally {
    await env.close();
  }
});

test("salvar manda so o que mudou, invalida a regionalizacao e o 'aplicado' some sozinho", async () => {
  const clock = createVirtualTimers();
  const env = await open({}, { path: dashboardSettingsPath("financial") });
  const realSetTimeout = window.setTimeout;
  const realClearTimeout = window.clearTimeout;
  try {
    env.client.setQueryData(["branch-regionalization"], { currency: "BRL" });
    await waitFor(() => env.control("serviceFeePercent"));
    await input(env.control("serviceFeePercent"), "12");
    window.setTimeout = clock.setTimeout;
    window.clearTimeout = clock.clearTimeout;
    await click(env.button("common.save"));
    await waitFor(() => env.q(".set-applied"), "o aviso de aplicado");
    assert.deepEqual(server.patches, [{ serviceFeePercent: 12 }]);
    assert.equal(
      env.client.getQueryState(["branch-regionalization"]).isInvalidated,
      true,
      "dinheiro e idioma de todas as telas releem a filial",
    );
    assert.ok(env.q(".set-savebar") == null);
    await act(async () => clock.advance(5_999));
    assert.ok(env.q(".set-applied"));
    await act(async () => clock.advance(1));
    assert.ok(env.q(".set-applied") == null, "o aviso some em 6 s");
  } finally {
    window.setTimeout = realSetTimeout;
    window.clearTimeout = realClearTimeout;
    await env.close();
  }
});

test("trocar a moeda pede confirmacao dizendo que nada e convertido; so o sim grava", async () => {
  const env = await open();
  try {
    await waitFor(() => env.control("currency"));
    await input(env.control("currency"), "USD");
    await click(env.button("common.save"));
    const dialog = () =>
      env.q('[data-confirm="settings.currencyConfirm.title"]');
    assert.ok(dialog(), "a confirmacao aparece antes do PATCH");
    assert.ok(
      [...dialog().querySelectorAll("li")].some(
        (line) => line.textContent === "settings.currencyConfirm.noConversion",
      ),
    );
    assert.deepEqual(server.patches, []);
    await click(dialog().querySelector("[data-confirm-no]"));
    assert.deepEqual(server.patches, [], "cancelar nao grava");
    await click(env.button("common.save"));
    await click(dialog().querySelector("[data-confirm-yes]"));
    await waitFor(() => server.patches.length === 1);
    assert.deepEqual(server.patches, [{ currency: "USD" }]);
  } finally {
    await env.close();
  }
});

test("regra cruzada e campo numerico vazio travam o Salvar antes do PATCH; vazio e null, nunca 0", async () => {
  const env = await open({}, { path: dashboardSettingsPath("production") });
  try {
    await waitFor(() => env.control("criticalOrderThresholdMinutes"));
    await input(env.control("criticalOrderThresholdMinutes"), "5");
    const rules = env.q(".set-rules[role=alert]");
    assert.ok(rules, "a regra cruzada e dita");
    assert.match(rules.textContent, /settings\.rules\.criticalBelowLate/);
    assert.equal(
      env.control("criticalOrderThresholdMinutes").getAttribute("aria-invalid"),
      "true",
    );
    assert.match(env.q(".set-savebar").textContent, /settings\.saveBlocked/);
    assert.equal(env.button("common.save").disabled, true);

    await input(env.control("criticalOrderThresholdMinutes"), "40");
    assert.ok(env.q(".set-rules") == null);
    await input(env.control("lateOrderThresholdMinutes"), "");
    assert.equal(
      env.control("lateOrderThresholdMinutes").value,
      "",
      "apagado e vazio, nao 0",
    );
    assert.equal(env.state.session.draft.lateOrderThresholdMinutes, null);
    assert.equal(
      env
        .row("lateOrderThresholdMinutes")
        .querySelector(".set-field-error[role=alert]")?.textContent,
      "settings.fieldErrors.empty",
    );
    assert.equal(env.button("common.save").disabled, true);
    await input(env.control("lateOrderThresholdMinutes"), "0");
    assert.match(
      env.row("lateOrderThresholdMinutes").querySelector(".set-field-error")
        .textContent,
      /settings\.fieldErrors\.belowMin\{"min":1\}/,
    );
    assert.deepEqual(server.patches, []);
  } finally {
    await env.close();
  }
});

test("descartar pergunta antes e devolve o retrato do servidor", async () => {
  const env = await open();
  try {
    await waitFor(() => env.control("timezone"));
    await input(env.control("timezone"), "America/Manaus");
    await click(env.button("common.discard"));
    const dialog = env.q('[data-confirm="settings.discard.title"]');
    assert.ok(dialog, "descartar e um clique com pergunta, nao um clique so");
    assert.match(
      dialog.textContent,
      /settings\.discard\.consequence\{"count":1\}/,
    );
    assert.equal(env.control("timezone").value, "America/Manaus");
    await click(dialog.querySelector("[data-confirm-yes]"));
    assert.equal(env.control("timezone").value, "America/Sao_Paulo");
    assert.equal(env.state.session, null);
    assert.ok(env.q(".set-savebar") == null);
  } finally {
    await env.close();
  }
});

test("quem so ve configuracoes le o motivo, e nao consegue editar", async () => {
  const env = await open({ canManage: false });
  try {
    await waitFor(() => env.control("timezone"));
    assert.equal(env.q(".set-readonly")?.getAttribute("role"), "note");
    assert.equal(env.control("timezone").disabled, true);
  } finally {
    await env.close();
  }
});

test("descricao, aviso Sensivel e erro sao lidos junto com o controle", async () => {
  const env = await open({}, { path: dashboardSettingsPath("production") });
  try {
    await waitFor(() => env.control("lateOrderThresholdMinutes"));
    await input(env.control("lateOrderThresholdMinutes"), "");
    const row = env.row("lateOrderThresholdMinutes");
    const ids = env
      .control("lateOrderThresholdMinutes")
      .getAttribute("aria-describedby")
      .split(" ");
    assert.equal(ids.length, 2);
    assert.equal(
      row.querySelector(`[id="${ids[0]}"]`)?.tagName,
      "SPAN",
      "a descricao",
    );
    assert.equal(
      row.querySelector(`[id="${ids[1]}"]`)?.className,
      "set-field-error",
      "o erro",
    );
  } finally {
    await env.close();
  }
  const general = await open();
  try {
    await waitFor(() => general.control("currency"));
    const row = general.row("currency");
    const ids = general
      .control("currency")
      .getAttribute("aria-describedby")
      .split(" ");
    assert.equal(
      row.querySelector(`[id="${ids[1]}"]`)?.className,
      "set-warn",
      "o aviso Sensivel",
    );
    for (const key of ["timezone", "locale"]) {
      assert.ok(general.control(key).getAttribute("aria-describedby"), key);
    }
  } finally {
    await general.close();
  }
  const financial = await open(
    {},
    { path: dashboardSettingsPath("financial") },
  );
  try {
    await waitFor(() => financial.control("allowDiscounts"));
    assert.ok(
      financial.control("allowDiscounts").getAttribute("aria-describedby"),
      "o interruptor tambem",
    );
  } finally {
    await financial.close();
  }
});

test("toda aba vai para a URL e volta dela; 'Geral' fica no caminho da secao", async () => {
  const env = await open();
  try {
    await waitFor(() => env.navButton("settings.tabs.financial"));
    await click(env.navButton("settings.tabs.financial"));
    assert.equal(window.location.pathname, dashboardSettingsPath("financial"));
    await click(env.navButton("settings.tabs.general"));
    assert.equal(window.location.pathname, dashboardSectionPath("settings"));
  } finally {
    await env.close();
  }
  const reopened = await open({}, { path: dashboardSettingsPath("cash") });
  try {
    await waitFor(() => reopened.q("[data-settings-active]"));
    assert.equal(
      reopened.q("[data-settings-active]").getAttribute("data-settings-active"),
      "cash",
    );
  } finally {
    await reopened.close();
  }
});

test("o cargo so de entregas encontra a aba Geral e o cartao de entregas", async () => {
  const env = await open({
    canView: false,
    canManage: false,
    canManageDelivery: true,
  });
  try {
    assert.ok(
      env.navButton("settings.tabs.general"),
      "a aba Geral existe para ele",
    );
    assert.ok(env.q('[data-panel="delivery-location"]'));
    await click(env.navButton("settings.personalSecurityTab"));
    await click(env.navButton("settings.tabs.general"));
    assert.ok(
      env.q('[data-panel="delivery-location"]'),
      "e da para voltar a ela",
    );
    assert.equal(
      server.reads,
      0,
      "sem settings.view a consulta das configuracoes nem sai",
    );
  } finally {
    await env.close();
  }
});

test("as impressoras deste aparelho abrem mesmo com a leitura das configuracoes falhando", async () => {
  const env = await open(
    {},
    {
      path: dashboardSettingsPath("print"),
      readError: new Error("fora do ar"),
    },
  );
  try {
    await waitFor(() => server.reads > 0);
    await flush();
    assert.ok(env.q('[data-panel="printer-routes"]'));
    assert.ok(
      env.q(".set-panel") == null,
      "as chaves da filial nao estao na tela",
    );
  } finally {
    await env.close();
  }
});

test("na aba Loja publica a navegacao vira a migalha da aba, com os MESMOS botoes", async () => {
  const env = await open(
    { canManageStorefront: true },
    { path: dashboardSettingsPath("storefront") },
  );
  try {
    await waitFor(() => env.q('[data-panel="lazy"]'));
    assert.ok(env.q("[data-section-nav]") == null, "a coluna de secoes sai");
    const crumbs = [
      ...env.q('[data-panel="lazy"]').querySelectorAll("button"),
    ].map((node) => node.textContent);
    assert.ok(crumbs.includes("settings.tabs.general"));
    assert.ok(crumbs.includes("settings.tabs.storefront"));
    await click(env.navButton("settings.tabs.financial"));
    assert.equal(window.location.pathname, dashboardSettingsPath("financial"));
    assert.ok(env.q("[data-section-nav]"), "fora da loja a coluna volta");
  } finally {
    await env.close();
  }
});

test("toda regra cruzada tem frase nos dois idiomas", async () => {
  const parts = ["settings"];
  for (const locale of ["pt-BR", "en-US"]) {
    const catalog = await loadCatalogWithParts(locale, parts);
    for (const rule of SETTINGS_CROSS_RULES) {
      const value = catalogValue(catalog, `settings.rules.${rule.id}`);
      assert.equal(
        typeof value,
        "string",
        `${locale} sem settings.rules.${rule.id}`,
      );
      assert.ok(value.trim().length > 0);
    }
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
