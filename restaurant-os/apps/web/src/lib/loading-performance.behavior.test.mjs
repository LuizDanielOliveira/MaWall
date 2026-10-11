import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { JSDOM } from "jsdom";
import {
  React,
  act,
  click,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";
import * as access from "./section-access.js";

/*
 * O PAINEL CARREGA SEM PISCAR E SEM PAGAR PELO QUE NINGUEM ABRIU — executado
 * (auditoria de testes, item 12, fase 2, continuacao).
 *
 * `loading-performance-contract.test.mjs` procurava no texto o
 * `root.dataset.theme = resolved` do `theme-boot.js`, o `role="status"` do
 * `LoadingPanel`, o `!sectionAccessDecision(...).allowed` do aquecimento, o
 * `startEditorTransition` e o `loadFloorMapCanvas()` do salao e os
 * `openDrawer === "..."` da Sinapse. Aqui cada um roda: o script de boot
 * executa num documento novo; o carregamento de rota e montado; o
 * `OperationalDashboard` real recebe a intencao de uma secao que o perfil nao
 * abre e de uma que abre; o `FloorSection` real entra no editor com o chunk
 * ainda chegando; e o `BrainCenter` real abre e fecha cada gaveta. O que e do
 * `AppShell` (intencao de 140 ms, paleta) esta em
 * `shell-palette-intent.behavior`. A ordem dos scripts no `index.html`, as
 * folhas e a politica do service worker seguem no contrato reduzido.
 */
const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
const h = React.createElement;

function bootTheme({ stored, systemDark }) {
  const dom = new JSDOM(
    '<!doctype html><html><head><meta name="theme-color" content="#000000"></head><body></body></html>',
    { url: "https://mawall.test/app", runScripts: "outside-only" },
  );
  if (stored !== undefined)
    dom.window.localStorage.setItem("ros-theme", stored);
  dom.window.matchMedia = (query) => ({
    matches: query === "(prefers-color-scheme: dark)" && systemDark,
  });
  dom.window.eval(
    readFileSync(
      new URL("../../public/theme-boot.js", import.meta.url),
      "utf8",
    ),
  );
  const root = dom.window.document.documentElement;
  const result = {
    theme: root.dataset.theme,
    scheme: root.style.colorScheme,
    meta: dom.window.document
      .querySelector('meta[name="theme-color"]')
      .getAttribute("content"),
  };
  dom.window.close();
  return result;
}

test("o script de boot pinta o tema salvo (ou o do sistema) antes do app existir", () => {
  assert.deepEqual(bootTheme({ stored: "dark", systemDark: false }), {
    theme: "dark",
    scheme: "dark",
    meta: "#171719",
  });
  assert.deepEqual(bootTheme({ stored: "light", systemDark: true }), {
    theme: "light",
    scheme: "light",
    meta: "#f3efe7",
  });
  assert.equal(
    bootTheme({ systemDark: true }).theme,
    "dark",
    "sem escolha, segue o sistema",
  );
  assert.equal(
    bootTheme({ stored: "system", systemDark: false }).theme,
    "light",
  );
  assert.equal(
    bootTheme({ stored: "roxo", systemDark: true }).theme,
    "dark",
    "valor estranho e ignorado",
  );
});

test("o carregamento de rota e um status anunciado, nao o painel claro antigo", async () => {
  const { LoadingPanel } = loadComponent("pages/LoadingPanel.tsx");
  const view = await mount(LoadingPanel, { label: "Abrindo Pedidos" });
  try {
    const status = view.element.querySelector('[role="status"]');
    assert.ok(
      status,
      "sem role=status o leitor de tela nao sabe que esta carregando",
    );
    assert.equal(status.className, "route-loading");
    assert.equal(status.getAttribute("aria-live"), "polite");
    assert.equal(status.getAttribute("aria-busy"), "true");
    assert.match(status.textContent, /Abrindo Pedidos/);
    assert.ok(view.element.querySelector(".loading-panel") == null);
  } finally {
    await view.unmount();
  }
});

test("a intencao de abrir uma secao so aquece o chunk de quem pode abri-la", async () => {
  window.history.replaceState(null, "", "/app/orders");
  const requested = [];
  let intent = null;
  const Orders = () => h("section", { "data-screen": "orders" }, "pedidos");
  const modules = {
    orders: { OrdersCenter: Orders },
    kitchen: { KdsSection: () => h("section", null, "cozinha") },
    settings: { SettingsCenter: () => h("section", null, "configuracoes") },
  };
  function Shell({ onSectionIntent, children }) {
    intent = onSectionIntent;
    return h("main", { className: "ros-operations-shell" }, children);
  }
  const auth = {
    token: "cookie",
    sessionVersion: 1,
    authorizationIdentity: 1,
    authorizationRevision: 1,
    logout() {},
    user: {
      id: "op",
      name: "Operador",
      tenantId: "tenant-A",
      branchId: "branch-A",
      roles: ["waiter"],
      permissions: ["order.view", "kitchen.queue.view"],
    },
  };
  const { OperationalDashboard } = loadComponent(
    "pages/OperationalDashboard.tsx",
    {
      "react-i18next": { useTranslation: () => ({ t: (key) => key }) },
      "../auth/use-auth": { useAuth: () => auth },
      "../i18n": { withLocalePart: (_parts, loader) => loader },
      "../components/layout/AppShell": { AppShell: Shell },
      "./operational-shared": {
        getOperationalProfile: () => ({
          sections: ["orders", "kitchen", "settings"],
          defaultSection: "orders",
          label: "fixture",
          focused: false,
        }),
      },
      "../app/use-effective-feature-flags": {
        useEffectiveFeatureFlags: () => ({
          flags: {},
          releaseCapabilities: {},
          status: "ready",
          isEnabled: () => false,
        }),
      },
      "../app/use-branch-settings-context": {
        useBranchSettingsContext: () => ({ settings: {} }),
      },
      "../realtime/use-realtime": {
        useRealtime: () => ({ lastEventAt: null }),
        useRealtimeConnection: () => ({
          connected: false,
          status: "idle",
          reconnect() {},
        }),
      },
      "../lib/should-warm-modules": { shouldWarmModules: () => true },
      "../lib/section-access": {
        ...access,
        loadSectionModule: async (section) => {
          requested.push(section);
          return modules[section] ?? {};
        },
      },
      "../lib/api": {
        api: {
          storefront: { config: async () => ({}) },
          kitchenTickets: async () => [],
        },
      },
      "../features/commerce/StorefrontAlert": { StorefrontAlert: () => null },
      "../components/errors/SectionAccessDenied": {
        SectionAccessDenied: () => h("p", null, "acesso negado"),
      },
      "./LoadingPanel": { LoadingPanel: () => h("p", null, "carregando") },
    },
  );
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: Infinity, gcTime: Infinity },
    },
  });
  const view = await mount(OperationalDashboard, {}, (child) =>
    h(QueryClientProvider, { client }, child),
  );
  try {
    await waitFor(() => view.element.querySelector('[data-screen="orders"]'));
    assert.equal(
      typeof intent,
      "function",
      "o shell recebe a intencao de navegar",
    );
    requested.length = 0;
    await act(async () => intent("settings"));
    assert.deepEqual(
      requested,
      [],
      "aqueceu Configuracoes para quem nao tem settings.view",
    );
    await act(async () => intent("kitchen"));
    assert.deepEqual(requested, ["kitchen"]);
    await act(async () => intent("kitchen"));
    assert.deepEqual(
      requested,
      ["kitchen"],
      "a mesma secao nao e baixada duas vezes",
    );
  } finally {
    await view.unmount();
    client.clear();
  }
});

