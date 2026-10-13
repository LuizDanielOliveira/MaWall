import assert from "node:assert/strict";
import test from "node:test";
import {
  React,
  act,
  click,
  loadComponent,
  mount,
} from "./test-support/component-harness.mjs";
import { catalogValue, loadCatalogWithParts } from "./locale-catalog.mjs";

/*
 * A VISAO GERAL DIZ DE QUAL FONTE VEIO CADA NUMERO — montada (auditoria de
 * testes, item 12, fase 2, continuacao).
 *
 * `overview-honest-sources-contract.test.mjs` procurava no texto da
 * `OverviewSection` o `const floorKnown = sourceStates.floor === "ready"`, o
 * `{floorKnown ? ... : "—"}`, o `if (floorState !== "ready")` da
 * recomendacao, o `onFocusTable(alert.tableId)`, o `slice(0, 4)` com o total,
 * o `navGuard` e o `historyKnown`. Aqui a `OverviewSection` real roda com o
 * `floor-intel` real sobre mesas de verdade: seis fontes com estado; sem
 * salao confirmado nada vira zero e a Sinapse nao recomenda; 403 nao oferece
 * "repetir"; o alerta de pagamento abre a MESA; a fila mostra 4 de N com o
 * caminho para o resto; botao para secao que o perfil nao abre fica
 * desabilitado e dito; repetir fica ocupado enquanto repete; e o historico de
 * caixa separa falha de base em formacao, com a diferenca colorida pelo sinal.
 * A fiacao do `OperationalDashboard` e a folha seguem no contrato reduzido.
 */
const translate = (key, values) =>
  values && Object.keys(values).length > 0
    ? `${key}${JSON.stringify(values)}`
    : key;
const { OverviewSection } = loadComponent(
  "features/overview/OverviewSection.tsx",
  {
    "react-i18next": { useTranslation: () => ({ t: translate }) },
    "../../ui/components/RollingNumber": {
      RollingNumber: ({ value }) => React.createElement("span", null, value),
    },
    "../../pages/operational-shared": {
      formatMoney: (cents) => `money:${cents}`,
      formatSignedMoney: (cents) => `signed:${cents}`,
      tableStatusLabel: (_t, status) => status,
    },
    "../ui/formatters": {
      formatCurrency: (cents) => `money:${cents}`,
      formatElapsed: (minutes) => `${minutes}min`,
      minutesSince: (iso) =>
        Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000)),
    },
    "../i18n": { __esModule: true, default: { t: translate } },
  },
);

const READY = {
  floor: "ready",
  production: "ready",
  cash: "ready",
  cashHistory: "ready",
  sessions: "ready",
  delivery: "ready",
};
const payingTable = (index) => ({
  id: `table-${index}`,
  code: String(index).padStart(2, "0"),
  name: null,
  status: "WAITING_PAYMENT",
  capacity: 4,
  currentSessionId: `session-${index}`,
  sessions: [
    {
      id: `session-${index}`,
      status: "OPEN",
      partySize: 2,
      openedAt: new Date().toISOString(),
      orders: [],
      bill: null,
    },
  ],
});

async function open(overrides = {}) {
  const calls = [];
  const props = {
    tables: [],
    operationalHealth: {
      activeProduction: 3,
      tablesNeedingAction: 1,
      openSessions: 7,
      menuItems: 20,
      cashOpen: true,
      expectedCashCents: 10_000,
      lastCashDifferenceCents: -4_000,
    },
    cashSummary: {
      totals: { grossPaymentsCents: 50_000, closedBillsCount: 5 },
      cash: { expectedCashCents: 10_000 },
      payments: {},
    },
    deliveryOverview: null,
    sourceStates: READY,
    reachableSections: new Set([
      "floor",
      "kitchen",
      "cash",
      "billing",
      "delivery",
      "alerts",
    ]),
    onRetry: () => calls.push(["retry"]),
    onGoToFloor: () => calls.push(["floor"]),
    onGoToKitchen: () => calls.push(["kitchen"]),
    onGoToBilling: () => calls.push(["billing"]),
    onGoToCash: () => calls.push(["cash"]),
    onGoToDelivery: () => calls.push(["delivery"]),
    onGoToAlerts: () => calls.push(["alerts"]),
    onFocusTable: (id) => calls.push(["focus", id]),
    ...overrides,
  };
  const view = await mount(OverviewSection, props);
  const q = (selector) => view.element.querySelector(selector);
  const all = (selector) => [...view.element.querySelectorAll(selector)];
  return {
    view,
    calls,
    q,
    all,
    fact: (label) =>
      all(".ros-overview-fact").find(
        (node) => node.querySelector("h3")?.textContent === label,
      ),
  };
}

