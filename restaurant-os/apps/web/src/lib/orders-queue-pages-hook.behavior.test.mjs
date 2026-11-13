import assert from "node:assert/strict";
import test from "node:test";
import { React, act, click, flush, loadComponent, mount } from "./test-support/component-harness.mjs";

/*
 * O GANCHO QUE PAGINA A FILA, montado de verdade (React + jsdom).
 *
 * jsdom nao tem layout: aqui a coluna mede 300 px, o rotulo 30, a linha 64 e o
 * paginador 50 (getters no prototipo, so nas classes da fila), e o
 * ResizeObserver entrega essa altura. Com isso a coluna cabe 3 linhas por
 * pagina. O que este arquivo prova, pelo comportamento:
 *  - as setas encadeiam com as paginas do servidor, nos dois sentidos, e a
 *    seta "anterior" entra na ULTIMA pagina da pagina anterior do servidor;
 *  - outro recorte (aba, filtro) volta a primeira pagina, e voltar ao recorte
 *    antigo nao ressuscita a pagina que ele tinha;
 *  - a correcao por excesso volta a zero quando as linhas medem diferente;
 *  - a seta que fica desabilitada passa o foco a outra, e a linha focada que
 *    muda de pagina leva a coluna junto.
 */

const geometry = { column: 300, row: 64, head: 30, pager: 50, overflowOnce: 0 };
const proto = globalThis.HTMLElement.prototype;
/** O getter nativo (de HTMLElement ou de Element), para quem nao e da fila. */
function native(key) {
  for (let at = proto; at; at = Object.getPrototypeOf(at)) {
    const descriptor = Object.getOwnPropertyDescriptor(at, key);
    if (descriptor) return { own: at === proto, descriptor };
  }
  return { own: false, descriptor: { get: () => 0 } };
}
const saved = {
  clientHeight: native("clientHeight"),
  offsetHeight: native("offsetHeight"),
  scrollHeight: native("scrollHeight"),
};
Object.defineProperty(proto, "clientHeight", {
  configurable: true,
  get() {
    if (this.classList.contains("orders-queue")) return geometry.column;
    return saved.clientHeight.descriptor.get.call(this);
  },
});
Object.defineProperty(proto, "offsetHeight", {
  configurable: true,
  get() {
    if (this.classList.contains("order-row")) return geometry.row;
    if (this.classList.contains("orders-group-head")) return geometry.head;
    if (this.classList.contains("orders-pagination")) return geometry.pager;
    return saved.offsetHeight.descriptor.get.call(this);
  },
});
Object.defineProperty(proto, "scrollHeight", {
  configurable: true,
  get() {
    if (this.classList.contains("orders-list") && geometry.overflowOnce > 0) {
      const extra = geometry.overflowOnce;
      geometry.overflowOnce = 0;
      return extra;
    }
    return saved.scrollHeight.descriptor.get.call(this);
  },
});
globalThis.ResizeObserver = class {
  constructor(callback) {
    this.callback = callback;
  }
  observe(element) {
    queueMicrotask(() => this.callback([{ target: element }]));
  }
  disconnect() {}
};
test.after(() => {
  for (const [key, { own, descriptor }] of Object.entries(saved)) {
    if (own) Object.defineProperty(proto, key, descriptor);
    else delete proto[key];
  }
  delete globalThis.ResizeObserver;
});

const { useOrdersQueuePages } = loadComponent("components/orders/use-orders-queue-pages.ts");
const h = React.createElement;

const rows = (prefix, count) =>
  Array.from({ length: count }, (_, index) => ({ id: `${prefix}${index + 1}`, status: "IN_PREPARATION" }));

/** A fila de mentira: o corpo, as linhas visiveis e o paginador do gancho. */
function Queue({ groups, scopeKey, serverPage, totalPages, setServerPage, probe }) {
  const queue = useOrdersQueuePages({ groups, scopeKey, serverPage, totalPages, setServerPage });
  probe.current = queue;
  const visible = queue.visibleIds;
  return h(
    "div",
    { className: "orders-queue", ref: queue.bodyRef },
    h(
      "div",
      { className: "orders-list" },
      groups.map((group) =>
        h(
          "section",
          { key: group.key },
          h("header", { className: "orders-group-head" }, group.key),
          h(
            "div",
            { className: "orders-group-rows" },
            group.orders
              .filter((order) => !visible || visible.has(order.id))
              .map((order) => h("button", { key: order.id, className: "order-row", "data-flip-id": order.id }, order.id)),
          ),
        ),
      ),
    ),
    queue.showPager &&
      h(
        "div",
        { className: "orders-pagination" },
        h("span", { className: "label" }, `${queue.page + 1}/${queue.pages}`),
        h("button", { className: "prev", disabled: !queue.canPrev, onClick: queue.prev }, "<"),
        h("button", { className: "next", disabled: !queue.canNext, onClick: queue.next }, ">"),
      ),
  );
}

/** O dono da pagina do servidor, como a Central: cada pagina traz o seu lote. */
function Owner({ lots, scopeKey, probe, server }) {
  const [serverPage, setServerPage] = React.useState(1);
  server.page = serverPage;
  return h(Queue, {
    groups: lots(serverPage),
    scopeKey,
    serverPage,
    totalPages: 2,
    setServerPage,
    probe,
  });
}

