import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import {
  React,
  act,
  deferred,
  flush,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";

const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider, useQuery } = require("@tanstack/react-query");

/**
 * A LINHA DE PEDIDOS VIAJA ATE O GRUPO NOVO — e so em evento real.
 *
 * Montado de verdade (React + jsdom): a lista recebe grupos, a WAAPI e o
 * retangulo de cada linha sao dubles que seguem a ordem do DOM. O que se prova:
 *  - montar, refetch sem mudanca, trocar recorte (filtro/pagina/chip) e abrir
 *    "Concluidos" NAO animam (R1);
 *  - trocar de grupo anima a PROPRIA linha, do lugar antigo ao novo, com a
 *    duracao da gaveta (520 ms) e so `transform`;
 *  - pedido novo no mesmo recorte chega pela WAAPI curta NA LINHA, e a linha
 *    carrega `data-operational-change` (a regra orders-row-arrive casa);
 *  - movimento reduzido: nada anima e a lista final e a mesma;
 *  - no maximo 8 por evento;
 *  - CARGA: com consultas react-query de verdade, a lista que chega antes do
 *    recorte de PRONTO (ou das disputas), o cache velho relido na montagem e a
 *    volta de uma fonte depois de erro NAO animam — so a mudanca de status
 *    depois que tudo respondeu.
 */

const ROW_HEIGHT = 70;

function flipEnvironment() {
  const animations = [];
  const visualOffsets = new WeakMap();
  const originalAnimate = HTMLElement.prototype.animate;
  const originalRect = HTMLElement.prototype.getBoundingClientRect;
  const originalMedia = window.matchMedia;
  const media = new window.EventTarget();
  media.matches = false;
  window.matchMedia = () => media;
  HTMLElement.prototype.getBoundingClientRect = function rect() {
    const rows = [...document.querySelectorAll("[data-flip-id]")];
    const index = rows.indexOf(this.closest?.("[data-flip-id]") ?? this);
    const top = (index >= 0 ? 40 + index * ROW_HEIGHT : 0) + (visualOffsets.get(this) ?? 0);
    const height = index >= 0 ? ROW_HEIGHT - 6 : 600;
    return { x: 0, y: top, top, left: 0, right: 800, bottom: top + height, width: 800, height };
  };
  HTMLElement.prototype.animate = function animate(frames, options) {
    const listeners = new Map();
    const animation = {
      element: this,
      frames,
      options,
      cancelled: false,
      onfinish: null,
      oncancel: null,
      addEventListener(type, listener) {
        listeners.set(type, [...(listeners.get(type) ?? []), listener]);
      },
      removeEventListener(type, listener) {
        listeners.set(type, (listeners.get(type) ?? []).filter((current) => current !== listener));
      },
      cancel() {
        this.cancelled = true;
        this.oncancel?.();
        for (const listener of listeners.get("cancel") ?? []) listener();
      },
      finish() {
        this.onfinish?.();
        for (const listener of listeners.get("finish") ?? []) listener();
      },
    };
    animations.push(animation);
    return animation;
  };
  return {
    animations,
    /** Termina tudo o que esta voando, como o navegador faria em 520 ms. */
    settle() {
      for (const animation of animations) if (!animation.cancelled) animation.finish();
    },
    setReduced(value) {
      media.matches = value;
      media.dispatchEvent(new Event("change"));
    },
    setVisualOffset: (element, offset) => visualOffsets.set(element, offset),
    restore() {
      HTMLElement.prototype.animate = originalAnimate;
      HTMLElement.prototype.getBoundingClientRect = originalRect;
      window.matchMedia = originalMedia;
    },
  };
}

const translate = (key, values) => (values ? `${key} ${JSON.stringify(values)}` : key);
const stubs = {
  "react-i18next": { useTranslation: () => ({ t: translate }) },
  "../../ui/formatters": {
    formatCurrency: (cents) => `R$ ${(cents / 100).toFixed(2)}`,
    formatDate: () => "12/09/2026",
    formatTime: () => "16:00",
    formatElapsed: (minutes) =>
      `${Math.floor(minutes / 60)}h${String(minutes % 60).padStart(2, "0")}`,
    getActiveFormatting: () => ({
      locale: "pt-BR",
      currency: "BRL",
      timeZone: "America/Sao_Paulo",
    }),
  },
};

const AGORA = Date.parse("2026-09-12T19:18:30.000Z");

