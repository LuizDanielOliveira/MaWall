import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { initPtBrI18n, registerTsxHooks } from "./testing/mount-tsx.mjs";

/**
 * A BUSCA VIRA ICONE NA FAIXA UNICA (PR 3.4, decisao A1 do dono, 13/11/2026).
 *
 * Entre 1280 e 1679 px o cabecalho de Pedidos cabe numa faixa so porque a
 * busca vira um botao que abre o campo (a folha decide QUANDO o botao
 * aparece; este teste prende o QUE ele faz):
 *
 *  - o botao tem nome (o mesmo texto do campo) e diz se o campo esta aberto;
 *  - abrir leva o foco ao campo;
 *  - Esc no campo fecha e devolve o foco ao botao;
 *  - com texto, o campo NUNCA se esconde: a busca ativa fica a vista, e o
 *    botao continua dizendo "aberto";
 *  - o botao com o campo aberto e vazio fecha; com texto, so leva ao campo.
 */
registerTsxHooks();
const React = await import("react");
const { OrdersToolbar } = await import("../components/orders/OrdersToolbar.tsx");
await initPtBrI18n();

const FILTROS = {
  origin: "ALL",
  status: "ALL",
  tableId: "ALL",
  period: "today",
  sort: "recent",
  lateOnly: false,
  search: "",
};

async function mount(t, search = "", extra = {}) {
  const dom = new JSDOM('<div id="root"></div><button id="fora">Pedido</button>', {
    url: "https://mawall.test/app/orders",
    pretendToBeVisual: true,
  });
  const globals = {
    window: dom.window,
    document: dom.window.document,
    navigator: dom.window.navigator,
    HTMLElement: dom.window.HTMLElement,
    Node: dom.window.Node,
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  const previous = new Map(
    Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]),
  );
  for (const [key, value] of Object.entries(globals))
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(dom.window.document.getElementById("root"));
  // A Central guarda o filtro: o toolbar e controlado, como na tela.
  function Central() {
    const [filters, setFilters] = React.useState({ ...FILTROS, search });
    return React.createElement(OrdersToolbar, {
      filters,
      tables: [],
      refreshing: false,
      onChange: (next) => setFilters((current) => ({ ...current, ...next })),
      onRefresh() {},
      ...extra,
    });
  }
  await React.act(async () => root.render(React.createElement(Central)));
  t.after(async () => {
    await React.act(async () => root.unmount());
    dom.window.close();
    for (const [key, value] of previous) {
      if (value) Object.defineProperty(globalThis, key, value);
      else delete globalThis[key];
    }
  });
  const d = dom.window.document;
  return {
    window: dom.window,
    document: d,
    fora: () => d.getElementById("fora"),
    focus: async (el) => {
      await React.act(async () => el.focus());
    },
    toolbar: () => d.querySelector(".orders-toolbar"),
    toggle: () => d.querySelector(".orders-search-toggle"),
    input: () => d.querySelector(".orders-search input"),
    click: async (el) => {
      await React.act(async () => el.click());
    },
    pointer: async (el, tipo) => {
      await React.act(async () => el.dispatchEvent(new dom.window.MouseEvent(tipo, { bubbles: true })));
    },
    blur: async (el) => {
      await React.act(async () => el.blur());
    },
    esc: async (el) => {
      await React.act(async () =>
        el.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true })),
      );
    },
    type: async (el, value) => {
      // O React le o valor pelo setter nativo; o evento `input` dispara o onChange.
      const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value").set;
      await React.act(async () => {
        setter.call(el, value);
        el.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
      });
    },
  };
}

test("o botao da busca tem nome, aponta o campo e comeca fechado", async (t) => {
  const h = await mount(t);
  const toggle = h.toggle();
  assert.ok(toggle, "a busca nao tem botao");
  assert.equal(toggle.getAttribute("type"), "button");
  assert.equal(toggle.getAttribute("aria-label"), "Buscar mesa, produto ou código");
  assert.equal(toggle.getAttribute("title"), "Buscar mesa, produto ou código");
  assert.equal(toggle.getAttribute("aria-expanded"), "false");
  assert.equal(toggle.getAttribute("aria-controls"), h.input().id);
  assert.ok(h.input().id.length > 0);
  assert.equal(h.toolbar().getAttribute("data-search"), null);
  // O campo continua um campo de verdade, com o rotulo de sempre.
  assert.equal(h.input().getAttribute("aria-label"), "Buscar mesa, produto ou código");
});