test("entrar no editor do mapa mantem o salao na tela enquanto o chunk chega, e o chunk sai no primeiro toque", async () => {
  let editorLoads = 0;
  let deliverEditor;
  const waiting = [];
  const editorModule = {
    __esModule: true,
    then(resolve) {
      if (deliverEditor) resolve(deliverEditor);
      else waiting.push(resolve);
    },
  };
  const stubs = {
    "react-i18next": { useTranslation: () => ({ t: (key) => key }) },
    "../../ui/formatters": { formatDateTime: (value) => String(value) },
    "../../lib/api": {
      api: {
        activeFloorMap: async () => ({
          id: "map-1",
          tenantId: "tenant-1",
          branchId: "branch-1",
          name: "Salao",
          version: 3,
          isActive: true,
          data: {},
          createdAt: "2026-10-01T00:00:00.000Z",
          updatedAt: "2026-10-01T00:00:00.000Z",
        }),
        floorMapStudio: async () => ({ layout: null }),
      },
      ApiError: class ApiError extends Error {},
    },
    "../../components/floor-map/FloorModal": {
      FloorModal: ({ actions }) =>
        h(
          "div",
          { "data-floor-modal": "" },
          actions.map((action) =>
            h(
              "button",
              { key: action.id, type: "button", onClick: action.onSelect },
              action.label,
            ),
          ),
        ),
    },
    "../../components/remote-data/use-online-status": {
      useOnlineStatus: () => true,
    },
    "../../lib/retryable-lazy": {
      retryableLazyComponent: (loader) => React.lazy(loader),
    },
    "../../i18n": { withLocalePart: (_part, loader) => loader },
    "../../auth/use-auth": {
      useAuth: () => ({
        user: { id: "u-1" },
        sessionVersion: 1,
        authorizationIdentity: "a",
      }),
    },
    "./FloorStudioBoundary": {
      FloorStudioBoundary: ({ children }) => children,
    },
    "./FloorStudioBridge": { FloorStudioBridge: () => null },
    "./floor-studio-preference": {
      floorStudioScope: () => "scope",
      readFloorSpatialRenderer: () => "classic",
      writeFloorSpatialRenderer() {},
    },
    "../../components/floor-map/salon-spatial-plan": {
      floorMapWithStudioLayout: (map) => map,
    },
    "../../components/floor-map/SalonView": {
      SalonView: (props) =>
        h(
          "div",
          { "data-salon": props.activeMapAuthority },
          h("button", { type: "button", onClick: props.onEditMap }, "editar"),
        ),
    },
  };
  Object.defineProperty(stubs, "../../components/floor-map/FloorMapCanvas", {
    enumerable: true,
    get() {
      editorLoads += 1;
      return editorModule;
    },
  });
  const { FloorSection } = loadComponent(
    "features/floor/FloorSection.tsx",
    stubs,
  );
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  const view = await mount(
    FloorSection,
    {
      tables: [{ id: "t-1", number: 1, status: "AVAILABLE" }],
      selectedTableId: null,
      token: "fixture",
      canEditMap: true,
      onSelectTable() {},
      onOpenTable() {},
      onChangeStatus: async () => {},
      onRefresh: async () => {},
    },
    (child) =>
      h(
        QueryClientProvider,
        { client },
        h(
          React.Suspense,
          { fallback: h("p", { "data-fallback": "" }, "carregando") },
          child,
        ),
      ),
  );
  const q = (selector) => view.element.querySelector(selector);
  const button = (text) =>
    [...view.element.querySelectorAll("button")].find(
      (node) => node.textContent.trim() === text,
    ) ?? null;
  try {
    await waitFor(() => q('[data-salon="ready"]'), "o salao abre");
    assert.equal(editorLoads, 0, "o editor nao entra no caminho do salao");
    await click(button("editar"));
    assert.equal(
      editorLoads,
      1,
      "o chunk do editor sai no toque de editar, antes da confirmacao",
    );
    await click(button("floor.editor.enterCta"));
    await act(async () => {});
    assert.ok(q("[data-salon]"), "o salao sumiu enquanto o editor carregava");
    assert.ok(
      q("[data-fallback]") == null,
      "a tela virou carregando no lugar do salao",
    );
    assert.equal(
      q(".cc-floor-page")?.getAttribute("aria-busy"),
      "true",
      "a espera e dita",
    );
    await act(async () => {
      deliverEditor = {
        __esModule: true,
        FloorMapCanvas: () => h("div", { "data-canvas": "" }, "editor"),
      };
      for (const resolve of waiting.splice(0)) resolve(deliverEditor);
    });
    await waitFor(
      () => q("[data-canvas]"),
      "o editor entra quando o chunk chega",
    );
    assert.ok(q("[data-salon]") == null);
  } finally {
    await view.unmount();
    client.clear();
  }
});

