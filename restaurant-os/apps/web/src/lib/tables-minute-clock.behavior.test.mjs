import assert from "node:assert/strict";
import test from "node:test";
import { createLiveClock } from "./live-clock.js";
import { React, act, click, mount } from "./test-support/component-harness.mjs";
import { loadCompiledFixture } from "./testing/compiled-fixture.mjs";

function environment(start = 841_000) {
  let now = start, hidden = false, nextId = 0;
  const timers = new Map(), listeners = new Set();
  return {
    timers, listeners,
    runtime: {
      now: () => now,
      setInterval(callback, delay) {
        assert.equal(delay, 1_000, "a cadencia do clock compartilhado nao mudou");
        const id = ++nextId;
        timers.set(id, callback);
        return id;
      },
      clearInterval: id => timers.delete(id),
      isHidden: () => hidden,
      subscribeVisibility(callback) {
        listeners.add(callback);
        return () => listeners.delete(callback);
      },
    },
    advance(ms) { now += ms; for (const callback of [...timers.values()]) callback(); },
    visibility(value) { hidden = value; for (const callback of [...listeners]) callback(); },
  };
}

const translate = (key, values = {}) => key === "overview.tables.waited.minutes"
  ? `${values.minutes} min` : key;
const table = (patch = {}) => ({
  id: "minute-table", code: "01", name: "Mesa 01", capacity: 4,
  status: "WAITING_SERVICE", floorArea: { name: "Salao" },
  sessions: [{ id: "session", status: "OPEN", openedAt: new Date(0).toISOString(), partySize: 2, orders: [] }],
  ...patch,
});

async function fixture() {
  const env = environment();
  const clock = createLiveClock(env.runtime);
  let renders = 0, commits = 0;
  const selected = [];
  // O componente, useTableClock, useSyncExternalStore, Activity, classificador
  // e clock sao reais. O clock real recebe apenas runtime deterministico;
  // traducao, icones e formatacao sao folhas visuais explicitamente trocadas.
  const Icon = () => React.createElement("svg", { "aria-hidden": true });
  const loaded = await loadCompiledFixture(new URL("../features/operations/TablesSection.tsx", import.meta.url), {
    overrides: {
      "../../lib/live-clock.js": { createLiveClock: () => clock },
      "react-i18next": { useTranslation() {
        renders++;
        React.useLayoutEffect(() => { commits++; });
        return { t: translate };
      } },
      "lucide-react": Object.fromEntries(["AlertTriangle", "Ban", "ChefHat", "Clock3", "PackageCheck", "ReceiptText", "Search", "Sparkles", "Users"].map(name => [name, Icon])),
      "../../pages/operational-shared": { formatMoney: value => String(value) },
      "../../ui/press-ember": { emberPointerDown() {} },
      "../../design-system/v2/theme": { isLowPowerMode: () => true },
    },
  });
  const props = { tables: [table()], permissions: [], selectedTableId: null,
    onSelectTable: id => selected.push(id), onChangeStatus: async () => {} };
  function Host({ mode = "visible", current = props }) {
    return React.createElement(React.Activity, { mode }, React.createElement(loaded.TablesSection, current));
  }
  return { env, clock, props, Host, selected, renders: () => renders, commits: () => commits };
}

const label = view => view.element.querySelector(".tbl-wait")?.textContent;
const row = view => view.element.querySelector(".tbl-row");
async function close(view, app) {
  await view.unmount();
  assert.equal(app.env.timers.size, 0, "desmontar libera o unico timer real");
  assert.equal(app.env.listeners.size, 0, "desmontar libera o listener de visibilidade");
}

test("Mesas ignora segundos iguais e atualiza rotulo e atraso na virada do minuto", async () => {
  const app = await fixture(), view = await mount(app.Host);
  try {
    assert.equal(label(view), "14 min");
    assert.equal(row(view).hasAttribute("data-late"), false);
    const renders = app.renders(), commits = app.commits();
    assert.equal(app.env.timers.size, 1);
    for (let second = 0; second < 58; second++) await act(async () => app.env.advance(1_000));
    assert.equal(app.clock.getSnapshot(), 899_000, "o clock real conserva resolucao de segundos");
    assert.equal(app.renders(), renders, "nenhum render da secao por segundos do mesmo minuto");
    assert.equal(app.commits(), commits);
    assert.equal(label(view), "14 min");
    await act(async () => app.env.advance(1_000));
    assert.equal(label(view), "15 min");
    assert.equal(row(view).dataset.late, "true");
    assert.equal(app.commits(), commits + 1, "a mudanca real de minuto tem um commit");
  } finally { await close(view, app); }
});

