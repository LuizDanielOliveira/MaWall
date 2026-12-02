import assert from "node:assert/strict";
import test from "node:test";
import { React, act, click, flush, input, loadComponent, mount, waitFor } from "./test-support/component-harness.mjs";

/**
 * A BARRA DA TELA DE TUDO MONTADA DE VERDADE (jsdom, 27/11/2026): o botao da
 * loja com as tres portas de pedido, o Desfazer dos 5 s no proprio botao, os
 * numeros de Esgotados e Prazo, e os tres paineis presos ao botao.
 *
 * O que estes testes seguram, em palavras do dono: "nao gosto quando abre
 * drawer a toa" (nenhum painel e folha nem escurece a tela), um toque pausa, a
 * 99Food nunca recebe pausa com hora, e clicar fora nao confirma nada.
 */

const t = (key, options) =>
  options && typeof options === "object"
    ? `${key}|${Object.entries(options)
        .map(([name, value]) => `${name}=${value}`)
        .join(",")}`
    : key;

const topStubs = {
  "react-i18next": { useTranslation: () => ({ t }) },
  "./tudo-view": { money: (cents) => `R$ ${cents}`, clock: () => "22:10" },
  "./TudoMenu": { TudoMenu: () => null },
};
const { TudoTop } = loadComponent("features/tudo/TudoTop.tsx", topStubs);

const channel = (key, status = "open", extra = {}) => ({
  key,
  status,
  until: null,
  stores: key === "link" ? [] : [{ publicId: `${key}-1`, name: key, status, until: null }],
  pausedStores: status === "paused" ? 1 : 0,
  ...extra,
});
const THREE = [channel("link"), channel("ifood"), channel("ninetynine")];

function topProps(overrides = {}) {
  const calls = [];
  return {
    calls,
    props: {
      store: { paused: false, until: null },
      storeBusy: false,
      storeFeedback: undefined,
      canPause: true,
      query: "",
      onQuery() {},
      drawer: { open: true, cents: 10700 },
      canCreate: true,
      onNewOrder() {},
      picking: false,
      onStartPicking() {},
      onPause: (minutes) => calls.push(["old-pause", minutes]),
      onPanel: (name, anchor) => calls.push(["panel", name, anchor.tagName]),
      onWarmPanels: () => calls.push(["warm"]),
      ...overrides,
    },
  };
}
const withChannels = (list, pill, extra = {}) => ({
  channels: { list, pill, pending: null, failed: false, onUndo() {}, ...extra },
});
const store = (root) => root.querySelector(".tudo-store");

test("B1: as tres portas abertas -- 'recebendo', tres marcas com o ponto verde, e o toque abre o painel", async () => {
  const { props, calls } = topProps(withChannels(THREE, { kind: "open" }));
  const view = await mount(TudoTop, props);
  const button = store(view.element);
  assert.equal(button.dataset.state, "open");
  assert.equal(button.getAttribute("aria-haspopup"), "dialog");
  assert.equal(button.querySelector(".tudo-store-long").textContent, "tudo.top.chanOpen");
  assert.equal(button.querySelector(".tudo-store-short").textContent, "tudo.top.chanOpenShort");
  assert.deepEqual(
    [...button.querySelectorAll(".tudo-chan-logo")].map((logo) => [logo.dataset.ch, logo.dataset.s]),
    [
      ["link", "open"],
      ["ifood", "open"],
      ["ninetynine", "open"],
    ],
  );
  await click(button);
  assert.deepEqual(calls.at(-1), ["panel", "channels", "BUTTON"]);
  // O menu antigo (so do link) nao aparece junto.
  assert.ok(!view.element.textContent.includes("tudo.top.storeOpen"));
  await view.unmount();
});

