import assert from "node:assert/strict";
import test from "node:test";
import { React, act, click, flush, loadComponent, mount } from "./test-support/component-harness.mjs";

/*
 * A FAIXA DE DISPUTAS NAO MEXE NAS PAGINAS (Onda 3, A6; D4 e D5 do
 * coordenador), montada de verdade: o gancho que pagina a fila
 * (`useOrdersQueuePages`) e a conta das disputas fora de vista
 * (`disputesOutOfSight`), com a faixa IRMA do corpo da fila, como na Central.
 *
 * jsdom nao tem layout: a coluna mede 280 px, e o corpo da fila mede 280
 * menos a faixa (44 px) quando ela esta na tela. Com 280, a faixa decide
 * quantas linhas cabem: reservada, 2 por pagina; sem a reserva e com ela
 * escondida, 3; contada duas vezes (com ela na tela), 1. A conta que
 * esquece a faixa, de qualquer jeito, muda as paginas. O rotulo do grupo mede 30, a
 * linha 64 e o paginador 50. O ResizeObserver de mentira so dispara quando o
 * teste manda (`relayout`), como o navegador faria depois de cada pintura.
 *
 * O que este arquivo prova:
 *  - com a faixa aparecendo e sumindo, as paginas sao as mesmas (a altura dela
 *    fica reservada sempre que ha disputa aberta) e a faixa nao pisca;
 *  - a disputa que sai de vista porque entraram pedidos acima faz a faixa
 *    aparecer -- nenhuma trava a segura escondida;
 *  - a faixa conta e abre so as disputas fora de vista.
 */

const geometry = { panel: 280, rail: 44, row: 64, head: 30, pager: 50 };
const proto = globalThis.HTMLElement.prototype;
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
};
const railOnScreen = () => Boolean(document.querySelector(".orders-priority-rail"));
Object.defineProperty(proto, "clientHeight", {
  configurable: true,
  get() {
    if (this.classList.contains("orders-queue")) {
      return geometry.panel - (railOnScreen() ? geometry.rail : 0);
    }
    return saved.clientHeight.descriptor.get.call(this);
  },
});
Object.defineProperty(proto, "offsetHeight", {
  configurable: true,
  get() {
    if (this.classList.contains("order-row")) return geometry.row;
    if (this.classList.contains("orders-group-head")) return geometry.head;
    if (this.classList.contains("orders-pagination")) return geometry.pager;
    if (this.classList.contains("orders-priority-rail")) return geometry.rail;
    return saved.offsetHeight.descriptor.get.call(this);
  },
});
const observers = new Set();
globalThis.ResizeObserver = class {
  constructor(callback) {
    this.callback = callback;
  }
  observe(element) {
    this.element = element;
    observers.add(this);
  }
  disconnect() {
    observers.delete(this);
  }
};
test.after(() => {
  for (const [key, { own, descriptor }] of Object.entries(saved)) {
    if (own) Object.defineProperty(proto, key, descriptor);
    else delete proto[key];
  }
  delete globalThis.ResizeObserver;
});

const { useOrdersQueuePages } = loadComponent("components/orders/use-orders-queue-pages.ts");
const { disputesOutOfSight, disputeToOpen } = loadComponent("components/orders/orders-queue.ts");
const h = React.createElement;

const linhas = (...ids) => ids.map((id) => ({ id, status: "IN_PREPARATION" }));

/** A coluna como a Central a monta: a faixa irma do corpo, que pagina. */
function Coluna({ groups, disputes, probe }) {
  const railRef = React.useRef(null);
  const queue = useOrdersQueuePages({
    groups,
    scopeKey: "agora",
    serverPage: 1,
    totalPages: 1,
    setServerPage: () => {},
    rail: { ref: railRef, reserve: disputes.length > 0 },
  });
  const unseen = disputesOutOfSight({
    disputes,
    groups: groups.map((group) => ({ key: group.key, rows: group.orders })),
    doneExpanded: false,
    visibleIds: queue.visibleIds,
  });
  probe.current = { queue, unseen };
  const visible = queue.visibleIds;
  return h(
    "div",
    { className: "orders-list-panel" },
    unseen.length > 0 &&
      h(
        "div",
        { className: "orders-priority-rail", ref: railRef },
        h(
          "button",
          {
            className: "orders-dispute-badge",
            // Como a Central: abre a do prazo mais curto e leva a coluna ate ela.
            onClick: () => {
              probe.opened = disputeToOpen(unseen);
              if (probe.opened) probe.revealed = queue.revealRow(probe.opened);
            },
          },
          String(unseen.length),
        ),
      ),
    h(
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
            group.orders
              .filter((order) => !visible || visible.has(order.id))
              .map((order) => h("button", { key: order.id, className: "order-row", "data-flip-id": order.id }, order.id)),
          ),
        ),
      ),
      queue.showPager &&
        h(
          "div",
          { className: "orders-pagination" },
          h("span", { className: "label" }, `${queue.page + 1}/${queue.pages}`),
          h("button", { className: "next", disabled: !queue.canNext, onClick: queue.next }, ">"),
        ),
    ),
  );
}