test("cada gaveta da Sinapse busca so o que mostra, e so quando abre", async () => {
  const calls = [];
  // O inicio da Sinapse le de verdade o estado do cerebro e as listas.
  const respostas = {
    brainState: {
      capturedAt: new Date().toISOString(),
      riskLevel: "normal",
      pulse: 0,
      stages: [],
      flow: [],
    },
    assistantRecommendations: [],
    brainAgents: [],
    brainEpisodes: [],
  };
  const api = new Proxy(
    {},
    {
      get(_target, method) {
        return async () => {
          calls.push(method);
          return respostas[method] ?? {};
        };
      },
    },
  );
  let changeDrawer = null;
  // Desde a Sinapse nova (11/10/2026) a tela abre na conversa: o inicio le a
  // conta (`useAuth`) e formata numeros pelos formatadores, que sobem o i18n.
  // O Turno, onde moram as gavetas, e uma aba dela.
  const auth = { useAuth: () => ({ user: { name: "Ana", permissions: [] } }) };
  const formatters = loadComponent("ui/formatters.ts");
  formatters.configureFormatting({
    locale: "pt-BR",
    currency: "BRL",
    timeZone: "America/Sao_Paulo",
  });
  const { BrainCenter } = loadComponent("components/brain/BrainCenter.tsx", {
    "../../lib/api": { api },
    "../../lib/operator-error": { operatorErrorMessage: () => "error" },
    "react-i18next": {
      ...require("react-i18next"),
      useTranslation: () => ({ t: (key) => key }),
    },
    "../../auth/use-auth": auth,
    "./use-auth": auth,
    "../../ui/formatters": formatters,
    // A conversa (lazy) fica fora do teste; so o cabecalho dela, onde mora a
    // troca Sinapse/Turno, e desenhado.
    "../../lib/retryable-lazy": {
      retryableLazyComponent: () => (props) => props.headerStart ?? null,
    },
    "./ShiftCommand": {
      ShiftCommand: ({ onDrawerChange }) => {
        changeDrawer = onDrawerChange;
        return h("output", null, "turno");
      },
    },
  });
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
      mutations: { retry: false, gcTime: Infinity },
    },
  });
  const view = await mount(
    BrainCenter,
    {
      token: "session",
      realtimeActive: true,
      canManageInitiative: false,
      canManageAutopilot: false,
      canViewBranch: true,
    },
    (child) => h(QueryClientProvider, { client }, child),
  );
  const drawers = {
    autonomy: ["autopilotGovernance"],
    audit: ["brainCouncil"],
    menu: ["brainMenu"],
    summary: ["brainDaily"],
    benchmark: ["brainBenchmark"],
    diagnostics: ["brainMetacognition"],
    learnings: [
      "brainHypotheses",
      "assistantLearning",
      "brainLearning",
      "brainObservedAssociation",
    ],
  };
  // O resumo do dia tambem aparece no diagnostico (mesma consulta, ja em cache).
  const shared = { diagnostics: ["brainDaily"] };
  const gated = new Set(Object.values(drawers).flat());
  try {
    await waitFor(() => calls.includes("brainState"));
    await act(async () => {});
    assert.deepEqual(
      calls.filter((method) => gated.has(method)),
      [],
      "o inicio da Sinapse nao busca o que so as gavetas mostram",
    );
    const turno = [...view.element.querySelectorAll(".cmd-view")].find(
      (button) => button.textContent.includes("brain.sinapse.view.turno"),
    );
    await click(turno);
    await waitFor(() => typeof changeDrawer === "function", "o Turno abre");
    await act(async () => {});
    assert.deepEqual(
      calls.filter((method) => gated.has(method)),
      [],
      "gaveta fechada nao busca nada",
    );
    for (const [drawer, methods] of Object.entries(drawers)) {
      calls.length = 0;
      await act(async () => changeDrawer(drawer));
      await waitFor(
        () => methods.every((method) => calls.includes(method)),
        `gaveta ${drawer}`,
      );
      const mine = [...methods, ...(shared[drawer] ?? [])];
      const others = calls.filter(
        (method) => gated.has(method) && !mine.includes(method),
      );
      assert.deepEqual(
        others,
        [],
        `a gaveta ${drawer} buscou o que outra mostra`,
      );
      await act(async () => changeDrawer(null));
    }
  } finally {
    await view.unmount();
    client.clear();
  }
});