const pedido = (id, status, extra = {}) => ({
  id,
  code: id,
  origin: "INTERNAL",
  channel: "COUNTER",
  status,
  createdAt: new Date(AGORA - 5 * 60_000).toISOString(),
  items: [{ id: `${id}-i`, quantity: 1, status: "PENDING", unitPriceCents: 1000 }],
  totalCents: 1000,
  delivery: null,
  channelLink: null,
  ...extra,
});

function props(groups, extra = {}) {
  return {
    groups,
    selectedOrderId: null,
    now: AGORA,
    loading: false,
    doneExpanded: false,
    layoutKey: "sem-recorte",
    settled: true,
    onToggleDone: () => {},
    onSelect: () => {},
    ...extra,
  };
}

const grupo = (key, orders, total = orders.length) => ({ key, orders, total });

function base() {
  return [
    grupo("prontos", [pedido("r1", "READY"), pedido("r2", "READY")]),
    grupo("producao", [pedido("p1", "IN_PREPARATION"), pedido("p2", "IN_PREPARATION")]),
    grupo("concluidos", [pedido("c1", "DELIVERED")]),
  ];
}

function flips(env) {
  return env.animations.filter((animation) =>
    animation.frames.some((frame) => "transformOrigin" in frame),
  );
}

async function setup() {
  const env = flipEnvironment();
  const { OrdersList } = loadComponent("components/orders/OrdersList.tsx", stubs);
  const view = await mount(OrdersList, props(base()));
  return { env, OrdersList, view };
}

test("concluir a última linha produz saída inerte e mantém Concluídos recolhido, sem atrasar os dados", async () => {
  const env = flipEnvironment();const selected = [];
  const { OrdersList } = loadComponent("components/orders/OrdersList.tsx", stubs);
  const before = props([grupo("prontos", [pedido("only", "READY")])], { onSelect: id => selected.push(id) });
  const after = props([grupo("concluidos", [pedido("only", "DELIVERED")])], { onSelect: id => selected.push(id) });
  const view = await mount(OrdersList, before);
  try {
    await view.render(after);
    assert.equal(view.element.querySelector("[data-flip-id]"), null);
    assert.ok(view.element.querySelector(".orders-group-toggle"));
    const copy = view.element.querySelector(".operation-exit-copy");assert.ok(copy);
    copy.click();for (const button of copy.querySelectorAll("button")) button.click();assert.deepEqual(selected, []);
    const animation = env.animations.find(a => a.element === copy);assert.equal(animation.options.duration, 360);
    await view.render(after);assert.equal(copy.isConnected, true);assert.equal(env.animations.length, 1);
    animation.finish();assert.equal(copy.isConnected, false);
  } finally { await view.unmount();env.restore(); }
});

test("última linha sai mesmo quando a lista inteira vira estado vazio; reduced motion não retém cópia", async () => {
  for (const reduced of [false, true]) {
    const env = flipEnvironment();env.setReduced(reduced);
    const { OrdersList } = loadComponent("components/orders/OrdersList.tsx", stubs);
    const view = await mount(OrdersList, props([grupo("prontos", [pedido("only", "READY")])]));
    try {
      await view.render(props([]));
      assert.ok(view.element.querySelector(".orders-list-state"));assert.equal(view.element.querySelector(".orders-list"), null);
      assert.equal(Boolean(view.element.querySelector(".operation-exit-copy")), !reduced);
      assert.equal(env.animations.length, reduced ? 0 : 1);
    } finally { await view.unmount();env.restore(); }
  }
});

test("saída, fechamento da lacuna e chegada simultâneos dividem oito vagas, com prioridade para quem saiu", async () => {
  const env = flipEnvironment();const { OrdersList } = loadComponent("components/orders/OrdersList.tsx", stubs);
  const orders = Array.from({ length: 9 }, (_, index) => pedido(`r${index}`, "READY"));
  const view = await mount(OrdersList, props([grupo("prontos", orders)]));
  try {
    await view.render(props([grupo("prontos", [...orders.slice(1), pedido("arrived", "READY")])]));
    assert.equal(env.animations.filter(a => a.element.classList.contains("operation-exit-copy")).length, 1);
    assert.equal(flips(env).length, 7);assert.equal(env.animations.length, 8);
    assert.ok(view.element.querySelector('[data-flip-id="arrived"]'), "a chegada sem vaga ainda aparece imediatamente");
  } finally { await view.unmount();env.restore(); }
});