test("correcoes de relogio nos dois sentidos atualizam o minuto sem arredondar para o futuro", async () => {
  const app = await fixture(), view = await mount(app.Host);
  try {
    const commits = app.commits();
    await act(async () => app.clock.setOffset(1));
    assert.equal(app.commits(), commits, "offset dentro do mesmo minuto nao muda a fila");
    await act(async () => app.clock.setOffset(60_000));
    assert.equal(label(view), "15 min");
    assert.equal(row(view).dataset.late, "true");
    await act(async () => app.clock.setOffset(-60_000));
    assert.equal(label(view), "13 min");
    assert.equal(row(view).hasAttribute("data-late"), false);
    await act(async () => app.clock.setOffset(0));
    assert.equal(label(view), "14 min");
  } finally { await close(view, app); }
});

test("Activity para a assinatura e a volta no mesmo minuto nao provoca um segundo commit do clock", async () => {
  const app = await fixture(), view = await mount(app.Host);
  try {
    const original = row(view);
    await view.render({ mode: "hidden" });
    assert.equal(app.env.timers.size, 0);
    assert.equal(app.env.listeners.size, 0);
    const hiddenCommits = app.commits();
    await act(async () => app.env.advance(5_000));
    assert.equal(app.commits(), hiddenCommits);
    await view.render({ mode: "visible" });
    assert.equal(row(view), original);
    assert.equal(app.commits(), hiddenCommits + 1,
      "reaparece uma vez; syncVisibility do clock no mesmo minuto nao re-renderiza a secao");
    assert.equal(label(view), "14 min");
    assert.equal(app.env.timers.size, 1);
    await view.render({ mode: "hidden" });
    await act(async () => app.env.advance(120_000));
    await view.render({ mode: "visible" });
    assert.equal(row(view), original);
    assert.equal(label(view), "16 min", "uma volta depois de dois minutos alcanca o relogio atual");
    assert.equal(row(view).dataset.late, "true");
    assert.equal(app.env.timers.size, 1);
  } finally { await close(view, app); }
});

test("aba oculta pausa o timer e visibilidade atualiza a fila imediatamente", async () => {
  const app = await fixture(), view = await mount(app.Host);
  try {
    await act(async () => app.env.visibility(true));
    const commits = app.commits();
    assert.equal(app.env.timers.size, 0);
    await act(async () => app.env.advance(120_000));
    assert.equal(app.commits(), commits);
    assert.equal(label(view), "14 min");
    await act(async () => app.env.visibility(false));
    assert.equal(label(view), "16 min");
    assert.equal(app.env.timers.size, 1);
    await act(async () => app.env.visibility(false));
    assert.equal(app.env.timers.size, 1, "evento repetido nao duplica o timer");
  } finally { await close(view, app); }
});

test("dados, selecao, permissoes e callbacks novos continuam imediatos dentro do mesmo minuto", async () => {
  const app = await fixture(), view = await mount(app.Host);
  try {
    const current = { ...app.props, selectedTableId: "minute-table",
      tables: [table({ sessions: [{ ...table().sessions[0], openedAt: new Date(60_000).toISOString() }] })] };
    await view.render({ current });
    assert.equal(label(view), "13 min", "o dado novo recalcula a fila sem esperar tick");
    assert.equal(row(view).dataset.selected, "true");
    await click(view.element.querySelector("button.is-primary"));
    assert.deepEqual(app.selected, ["minute-table"], "a acao continua usando a mesa corrente");
    const readyTables = [table({ sessions: [{ ...table().sessions[0], orders: [{
      id: "ready-order", status: "READY", kitchenTickets: [
        { id: "food-ticket", status: "READY", kitchenStation: { type: "KITCHEN" } },
        { id: "bar-ticket", status: "READY", kitchenStation: { type: "BAR" } },
      ],
    }] }] })];
    const readyProps = { ...current, tables: readyTables, permissions: ["kitchen.item.ready"] };
    await view.render({ current: readyProps });
    assert.equal(view.element.querySelector("button.is-primary").textContent, "overview.tables.action.serve",
      "permissao de cozinha sozinha nao autoriza os dois tickets");
    await view.render({ current: { ...readyProps, permissions: ["kitchen.item.ready", "bar.item.ready"] } });
    assert.equal(view.element.querySelector("button.is-primary").textContent, "overview.tables.action.deliverItems",
      "trocar apenas permissions atualiza a acao no mesmo minuto e com os mesmos dados");
    await view.render({ current: readyProps });
    assert.equal(view.element.querySelector("button.is-primary").textContent, "overview.tables.action.serve",
      "revogar a permissao de bar retira a acao sem esperar o clock");
    const statusCalls = [];
    const dirtyProps = { ...current, tables: [table({ status: "DIRTY", sessions: [] })],
      onChangeStatus: async (table, status) => { statusCalls.push(["new-handler", table.id, status]); } };
    await view.render({ current: dirtyProps });
    await click(view.element.querySelector(".tbl-act"));
    assert.deepEqual(statusCalls, [["new-handler", "minute-table", "AVAILABLE"]],
      "a acao secundaria usa o callback corrente, sem mudar a semantica de status");
    await view.render({ current: { ...current, tables: [table({ status: "AVAILABLE", sessions: [] })] } });
    assert.equal(row(view).dataset.band, "free");
    assert.equal(label(view), "—");
  } finally { await close(view, app); }
});
