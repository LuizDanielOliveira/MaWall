import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { act, click, input, waitFor } from "./test-support/component-harness.mjs";
import { $, $$, clearHeld, DESENHO_NOVO, key, settle, setupNovoPedido, tile, unmountAll } from "./test-support/novo-pedido-fixture.mjs";
import { occupied, openMesa, salao, tableTile } from "./test-support/salao-fake.mjs";

/*
 * A GRADE E O CARTAO DA MESA NA TELA (revisao da Mesa, 09/11/2026).
 *
 * - Esc no filtro de mesas com texto so limpa o filtro (como a busca do
 *   cardapio); com o filtro vazio, segue para as camadas do modal.
 * - O filtro e a pagina da grade sobrevivem a ida aos itens e voltam a zero ao
 *   trocar de canal.
 * - 1o uso: com as mesas chegando DEPOIS da troca de canal, o foco pedido fica
 *   pendente e a grade o cumpre ao chegar, sem roubar o foco de quem andou
 *   pelos canais com as setas ou foi para outro lugar.
 * - O rascunho alheio conta UNIDADES ("2× Chopp" sao 2 itens) no aviso, no
 *   Falta e no "+ N itens"; a lista dele e medida como a da conta e sai com
 *   o nome inteiro.
 * - A conta pedida que a filial deixa lancar e ambar no cartao.
 * - Falha ao ler a conta: anunciada, com "Tentar de novo"; o "Ir para os
 *   itens" travado aponta para o motivo no cartao.
 *
 * O jsdom nao mede: a caixa da grade tem 300 x 300 e a lista do rascunho
 * alheio, quando a prova pede, uma altura de duas linhas.
 */

const width = Object.getOwnPropertyDescriptor(window.HTMLElement.prototype, "clientWidth");
const height = Object.getOwnPropertyDescriptor(window.HTMLElement.prototype, "clientHeight");
const scrollHeight = Object.getOwnPropertyDescriptor(window.Element.prototype, "scrollHeight");
/** Altura da lista do rascunho alheio (`null` = o jsdom de sempre, sem estouro). */
let foreignRoom = null;
const ROW = 33;
const foreignList = (element) => foreignRoom != null && element.matches?.(".np-foreign .np-tlines-fit");
Object.defineProperty(window.HTMLElement.prototype, "clientWidth", {
  configurable: true,
  get() {
    return this.classList?.contains("np-tablesbox") ? 300 : width.get.call(this);
  },
});
Object.defineProperty(window.HTMLElement.prototype, "clientHeight", {
  configurable: true,
  get() {
    if (foreignList(this)) return foreignRoom;
    return this.classList?.contains("np-tablesbox") ? 300 : height.get.call(this);
  },
});
Object.defineProperty(window.HTMLElement.prototype, "scrollHeight", {
  configurable: true,
  get() {
    // Cada linha visivel (sem `data-off`) ocupa 33 px.
    if (foreignList(this)) return [...this.children].filter((row) => !row.hasAttribute("data-off")).length * ROW;
    return scrollHeight.get.call(this);
  },
});
const clientRects = window.HTMLElement.prototype.getClientRects;
window.HTMLElement.prototype.getClientRects = function getClientRects() {
  return this.hasAttribute?.("data-rv") ? [{ width: 1, height: 1 }] : clientRects.call(this);
};

test.beforeEach(() => {
  clearHeld();
  document.body.innerHTML = "";
  foreignRoom = null;
});

test.afterEach(async () => {
  await unmountAll();
});

const code = (n) => String(n).padStart(2, "0");
const codes = () => $$(".np-tables .np-table").map((element) => element.querySelector("b").textContent);
const expected = (from, to) => Array.from({ length: to - from + 1 }, (_, index) => code(from + index));
const pagerButton = (label) => $$(".np-mesa-grid .np-pager button").find((element) => element.getAttribute("aria-label") === label);