test("B2: um canal em pausa nomeia o canal; todos em pausa mostram a hora comum", async () => {
  const one = await mount(
    TudoTop,
    topProps(withChannels([channel("link"), channel("ifood", "paused")], { kind: "one", channel: "ifood", until: null })).props,
  );
  assert.equal(store(one.element).dataset.state, "paused");
  assert.equal(store(one.element).querySelector(".tudo-store-long").textContent, "tudo.top.chanOne.ifood");
  await one.unmount();
  const all = await mount(
    TudoTop,
    topProps(withChannels([channel("link", "paused")], { kind: "allPaused", until: "2026-11-27T22:10:00.000Z" })).props,
  );
  assert.equal(store(all.element).querySelector(".tudo-store-long").textContent, "tudo.top.chanAllUntil|time=22:10");
  await all.unmount();
});

test("B3: na espera de 5 s o proprio botao e o Desfazer; tocar desfaz e nao abre painel", async () => {
  let undone = 0;
  const { props, calls } = topProps(
    withChannels(THREE, { kind: "open" }, { pending: { keys: ["link", "ifood"], minutes: 15 }, onUndo: () => (undone += 1) }),
  );
  const view = await mount(TudoTop, props);
  const button = store(view.element);
  assert.equal(button.dataset.state, "pending");
  assert.equal(button.getAttribute("aria-haspopup"), null);
  assert.equal(button.getAttribute("aria-label"), "tudo.top.chanUndoLabel|action=tudo.top.chanPausing");
  assert.ok(button.textContent.includes("tudo.top.chanUndo"));
  assert.ok(button.querySelector(".tudo-chan-drain"), "sem a barra que esvazia");
  // O "Pausando" nao usa a classe do rotulo longo, que some abaixo de 1360 px.
  assert.equal(button.querySelector(".tudo-chan-doing").textContent, "tudo.top.chanPausing");
  assert.equal(button.querySelector(".tudo-store-long"), null);
  await click(button);
  assert.equal(undone, 1);
  assert.ok(!calls.some((call) => call[0] === "panel"));
  // Fechar sem hora (99Food) diz "Fechando", nao "Pausando".
  await view.render({
    ...props,
    ...withChannels(THREE, { kind: "open" }, { pending: { keys: ["ninetynine"], minutes: null } }),
  });
  assert.ok(store(view.element).textContent.includes("tudo.top.chanClosing"));
  await view.unmount();
});

test("B4: Esgotados e Prazo ao lado da gaveta; sem permissao o numero nem aparece", async () => {
  const { props, calls } = topProps({ ...withChannels(THREE, { kind: "open" }), soldOut: 2, leadTime: { min: 35, max: 55 } });
  const view = await mount(TudoTop, props);
  const stats = [...view.element.querySelectorAll(".tudo-statbtn")];
  assert.equal(stats.length, 2);
  assert.ok(stats[0].textContent.includes("tudo.top.soldOut"));
  assert.equal(stats[0].querySelector("b").textContent, "2");
  assert.equal(stats[0].querySelector("b").dataset.tone, "warn");
  assert.equal(stats[1].querySelector("b").textContent, "tudo.top.leadTimeValue|min=35,max=55");
  await click(stats[0]);
  assert.deepEqual(calls.at(-1), ["panel", "soldout", "BUTTON"]);
  await click(stats[1]);
  assert.deepEqual(calls.at(-1), ["panel", "leadtime", "BUTTON"]);
  await view.render({ ...props, soldOut: 0, panel: "soldout" });
  const zero = view.element.querySelector(".tudo-statbtn");
  assert.equal(zero.querySelector("b").dataset.tone, undefined);
  assert.equal(zero.getAttribute("aria-expanded"), "true");
  await view.render({ ...props, soldOut: null, leadTime: null });
  assert.equal(view.element.querySelectorAll(".tudo-statbtn").length, 0);
  assert.equal(view.element.querySelector(".tudo-statsep"), null);
  await view.unmount();
});

test("B5: sem o retrato das lojas a barra fica como era (so o link); a falha avisa no proprio botao", async () => {
  const old = await mount(TudoTop, topProps().props);
  assert.equal(store(old.element).querySelector(".tudo-store-long").textContent, "tudo.top.storeOpen");
  assert.equal(old.element.querySelector(".tudo-chan-logo"), null);
  await old.unmount();
  const failed = await mount(TudoTop, topProps(withChannels(THREE, { kind: "open" }, { failed: true })).props);
  assert.equal(failed.element.querySelector('[role="alert"]').textContent, "tudo.top.storeFailed");
  await failed.unmount();
});

