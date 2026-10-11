import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import {
  React,
  click,
  deferred,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";

/*
 * A AUTORIDADE DO MAPA ATIVO NA TELA — montada (auditoria de testes, item 12,
 * fase 2, continuacao).
 *
 * `floor-map-authority-ui-contract.test.mjs` procurava, no texto do
 * `FloorSection`, a chave da consulta, `retry: false`, a janela de 2 min, a
 * cadencia de 60 s e a guarda de `canCreateFloorMap`; e, no do
 * `RemoteDataGroup`, o modo paralelo. As funcoes puras ja eram executadas em
 * `floor-map-authority.test` (404 e ausencia; 5xx, 403 e corpo malformado
 * nao). Aqui o `FloorSection` real roda com o react-query real e o salao e o
 * editor substituidos por gravadores de props:
 *
 *   - so um 404 confirmado oferece "criar mapa", e so a quem edita; depois de
 *     criado, um refetch que falha nao devolve o botao;
 *   - 5xx e 403 nao viram "nao existe mapa";
 *   - a consulta nao repete sozinha, refaz a cada 60 s so com a aba visivel,
 *     e o dado passa de 2 min sem confirmacao vira "desatualizado";
 *   - salao e editor recebem a MESMA autoridade e o mesmo refetch.
 *
 * E o `RemoteDataGroup` real: no modo paralelo cada fonte tem sua propria
 * falha e seu proprio "tentar de novo", sem esconder o conteudo; no modo
 * aninhado uma fonte falha guarda o conteudo.
 */
const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
const h = React.createElement;
const keyT = (key) => key;

const http = loadComponent("lib/http-contract.ts");
const errors = loadComponent("lib/api-error.ts", {
  "./http-contract.ts": http,
});
const shared = {
  "react-i18next": { useTranslation: () => ({ t: keyT }) },
  "../../ui/formatters": { formatDateTime: (value) => String(value) },
};

const MAP = {
  id: "map-1",
  tenantId: "tenant-1",
  branchId: "branch-1",
  name: "Salao",
  version: 3,
  isActive: true,
  data: {},
  createdAt: "2026-10-01T00:00:00.000Z",
  updatedAt: "2026-10-01T00:00:00.000Z",
};
const TABLE = { id: "t-1", number: 1, status: "AVAILABLE" };
const httpError = (status) =>
  new errors.ApiError(`HTTP ${status}`, status, { statusCode: status });

async function floor({
  tables = [],
  canEditMap = true,
  active,
  seed = async () => MAP,
  seedCache,
} = {}) {
  const calls = { active: 0, seed: 0 };
  const salon = [];
  const canvas = [];
  const api = {
    activeFloorMap: async () => {
      calls.active += 1;
      return active(calls.active);
    },
    seedDefaultFloorMap: async () => {
      calls.seed += 1;
      return seed();
    },
    floorMapStudio: async () => ({ layout: null }),
  };
  const { FloorSection } = loadComponent("features/floor/FloorSection.tsx", {
    ...shared,
    "../../lib/api": { api, ApiError: errors.ApiError },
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
      SalonView: (props) => {
        salon.push(props);
        return h(
          "div",
          { "data-salon": props.activeMapAuthority },
          h("button", { type: "button", onClick: props.onEditMap }, "editar"),
        );
      },
    },
    "../../components/floor-map/FloorMapCanvas": {
      FloorMapCanvas: (props) => {
        canvas.push(props);
        return h("div", { "data-canvas": props.activeMapAuthority });
      },
    },
  });
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
      mutations: { retry: false, gcTime: Infinity },
    },
  });
  if (seedCache)
    client.setQueryData(["floor-map", "active"], seedCache.data, {
      updatedAt: seedCache.updatedAt,
    });
  const props = {
    tables,
    selectedTableId: null,
    token: "fixture",
    canEditMap,
    onSelectTable() {},
    onOpenTable() {},
    onChangeStatus: async () => {},
    onRefresh: async () => {},
  };
  const view = await mount(FloorSection, props, (child) =>
    h(
      QueryClientProvider,
      { client },
      h(React.Suspense, { fallback: null }, child),
    ),
  );
  const q = (selector) => view.element.querySelector(selector);
  const button = (text) =>
    [...view.element.querySelectorAll("button")].find(
      (node) => node.textContent.trim() === text,
    ) ?? null;
  return {
    ...view,
    calls,
    salon,
    canvas,
    client,
    q,
    button,
    createButton: () => button("overview.floor.createDefault"),
    query: () =>
      client.getQueryCache().find({ queryKey: ["floor-map", "active"] }),
    async cleanup() {
      await view.unmount();
      client.clear();
    },
  };
}