/** 40 mesas livres, menos a 12, ocupada com um rascunho de garcom de "2× Chopp". */
function salao40() {
  const tables = [];
  for (let n = 1; n <= 40; n += 1) {
    tables.push({ id: `t${n}`, code: code(n), sortOrder: n, status: n === 12 ? "OCCUPIED" : "AVAILABLE", currentSessionId: n === 12 ? "s-12" : null });
  }
  return salao({
    tables,
    sessions: [
      {
        id: "s-12",
        tableId: "t12",
        partySize: 2,
        openedAt: new Date(Date.now() - 10 * 60_000).toISOString(),
        bill: { id: "bill-12", status: "OPEN" },
        orders: [
          {
            id: "o-old-12",
            status: "SENT",
            tableSessionId: "s-12",
            items: [{ id: "i-old-12", productId: "smash", quantity: 1, status: "SENT", unitPriceCents: 3890, totalCents: 3890, product: { name: "Smash Duplo" } }],
          },
          {
            id: "o-draft-12",
            status: "DRAFT",
            tableSessionId: "s-12",
            items: [{ id: "i-w-12", productId: "chopp", quantity: 2, status: "DRAFT", unitPriceCents: 1200, totalCents: 2400, product: { name: "Chopp" } }],
          },
        ],
      },
    ],
  });
}

/* ------------------------------- o filtro -------------------------------- */

test("Esc no filtro com texto so limpa o filtro (pagina 1, modal aberto); com o filtro vazio, o Esc segue e fecha", async () => {
  const { np, view } = await openMesa(salao40());
  await waitFor(() => codes().length === 20, "a grade nao paginou em 20");
  await click(pagerButton("novoPedido.mesa.next"));
  await waitFor(() => codes()[0] === "21", "a pagina 2 nao abriu");
  await input($("#np-tfilter"), "3");
  await waitFor(() => codes().length === 13, "o filtro nao filtrou");
  await key($("#np-tfilter"), { key: "Escape" });
  await waitFor(() => $("#np-tfilter")?.value === "", "o Esc nao limpou o filtro");
  assert.deepEqual(codes(), expected(1, 20), "o Esc no filtro nao voltou para a pagina 1");
  assert.equal(np.outcomes.length, 0, "o Esc no filtro com texto fechou o pedido");
  assert.ok($(".np-modal"), "o modal fechou com o Esc no filtro");
  await key($("#np-tfilter"), { key: "Escape" });
  if (DESENHO_NOVO) {
    // Comanda viva: com o filtro vazio o Esc segue para as camadas do modal,
    // e a primeira e a folha "Qual mesa?" (volta aos itens); o seguinte fecha.
    await waitFor(() => !$("#np-tfilter") && tile("Batata Trufada"), "o Esc com o filtro vazio nao fechou a folha");
    assert.equal(np.outcomes.length, 0, "o Esc da folha fechou o pedido");
    await key(document.activeElement ?? document.body, { key: "Escape" });
  }
  await waitFor(() => np.outcomes.length === 1, "o Esc com o filtro vazio nao seguiu para as camadas do modal");
  await view.unmount();
});

test("filtro e pagina da grade sobrevivem a ida aos itens e voltam a zero ao trocar de canal", async () => {
  const { view } = await openMesa(salao40());
  await waitFor(() => codes().length === 20);
  await input($("#np-tfilter"), "3");
  await waitFor(() => codes().length === 13, "o filtro nao filtrou");
  await click(tableTile("31"));
  await waitFor(() => tableTile("31")?.getAttribute("aria-checked") === "true");
  await click($("#np-go-menu"));
  await waitFor(() => tile("Batata Trufada"), "nao foi aos itens");
  // Volta a mesa pelo resumo da sacola.
  await click($("#np-who-sum"));
  await waitFor(() => $("#np-tfilter"), "nao voltou a grade");
  assert.equal($("#np-tfilter").value, "3", "o filtro morreu na ida aos itens");
  assert.deepEqual(codes(), ["03", "13", "23", "30", "31", "32", "33", "34", "35", "36", "37", "38", "39"]);
  // Trocar de canal zera: Balcao (Alt+1) e de volta a Mesa (Alt+4).
  await key(document.body, { key: "¡", code: "Digit1", altKey: true });
  await waitFor(() => !$(".np-mesa"), "nao trocou para o balcao");
  await key(document.body, { key: "¢", code: "Digit4", altKey: true });
  await waitFor(() => $(".np-seg [aria-keyshortcuts='Alt+4']")?.getAttribute("aria-checked") === "true", "nao voltou para a mesa");
  if (!$(".np-mesa")) await click($("#np-who-sum"));
  await waitFor(() => $("#np-tfilter"), "a grade nao voltou");
  assert.equal($("#np-tfilter").value, "", "o filtro sobreviveu a troca de canal");
  await view.unmount();
});