/* ------------------------------ Paineis -------------------------------- */

const apiCalls = [];
let availabilityFails = false;
/** Como o servidor responde ao gravar o prazo (cada teste pode trocar). */
const savedConfig = (body) =>
  Promise.resolve({ prepMinutesMin: body.prepMinutesMin, prepMinutesMax: body.prepMinutesMax, deliveryExtraMinutes: 15 });
let configUpdate = savedConfig;
/** Com resposta lenta: cada toque espera o teste soltar o seu envio. */
let slowAvailability = null;
const fakeApi = {
  updateProductAvailability(token, id, isAvailable) {
    apiCalls.push(["availability", id, isAvailable]);
    if (slowAvailability) return new Promise((resolve) => slowAvailability.push(() => resolve({})));
    return availabilityFails ? Promise.reject(new Error("offline")) : Promise.resolve({});
  },
  products: () => Promise.resolve([]),
  reportProducts: () => Promise.resolve({ products: [] }),
  storefront: {
    update(token, body) {
      apiCalls.push(["config", body]);
      return configUpdate(body);
    },
  },
};
const cache = [];
const queryData = new Map();
const panelStubs = {
  "react-i18next": { useTranslation: () => ({ t }) },
  "./tudo-panels-locale": {},
  "./tudo-view": { clock: () => "22:10" },
  "../../lib/api": { api: fakeApi },
  "../../lib/section-portals": { useSectionPortalTarget: () => document.body },
  "@tanstack/react-query": {
    useQueryClient: () => ({
      setQueryData: (key, value) => cache.push(["set", key, typeof value === "function" ? value({ prepMinutesMin: 20, prepMinutesMax: 40 }) : value]),
      invalidateQueries: (filter) => cache.push(["invalidate", filter.queryKey]),
    }),
    useQuery: (options) => {
      const data = options.enabled === false ? undefined : queryData.get(JSON.stringify(options.queryKey.slice(0, 3)));
      return { data, isPending: options.enabled !== false && data === undefined };
    },
  },
};
const TudoPanels = loadComponent("features/tudo/TudoPanels.tsx", panelStubs).default;

function channelsHook(list, extra = {}) {
  const calls = [];
  return {
    calls,
    hook: {
      ready: true,
      channels: list,
      pill: { kind: "open" },
      pending: null,
      busy: new Set(),
      issues: new Map(),
      canManagePartners: true,
      request: (request) => calls.push(["request", request]),
      undo() {},
      reopen: (keys) => {
        calls.push(["reopen", keys]);
        return Promise.resolve();
      },
      ...extra,
    },
  };
}
async function openPanel(name, overrides = {}) {
  const anchor = document.createElement("button");
  document.body.append(anchor);
  const closes = [];
  const view = await mount(TudoPanels, {
    name,
    anchor,
    onClose: (restore) => closes.push(restore),
    token: "tok",
    channels: channelsHook(THREE).hook,
    canPauseLink: true,
    unavailable: [],
    canSeeReports: false,
    config: { prepMinutesMin: 20, prepMinutesMax: 40, deliveryExtraMinutes: 15 },
    errorText: (error) => `erro:${error.message}`,
    ...overrides,
  });
  const panel = document.querySelector(".tudo-pop");
  return {
    view,
    panel,
    closes,
    anchor,
    async close() {
      await view.unmount();
      anchor.remove();
    },
  };
}
const labels = (root, selector) => [...root.querySelectorAll(selector)].map((node) => node.textContent.trim());