test("oito linhas que apenas trocam de grupo conservam as oito vagas de FLIP", async () => {
  const env = flipEnvironment();const { OrdersList } = loadComponent("components/orders/OrdersList.tsx", stubs);
  const orders = Array.from({ length: 8 }, (_, index) => pedido(`p${index}`, "IN_PREPARATION"));
  const ready = pedido("ready", "READY");
  const view = await mount(OrdersList, props([grupo("prontos", [ready]), grupo("producao", orders)]));
  try {
    await view.render(props([grupo("prontos", [...orders.map(order => ({ ...order, status: "READY" })), ready])]));
    assert.equal(view.element.querySelector(".operation-exit-copy"), null);
    assert.equal(flips(env).length, 8, "candidatos retidos não são saídas e não podem consumir as vagas reservadas");
  } finally { await view.unmount();env.restore(); }
});

test("paginar a fila nao e saida: a linha que vai para a pagina 2 nao deixa copia", async () => {
  const { env, OrdersList, view } = await setup();
  try {
    const pagina1 = new Set(["r1", "r2", "p1"]);
    const pagina2 = new Set(["p2", "c1"]);
    await view.render(props(base(), { visibleIds: pagina1, layoutKey: "sem-recorte|agora|0" }));
    assert.deepEqual(
      [...view.element.querySelectorAll("[data-flip-id]")].map((row) => row.dataset.flipId),
      ["r1", "r2", "p1"],
    );
    // A releitura empurra "p1" para a pagina seguinte, no MESMO recorte.
    await view.render(props(base(), { visibleIds: new Set(["r1", "r2"]), layoutKey: "sem-recorte|agora|0" }));
    assert.ok(!view.element.querySelector(".operation-exit-copy"), "linha paginada virou saida");
    // Trocar de pagina e trocar de recorte: nada anima.
    await view.render(props(base(), { visibleIds: pagina2, layoutKey: "sem-recorte|agora|1" }));
    assert.ok(!view.element.querySelector(".operation-exit-copy"), "trocar de pagina virou saida");
    assert.equal(env.animations.length, 0, "paginar animou");
    assert.deepEqual(
      [...view.element.querySelectorAll("[data-flip-id]")].map((row) => row.dataset.flipId),
      ["p2"],
      "Concluidos continua recolhido: a porta nao abre por paginacao",
    );
    void OrdersList;
  } finally {
    await view.unmount();
    env.restore();
  }
});

test("montar e refetch sem mudanca nao animam nada", async () => {
  const { env, view } = await setup();
  try {
    assert.equal(env.animations.length, 0, "a lista animou ao montar");
    // Refetch: objetos NOVOS, mesmo conteudo.
    await view.render(props(base()));
    await view.render(props(base(), { now: AGORA + 30_000 }));
    assert.equal(env.animations.length, 0, "refetch sem mudanca virou movimento");
  } finally {
    await view.unmount();
    env.restore();
  }
});

test("trocar de grupo anima a PROPRIA linha, do lugar antigo ao novo, em 520 ms", async () => {
  const { env, view } = await setup();
  try {
    const antes = [...view.element.querySelectorAll("[data-flip-id]")].map((row) =>
      row.getAttribute("data-flip-id"),
    );
    assert.deepEqual(antes, ["r1", "r2", "p1", "p2"]);

    // O servidor: p2 ficou pronto e sobe para "Pronto para sair".
    const depois = [
      grupo("prontos", [pedido("r1", "READY"), pedido("r2", "READY"), pedido("p2", "READY")]),
      grupo("producao", [pedido("p1", "IN_PREPARATION")]),
      grupo("concluidos", [pedido("c1", "DELIVERED")]),
    ];
    await view.render(props(depois));

    const rows = [...view.element.querySelectorAll("[data-flip-id]")];
    assert.deepEqual(
      rows.map((row) => row.getAttribute("data-flip-id")),
      ["r1", "r2", "p2", "p1"],
    );
    const moved = flips(env);
    assert.ok(moved.length >= 1, "a linha que trocou de grupo nao se mexeu");
    const p2 = moved.find((animation) => animation.element.getAttribute("data-flip-id") === "p2");
    assert.ok(p2, "quem anima tem de ser a linha do pedido que mudou");
    assert.equal(moved[0], p2, "o pedido do evento ganha a primeira vaga do teto");
    assert.equal(p2.element.closest(".orders-group").getAttribute("data-group"), "prontos");
    assert.equal(p2.options.duration, 520);
    assert.equal(p2.options.easing, "cubic-bezier(0.22, 1.1, 0.36, 1)");
    // Saiu do lugar ANTIGO (uma linha abaixo) e volta a `none`.
    assert.equal(p2.frames[0].transform, `translate(0px, ${ROW_HEIGHT}px)`);
    assert.equal(p2.frames.at(-1).transform, "none");
    for (const animation of moved) {
      for (const frame of animation.frames) {
        assert.deepEqual(
          Object.keys(frame).filter((key) => !["transform", "transformOrigin"].includes(key)),
          [],
          "o FLIP animou algo alem de transform",
        );
      }
    }
    // O vizinho que desceu desliza no mesmo passo.
    assert.ok(
      moved.some((animation) => animation.element.getAttribute("data-flip-id") === "p1"),
      "o vizinho que abriu espaco pulou",
    );
  } finally {
    await view.unmount();
    env.restore();
  }
});