/* ---------------------------- foco no 1o uso ----------------------------- */

/**
 * As mesas chegam DEPOIS da troca de canal (sem a Tela de Tudo aberta nao ha
 * cache de `GET /tables`): a troca pede o foco antes de a grade existir.
 */
async function openSlow() {
  const sal = salao40();
  let release = () => undefined;
  let gate = null;
  const slow = async (path, init) => {
    if (path === "GET /tables" && gate) await gate;
    return sal.server(path, init);
  };
  const np = setupNovoPedido({ table: true, tableServer: slow });
  const view = await np.open();
  gate = new Promise((done) => (release = done));
  const radio = (n) => $(`.np-seg [role="radio"][aria-keyshortcuts="Alt+${n}"]`);
  return { np, view, radio, release: () => release() };
}

test("1o uso: tocar 'Mesa' com as mesas chegando depois poe o foco na grade quando ela chega", async () => {
  const { view, radio, release } = await openSlow();
  // No navegador o toque foca o botao; o jsdom nao faz isso sozinho.
  await act(async () => radio(4).focus());
  await click(radio(4));
  await settle(60);
  assert.ok(!$(".np-table"), "as mesas chegaram antes da hora");
  release();
  await waitFor(() => $(".np-table"), "a grade nao chegou");
  await waitFor(() => document.activeElement?.matches?.(".np-table"), "o foco nao chegou a grade");
  assert.equal(document.activeElement.id, "np-table-first");
  await view.unmount();
});

test("1o uso: Alt+4 a partir da busca, com as mesas chegando depois, tambem chega a grade", async () => {
  const { view, release } = await openSlow();
  await act(async () => $("#np-search").focus());
  await key(document.activeElement, { key: "¢", code: "Digit4", altKey: true });
  await settle(60);
  release();
  await waitFor(() => $(".np-table"), "a grade nao chegou");
  await waitFor(() => document.activeElement?.matches?.(".np-table"), "o foco nao chegou a grade pelo Alt+4");
  await view.unmount();
});

test("1o uso: a seta no interruptor de canal deixa o foco no canal, mesmo com as mesas chegando depois", async () => {
  const { view, radio, release } = await openSlow();
  await click(radio(2));
  await act(async () => radio(2).focus());
  await key(radio(2), { key: "ArrowRight" });
  await settle(60);
  release();
  await waitFor(() => $(".np-table"), "a grade nao chegou");
  await settle(60);
  assert.equal(document.activeElement?.getAttribute("aria-keyshortcuts"), "Alt+4", "a grade roubou o foco de quem anda pelos canais");
  await view.unmount();
});

test("1o uso: se o operador foi para outro lugar enquanto as mesas chegavam, a grade nao rouba o foco", async () => {
  const { view, radio, release } = await openSlow();
  await act(async () => radio(4).focus());
  await click(radio(4));
  await settle(60);
  await act(async () => $("#np-who-sum").focus());
  release();
  await waitFor(() => $(".np-table"), "a grade nao chegou");
  await settle(60);
  assert.equal(document.activeElement?.id, "np-who-sum", "a grade roubou o foco");
  await view.unmount();
});

/* ------------------------- o rascunho de outra pessoa ----------------------- */

