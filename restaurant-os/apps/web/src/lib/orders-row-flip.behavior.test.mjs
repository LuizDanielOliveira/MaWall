import assert from "node:assert/strict";
import test from "node:test";
import {
  React,
  loadComponent,
  mount,
} from "./test-support/component-harness.mjs";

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
 *  - no maximo 8 por evento.
 */

const ROW_HEIGHT = 70;

function flipEnvironment() {
  const animations = [];
  const originalAnimate = HTMLElement.prototype.animate;
  const originalRect = HTMLElement.prototype.getBoundingClientRect;
  const originalMedia = window.matchMedia;
  const media = new window.EventTarget();
  media.matches = false;
  window.matchMedia = () => media;
  HTMLElement.prototype.getBoundingClientRect = function rect() {
    const rows = [...document.querySelectorAll("[data-flip-id]")];
    const index = rows.indexOf(this.closest?.("[data-flip-id]") ?? this);
    const top = index >= 0 ? 40 + index * ROW_HEIGHT : 0;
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
    },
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