test("trocar o recorte (filtro, chip, pagina) ou abrir Concluidos nao anima", async () => {
  const { env, view } = await setup();
  try {
    const recortado = [grupo("producao", [pedido("p2", "IN_PREPARATION"), pedido("p1", "IN_PREPARATION")])];
    await view.render(props(recortado, { layoutKey: "origem=INTERNAL" }));
    assert.equal(env.animations.length, 0, "filtro virou movimento");

    // Placeholder: a lista ainda mostra o recorte velho enquanto o novo chega.
    await view.render(props(base(), { layoutKey: "pagina=2", settled: false }));
    await view.render(props(recortado, { layoutKey: "pagina=2", settled: true }));
    assert.equal(env.animations.length, 0, "a resposta do recorte novo virou movimento");

    await view.render(props(recortado, { layoutKey: "pagina=2", doneExpanded: true }));
    await view.render(props(base(), { layoutKey: "pagina=2", doneExpanded: true, settled: false }));
    await view.render(props(base(), { layoutKey: "sem-recorte", doneExpanded: true }));
    await view.render(props(base(), { layoutKey: "sem-recorte", doneExpanded: false }));
    assert.equal(env.animations.length, 0, "abrir/fechar Concluidos virou movimento");
  } finally {
    await view.unmount();
    env.restore();
  }
});

test("pedido novo no mesmo recorte chega NA LINHA e acende data-operational-change", async () => {
  const { env, view } = await setup();
  try {
    const comNovo = base();
    comNovo[1] = grupo("producao", [
      pedido("n1", "IN_PREPARATION"),
      pedido("p1", "IN_PREPARATION"),
      pedido("p2", "IN_PREPARATION"),
    ]);
    await view.render(props(comNovo));
    const row = view.element.querySelector('[data-flip-id="n1"]');
    const arrival = env.animations.find((animation) => animation.element === row);
    assert.ok(arrival, "o pedido novo chegou sem movimento");
    assert.deepEqual(Object.keys(arrival.frames[0]).sort(), ["opacity", "transform"]);
    assert.ok(
      row.hasAttribute("data-operational-change"),
      "a linha nao carrega o atributo que a regra orders-row-arrive le",
    );
    // Os de baixo abriram espaco deslizando.
    assert.ok(flips(env).some((animation) => animation.element.getAttribute("data-flip-id") === "p2"));
  } finally {
    await view.unmount();
    env.restore();
  }
});

test("movimento reduzido: a troca acontece e nada anima", async () => {
  const { env, view } = await setup();
  try {
    env.setReduced(true);
    const depois = [
      grupo("prontos", [pedido("p2", "READY"), pedido("r1", "READY"), pedido("r2", "READY")]),
      grupo("producao", [pedido("p1", "IN_PREPARATION"), pedido("n1", "IN_PREPARATION")]),
      grupo("concluidos", [pedido("c1", "DELIVERED")]),
    ];
    await view.render(props(depois));
    assert.deepEqual(
      [...view.element.querySelectorAll("[data-flip-id]")].map((row) => row.getAttribute("data-flip-id")),
      ["p2", "r1", "r2", "p1", "n1"],
    );
    assert.equal(env.animations.length, 0);
    assert.equal(view.element.querySelectorAll("[data-operational-change]").length, 0);
  } finally {
    await view.unmount();
    env.restore();
  }
});

test("desmontar cancela movimentos e chegadas, sem deixar efeitos na linha retirada", async () => {
  const { env, view } = await setup();
  try {
    const next = base();
    next[1] = grupo("producao", [pedido("n1", "IN_PREPARATION"), ...next[1].orders]);
    await view.render(props(next));
    const row = view.element.querySelector('[data-flip-id="n1"]');
    assert.ok(flips(env).length > 0 && row.hasAttribute("data-operational-change"));
    await view.unmount();
    assert.ok(env.animations.every((animation) => animation.cancelled));
    assert.equal(row.hasAttribute("data-operational-change"), false);
  } finally {
    env.restore();
  }
});