test("rascunho alheio: o aviso e o Falta contam unidades ('2× Chopp' sao 2), e o nome sai inteiro", async () => {
  const { view } = await openMesa(salao40());
  await click(tableTile("12"));
  await waitFor(() => $("#np-together"), "o rascunho alheio nao apareceu");
  await waitFor(() => /novoPedido\.mesa\.foreign 2/.test($(".np-foreign")?.textContent ?? ""), "o aviso contou linhas e nao itens");
  assert.ok($(".np-foreign .np-tlines-fit.np-tlines-full"), "a lista alheia nao e medida ou nao sai com o nome inteiro");
  // Com um item na sacola, o que falta e confirmar o rascunho alheio: 2 itens.
  await click($("#np-go-menu"));
  await waitFor(() => tile("Coca-Cola Lata"), "nao foi aos itens");
  await click(tile("Coca-Cola Lata"));
  await waitFor(() => /novoPedido\.missing\.foreignDraft 2/.test($(".np-modal")?.textContent ?? ""), "o Falta contou linhas e nao itens");
  assert.doesNotMatch($(".np-modal").textContent, /novoPedido\.missing\.foreignDraft 1/);
  await view.unmount();
});

test("rascunho alheio maior que o cartao: a lista e medida e o resto vira '+ N itens' (unidades) com o valor; o botao fica", async () => {
  const waiter = [
    { id: "i-a", productId: "chopp", quantity: 2, status: "DRAFT", unitPriceCents: 1200, totalCents: 2400, product: { name: "Chopp" } },
    { id: "i-b", productId: "coca", quantity: 1, status: "DRAFT", unitPriceCents: 800, totalCents: 800, product: { name: "Coca-Cola Lata" } },
    { id: "i-c", productId: "trufada", quantity: 3, status: "DRAFT", unitPriceCents: 2890, totalCents: 8670, product: { name: "Batata Trufada" } },
  ];
  // Cabem duas linhas: uma do rascunho e a do "+ N itens".
  foreignRoom = 70;
  const { view } = await openMesa(salao(occupied({ draftItems: waiter })));
  await click(tableTile("03"));
  await waitFor(() => $(".np-foreign .np-tmore"), "a lista alheia nao foi medida");
  const visible = $$(".np-foreign li[data-row]:not([data-off])").map((row) => row.textContent);
  assert.deepEqual(visible, ["novoPedido.mesa.lineQty 2 ChoppR$ 24,00"]);
  // Escondidas: 1× Coca e 3× Trufada = 4 itens, R$ 8,00 + R$ 86,70.
  assert.equal($(".np-foreign .np-tmore").textContent, "novoPedido.mesa.moreLines 4R$ 94,70");
  assert.ok($("#np-together"), "o 'Enviar junto' sumiu com a lista grande");
  assert.match($(".np-foreign #np-foreign-h").textContent, /novoPedido\.mesa\.foreign 6/);
  await view.unmount();
});

/* --------------------------------- o cartao -------------------------------- */

test("conta pedida que a filial deixa lancar: o cartao e ambar, nao azul", async () => {
  const sal = salao(occupied({ billStatus: "PAYMENT_REQUESTED", tableStatus: "WAITING_PAYMENT", allowAfter: true }));
  const { view } = await openMesa(sal, { allowAfterRequest: true, tableReopen: true });
  await click(tableTile("03"));
  await waitFor(() => /novoPedido\.mesa\.billAfter/.test($(".np-mesa-side")?.textContent ?? ""), "faltou o aviso de conta pedida");
  assert.equal($(".np-mesa-side .np-tdetail")?.getAttribute("data-tone"), "bill", "a conta pedida ficou azul no cartao");
  // A sacola concorda com o cartao: a cabeca da mesa fica ambar, sem o verde de pronto.
  const head = $("#np-who-sum");
  assert.ok(head, "faltou a cabeca da mesa na sacola");
  assert.equal(head.hasAttribute("data-warn"), true, "a cabeca da mesa nao ficou ambar com a conta pedida");
  assert.equal(head.hasAttribute("data-done"), false, "a cabeca da mesa ficou verde com a conta pedida");
  await view.unmount();
});