test("P1: 'Pausar 15 min' vale para a loja online e o iFood -- a 99Food fica de fora; o painel fecha e devolve o foco", async () => {
  const fake = channelsHook(THREE);
  const open = await openPanel("channels", { channels: fake.hook });
  assert.equal(open.panel.getAttribute("role"), "dialog");
  // O foco entra no PAINEL, nunca num botao de acao: um Enter ainda apertado nao pede pausa.
  assert.equal(document.activeElement, open.panel);
  // Nada de folha nem de fundo escuro.
  assert.equal(document.querySelector(".tudo-sheet, .tudo-sheet-backdrop"), null);
  assert.deepEqual(labels(open.panel, ".tudo-pop-chip"), [
    "tudoPanels.channels.minutes15",
    "tudoPanels.channels.minutes30",
    "tudoPanels.channels.minutes60",
  ]);
  assert.ok(open.panel.textContent.includes("tudoPanels.channels.together|first=tudo.top.chanName.link,second=tudo.top.chanName.ifood"));
  assert.ok(open.panel.textContent.includes("tudoPanels.channels.note99"));
  await click(open.panel.querySelector(".tudo-pop-chip"));
  assert.deepEqual(fake.calls, [["request", { keys: ["link", "ifood"], minutes: 15 }]]);
  assert.deepEqual(open.closes, [true]);
  await open.close();
});

test("P2: a linha da 99Food abre 'so a 99Food', que so fecha (sem pausa com hora)", async () => {
  const fake = channelsHook(THREE);
  const open = await openPanel("channels", { channels: fake.hook });
  const row = [...open.panel.querySelectorAll(".tudo-pop-linebtn")].find((node) => node.textContent.includes("chanName.ninetynine"));
  await click(row);
  assert.equal(open.panel.querySelectorAll(".tudo-pop-chip").length, 0, "a 99Food ganhou pausa com hora");
  const close99 = open.panel.querySelector('.tudo-pop-act[data-tone="danger"]');
  assert.ok(close99.textContent.includes("tudoPanels.channels.close99"));
  await click(close99);
  assert.deepEqual(fake.calls, [["request", { keys: ["ninetynine"], minutes: null }]]);
  await open.close();
  // Voltar leva a lista de novo.
  const again = await openPanel("channels", { channels: fake.hook });
  await click([...again.panel.querySelectorAll(".tudo-pop-linebtn")].find((node) => node.textContent.includes("chanName.ifood")));
  assert.equal(again.panel.querySelectorAll(".tudo-pop-chip").length, 3);
  await click(again.panel.querySelector(".tudo-pop-back"));
  assert.ok(again.panel.textContent.includes("tudoPanels.channels.title"));
  await again.close();
});

test("P3: canal em pausa oferece Reabrir; a falha aparece na linha do canal, como alerta", async () => {
  const list = [channel("link"), channel("ifood", "paused", { until: "2026-11-27T22:10:00.000Z" })];
  const fake = channelsHook(list, { issues: new Map([["link", { kind: "unconfirmed", text: null }]]) });
  const open = await openPanel("channels", { channels: fake.hook });
  assert.ok(open.panel.textContent.includes("tudoPanels.channels.pausedUntil|time=22:10"));
  assert.equal(open.panel.querySelector('[role="alert"]').textContent, "tudoPanels.channels.unconfirmed");
  const reopen = [...open.panel.querySelectorAll(".tudo-pop-link")].find((node) => node.textContent === "tudoPanels.channels.reopen");
  await click(reopen);
  assert.deepEqual(fake.calls, [["reopen", ["ifood"]]]);
  await open.close();
});

test("P4: sem permissao de integracoes so o link e pausavel; o painel diz quem pausa os parceiros", async () => {
  const fake = channelsHook(THREE, { canManagePartners: false });
  const open = await openPanel("channels", { channels: fake.hook });
  assert.ok(open.panel.textContent.includes("tudoPanels.channels.single|name=tudo.top.chanName.link"));
  assert.ok(open.panel.textContent.includes("tudoPanels.channels.noPartnerAccess"));
  // So a loja online e linha-botao; iFood e 99Food sao so leitura.
  assert.equal(open.panel.querySelectorAll(".tudo-pop-linebtn").length, 1);
  await click(open.panel.querySelector(".tudo-pop-chip"));
  assert.deepEqual(fake.calls, [["request", { keys: ["link"], minutes: 15 }]]);
  await open.close();
});