test("recorte pendente interrompe o movimento anterior imediatamente e nao o repete", async () => {
  const { env, view } = await setup();
  try {
    const next = base();
    next[1] = grupo("producao", [pedido("n1", "IN_PREPARATION"), ...next[1].orders]);
    await view.render(props(next));
    const count = env.animations.length;
    assert.ok(count > 0);
    await view.render(props(next, { layoutKey: "pagina=2", settled: false }));
    assert.ok(env.animations.every((animation) => animation.cancelled));
    await view.render(props(base(), { layoutKey: "pagina=2" }));
    assert.equal(env.animations.length, count);
  } finally {
    await view.unmount();
    env.restore();
  }
});

test("trocar o no raiz e uma montagem, mesmo com chave de layout igual", async () => {
  const env = flipEnvironment();
  const { useFlip } = loadComponent("ui/use-flip.ts");
  function Surface({ rootKey, ids }) {
    const rootRef = React.useRef(null);
    useFlip(rootRef, {
      attribute: "data-flip-id",
      eventKey: ids.join(","),
      layoutKey: "same",
      timing: { duration: 520, easing: "ease-out" },
    });
    return React.createElement("div", { ref: rootRef, key: rootKey },
      ...ids.map((id) => React.createElement("div", { key: id, "data-flip-id": id }, id)));
  }
  const view = await mount(Surface, { rootKey: "first", ids: ["a", "b"] });
  try {
    await view.render({ rootKey: "first", ids: ["b", "a"] });
    assert.equal(env.animations.length, 2);
    await view.render({ rootKey: "replacement", ids: ["a", "b"] });
    assert.equal(env.animations.length, 2, "o no novo herdou a geometria do no desmontado");
    assert.ok(env.animations.every((animation) => animation.cancelled));
  } finally {
    await view.unmount();
    env.restore();
  }
});

test("refetch durante chegada preserva a posicao final, sem medir a linha no meio do voo", async () => {
  const { env, view } = await setup();
  try {
    const next = base();
    next[1] = grupo("producao", [...next[1].orders, pedido("n1", "IN_PREPARATION")]);
    await view.render(props(next));
    assert.equal(flips(env).length, 0, "a chegada ao fim nao desloca os vizinhos");
    const row = view.element.querySelector('[data-flip-id="n1"]');
    env.setVisualOffset(row, 4);
    await view.render(props(next, { now: AGORA + 30_000 }));
    const moved = [
      grupo("prontos", [...next[0].orders, pedido("n1", "READY")]),
      grupo("producao", base()[1].orders),
    ];
    await view.render(props(moved));
    const animation = flips(env).find((item) => item.element.getAttribute("data-flip-id") === "n1");
    assert.ok(animation);
    assert.equal(animation.frames[0].transform, `translate(0px, ${2 * ROW_HEIGHT}px)`);
  } finally {
    await view.unmount();
    env.restore();
  }
});

test("no maximo 8 linhas animam por evento", async () => {
  const env = flipEnvironment();
  const { OrdersList } = loadComponent("components/orders/OrdersList.tsx", stubs);
  const muitos = Array.from({ length: 12 }, (_, index) => pedido(`q${index}`, "IN_PREPARATION"));
  const view = await mount(OrdersList, props([grupo("producao", muitos)]));
  try {
    const chegada = Array.from({ length: 10 }, (_, index) => pedido(`z${index}`, "IN_PREPARATION"));
    await view.render(props([grupo("producao", [...chegada, ...muitos])]));
    assert.ok(flips(env).length <= 8, `FLIP em ${flips(env).length} linhas`);
    const arrivals = env.animations.filter((animation) => "opacity" in animation.frames[0]);
    assert.ok(arrivals.length <= 8, `chegada em ${arrivals.length} linhas`);
    assert.ok(flips(env).length > 0 && arrivals.length > 0);
  } finally {
    await view.unmount();
    env.restore();
  }
});

test("assinatura: status e grupo mudam a chave; objeto novo com o mesmo conteudo nao", () => {
  const { changedRowIds, ordersRowEventKey, ordersRowRevisions } = loadComponent(
    "components/orders/use-orders-row-flip.ts",
    stubs,
  );
  const a = [{ key: "producao", rows: [pedido("p1", "IN_PREPARATION")] }];
  const b = [{ key: "producao", rows: [pedido("p1", "IN_PREPARATION")] }];
  const c = [{ key: "prontos", rows: [pedido("p1", "READY")] }];
  assert.equal(ordersRowEventKey(a), ordersRowEventKey(b));
  assert.notEqual(ordersRowEventKey(a), ordersRowEventKey(c));
  assert.deepEqual(changedRowIds(ordersRowRevisions(a), ordersRowRevisions(c)), ["p1"]);
  assert.deepEqual(changedRowIds(ordersRowRevisions(a), ordersRowRevisions(b)), []);
  // Grupo recolhido nao monta linha: nao entra na assinatura.
  assert.equal(ordersRowEventKey([{ key: "concluidos", rows: [] }]), "concluidos=");
  assert.ok(React);
});