test("abrir leva o foco ao campo; Esc fecha e devolve o foco ao botao", async (t) => {
  const h = await mount(t);
  await h.click(h.toggle());
  assert.equal(h.toggle().getAttribute("aria-expanded"), "true");
  assert.equal(h.toolbar().getAttribute("data-search"), "open");
  assert.ok(h.document.activeElement === h.input(), "o foco nao foi ao campo");
  await h.esc(h.input());
  assert.equal(h.toggle().getAttribute("aria-expanded"), "false");
  assert.equal(h.toolbar().getAttribute("data-search"), null);
  assert.ok(h.document.activeElement === h.toggle(), "o foco nao voltou ao botao");
});

test("com texto o campo fica aberto: Esc so devolve o foco, a busca ativa nao se esconde", async (t) => {
  const h = await mount(t);
  await h.click(h.toggle());
  await h.type(h.input(), "Pizza");
  await h.esc(h.input());
  assert.equal(h.toolbar().getAttribute("data-search"), "open");
  assert.equal(h.toggle().getAttribute("aria-expanded"), "true");
  assert.ok(h.document.activeElement === h.toggle());
  // O botao com texto nao fecha: leva de volta ao campo.
  await h.click(h.toggle());
  assert.equal(h.toolbar().getAttribute("data-search"), "open");
  assert.ok(h.document.activeElement === h.input());
  // Sem texto, o mesmo botao fecha.
  await h.type(h.input(), "");
  assert.equal(h.toolbar().getAttribute("data-search"), "open", "apagar o texto nao fecha sozinho");
  await h.click(h.toggle());
  assert.equal(h.toolbar().getAttribute("data-search"), null);
  assert.equal(h.toggle().getAttribute("aria-expanded"), "false");
});

test("a busca que ja chega com texto (voltar a tela) nasce aberta", async (t) => {
  const h = await mount(t, "Ana");
  assert.equal(h.toolbar().getAttribute("data-search"), "open");
  assert.equal(h.toggle().getAttribute("aria-expanded"), "true");
  assert.equal(h.input().value, "Ana");
});

test("chegou com texto: focar o campo e apagar nao fecha a busca sob o cursor", async (t) => {
  const h = await mount(t, "Ana");
  await h.focus(h.input());
  await h.type(h.input(), "");
  assert.equal(h.toolbar().getAttribute("data-search"), "open");
  assert.ok(h.document.activeElement === h.input());
});

test("aberta e vazia, fecha quando o foco sai para outro lugar; com texto, fica", async (t) => {
  const h = await mount(t);
  await h.click(h.toggle());
  assert.equal(h.toolbar().getAttribute("data-search"), "open");
  // O foco indo para o proprio botao nao fecha (quem decide e o clique dele).
  await h.focus(h.toggle());
  assert.equal(h.toolbar().getAttribute("data-search"), "open");
  await h.click(h.toggle());
  assert.equal(h.toolbar().getAttribute("data-search"), null);
  // Abre de novo e o operador clica num pedido da fila.
  await h.click(h.toggle());
  await h.focus(h.fora());
  assert.equal(h.toolbar().getAttribute("data-search"), null, "a busca vazia ficou aberta");
  assert.equal(h.toggle().getAttribute("aria-expanded"), "false");
  // Com texto, sair do campo nao esconde a busca ativa.
  await h.click(h.toggle());
  await h.type(h.input(), "Pizza");
  await h.focus(h.fora());
  assert.equal(h.toolbar().getAttribute("data-search"), "open");
});