test("falha ao ler a conta: o aviso e anunciado e 'Tentar de novo' le de novo so a conta", async () => {
  const sal = salao(occupied({ pct: 10 }));
  let failBill = true;
  let orderReads = 0;
  const flaky = async (path, init) => {
    if (/^\/orders\/session\//.test(path)) orderReads += 1;
    if (failBill && /^\/(?:table-sessions\/[^/]+\/bill|bills\/session\/[^/]+)$/.test(path)) {
      failBill = false;
      throw Object.assign(new Error("fora do ar"), { status: 503 });
    }
    return sal.server(path, init);
  };
  const np = setupNovoPedido({ table: true, tableServer: flaky, serviceFeePercent: 10 });
  const view = await np.open();
  await click($('.np-seg [role="radio"][aria-keyshortcuts="Alt+4"]'));
  await waitFor(() => $(".np-table"), "a grade de mesas nao abriu");
  await click(tableTile("03"));
  await waitFor(() => $("#np-bill-retry"), "a falha da conta nao ofereceu tentar de novo");
  assert.match($("#np-bill-retry").closest('[role="alert"]')?.textContent ?? "", /novoPedido\.mesa\.billError/, "a falha nao foi anunciada");
  const before = orderReads;
  await click($("#np-bill-retry"));
  await waitFor(() => $("#np-bill-total"), "tentar de novo nao trouxe a conta");
  assert.ok(!$("#np-bill-retry"));
  assert.equal(orderReads, before, "tentar de novo leu de novo os pedidos, que nao tinham falhado");
  await view.unmount();
});

test("sem order.view (nem bill.view): o aviso da conta aparece sem um 'Tentar de novo' que nunca daria certo", async () => {
  const sal = salao(occupied({ billView: false }));
  const denied = async (path, init) => {
    if (/^\/orders\/session\//.test(path)) throw Object.assign(new Error("Sem permissao"), { status: 403 });
    return sal.server(path, init);
  };
  const np = setupNovoPedido({ table: true, tableServer: denied, tableLines: false });
  const view = await np.open();
  await click($('.np-seg [role="radio"][aria-keyshortcuts="Alt+4"]'));
  await waitFor(() => $(".np-table"), "a grade de mesas nao abriu");
  await click(tableTile("03"));
  await waitFor(() => /novoPedido\.mesa\.billError/.test($(".np-mesa-side [role='alert']")?.textContent ?? ""), "a falha nao foi anunciada");
  assert.ok(!$("#np-bill-retry"), "ofereceu tentar de novo sem a permissao de ler");
  await view.unmount();
});

test("conta travada: o 'Ir para os itens' aponta para o motivo no cartao, e nao so para o title", async () => {
  const sal = salao(occupied({ billStatus: "PAYMENT_REQUESTED", tableStatus: "WAITING_PAYMENT" }));
  const { view } = await openMesa(sal, { tableReopen: true });
  await click(tableTile("03"));
  await waitFor(() => $("#np-reopen"), "a conta pedida nao ofereceu reabrir");
  const go = $("#np-go-menu");
  assert.equal(go.getAttribute("aria-disabled"), "true");
  assert.equal(go.getAttribute("aria-describedby"), "np-bill-lock");
  assert.match($("#np-bill-lock")?.textContent ?? "", /novoPedido\.mesa\.billLocked/);
  await view.unmount();
});

test("a cabeca do cartao nao separa o numero da unidade ('322 min' na mesma linha)", () => {
  for (const file of ["pt-BR", "en-US"]) {
    const source = readFileSync(new URL(`../i18n/locales/parts/${file}.novoPedido.ts`, import.meta.url), "utf8");
    const line = source.split(/\r?\n/).find((text) => text.trim().startsWith("sinceMin:"));
    assert.match(line ?? "", /\{\{minutes\}\}\\u00a0min"/, `${file}: o espaco antes de "min" nao e o nao separavel`);
  }
});