/* ========================================================================== */
/* CARGA — quando a lista ASSENTOU                                            */
/* ========================================================================== */

/** Uma consulta do react-query no formato que `ordersRowSourceOf` le. */
const fonte = (extra = {}) => ({
  isEnabled: true,
  data: [],
  isError: false,
  isFetching: false,
  isPlaceholderData: false,
  isFetchedAfterMount: true,
  ...extra,
});

test("assentou: toda fonte dos grupos respondeu para a chave atual", () => {
  const { ordersListSettled, ordersRowSourceAnswered, ordersRowSourcesKey } =
    loadComponent("components/orders/use-orders-row-flip.ts", stubs);
  const pronta = { list: fonte(), ready: fonte(), disputes: fonte() };
  assert.equal(ordersListSettled(pronta), true);

  // A lista sem dado nao tem o que medir.
  assert.equal(ordersListSettled({ ...pronta, list: fonte({ data: undefined, isFetching: true, isFetchedAfterMount: false }) }), false);

  // PENDENTE: a corrida da carga. Sem dado e sem erro nunca e "respondeu".
  const pendente = fonte({ data: undefined, isFetching: true, isFetchedAfterMount: false });
  assert.equal(ordersRowSourceAnswered(pendente), false);
  assert.equal(ordersListSettled({ ...pronta, ready: pendente }), false, "PRONTO pendente assentou a lista");
  assert.equal(ordersListSettled({ ...pronta, disputes: pendente }), false, "disputa pendente assentou a lista");

  // Placeholder: o dado na tela e o da chave anterior (com ou sem busca em voo).
  assert.equal(ordersListSettled({ ...pronta, ready: fonte({ isPlaceholderData: true, isFetching: true, isFetchedAfterMount: false }) }), false);
  assert.equal(ordersListSettled({ ...pronta, list: fonte({ isPlaceholderData: true, isFetching: true, isFetchedAfterMount: false }) }), false);

  // Cache anterior a montagem sendo relido: atraso, nao evento.
  assert.equal(ordersListSettled({ ...pronta, list: fonte({ isFetching: true, isFetchedAfterMount: false }) }), false);
  // O refetch de rotina, depois da primeira resposta, NAO desassenta.
  assert.equal(ordersListSettled({ ...pronta, list: fonte({ isFetching: true }), ready: fonte({ isFetching: true }) }), true);

  // Desligada nao se espera; erro e resposta.
  assert.equal(ordersListSettled({ ...pronta, ready: fonte({ isEnabled: false, data: undefined, isFetchedAfterMount: false }) }), true);
  assert.equal(ordersListSettled({ ...pronta, disputes: fonte({ data: undefined, isError: true }) }), true);

  // A primeira resposta de uma fonte auxiliar muda o recorte, nao o evento.
  assert.notEqual(
    ordersRowSourcesKey({ ready: fonte({ data: undefined }), disputes: fonte() }),
    ordersRowSourcesKey({ ready: fonte(), disputes: fonte() }),
  );
  assert.equal(
    ordersRowSourcesKey({ ready: fonte({ data: [1] }), disputes: fonte() }),
    ordersRowSourcesKey({ ready: fonte({ data: [2], isPlaceholderData: true }), disputes: fonte() }),
    "placeholder com dado virou recorte novo",
  );
});

/**
 * A Central em miniatura: as MESMAS tres consultas (pagina, PRONTO, disputas),
 * o MESMO agrupador puro, a MESMA regra de assentar e a lista de verdade. As
 * respostas sao promessas que o teste solta na ordem que quiser.
 */