/** O navegador depois de uma pintura: o observador mede o corpo de novo. */
async function relayout() {
  await act(async () => {
    for (const observer of observers) observer.callback([{ target: observer.element }]);
  });
  await flush();
}

async function montar(groups, disputes) {
  const probe = { current: null, opened: null };
  const view = await mount(Coluna, { groups, disputes, probe });
  await relayout();
  await relayout();
  return {
    view,
    probe,
    render: async (props) => {
      await view.render({ groups, disputes, probe, ...props });
      await relayout();
    },
    pagina: () => [...(probe.current.queue.visibleIds ?? [])].join(","),
    rotulo: () => view.element.querySelector(".label")?.textContent,
  };
}

test("D4: com a faixa aparecendo e sumindo, as paginas nao mudam e a faixa nao pisca", async () => {
  // 2 linhas por pagina com a faixa reservada: [a1,a2] [d,a3] [a4].
  const grupos = [{ key: "decidir", orders: linhas("a1", "a2", "d", "a3", "a4") }];
  const disputa = [{ orderId: "d", expiresAt: "2026-11-12T22:30:00.000Z" }];
  const c = await montar(grupos, disputa);
  try {
    assert.equal(c.rotulo(), "1/3", "o caso: 3 paginas");
    // Pagina 1: a disputa esta na 2, fora de vista -- a faixa aparece.
    assert.ok(railOnScreen(), "disputa na pagina 2 e sem faixa");
    const comFaixa = { pagina: c.pagina(), rotulo: c.rotulo() };
    assert.equal(comFaixa.pagina, "a1,a2", "com a faixa na tela a pagina 1 encolheu");
    // Pagina 2: a linha da disputa esta a vista -- a faixa sai.
    await click(c.view.element.querySelector(".next"));
    await relayout();
    assert.equal(c.pagina(), "d,a3");
    const presenca = [];
    for (let vez = 0; vez < 6; vez += 1) {
      await relayout();
      presenca.push(railOnScreen());
      assert.equal(c.pagina(), "d,a3", `a pagina mudou com a faixa (rodada ${vez})`);
    }
    assert.deepEqual(presenca, [false, false, false, false, false, false], "a faixa piscou");
    // A mesma coluna sem a disputa fora de vista e com ela: as mesmas paginas.
    await c.render({ disputes: [{ orderId: "a4", expiresAt: null }] });
    assert.ok(railOnScreen(), "disputa na pagina 3 e sem faixa");
    assert.equal(c.pagina(), "d,a3", "mostrar a faixa mudou as paginas");
    assert.equal(c.rotulo(), "2/3");
    await c.view.render({ groups: grupos, disputes: disputa, probe: c.probe });
    for (let vez = 0; vez < 3; vez += 1) await relayout();
    assert.ok(!railOnScreen());
    assert.equal(c.pagina(), "d,a3", "esconder a faixa mudou as paginas");
    assert.equal(comFaixa.rotulo, "1/3");
  } finally {
    await c.view.unmount();
  }
});