test("P5: Esc fecha devolvendo o foco; clicar fora fecha sem confirmar nada; clicar no botao dono nao fecha", async () => {
  const fake = channelsHook(THREE);
  const open = await openPanel("channels", { channels: fake.hook });
  await act(async () => {
    open.panel.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });
  assert.deepEqual(open.closes, [true]);
  await act(async () => {
    open.anchor.dispatchEvent(new window.Event("pointerdown", { bubbles: true }));
  });
  assert.deepEqual(open.closes, [true], "tocar no botao dono fechou o painel");
  await act(async () => {
    document.body.dispatchEvent(new window.Event("pointerdown", { bubbles: true }));
  });
  assert.deepEqual(open.closes, [true, false]);
  assert.deepEqual(fake.calls, [], "fechar o painel pediu uma pausa");
  await open.close();
});

test("P6: Esgotados -- 'Voltar a vender' grava e a linha muda no lugar; a falha volta atras e avisa na linha", async () => {
  apiCalls.length = 0;
  cache.length = 0;
  const unavailable = [{ id: "p7", name: "Pudim de leite", category: { name: "Sobremesas" } }];
  const open = await openPanel("soldout", { unavailable });
  const line = () => open.panel.querySelector(".tudo-pop-line");
  assert.ok(line().hasAttribute("data-out"));
  assert.ok(line().textContent.includes("Pudim de leite"));
  assert.ok(line().textContent.includes("tudoPanels.soldOut.out"));
  await click(line().querySelector(".tudo-pop-link"));
  assert.deepEqual(apiCalls, [["availability", "p7", true]]);
  assert.ok(cache.some((entry) => entry[0] === "invalidate" && entry[1][0] === "products"));
  // A linha continua no mesmo lugar, agora a venda, com o botao de esgotar.
  assert.ok(!line().hasAttribute("data-out"));
  assert.equal(line().querySelector(".tudo-pop-link").textContent, "tudoPanels.soldOut.markOut");
  assert.ok(line().textContent.includes("Sobremesas"));
  availabilityFails = true;
  await click(line().querySelector(".tudo-pop-link"));
  availabilityFails = false;
  assert.deepEqual(apiCalls.at(-1), ["availability", "p7", false]);
  assert.ok(!line().hasAttribute("data-out"), "a falha deixou o item como esgotado");
  assert.equal(line().querySelector('[role="alert"]').textContent, "erro:offline");
  await open.close();
});

test("P7: Esgotados -- a busca mostra ate 4 e diz quantos faltam; sem resultado, diz que nao achou", async () => {
  const found = ["Calabresa", "Marguerita", "Portuguesa", "Napolitana", "Pepperoni", "Frango"].map((name, index) => ({
    id: `p${index}`,
    name: `Pizza ${name}`,
    category: { name: "Pizzas" },
  }));
  queryData.set(JSON.stringify(["products", "tudo", "search"]), found);
  const open = await openPanel("soldout");
  await input(open.panel.querySelector("input"), "pizza");
  await waitFor(() => open.panel.querySelectorAll(".tudo-pop-line").length === 4, "a busca nao mostrou 4 linhas");
  assert.ok(open.panel.textContent.includes("tudoPanels.soldOut.more|count=2"));
  queryData.set(JSON.stringify(["products", "tudo", "search"]), []);
  await input(open.panel.querySelector("input"), "zzzz");
  await waitFor(() => open.panel.textContent.includes("tudoPanels.soldOut.none|term=zzzz"), "sem a frase de nao achou");
  queryData.clear();
  await open.close();
});

