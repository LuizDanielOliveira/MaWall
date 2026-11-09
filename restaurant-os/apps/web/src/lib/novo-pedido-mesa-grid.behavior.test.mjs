import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { act, click, input, waitFor } from "./test-support/component-harness.mjs";
import { $, $$, clearHeld, key, settle, tile, unmountAll } from "./test-support/novo-pedido-fixture.mjs";
import { openMesa, salao, tableTile } from "./test-support/salao-fake.mjs";

/*
 * A GRADE DE MESAS DO "NOVO PEDIDO" COM MUITAS MESAS (W4, 09/11/2026).
 *
 * O jsdom nao mede caixa: aqui a caixa da grade tem 300 x 300 (a fixture da
 * 640 x 420 ao resto). Com 40 mesas cabem 4 colunas x 5 linhas: 20 por
 * pagina, 2 paginas. Provas:
 * - a ordem e a do salao e da Tela de Tudo (`sortOrder`, depois o numero), e
 *   nao muda quando uma mesa muda de estado;
 * - acima de 16 mesas existe o filtro pelo numero; a pagina em que o operador
 *   esta nao pula quando a lista de mesas recarrega;
 * - nunca rola por dentro: a grade desenha no maximo o que cabe na pagina;
 * - teclado: setas na ordem da grade (Home e End nas pontas); Enter ou Espaco
 *   escolhem a mesa e seguem aos itens quando nada trava (conta pedida sem
 *   reabrir, rascunho alheio esperando "Enviar junto");
 * - tablet em pe: "Proximo: cardapio" segue a regra do "Ir para os itens":
 *   sem mesa ou com a conta travada nao anda, e diz por que;
 * - valor que nao cabe no ladrilho sai sem o sinal da moeda e, se ainda nao
 *   cabe, vira a palavra do estado: nunca cortado nem arredondado.
 */

const width = Object.getOwnPropertyDescriptor(window.HTMLElement.prototype, "clientWidth");
const height = Object.getOwnPropertyDescriptor(window.HTMLElement.prototype, "clientHeight");
// Largura do valor no ladrilho (o jsdom nao mede texto): 6 px por letra
// contra `room` px de espaco; sem `room`, tudo cabe.
let room = null;
const onTile = (element) => room != null && element.tagName === "SMALL" && element.closest?.(".np-table");
Object.defineProperty(window.HTMLElement.prototype, "clientWidth", {
  configurable: true,
  get() {
    if (onTile(this)) return room;
    return this.classList?.contains("np-tablesbox") ? 300 : width.get.call(this);
  },
});
const scroll = Object.getOwnPropertyDescriptor(window.Element.prototype, "scrollWidth");
Object.defineProperty(window.HTMLElement.prototype, "scrollWidth", {
  configurable: true,
  get() {
    return onTile(this) ? this.textContent.length * 6 : scroll.get.call(this);
  },
});
Object.defineProperty(window.HTMLElement.prototype, "clientHeight", {
  configurable: true,
  get() {
    return this.classList?.contains("np-tablesbox") ? 300 : height.get.call(this);
  },
});

// O jsdom nao desenha: as setas so andam por itens visiveis
// (`getClientRects`), entao os ladrilhos da grade contam como desenhados.
const clientRects = window.HTMLElement.prototype.getClientRects;
window.HTMLElement.prototype.getClientRects = function getClientRects() {
  return this.hasAttribute?.("data-rv") ? [{ width: 1, height: 1 }] : clientRects.call(this);
};

test.beforeEach(() => {
  clearHeld();
  document.body.innerHTML = "";
});

test.afterEach(async () => {
  await unmountAll();
});

const code = (n) => String(n).padStart(2, "0");