/* ----------------------------- criar o mapa ----------------------------- */

test("so um 404 confirmado oferece criar o mapa; criado, o refetch que falha nao devolve o botao", async () => {
  const reread = deferred();
  const view = await floor({
    active: (attempt) => {
      if (attempt === 1) throw httpError(404);
      return reread.promise;
    },
  });
  try {
    await waitFor(() => view.createButton(), "o 404 nao abriu o criar");
    await click(view.createButton());
    await waitFor(() => view.calls.seed === 1);
    await waitFor(() => view.calls.active === 2, "o mapa criado e relido");
    // Enquanto a releitura esta em voo, o cache ja diz que o mapa existe: o
    // 404 antigo nao sustenta mais nenhum "criar" (nem o "criando").
    assert.deepEqual(view.client.getQueryData(["floor-map", "active"]), MAP);
    assert.ok(view.createButton() == null);
    assert.ok(view.button("overview.floor.creating") == null);
    assert.ok(
      view.button("floor.controls.editPlan"),
      "o mapa criado ja e editavel",
    );
    reread.reject(httpError(503));
    await waitFor(
      () =>
        view.q("[data-remote-state]")?.getAttribute("data-remote-state") ===
        "stale-refetch",
    );
    assert.ok(
      view.createButton() == null,
      "o 503 do refetch nao vira 'nao existe mapa'",
    );
    assert.equal(view.calls.seed, 1);
  } finally {
    await view.cleanup();
  }
});

for (const [name, status] of [
  ["indisponivel (503)", 503],
  ["falha (500)", 500],
  ["proibido (403)", 403],
]) {
  test(`mapa ${name} nao vira ausencia: nada de criar`, async () => {
    const view = await floor({
      active: () => {
        throw httpError(status);
      },
    });
    try {
      await waitFor(
        () =>
          view.q("[data-remote-state]") &&
          view.q("[data-remote-state]").getAttribute("data-remote-state") !==
            "initial-loading",
      );
      assert.ok(view.createButton() == null);
      assert.equal(
        view.q("[role=alert]")?.getAttribute("data-surface"),
        "floor-map-empty",
      );
      assert.equal(view.calls.seed, 0);
    } finally {
      await view.cleanup();
    }
  });
}

test("quem nao edita o mapa nao ve criar, nem com o 404", async () => {
  const view = await floor({
    canEditMap: false,
    active: () => {
      throw httpError(404);
    },
  });
  try {
    await waitFor(() => view.q(".floor-empty-state"));
    assert.ok(view.createButton() == null);
  } finally {
    await view.cleanup();
  }
});

/* ------------------------------ a consulta ------------------------------ */

test("a consulta do mapa ativo nao repete sozinha e refaz a cada 60 s so com a aba visivel", async () => {
  const view = await floor({
    active: () => {
      throw httpError(503);
    },
  });
  try {
    await waitFor(() => view.q("[role=alert]"));
    await new Promise((done) => setTimeout(done, 30));
    assert.equal(view.calls.active, 1, "sem retry: a falha e dita na hora");
    const options = view.query().options;
    assert.equal(options.refetchInterval, 60_000);
    assert.equal(options.refetchIntervalInBackground, false);
  } finally {
    await view.cleanup();
  }
});

for (const [ageSeconds, expected] of [
  [90, "ready"],
  [150, "stale-refetch"],
]) {
  test(`mapa confirmado ha ${ageSeconds} s, relendo: ${expected}`, async () => {
    const pending = deferred();
    const view = await floor({
      tables: [TABLE],
      active: () => pending.promise,
      seedCache: { data: MAP, updatedAt: Date.now() - ageSeconds * 1000 },
    });
    try {
      await waitFor(() => view.calls.active === 1, "o refetch esta em voo");
      await waitFor(() => view.salon.length > 0);
      assert.equal(view.salon.at(-1).activeMapAuthority, expected);
    } finally {
      pending.resolve(MAP);
      await view.cleanup();
    }
  });
}

/* --------------------- uma autoridade, dois consumidores --------------------- */