test("P8: Prazo -- o numero e o da ENTREGA; +5 muda a barra na hora e grava o par depois que a pessoa para", async () => {
  apiCalls.length = 0;
  cache.length = 0;
  const open = await openPanel("leadtime");
  const dial = open.panel.querySelector(".tudo-pop-dial");
  assert.equal(dial.querySelector("output b").textContent, "tudoPanels.leadTime.range|min=35,max=55");
  assert.ok(open.panel.textContent.includes("tudoPanels.leadTime.pickup|min=20,max=40"));
  const [less, more] = dial.querySelectorAll("button");
  await click(more);
  await click(more);
  assert.equal(dial.querySelector("output b").textContent, "tudoPanels.leadTime.range|min=45,max=65");
  const sets = cache.filter((entry) => entry[0] === "set");
  assert.deepEqual(sets.at(-1)[2], { prepMinutesMin: 30, prepMinutesMax: 50 });
  assert.deepEqual(apiCalls, [], "gravou a cada toque");
  await waitFor(() => apiCalls.length === 1, "nao gravou depois da pausa", 2000);
  assert.deepEqual(apiCalls[0], ["config", { prepMinutesMin: 30, prepMinutesMax: 50 }]);
  await waitFor(() => open.panel.textContent.includes("tudoPanels.leadTime.saved"), "sem o 'Salvo'");
  // O piso: de 20-40, tres toques para baixo chegam a 5-25 e o botao desliga.
  await click(less);
  await click(less);
  await click(less);
  await click(less);
  await click(less);
  assert.equal(dial.querySelector("output b").textContent, "tudoPanels.leadTime.range|min=20,max=40");
  assert.equal(less.disabled, true);
  await open.close();
  await flush();
});

void React;

test("B6: nenhum canal recebendo -- o botao fica neutro, sem dizer 'recebendo'", async () => {
  const view = await mount(
    TudoTop,
    topProps(withChannels([channel("ifood", "closed"), channel("ninetynine", "unknown")], { kind: "idle" })).props,
  );
  assert.equal(store(view.element).dataset.state, "idle");
  assert.equal(store(view.element).querySelector(".tudo-store-long").textContent, "tudo.top.chanIdle");
  assert.ok(!view.element.textContent.includes("tudo.top.chanOpen"));
  await view.unmount();
});

test("P9: Esgotados -- dois itens tocados em seguida esperam cada um o seu envio; o campo recebe o foco", async () => {
  apiCalls.length = 0;
  slowAvailability = [];
  const unavailable = [
    { id: "p7", name: "Pudim de leite", category: { name: "Sobremesas" } },
    { id: "p8", name: "Mousse", category: { name: "Sobremesas" } },
  ];
  const open = await openPanel("soldout", { unavailable });
  assert.equal(document.activeElement, open.panel.querySelector("input"));
  const buttons = () => [...open.panel.querySelectorAll(".tudo-pop-line .tudo-pop-link")];
  await click(buttons()[0]);
  await click(buttons()[1]);
  assert.deepEqual(
    buttons().map((button) => button.disabled),
    [true, true],
  );
  // O primeiro envio volta: so ELE reabilita; o segundo continua esperando.
  await act(async () => {
    slowAvailability[0]();
  });
  await flush();
  assert.deepEqual(
    buttons().map((button) => button.disabled),
    [false, true],
    "o primeiro envio reabilitou o botao do segundo",
  );
  await act(async () => {
    slowAvailability[1]();
  });
  await flush();
  slowAvailability = null;
  assert.deepEqual(apiCalls, [
    ["availability", "p7", true],
    ["availability", "p8", true],
  ]);
  await open.close();
});