test("seis fontes, cada uma com o seu estado — inclusive sessoes e historico de caixa", async () => {
  const states = {
    floor: "ready",
    sessions: "loading",
    production: "error",
    cash: "forbidden",
    cashHistory: "unavailable",
    delivery: "ready",
  };
  const env = await open({ sourceStates: states });
  try {
    const badges = env
      .all(".ros-overview-source")
      .map((node) => [
        node.querySelector("span").textContent,
        node.querySelector("strong").textContent,
      ]);
    assert.deepEqual(badges, [
      ["overview.sources.floor", "overview.sources.state.ready"],
      ["overview.sources.sessions", "overview.sources.state.loading"],
      ["overview.sources.production", "overview.sources.state.error"],
      ["overview.sources.cash", "overview.sources.state.forbidden"],
      ["overview.sources.cashHistory", "overview.sources.state.unavailable"],
      ["overview.sources.delivery", "overview.sources.state.ready"],
    ]);
  } finally {
    await env.view.unmount();
  }
});

test("403 nao oferece 'repetir'; falha oferece, e repetir fica ocupado enquanto repete", async () => {
  let release;
  const env = await open({
    sourceStates: { ...READY, production: "error", cash: "forbidden" },
    onRetry: () => new Promise((resolve) => (release = resolve)),
  });
  try {
    const cash = env.fact("overview.facts.revenue");
    assert.equal(
      cash.querySelector(".ros-overview-fact-value").textContent,
      "overview.facts.forbidden",
    );
    assert.equal(
      cash.querySelectorAll("footer button").length,
      0,
      "repetir nao devolve o acesso que falta",
    );
    const production = env.fact("overview.facts.productionActive");
    const retry = production.querySelector("footer button");
    assert.match(retry.textContent, /overview\.common\.retry/);
    await click(retry);
    assert.equal(
      env.fact("overview.facts.productionActive").querySelector("footer button")
        .disabled,
      true,
    );
    assert.equal(
      env
        .fact("overview.facts.productionActive")
        .querySelector("footer button")
        .getAttribute("aria-busy"),
      "true",
    );
    await act(async () => release());
    assert.equal(
      env.fact("overview.facts.productionActive").querySelector("footer button")
        .disabled,
      false,
    );
  } finally {
    await env.view.unmount();
  }
});

test("sem salao confirmado nada vira zero, o heroi diz o estado e a Sinapse nao recomenda", async () => {
  const env = await open({
    tables: [payingTable(1)],
    sourceStates: { ...READY, floor: "error" },
  });
  try {
    assert.match(env.q(".ros-overview-opening").className, /is-neutral/);
    assert.equal(
      env.q("#ros-overview-title").textContent,
      "overview.header.noFloorTitle.error",
    );
    assert.equal(env.q(".ros-overview-occupancy strong").textContent, "—");
    const flow = env
      .all(".ros-overview-flow li strong")
      .map((node) => node.textContent);
    assert.deepEqual(
      flow.slice(0, 2),
      ["—", "—"],
      "pessoas e atendimento dependem do salao",
    );
    const now = env.q(".ros-overview-horizon.is-now");
    assert.doesNotMatch(
      now.textContent,
      /overview\.now\.free|overview\.now\.payment/,
    );
    assert.ok(
      env.q(".ros-overview-decisions .ros-overview-calm"),
      "sem leitura nao ha alerta inventado",
    );
    const recommendation =
      env.q(".ros-overview-recommendation") ?? env.q("[class*=recommendation]");
    assert.match(
      recommendation.textContent,
      /overview\.recommendation\.confidenceNone/,
    );
    assert.match(
      recommendation.textContent,
      /overview\.recommendation\.noBasis\.error/,
    );
  } finally {
    await env.view.unmount();
  }
});

test("o alerta de pagamento abre a MESA, e a fila mostra 4 de 6 com o caminho para o resto", async () => {
  const tables = [1, 2, 3, 4, 5, 6].map(payingTable);
  const env = await open({ tables });
  try {
    const items = env.all(".ros-overview-decision-list > li");
    assert.equal(items.length, 4);
    assert.equal(
      env.q(".ros-overview-count small").textContent,
      'overview.decisions.shownOf{"shown":4,"total":6}',
    );
    await click(items[0].querySelector("button"));
    assert.equal(
      env.calls.at(-1)[0],
      "focus",
      "o caixa perderia a mesa no caminho",
    );
    assert.ok(tables.some((table) => table.id === env.calls.at(-1)[1]));
    const more = env.q(".ros-overview-decisions-more");
    assert.equal(
      more.textContent,
      'overview.decisions.seeRemaining{"count":2}',
    );
    await click(more);
    assert.deepEqual(env.calls.at(-1), ["alerts"]);
  } finally {
    await env.view.unmount();
  }
});