async function setup(lots, scopeKey = "agora") {
  const probe = { current: null };
  const server = { page: 1 };
  const view = await mount(Owner, { lots, scopeKey, probe, server });
  for (let index = 0; index < 6; index += 1) await flush();
  const label = () => view.element.querySelector(".label")?.textContent;
  const button = (name) => view.element.querySelector(`.${name}`);
  const settle = async () => {
    for (let index = 0; index < 6; index += 1) await flush();
  };
  return { view, probe, server, label, button, settle, render: (props) => view.render({ lots, probe, server, scopeKey, ...props }) };
}

const sevenThenFour = (page) => [{ key: "producao", orders: page === 1 ? rows("a", 7) : rows("b", 4) }];

test("as setas encadeiam com o servidor e a anterior entra na ULTIMA pagina", async () => {
  const q = await setup(sevenThenFour);
  try {
    assert.equal(q.label(), "1/3", "7 linhas de 64 px em 250 px uteis: 3 por pagina");
    await click(q.button("next"));
    await click(q.button("next"));
    assert.equal(q.label(), "3/3");
    await click(q.button("next"));
    await q.settle();
    assert.equal(q.server.page, 2, "depois da ultima pagina vem a proxima do servidor");
    assert.equal(q.label(), "1/2");
    await click(q.button("prev"));
    await q.settle();
    assert.equal(q.server.page, 1);
    assert.equal(q.label(), "3/3", "a seta anterior entrou na primeira pagina, e nao na ultima");
  } finally {
    await q.view.unmount();
  }
});

test("outro recorte volta a primeira pagina, e o recorte antigo nao ressuscita a dele", async () => {
  const q = await setup(sevenThenFour);
  try {
    // O caminho do achado: voltar pela seta e trocar de aba reabria na ultima.
    await click(q.button("next"));
    await click(q.button("next"));
    await click(q.button("next"));
    await q.settle();
    await click(q.button("prev"));
    await q.settle();
    assert.equal(q.label(), "3/3");
    await q.render({ scopeKey: "concluidos" });
    await q.settle();
    assert.equal(q.label(), "1/3", "trocar de aba reabriu na ultima pagina");
    await click(q.button("next"));
    await q.render({ scopeKey: "agora" });
    await q.settle();
    assert.equal(q.label(), "1/3", "voltar a aba ressuscitou a pagina antiga");
  } finally {
    await q.view.unmount();
  }
});

test("a correcao por excesso volta a zero quando as linhas medem diferente", async () => {
  geometry.overflowOnce = 70;
  const q = await setup(() => [{ key: "producao", orders: rows("a", 9) }]);
  try {
    // 70 px de excesso medidos: a coluna perdeu uma linha por pagina.
    assert.equal(q.label(), "1/5", "a correcao por excesso nao rodou");
    geometry.row = 63;
    await q.render({ lots: () => [{ key: "producao", orders: rows("a", 9) }] });
    await q.settle();
    assert.equal(q.label(), "1/3", "a correcao velha continuou valendo para medidas novas");
  } finally {
    geometry.row = 64;
    geometry.overflowOnce = 0;
    await q.view.unmount();
  }
});

test("o foco nao se perde: seta desabilitada e linha que muda de pagina", async () => {
  const lots = (page) => [{ key: "producao", orders: page === 1 ? rows("a", 4) : rows("b", 2) }];
  const q = await setup(lots);
  try {
    assert.equal(q.label(), "1/2");
    q.button("next").focus();
    await click(q.button("next"));
    await click(q.button("next"));
    await q.settle();
    assert.equal(q.server.page, 2);
    assert.equal(q.button("next").disabled, true);
    assert.equal(document.activeElement === q.button("prev"), true, "a seta desabilitada levou o foco embora");

    // Volta ao comeco e foca a terceira linha (a ultima da pagina 1).
    await click(q.button("prev"));
    await q.settle();
    await click(q.button("prev"));
    await q.settle();
    assert.equal(q.label(), "1/2");
    const row = q.view.element.querySelector('[data-flip-id="a3"]');
    await act(async () => row.focus());
    // Dois pedidos novos entram na frente: a3 cai na pagina 2.
    const grown = (page) => [{ key: "producao", orders: page === 1 ? [...rows("n", 2), ...rows("a", 4)] : rows("b", 2) }];
    await q.render({ lots: grown });
    await q.settle();
    assert.equal(q.label(), "2/2", "a coluna nao acompanhou a linha focada");
    const focused = document.activeElement?.getAttribute?.("data-flip-id");
    assert.equal(focused, "a3", "a linha focada perdeu o foco");
  } finally {
    await q.view.unmount();
  }
});

test("revealRow leva a coluna ate a pagina da linha; linha fora das paginas nao mexe em nada", async () => {
  const q = await setup(sevenThenFour);
  try {
    assert.equal(q.label(), "1/3");
    let achou;
    await act(async () => {
      achou = q.probe.current.revealRow("a7");
    });
    await q.settle();
    assert.equal(achou, true);
    assert.equal(q.label(), "3/3", "a coluna nao foi ate a linha");
    assert.ok(q.view.element.querySelector('[data-flip-id="a7"]'), "a linha nao esta na pagina aberta");
    // Ja na pagina dela: fica.
    await act(async () => {
      achou = q.probe.current.revealRow("a7");
    });
    await q.settle();
    assert.equal(q.label(), "3/3");
    // Fora das paginas desta coluna (outra aba, filtro, pagina do servidor).
    await act(async () => {
      achou = q.probe.current.revealRow("b1");
    });
    await q.settle();
    assert.equal(achou, false);
    assert.equal(q.label(), "3/3", "a linha de fora mexeu na coluna");
    assert.equal(q.server.page, 1, "a linha de fora mexeu na pagina do servidor");
  } finally {
    await q.view.unmount();
  }
});