function centralEmMiniatura() {
  const { OrdersList } = loadComponent("components/orders/OrdersList.tsx", stubs);
  const { buildOrdersGroups } = loadComponent("components/orders/orders-summary-scope.ts", stubs);
  const { ordersListSettled, ordersRowSourceOf, ordersRowSourcesKey } = loadComponent(
    "components/orders/use-orders-row-flip.ts",
    stubs,
  );
  const calls = { list: [], ready: [], disputes: [] };
  const queryFn = (name) => () => {
    const answer = deferred();
    calls[name].push(answer);
    return answer.promise;
  };
  const settledTrail = [];

  function Central() {
    const listQuery = useQuery({
      queryKey: ["orders", "center"],
      queryFn: queryFn("list"),
      placeholderData: (previous) => previous,
    });
    const readyQuery = useQuery({
      queryKey: ["orders", "ready"],
      queryFn: queryFn("ready"),
      placeholderData: (previous) => previous,
    });
    const disputesQuery = useQuery({
      queryKey: ["channel-orders", "disputes"],
      queryFn: queryFn("disputes"),
    });
    const sources = {
      list: ordersRowSourceOf(listQuery),
      ready: ordersRowSourceOf(readyQuery),
      disputes: ordersRowSourceOf(disputesQuery),
    };
    const disputeDeadlineByOrderId = new Map(
      (disputesQuery.data ?? []).map((dispute) => [dispute.orderId, dispute.expiresAt]),
    );
    const groups = buildOrdersGroups({
      orders: listQuery.data ?? [],
      readyOrders: readyQuery.data ?? [],
      chip: null,
      now: AGORA,
      disputeDeadlineByOrderId,
      summary: undefined,
      coversList: false,
    });
    const settled = ordersListSettled(sources);
    settledTrail.push(settled);
    return React.createElement(
      OrdersList,
      props(groups, {
        layoutKey: `sem-recorte|${ordersRowSourcesKey(sources)}`,
        settled,
      }),
    );
  }

  async function answer(name, value) {
    const pending = calls[name].filter((call) => !call.done);
    assert.ok(pending.length > 0, `a consulta ${name} nao estava em voo`);
    const call = pending.at(-1);
    call.done = true;
    await act(async () => {
      call.resolve(value);
    });
    await flush();
    await flush();
  }

  async function fail(name) {
    const pending = calls[name].filter((call) => !call.done);
    assert.ok(pending.length > 0, `a consulta ${name} nao estava em voo`);
    const call = pending.at(-1);
    call.done = true;
    await act(async () => {
      call.reject(new Error("servidor fora"));
    });
    await flush();
    await flush();
  }

  return { Central, answer, fail, calls, settledTrail };
}

const clienteDeTeste = () =>
  new QueryClient({
    defaultOptions: {
      // O mesmo staleTime do app (providers.tsx): cache de 30 s nao e relido.
      queries: { retry: false, gcTime: Infinity, staleTime: 30_000 },
    },
  });

/** A pagina so com pedidos em producao: o PRONTO chega pela consulta propria. */
const paginaCheia = (status = "IN_PREPARATION", alterado = null) =>
  Array.from({ length: 6 }, (_, index) =>
    pedido(`pad-${index}`, alterado === `pad-${index}` ? status : "IN_PREPARATION"),
  );
const prontos = () => [pedido("r1", "READY"), pedido("r2", "READY"), pedido("r3", "READY")];
const idsNaTela = (view) =>
  [...view.element.querySelectorAll("[data-flip-id]")].map((row) => row.getAttribute("data-flip-id"));