test("salao e editor recebem a mesma autoridade e o mesmo refetch", async () => {
  const view = await floor({ tables: [TABLE], active: () => MAP });
  try {
    await waitFor(() => view.salon.at(-1)?.activeMapAuthority === "ready");
    const salonProps = view.salon.at(-1);
    assert.equal(salonProps.activeMap.id, "map-1");
    assert.equal(
      salonProps.activeMapUpdatedAt,
      view.query().state.dataUpdatedAt,
    );
    await click(view.button("editar"));
    await click(view.button("floor.editor.enterCta"));
    await waitFor(() => view.canvas.length > 0, "o editor nao abriu");
    const canvasProps = view.canvas.at(-1);
    assert.equal(canvasProps.activeMapAuthority, "ready");
    assert.equal(canvasProps.activeMap.id, "map-1");
    assert.equal(canvasProps.canEdit, true);
    const before = view.calls.active;
    await canvasProps.onRetryActiveMap();
    assert.equal(
      view.calls.active,
      before + 1,
      "o editor rele pela mesma consulta",
    );
    assert.equal(
      view.client.getQueryCache().findAll({ queryKey: ["floor-map", "active"] })
        .length,
      1,
    );
  } finally {
    await view.cleanup();
  }
});

test("com mesas e o 404 confirmado, salao e editor recebem 'known-missing' (o editor cria ao salvar)", async () => {
  const view = await floor({
    tables: [TABLE],
    active: () => {
      throw httpError(404);
    },
  });
  try {
    await waitFor(
      () => view.salon.at(-1)?.activeMapAuthority === "known-missing",
    );
    assert.equal(view.salon.at(-1).activeMap, null, "nenhum mapa inventado");
    await click(view.button("editar"));
    await click(view.button("floor.editor.enterCta"));
    await waitFor(() => view.canvas.length > 0, "o editor nao abriu");
    assert.equal(view.canvas.at(-1).activeMapAuthority, "known-missing");
    assert.equal(view.canvas.at(-1).activeMap, null);
  } finally {
    await view.cleanup();
  }
});

/* ---------------------------- RemoteDataGroup ---------------------------- */

const { RemoteDataGroup } = loadComponent(
  "components/remote-data/RemoteDataGroup.tsx",
  shared,
);

test("modo paralelo: cada fonte tem sua falha e seu proprio tentar de novo, e o conteudo fica", async () => {
  const retried = [];
  const view = await mount(RemoteDataGroup, {
    layout: "parallel",
    sources: [
      {
        state: "failed",
        surface: "salon-reservations",
        onRetry: () => retried.push("reservas"),
      },
      {
        state: "unavailable",
        surface: "salon-waitlist",
        onRetry: () => retried.push("espera"),
      },
      { state: "failed", surface: "salon-assistant", enabled: false },
    ],
    children: h("p", { "data-content": "" }, "conteudo"),
  });
  try {
    const alerts = [...view.element.querySelectorAll("[role=alert]")];
    assert.deepEqual(
      alerts.map((node) => node.getAttribute("data-surface")),
      ["salon-reservations", "salon-waitlist"],
    );
    assert.ok(
      view.element.querySelector("[data-content]"),
      "o conteudo ja mascarado continua montado",
    );
    await click(alerts[1].querySelector("button"));
    assert.deepEqual(retried, ["espera"], "cada fonte repete so a si mesma");
  } finally {
    await view.unmount();
  }
});

test("modo aninhado: uma fonte falha guarda o conteudo", async () => {
  const view = await mount(RemoteDataGroup, {
    sources: [
      { state: "ready", surface: "a" },
      { state: "failed", surface: "b" },
    ],
    children: h("p", { "data-content": "" }, "conteudo"),
  });
  try {
    assert.ok(view.element.querySelector("[data-content]") == null);
    assert.equal(
      view.element.querySelector("[role=alert]").getAttribute("data-surface"),
      "b",
    );
  } finally {
    await view.unmount();
  }
  // A primeira fonte e a de fora: com duas falhas, quem fala e ela.
  const both = await mount(RemoteDataGroup, {
    sources: [
      { state: "failed", surface: "primeira" },
      { state: "failed", surface: "segunda" },
    ],
    children: h("p", null, "conteudo"),
  });
  try {
    const alerts = [...both.element.querySelectorAll("[role=alert]")];
    assert.deepEqual(
      alerts.map((node) => node.getAttribute("data-surface")),
      ["primeira"],
    );
  } finally {
    await both.unmount();
  }
});