test("a legenda da ocupacao conta as mesmas mesas que o percentual (suja nao e 'em uso')", async () => {
  const dirty = {
    id: "table-9",
    code: "09",
    name: null,
    status: "DIRTY",
    capacity: 4,
    currentSessionId: null,
    sessions: [],
  };
  const env = await open({ tables: [payingTable(1), dirty] });
  try {
    assert.equal(
      env.fact("overview.facts.occupancy").querySelector("p").textContent,
      'overview.facts.occupancyDetail{"used":1,"total":2}',
    );
  } finally {
    await env.view.unmount();
  }
});

test("botao para secao que o perfil nao abre fica desabilitado e dito", async () => {
  const env = await open({ reachableSections: new Set(["floor"]) });
  try {
    const kitchen = [...env.all(".ros-overview-opening-actions button")].find(
      (node) => node.textContent.includes("overview.header.seeProduction"),
    );
    assert.equal(kitchen.disabled, true);
    assert.equal(kitchen.title, "overview.common.noAccess");
    const production = env
      .fact("overview.facts.productionActive")
      .querySelector("footer button");
    assert.equal(production.disabled, true);
    const floor = env
      .fact("overview.facts.occupancy")
      .querySelector("footer button");
    assert.equal(floor.disabled, false);
  } finally {
    await env.view.unmount();
  }
});

test("historico de caixa: falha nao e 'base em formacao', e a diferenca tem a cor do sinal", async () => {
  for (const [state, cents, expected] of [
    ["error", -4_000, ["is-unknown", "overview.trend.history.error"]],
    ["forbidden", -4_000, ["is-unknown", "overview.trend.history.forbidden"]],
    ["ready", null, ["is-unknown", "overview.trend.baseForming"]],
    ["ready", -4_000, ["is-critical", "signed:-4000"]],
    ["ready", 4_000, ["is-attention", "signed:4000"]],
    ["ready", 0, ["is-positive", "signed:0"]],
  ]) {
    const env = await open({
      sourceStates: { ...READY, cashHistory: state },
      operationalHealth: {
        activeProduction: 0,
        tablesNeedingAction: 0,
        openSessions: 0,
        menuItems: 0,
        cashOpen: true,
        expectedCashCents: 0,
        lastCashDifferenceCents: cents,
      },
    });
    try {
      const strong = env.q(".ros-overview-trend-primary > strong");
      assert.deepEqual(
        [strong.className, strong.textContent],
        expected,
        `${state} ${cents}`,
      );
    } finally {
      await env.view.unmount();
    }
  }
});

test("os estados que a tela compoe por chave existem nos dois idiomas, e o rotulo de acesso e um so", async () => {
  const states = ["unavailable", "loading", "forbidden", "error"];
  for (const locale of ["pt-BR", "en-US"]) {
    const catalog = await loadCatalogWithParts(locale, ["overview"]);
    for (const state of states) {
      for (const key of [
        `overview.header.noFloorTitle.${state}`,
        `overview.header.noFloorState.${state}`,
        `overview.recommendation.noBasis.${state}`,
        `overview.trend.history.${state}`,
        `overview.state.${state}`,
        `overview.sources.state.${state}`,
      ]) {
        assert.equal(
          typeof catalogValue(catalog, key),
          "string",
          `${locale} sem ${key}`,
        );
      }
    }
  }
  // "Acesso restrito" e UM rotulo so, no cartao e na faixa de fontes; 403 e
  // "Sem acesso". As frases antigas ("Restrita", "Score determinístico", "A
  // interface mantém dados vivos") nao voltam.
  const pt = await loadCatalogWithParts("pt-BR", ["overview"]);
  assert.equal(
    catalogValue(pt, "overview.facts.restricted"),
    "Acesso restrito",
  );
  assert.equal(catalogValue(pt, "overview.facts.forbidden"), "Sem acesso");
  assert.equal(
    catalogValue(pt, "overview.sources.state.unavailable"),
    "Acesso restrito",
  );
  const texts = [];
  const walk = (node) => {
    if (typeof node === "string") texts.push(node);
    else if (node && typeof node === "object")
      Object.values(node).forEach(walk);
  };
  walk(catalogValue(pt, "overview"));
  for (const gone of [
    "Restrita",
    "Restrito",
    "Score determinístico",
    "A interface mantém dados vivos",
  ]) {
    assert.ok(
      !texts.some(
        (text) => text === gone || (text.includes(gone) && gone.length > 9),
      ),
      gone,
    );
  }
});