test("fora da faixa (botao escondido pela folha): focar nao abre e Esc nao tira o foco do campo", async (t) => {
  const h = await mount(t);
  // A folha esconde o botao fora de 1366-1679 px; o jsdom nao le a folha.
  const original = h.window.getComputedStyle.bind(h.window);
  h.window.getComputedStyle = (el, ...rest) => {
    const estilo = original(el, ...rest);
    if (el !== h.toggle()) return estilo;
    return new Proxy(estilo, { get: (alvo, chave) => (chave === "display" ? "none" : Reflect.get(alvo, chave)) });
  };
  await h.focus(h.input());
  assert.equal(h.toolbar().getAttribute("data-search"), null, "focar fora da faixa abriu a busca");
  await h.esc(h.input());
  assert.ok(h.document.activeElement === h.input(), "o Esc levou o foco a um botao escondido");
});

test("limpar a busca pelo chip fecha o campo (o blur com texto ja tirou o 'aberto')", async (t) => {
  const h = await mount(t);
  await h.click(h.toggle());
  await h.type(h.input(), "Pizza");
  const chip = h.document.querySelector('[aria-label="Remover filtro: Pizza"]');
  assert.ok(chip, "a busca com texto nao virou chip");
  // O foco vai para o chip (blur do campo ainda com texto) e o clique limpa.
  await h.focus(chip);
  assert.equal(h.toolbar().getAttribute("data-search"), "open", "com texto a busca ativa some");
  await h.click(chip);
  assert.equal(h.input().value, "");
  assert.equal(h.toolbar().getAttribute("data-search"), null, "o campo ficou aberto, vazio e sem foco");
  assert.equal(h.toggle().getAttribute("aria-expanded"), "false");
});

test("Safari: o blur sem relatedTarget antes do clique nao reabre a busca; Chromium fecha uma vez", async (t) => {
  const h = await mount(t);
  // Safari: o botao nao recebe foco. pointerdown -> blur (relatedTarget nulo) -> pointerup -> click.
  await h.click(h.toggle());
  assert.ok(h.document.activeElement === h.input());
  await h.pointer(h.toggle(), "pointerdown");
  await h.blur(h.input());
  assert.equal(h.toolbar().getAttribute("data-search"), "open", "o blur fechou antes do clique decidir");
  await h.pointer(h.toggle(), "pointerup");
  await h.click(h.toggle());
  assert.equal(h.toolbar().getAttribute("data-search"), null, "a busca piscou e ficou aberta");
  assert.equal(h.toggle().getAttribute("aria-expanded"), "false");
  // Depois do clique, um blur comum volta a fechar (a marca do aperto nao fica presa).
  await h.click(h.toggle());
  await h.focus(h.fora());
  assert.equal(h.toolbar().getAttribute("data-search"), null);

  // Chromium: o botao recebe o foco no aperto (relatedTarget = botao).
  await h.click(h.toggle());
  assert.equal(h.toolbar().getAttribute("data-search"), "open");
  await h.pointer(h.toggle(), "pointerdown");
  await h.focus(h.toggle());
  await h.pointer(h.toggle(), "pointerup");
  await h.click(h.toggle());
  assert.equal(h.toolbar().getAttribute("data-search"), null);
  assert.ok(h.document.activeElement !== h.input(), "fechar devolveu o foco ao campo");
});

test("a ordem do DOM e a do Tab na faixa unica: abas, busca, origem, icones, acoes", async (t) => {
  const h = await mount(t, "", {
    tabs: { label: "Quais pedidos", active: "agora", items: [{ key: "agora", label: "Agora", count: 3 }], onSelect() {} },
    tools: React.createElement("button", { type: "button" }, "..."),
    actions: React.createElement("button", { type: "button", className: "orders-new-delivery" }, "Novo pedido"),
  });
  const ordem = [...h.toolbar().children].map((filho) => filho.className.split(" ")[0]);
  assert.deepEqual(ordem, [
    "orders-tabs",
    "orders-search-toggle",
    "orders-search",
    "orders-origin-seg",
    "orders-filters",
    "orders-refresh-button",
    "orders-toolbar-tools",
    "orders-toolbar-actions",
  ]);
});