/** Sessao ocupada com um item ja enviado (e, se pedido, um rascunho alheio). */
function session(n, { billStatus = "OPEN", draft = false } = {}) {
  const orders = [
    {
      id: `o-old-${n}`,
      status: "SENT",
      tableSessionId: `s-${code(n)}`,
      items: [{ id: `i-old-${n}`, productId: "smash", quantity: 1, status: "SENT", unitPriceCents: 3890, totalCents: 3890, product: { name: "Smash Duplo" } }],
    },
  ];
  if (draft) {
    orders.push({
      id: `o-draft-${n}`,
      status: "DRAFT",
      tableSessionId: `s-${code(n)}`,
      items: [{ id: `i-w-${n}`, productId: "chopp", quantity: 2, status: "DRAFT", unitPriceCents: 1200, totalCents: 2400, product: { name: "Chopp" } }],
    });
  }
  return {
    id: `s-${code(n)}`,
    tableId: `t${n}`,
    partySize: 2,
    openedAt: new Date(Date.now() - 10 * 60_000).toISOString(),
    bill: { id: `bill-${code(n)}`, status: billStatus },
    orders,
  };
}

/**
 * 40 mesas, chegando FORA de ordem (a grade ordena): 03 ocupada, 09 com a
 * conta pedida, 12 com rascunho de garcom, o resto livre.
 */
function quarenta(extra = {}) {
  const tables = [];
  for (let n = 40; n >= 1; n -= 1) {
    const table = { id: `t${n}`, code: code(n), sortOrder: n, status: "AVAILABLE", currentSessionId: null };
    if (n === 3) Object.assign(table, { status: "OCCUPIED", currentSessionId: "s-03" });
    if (n === 9) Object.assign(table, { status: "WAITING_PAYMENT", currentSessionId: "s-09" });
    if (n === 12) Object.assign(table, { status: "OCCUPIED", currentSessionId: "s-12" });
    tables.push(table);
  }
  return salao({
    tables,
    sessions: [session(3), session(9, { billStatus: "PAYMENT_REQUESTED" }), session(12, { draft: true })],
    ...extra,
  });
}

const codes = () => $$(".np-tables .np-table").map((element) => element.querySelector("b").textContent);
const pageLabel = () => $(".np-mesa-grid .np-pager-lbl")?.textContent ?? "";
const pagerButton = (label) => $$(".np-mesa-grid .np-pager button").find((element) => element.getAttribute("aria-label") === label);
const expected = (from, to) => Array.from({ length: to - from + 1 }, (_, index) => code(from + index));

test("40 mesas: ordem do salao, 20 por pagina, filtro pelo numero, e a pagina nao pula quando a lista recarrega", async () => {
  const sal = quarenta();
  const { np, view } = await openMesa(sal, { tableReopen: true });
  await waitFor(() => codes().length === 20, "a grade nao paginou em 20");
  // Nunca rola por dentro: so o que cabe (4 x 5) e a caixa corta o resto.
  assert.deepEqual(codes(), expected(1, 20), "a grade nao esta na ordem do salao");
  const sheet = readFileSync(new URL("../features/novo-pedido/mesa/novo-pedido-mesa.css", import.meta.url), "utf8");
  assert.match(sheet, /\.np-tablesbox \{[^}]*overflow: hidden;/);
  assert.ok($("#np-tfilter"), "acima de 16 mesas falta o filtro pelo numero");
  assert.match(pageLabel(), /novoPedido\.catalog\.page 1 2/);
  await click(pagerButton("novoPedido.mesa.next"));
  await waitFor(() => codes()[0] === "21", "a pagina 2 nao abriu");
  assert.deepEqual(codes(), expected(21, 40));
  await click(tableTile("27"));
  assert.equal(tableTile("27").getAttribute("aria-checked"), "true");
  // Uma mesa muda de estado e a lista recarrega: a pagina e a ordem ficam.
  sal.tableOf("t5").status = "BLOCKED";
  sal.tableOf("t30").status = "DIRTY";
  await act(async () => {
    await np.client.invalidateQueries({ queryKey: ["tables"] });
  });
  await settle(30);
  assert.match(pageLabel(), /novoPedido\.catalog\.page 2 2/, "a pagina pulou quando a lista recarregou");
  assert.deepEqual(codes(), expected(21, 40), "a ordem mudou com o estado da mesa");
  assert.equal(tableTile("27").getAttribute("aria-checked"), "true");
  // Filtro: "3" acha 03, 13, 23 e 30-39; Enter escolhe a primeira que pode.
  await input($("#np-tfilter"), "3");
  await waitFor(() => codes().length === 13, "o filtro pelo numero nao filtrou");
  assert.deepEqual(codes(), ["03", "13", "23", "30", "31", "32", "33", "34", "35", "36", "37", "38", "39"]);
  assert.equal($(".np-mesa-grid .np-pager"), null, "o filtro com 13 mesas ainda pagina");
  assert.equal(tableTile("30").getAttribute("aria-disabled"), "true", "mesa suja escolhivel");
  await key($("#np-tfilter"), { key: "Enter" });
  await waitFor(() => tableTile("03")?.getAttribute("aria-checked") === "true", "Enter no filtro nao escolheu a primeira");
  // 51: a primeira do filtro travada (01 bloqueada) e a segunda escolhivel: o
  // Enter pula a travada e escolhe a 10 (nunca a primeira da lista as cegas).
  sal.tableOf("t1").status = "BLOCKED";
  await act(async () => {
    await np.client.invalidateQueries({ queryKey: ["tables"] });
  });
  await input($("#np-tfilter"), "1");
  await waitFor(() => codes()[0] === "01", "o filtro '1' nao mostrou a 01 primeiro");
  assert.equal(tableTile("01").getAttribute("aria-disabled"), "true", "a mesa bloqueada ficou escolhivel");
  await key($("#np-tfilter"), { key: "Enter" });
  await waitFor(() => tableTile("10")?.getAttribute("aria-checked") === "true", "Enter no filtro nao pulou a mesa travada");
  assert.notEqual(tableTile("01").getAttribute("aria-checked"), "true", "Enter escolheu a mesa travada");
  // Nenhuma do filtro pode: o Enter nao muda a mesa escolhida.
  await input($("#np-tfilter"), "30");
  await waitFor(() => codes().length === 1, "o filtro '30' nao filtrou");
  await key($("#np-tfilter"), { key: "Enter" });
  await settle(30);
  assert.equal(tableTile("30").getAttribute("aria-checked"), "false", "Enter escolheu a mesa suja");
  await view.unmount();
});