test("D4: a disputa que sai de vista porque entraram pedidos acima faz a faixa aparecer", async () => {
  const disputa = [{ orderId: "d", expiresAt: "2026-11-12T22:30:00.000Z" }];
  const c = await montar([{ key: "decidir", orders: linhas("d", "a1", "a2", "a3") }], disputa);
  try {
    assert.ok(c.pagina().split(",").includes("d"), "o caso: a disputa abre a pagina 1");
    assert.ok(!railOnScreen(), "faixa com a disputa a vista");
    // Entram dois pedidos acima: a disputa vai para a pagina 2.
    await c.render({ groups: [{ key: "decidir", orders: linhas("n1", "n2", "d", "a1", "a2", "a3") }] });
    await relayout();
    assert.ok(!c.pagina().split(",").includes("d"), "o caso: a disputa saiu da pagina aberta");
    assert.ok(railOnScreen(), "a disputa saiu de vista e a faixa nao voltou");
  } finally {
    await c.view.unmount();
  }
});

test("D5: a faixa conta e abre so as disputas fora de vista", async () => {
  const disputas = [
    // A vista na pagina 1, e com o prazo mais curto de todas.
    { orderId: "a1", expiresAt: "2026-11-12T22:05:00.000Z" },
    // Fora de vista (pagina 2 e 3).
    { orderId: "a3", expiresAt: "2026-11-12T22:40:00.000Z" },
    { orderId: "a5", expiresAt: "2026-11-12T22:20:00.000Z" },
  ];
  const c = await montar([{ key: "decidir", orders: linhas("a1", "a2", "a3", "a4", "a5") }], disputas);
  try {
    assert.equal(c.pagina(), "a1,a2", "o caso: a1 a vista");
    const faixa = c.view.element.querySelector(".orders-dispute-badge");
    assert.ok(faixa, "sem faixa com disputa fora de vista");
    assert.equal(faixa.textContent, "2", "a faixa contou a disputa que ja esta na tela");
    await click(faixa);
    assert.equal(c.probe.opened, "a5", "o clique abriu a disputa que ja esta na tela");
  } finally {
    await c.view.unmount();
  }
});

test("o clique na faixa leva a coluna ate a pagina da disputa; a faixa sai e as paginas nao mudam", async () => {
  // 2 linhas por pagina com a faixa reservada: [a1,a2] [d,a3] [a4].
  const grupos = [{ key: "decidir", orders: linhas("a1", "a2", "d", "a3", "a4") }];
  const c = await montar(grupos, [{ orderId: "d", expiresAt: "2026-11-12T22:30:00.000Z" }]);
  try {
    assert.equal(c.rotulo(), "1/3");
    assert.equal(c.pagina(), "a1,a2");
    assert.ok(railOnScreen(), "o caso: a disputa na pagina 2 e a faixa na tela");
    await click(c.view.element.querySelector(".orders-dispute-badge"));
    await relayout();
    assert.equal(c.probe.opened, "d");
    assert.equal(c.probe.revealed, true);
    assert.equal(c.rotulo(), "2/3", "a coluna ficou na pagina 1");
    assert.ok(c.view.element.querySelector('[data-flip-id="d"]'), "a linha da disputa nao esta na pagina aberta");
    // A linha ficou a vista: a faixa sai, e as paginas sao as mesmas.
    for (let vez = 0; vez < 4; vez += 1) {
      await relayout();
      assert.ok(!railOnScreen(), `a faixa voltou (rodada ${vez})`);
      assert.equal(c.pagina(), "d,a3", `as paginas mudaram (rodada ${vez})`);
      assert.equal(c.rotulo(), "2/3");
    }
  } finally {
    await c.view.unmount();
  }
});

test("o clique na faixa com a disputa FORA da lista so abre: a coluna fica onde esta", async () => {
  const c = await montar(
    [{ key: "decidir", orders: linhas("a1", "a2", "a3", "a4", "a5") }],
    [{ orderId: "outra-aba", expiresAt: "2026-11-12T22:30:00.000Z" }],
  );
  try {
    assert.equal(c.pagina(), "a1,a2");
    // Na pagina 2, para que qualquer andar da coluna apareca.
    await click(c.view.element.querySelector(".next"));
    await relayout();
    assert.equal(c.rotulo(), "2/3");
    await click(c.view.element.querySelector(".orders-dispute-badge"));
    await relayout();
    assert.equal(c.probe.opened, "outra-aba");
    assert.equal(c.probe.revealed, false);
    assert.equal(c.rotulo(), "2/3", "a coluna andou por uma disputa que nao esta nela");
    assert.equal(c.pagina(), "a3,a4");
    assert.ok(railOnScreen(), "a faixa sumiu com a disputa ainda fora de vista");
  } finally {
    await c.view.unmount();
  }
});