test("carga: a lista chega antes do PRONTO e das disputas, e nada anima", async () => {
  const env = flipEnvironment();
  const client = clienteDeTeste();
  const central = centralEmMiniatura();
  const view = await mount(central.Central, {}, (child) =>
    React.createElement(QueryClientProvider, { client }, child),
  );
  try {
    await waitFor(() => central.calls.list.length === 1 && central.calls.ready.length === 1);

    // A pagina responde primeiro; PRONTO e disputas ainda em voo.
    await central.answer("list", paginaCheia());
    await waitFor(() => idsNaTela(view).length === 6, "a pagina nao chegou na tela");
    const assentouSemPronto = central.settledTrail.at(-1);

    // O PRONTO responde DEPOIS (a corrida de 150 ms da bancada).
    await central.answer("ready", prontos());
    await waitFor(() => idsNaTela(view).includes("r1"), "o PRONTO nao chegou na tela");
    const assentouSemDisputa = central.settledTrail.at(-1);

    // A disputa responde por ultimo e LEVA um pedido da pagina para "Decidir agora".
    await central.answer("disputes", [{ orderId: "pad-2", expiresAt: new Date(AGORA + 8 * 60_000).toISOString() }]);
    await waitFor(
      () => view.element.querySelector('[data-flip-id="pad-2"]')?.closest(".orders-group")?.getAttribute("data-group") === "decidir",
      "a disputa nao levou pad-2 para Decidir agora",
    );
    await flush();

    // O que o operador VE: nada deslizou, nada "chegou".
    assert.deepEqual(
      env.animations.map((animation) => animation.element.getAttribute("data-flip-id")),
      [],
      "a carga virou movimento: linhas deslizaram ou 'chegaram' sem evento de operacao",
    );
    assert.equal(view.element.querySelectorAll("[data-operational-change]").length, 0);
    // E por que: a lista so assentou quando as tres fontes responderam.
    assert.equal(assentouSemPronto, false, "a lista assentou com o PRONTO pendente");
    assert.equal(assentouSemDisputa, false, "a lista assentou com a disputa pendente");
    assert.equal(central.settledTrail.at(-1), true, "a lista nunca assentou");

    // CONTROLE POSITIVO: depois de assentar, um status que muda no servidor anima.
    await act(async () => {
      void client.refetchQueries({ queryKey: ["orders", "center"] });
    });
    await flush();
    assert.equal(central.settledTrail.at(-1), true, "o refetch de rotina desassentou a lista");
    await central.answer("list", paginaCheia("READY", "pad-4"));
    await waitFor(
      () => view.element.querySelector('[data-flip-id="pad-4"]')?.closest(".orders-group")?.getAttribute("data-group") === "prontos",
      "pad-4 nao subiu para Pronto para sair",
    );
    assert.ok(
      flips(env).some((animation) => animation.element.getAttribute("data-flip-id") === "pad-4"),
      "o evento real depois da carga nao animou: o teste acima provaria nada",
    );
  } finally {
    await view.unmount();
    client.clear();
    env.restore();
  }
});

test("carga: cache velho relido na montagem nao anima a diferenca", async () => {
  const env = flipEnvironment();
  const client = clienteDeTeste();
  const velho = Date.now() - 5 * 60_000;
  client.setQueryData(["orders", "center"], paginaCheia(), { updatedAt: velho });
  client.setQueryData(["orders", "ready"], prontos(), { updatedAt: velho });
  client.setQueryData(["channel-orders", "disputes"], [], { updatedAt: velho });
  const central = centralEmMiniatura();
  const view = await mount(central.Central, {}, (child) =>
    React.createElement(QueryClientProvider, { client }, child),
  );
  try {
    // O cache pinta na hora, e as tres consultas relem porque ele esta velho.
    assert.equal(idsNaTela(view).length, 9);
    await waitFor(() => central.calls.list.length === 1 && central.calls.ready.length === 1 && central.calls.disputes.length === 1);
    const assentouNoCache = central.settledTrail.at(-1);

    // Nesses 5 minutos pad-1 ficou pronto e r3 saiu do recorte.
    await central.answer("ready", [pedido("r1", "READY"), pedido("r2", "READY")]);
    await central.answer("disputes", []);
    await central.answer("list", paginaCheia("READY", "pad-1"));
    await waitFor(
      () => view.element.querySelector('[data-flip-id="pad-1"]')?.closest(".orders-group")?.getAttribute("data-group") === "prontos",
      "a resposta fresca nao chegou na tela",
    );
    await flush();
    assert.ok(!idsNaTela(view).includes("r3"));
    assert.equal(env.animations.length, 0, "a atualizacao do cache velho virou movimento");
    assert.equal(assentouNoCache, false, "a lista assentou sobre cache de 5 minutos");
    assert.equal(central.settledTrail.at(-1), true, "a lista nunca assentou");
  } finally {
    await view.unmount();
    client.clear();
    env.restore();
  }
});

test("carga: o PRONTO que volta depois de um erro nao 'chega' na tela", async () => {
  const env = flipEnvironment();
  const client = clienteDeTeste();
  const central = centralEmMiniatura();
  const view = await mount(central.Central, {}, (child) =>
    React.createElement(QueryClientProvider, { client }, child),
  );
  try {
    await waitFor(() => central.calls.ready.length === 1);
    await central.answer("list", paginaCheia());
    await central.answer("disputes", []);
    await central.fail("ready");
    // Erro e resposta: a lista assenta com o que tem.
    await waitFor(() => central.settledTrail.at(-1) === true, "o erro do PRONTO travou a lista");
    assert.equal(idsNaTela(view).length, 6);

    await act(async () => {
      void client.refetchQueries({ queryKey: ["orders", "ready"] });
    });
    await flush();
    await central.answer("ready", prontos());
    await waitFor(() => idsNaTela(view).includes("r1"), "o PRONTO nao voltou");
    assert.equal(env.animations.length, 0, "a volta da fonte virou 'pedido novo'");
  } finally {
    await view.unmount();
    client.clear();
    env.restore();
  }
});