test("72: sem a permissao de abrir mesa, a livre trava e diz por que; a ocupada continua lancando (e nada abre)", async () => {
  // O servidor de mentira tambem recusa abrir sem a permissao (403).
  const sal = quarenta({ canOpen: false });
  const { np, view } = await openMesa(sal, { tableReopen: true, tableOpen: false });
  await waitFor(() => codes().length === 20);
  assert.match($(".np-mesa-grid").textContent, /novoPedido\.mesa\.cantOpen/, "faltou o aviso de quem abre mesa");
  assert.equal(tableTile("05").getAttribute("aria-disabled"), "true", "a mesa livre ficou escolhivel sem a permissao");
  await click(tableTile("05"));
  await key(tableTile("05"), { key: "Enter" });
  await settle(30);
  assert.notEqual(tableTile("05").getAttribute("aria-checked"), "true", "escolheu a mesa livre sem a permissao");
  // A ocupada (03) segue o caminho normal: lanca sem abrir mesa nenhuma.
  await click(tableTile("03"));
  await waitFor(() => tableTile("03")?.getAttribute("aria-checked") === "true");
  await click($("#np-go-menu"));
  await waitFor(() => tile("Batata Trufada"));
  await click(tile("Batata Trufada"));
  await click($(".np-primary"));
  for (let round = 0; round < 6 && !np.outcomes.length; round += 1) await settle(400);
  assert.equal(np.outcomes[0]?.kind, "created", "a ocupada nao lancou");
  assert.equal(sal.calls(/table-sessions\/open/).length, 0, "abriu mesa sem a permissao");
  await view.unmount();
});