test("P10: Esgotados -- 'Mais N fora de venda' conta so quem nao esta numa linha; esgotar pela busca conta 1, nao a propria linha", async () => {
  const many = Array.from({ length: 8 }, (_, index) => ({ id: `o${index}`, name: `Item ${index}`, category: { name: "Pizzas" } }));
  const open = await openPanel("soldout", { unavailable: many });
  assert.equal(open.panel.querySelectorAll(".tudo-pop-line").length, 6);
  assert.ok(open.panel.textContent.includes("tudoPanels.soldOut.moreOut|count=2"));
  await open.close();

  // Nada esgotado: a pessoa esgota pela busca; ao limpar a busca, 1 fora de venda (sem linha).
  queryData.set(JSON.stringify(["products", "tudo", "search"]), [{ id: "p1", name: "Pizza Calabresa", category: { name: "Pizzas" } }]);
  const empty = await openPanel("soldout");
  assert.ok(empty.panel.textContent.includes("tudoPanels.soldOut.empty"));
  await input(empty.panel.querySelector("input"), "pizza");
  await waitFor(() => empty.panel.querySelectorAll(".tudo-pop-line").length === 1, "a busca nao trouxe a pizza");
  await click(empty.panel.querySelector(".tudo-pop-line .tudo-pop-link"));
  assert.ok(empty.panel.querySelector(".tudo-pop-line").hasAttribute("data-out"));
  await input(empty.panel.querySelector("input"), "");
  await waitFor(() => empty.panel.textContent.includes("tudoPanels.soldOut.moreOut|count=1"), "nao contou o esgotado pela busca");
  assert.ok(!empty.panel.textContent.includes("tudoPanels.soldOut.empty"));
  queryData.clear();
  await empty.close();
});

test("P11: Prazo -- a resposta atrasada do primeiro envio nao desfaz o segundo; na falha o painel e a barra voltam juntos", async () => {
  apiCalls.length = 0;
  cache.length = 0;
  const waiting = [];
  configUpdate = (body) => new Promise((resolve, reject) => waiting.push({ body, resolve, reject }));
  const open = await openPanel("leadtime");
  const dial = open.panel.querySelector(".tudo-pop-dial");
  const more = dial.querySelectorAll("button")[1];
  await click(more);
  await waitFor(() => waiting.length === 1, "o primeiro envio nao saiu", 2000);
  await click(more);
  await waitFor(() => waiting.length === 2, "o segundo envio nao saiu", 2000);
  assert.deepEqual(
    waiting.map((entry) => entry.body),
    [
      { prepMinutesMin: 25, prepMinutesMax: 45 },
      { prepMinutesMin: 30, prepMinutesMax: 50 },
    ],
  );
  cache.length = 0;
  // A resposta ANTIGA chega depois de o segundo ja ter saido: nao mexe em nada.
  await act(async () => {
    waiting[0].resolve({ prepMinutesMin: 25, prepMinutesMax: 45, deliveryExtraMinutes: 15 });
  });
  await flush();
  assert.deepEqual(cache, [], "a resposta velha escreveu por cima da nova");
  assert.equal(dial.querySelector("output b").textContent, "tudoPanels.leadTime.range|min=45,max=65");
  // A nova falha: o painel volta ao ultimo valor que o servidor confirmou (20-40) e avisa.
  await act(async () => {
    waiting[1].reject(new Error("recusado"));
  });
  await flush();
  assert.equal(dial.querySelector("output b").textContent, "tudoPanels.leadTime.range|min=35,max=55");
  assert.equal(open.panel.querySelector('[role="alert"]').textContent, "erro:recusado");
  assert.deepEqual(cache.find((entry) => entry[0] === "set")[2], { prepMinutesMin: 20, prepMinutesMax: 40 });
  configUpdate = savedConfig;
  await open.close();
  await flush();
});

test("P12: Prazo -- gravar avisa as outras telas que leem o tempo de preparo", async () => {
  apiCalls.length = 0;
  cache.length = 0;
  const open = await openPanel("leadtime");
  await click(open.panel.querySelectorAll(".tudo-pop-dial button")[1]);
  await waitFor(() => apiCalls.length === 1, "nao gravou", 2000);
  await waitFor(() => open.panel.textContent.includes("tudoPanels.leadTime.saved"), "sem o 'Salvo'");
  const invalidated = cache.filter((entry) => entry[0] === "invalidate").map((entry) => entry[1][0]);
  for (const key of ["storefront-config", "branch-settings", "storefront-v5-published"]) {
    assert.ok(invalidated.includes(key), `nao invalidou ${key}`);
  }
  await open.close();
  await flush();
});