test("teclado: setas na ordem da grade; Enter e Espaco escolhem e seguem aos itens so quando nada trava", async () => {
  const sal = quarenta();
  const { view } = await openMesa(sal, { tableReopen: true });
  await waitFor(() => codes().length === 20);
  const first = tableTile("01");
  await act(async () => first.focus());
  const focused = () => document.activeElement?.querySelector?.("b")?.textContent;
  await key(document.activeElement, { key: "ArrowRight" });
  assert.equal(focused(), "02");
  await key(document.activeElement, { key: "ArrowDown" });
  assert.equal(focused(), "06", "a seta para baixo nao andou uma linha (4 colunas)");
  await key(document.activeElement, { key: "End" });
  assert.equal(focused(), "20");
  await key(document.activeElement, { key: "Home" });
  assert.equal(focused(), "01");
  // Conta pedida (09): Espaco escolhe, mas nao segue (falta reabrir).
  await act(async () => tableTile("09").focus());
  await key(tableTile("09"), { key: " " });
  await waitFor(() => tableTile("09")?.getAttribute("aria-checked") === "true", "Espaco nao escolheu a mesa");
  await settle(30);
  assert.equal(tile("Batata Trufada"), undefined, "seguiu aos itens com a conta travada");
  assert.ok($("#np-reopen"), "a conta pedida nao ofereceu reabrir");
  // Rascunho alheio (12): Enter escolhe e fica, pedindo o "Enviar junto".
  await key(tableTile("12"), { key: "Enter" });
  await waitFor(() => $("#np-together"), "o rascunho alheio nao apareceu");
  assert.equal(tableTile("12").getAttribute("aria-checked"), "true");
  assert.equal(tile("Batata Trufada"), undefined, "seguiu aos itens com o rascunho alheio esperando");
  // Livre (05): Enter escolhe e segue aos itens, como "Ir para os itens".
  await key(tableTile("05"), { key: "Enter" });
  await waitFor(() => tile("Batata Trufada"), "Enter na mesa livre nao seguiu aos itens");
  await waitFor(() => document.activeElement?.id === "np-search", "o foco nao foi para a busca");
  await view.unmount();
});

test("tablet em pe: 'Proximo: cardapio' nao anda sem mesa nem com a conta travada, e diz por que", async () => {
  const before = window.innerWidth;
  window.innerWidth = 820;
  globalThis.innerWidth = 820;
  try {
    const sal = quarenta();
    const { view } = await openMesa(sal, { tableReopen: true });
    await waitFor(() => $("#np-next"), "a barra do tablet nao apareceu");
    const next = () => $("#np-next");
    assert.equal(next().getAttribute("aria-disabled"), "true", "sem mesa o proximo passo andou");
    assert.match($("#np-falta").textContent, /novoPedido\.mesa\.pickFirst/);
    await click(next());
    assert.ok($(".np-mesa"), "o clique no botao travado saiu da mesa");
    await click(tableTile("09"));
    // O "Falta" do pedido diz a trava (a mesma frase do largo, 15/42).
    await waitFor(() => /novoPedido\.missing\.reopenBill\s+09/.test($("#np-falta")?.textContent ?? ""), "a conta travada nao disse por que");
    assert.equal(next().getAttribute("aria-disabled"), "true");
    await click(tableTile("05"));
    await waitFor(() => next().getAttribute("aria-disabled") === null, "com a mesa livre o proximo passo nao liberou");
    await click(next());
    await waitFor(() => tile("Batata Trufada"), "o proximo passo nao foi ao cardapio");
    await view.unmount();
  } finally {
    window.innerWidth = before;
    globalThis.innerWidth = before;
  }
});

test("valor que nao cabe no ladrilho: sem a moeda, depois a palavra do estado; o nome da mesa guarda o valor inteiro", async () => {
  const amount = () => tableTile("03").querySelector("small").textContent;
  try {
    // "R$ 42,79" (48 px) nao cabe em 40; "42,79" (30 px) cabe.
    room = 40;
    let opened = await openMesa(quarenta(), { tableReopen: true });
    await waitFor(() => amount() === "42,79", "o valor sem a moeda nao apareceu");
    assert.match(tableTile("03").getAttribute("aria-label"), /R\$\s42,79/, "o nome da mesa perdeu o valor inteiro");
    assert.match(tableTile("05").querySelector("small").textContent, /novoPedido\.mesa\.tone\.free/);
    await opened.view.unmount();
    // Nem "42,79" cabe em 20: a palavra do estado, como no prototipo.
    clearHeld();
    document.body.innerHTML = "";
    room = 20;
    opened = await openMesa(quarenta(), { tableReopen: true });
    await waitFor(() => /novoPedido\.mesa\.tone\./.test(amount()), "o valor que nao cabe nao virou a palavra");
    assert.doesNotMatch(amount(), /\d/, "sobrou numero cortado no ladrilho");
    assert.match(tableTile("03").getAttribute("aria-label"), /R\$\s42,79/);
    await opened.view.unmount();
  } finally {
    room = null;
  }
});
