import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { click, waitFor } from "./test-support/component-harness.mjs";
import { $, $$, button, clearHeld, DESENHO_NOVO, key, settle, setupNovoPedido, unmountAll, waitOutcome } from "./test-support/novo-pedido-fixture.mjs";
import { freeTable, occupied, offline, openMesa, pickAndItems, refused, salao, tableTile } from "./test-support/salao-fake.mjs";

/*
 * O CRITICO DA MESA NO PAINEL REAL (B, 09/11/2026): o que ele achou e a prova
 * de que nao volta.
 *
 * B2: mesa que virou com item ja no rascunho dela. A sessao velha, cancelada
 * ou fechada, nao se le mais (o servidor recusa); o envio e o gesto leem o
 * proprio rascunho de pedido. Nada cru do servidor na tela, nada projetado na
 * conta do cliente novo, o descarte fica livre, e "Usar a conta nova" (ou
 * "Abrir a mesa de novo") leva tudo para a conta nova, uma vez so.
 * B3: o rascunho de outra pessoa nunca vira so "+ N itens".
 * B4: o Total e o do botao depois do "Enviar junto".
 * B5: a cabeca do cartao em horas a partir de 60 min.
 * B6: PgUp/PgDn viram a pagina da grade; o Tab pula a seta que nao anda.
 * B7: envio sem resposta: a linha diz "a confirmar".
 * B8: "Esvaziar" conta so o que sai.
 */

const width = Object.getOwnPropertyDescriptor(window.HTMLElement.prototype, "clientWidth");
const height = Object.getOwnPropertyDescriptor(window.HTMLElement.prototype, "clientHeight");
const scrollHeight = Object.getOwnPropertyDescriptor(window.Element.prototype, "scrollHeight");
/**
 * A lista do rascunho alheio com a medida do critico (B3): 73 px de lugar,
 * nomes que quebram em 2 linhas (40 px) e a linha "+ N itens" com 41 px.
 * `null` = o jsdom de sempre (sem estouro).
 */
let foreignRoom = null;
const foreignList = (element) => foreignRoom != null && element.matches?.(".np-foreign .np-tlines-fit");
// A grade com 300 x 120: 18 mesas por pagina com a regra de medida da grade.
let gridBox = { w: 300, h: 300 };
Object.defineProperty(window.HTMLElement.prototype, "clientWidth", {
  configurable: true,
  get() {
    return this.classList?.contains("np-tablesbox") ? gridBox.w : width.get.call(this);
  },
});
Object.defineProperty(window.HTMLElement.prototype, "clientHeight", {
  configurable: true,
  get() {
    if (foreignList(this)) return foreignRoom;
    return this.classList?.contains("np-tablesbox") ? gridBox.h : height.get.call(this);
  },
});
/**
 * A altura de cada peca da lista medida: linha 40 px; o "+ N itens" (botao de
 * 44 px), e aberta, com a paginacao (50 px) acima do "Recolher".
 */
const pieceHeight = (piece) => {
  if (piece.classList?.contains("np-pager")) return 50;
  if (piece.classList?.contains("np-tmore")) return 44 + (piece.querySelector(".np-pager") ? 50 : 0);
  return 40;
};
const inForeignList = (element) => foreignRoom != null && Boolean(element.closest?.(".np-foreign .np-tlines-fit"));
Object.defineProperty(window.HTMLElement.prototype, "scrollHeight", {
  configurable: true,
  get() {
    if (foreignList(this)) {
      return [...this.children].filter((row) => !row.hasAttribute("data-off")).reduce((sum, row) => sum + pieceHeight(row), 0);
    }
    return scrollHeight.get.call(this);
  },
});
const offsetHeight = Object.getOwnPropertyDescriptor(window.HTMLElement.prototype, "offsetHeight");
Object.defineProperty(window.HTMLElement.prototype, "offsetHeight", {
  configurable: true,
  get() {
    if (inForeignList(this) && !foreignList(this)) return pieceHeight(this);
    return offsetHeight.get.call(this);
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
  gridBox = { w: 300, h: 300 };
});

test.afterEach(async () => {
  await unmountAll();
});

const coca = (method, path, body) => method === "POST" && /\/items$/.test(path) && body?.productId === "coca";
const itemsOf = (order) => order.items.filter((item) => item.status !== "CANCELLED").map((item) => item.productId).sort();

/** Segura a resposta de um passo ate o teste soltar (o passo fica "em voo"). */
function holdStep(sal, when) {
  let release;
  const gate = new Promise((done) => (release = done));
  let arrived;
  const reached = new Promise((done) => (arrived = done));
  let used = false;
  const inner = sal.server;
  const server = async (path, init) => {
    if (!used && when(init.method ?? "GET", path, init.body)) {
      used = true;
      arrived();
      await gate;
    }
    return inner(path, init);
  };
  return { sal: { ...sal, server }, release: () => release(), reached };
}

/** Outro cliente senta na mesa (o garcom abre pelo app dele). */
const waiterOpens = (sal, tableId) =>
  sal.server("/table-sessions/open", { method: "POST", body: { tableId, partySize: 1 }, idempotencyKey: `garcom-${tableId}` });

/**
 * A Mesa 37 livre, Batata e Coca: a Batata entra no rascunho da sessao que
 * esta tela abriu e a Coca fica em voo. No meio, a sessao e cancelada (com o
 * rascunho dela). `after` diz o que acontece com a mesa antes de a Coca voltar.
 */
async function turnedMidLaunch(after, server = (sal) => sal.server) {
  const base = salao({ tables: [freeTable("t7", "37")] });
  const held = holdStep(base, coca);
  const sal = { ...held.sal, server: server(held.sal) };
  const opened = await openMesa(sal, { serviceFeePercent: 10 });
  await pickAndItems("37");
  await click($(".np-primary"));
  await held.reached;
  const old = base.sessionOf("t7");
  base.cancelSession("t7");
  await after(base);
  held.release();
  return { base, old, ...opened };
}

/* ---------------------------------- B2 ----------------------------------- */

test("B2: virou com item no rascunho e outro cliente sentou: nada cru, nada projetado no cliente novo, descarte livre; 'Usar a conta nova' leva tudo, uma vez", async () => {
  const { base, old, np, view } = await turnedMidLaunch((sal) => waiterOpens(sal, "t7"));
  const fresh = base.sessionOf("t7");
  await waitFor(() => $("#np-adopt"), "a mesa que virou nao ofereceu o gesto");
  assert.match($("#np-adopt").textContent, /novoPedido\.mesa\.adopt$/);
  assert.doesNotMatch(document.body.textContent, /Pedido em draft|Sessão de mesa/, "frase crua do servidor na tela");
  assert.match($("#np-falta")?.textContent ?? "", /novoPedido\.missing\.tableTurned/);
  assert.ok(!$("#np-table-after"), "projetou as linhas na conta do cliente novo");
  assert.equal(fresh.orders.length, 0, "algo foi para o cliente novo sem o gesto");
  // Nada pendente num rascunho vivo: o menu deixa descartar.
  await click($("#np-cartmenu"));
  await waitFor(() => $$(".np-pop-item").length, "o menu nao abriu");
  assert.ok(!$("#np-nodiscard"), "travou o descarte de um rascunho que ja nao existe");
  assert.ok($$(".np-pop-item").find((item) => item.textContent.includes("novoPedido.cart.discard")), "o menu nao ofereceu descartar");
  await key($(".np-pop") ?? document.body, { key: "Escape" });
  // O gesto: o rascunho velho caiu com a sessao, entao TUDO vai para a conta nova.
  await click($("#np-adopt"));
  await waitFor(() => !$("#np-adopt"), "o gesto nao resolveu a mesa");
  assert.match($(".np-primary")?.textContent ?? "", /novoPedido\.primary\.launchTable 37/);
  await click($(".np-primary"));
  await waitOutcome(np, 1, "nao lancou na conta nova");
  const sent = fresh.orders.filter((order) => order.status === "SENT");
  assert.equal(sent.length, 1);
  assert.deepEqual(itemsOf(sent[0]), ["coca", "trufada"], "a conta nova nao ficou com as duas linhas, uma vez cada");
  assert.equal(old.orders[0].status, "CANCELLED");
  assert.equal(base.calls(/\/table-sessions\/open$/).length, 2, "abriu outra sessao sem precisar");
  await view.unmount();
});

test("B2: virou livre (a sessao foi cancelada e ninguem sentou): 'Abrir a mesa de novo' abre uma sessao nova e lanca tudo, uma vez", async () => {
  const { base, old, np, view } = await turnedMidLaunch(async () => {});
  await waitFor(() => $("#np-adopt"), "a mesa livre de novo nao ofereceu o gesto");
  assert.match($("#np-adopt").textContent, /novoPedido\.mesa\.adoptFree/);
  assert.doesNotMatch(document.body.textContent, /Pedido em draft|Sessão de mesa/);
  await click($("#np-adopt"));
  await waitFor(() => !$("#np-adopt"), "o gesto nao resolveu a mesa");
  await click($(".np-primary"));
  await waitOutcome(np, 1, "nao lancou na mesa aberta de novo");
  const fresh = base.sessionOf("t7");
  assert.notEqual(fresh.id, old.id);
  const sent = fresh.orders.filter((order) => order.status === "SENT");
  assert.equal(sent.length, 1);
  assert.deepEqual(itemsOf(sent[0]), ["coca", "trufada"]);
  await view.unmount();
});

test("B2: sem conseguir ler o rascunho velho: a frase e nossa (nunca a do servidor), o gesto diz que nao deu e funciona quando a leitura volta", async () => {
  let blind = true;
  const { base, np, view } = await turnedMidLaunch(
    (sal) => waiterOpens(sal, "t7"),
    (sal) => async (path, init) => {
      // O pedido velho nao responde (rede): nem o envio nem o gesto decidem no escuro.
      if (blind && (init.method ?? "GET") === "GET" && /^\/orders\/o-[^/]+$/.test(path)) throw offline();
      return sal.server(path, init);
    },
  );
  await waitFor(() => /novoPedido\.mesa\.changed 37/.test($("#np-falta")?.textContent ?? ""), "a recusa nao virou a frase da casa");
  assert.doesNotMatch(document.body.textContent, /Pedido em draft|Sessão de mesa/, "frase crua do servidor na tela");
  await waitFor(() => $("#np-adopt"), "o cartao com o gesto nao veio para a frente");
  // A Batata segue marcada no rascunho velho, mas a mesa virou: o descarte fica livre.
  await click($("#np-cartmenu"));
  await waitFor(() => $$(".np-pop-item").length, "o menu nao abriu");
  assert.ok(!$("#np-nodiscard"), "travou o descarte com a mesa virada");
  await key($(".np-pop") ?? document.body, { key: "Escape" });
  await click($("#np-adopt"));
  await waitFor(() => $("#np-adopt-failed"), "o gesto voltou calado");
  assert.match($("#np-adopt-failed").textContent, /novoPedido\.mesa\.adoptFailed/);
  assert.equal(base.sessionOf("t7").orders.length, 0);
  blind = false;
  await click($("#np-adopt"));
  await waitFor(() => !$("#np-adopt") && !$("#np-adopt-failed"), "o gesto nao funcionou com a leitura de volta");
  await click($(".np-primary"));
  await waitOutcome(np, 1);
  const sent = base.sessionOf("t7").orders.filter((order) => order.status === "SENT");
  assert.deepEqual(itemsOf(sent[0]), ["coca", "trufada"]);
  await view.unmount();
});

test("B2: uma copia do progresso gravada antes do gesto (rodada velha) nunca traz a sessao velha de volta", async () => {
  const { loadComponent } = await import("./test-support/component-harness.mjs");
  const { mergeProgress } = loadComponent("features/novo-pedido/model/mesa.ts");
  const old = {
    sessionId: "s-1",
    opened: true,
    resumed: false,
    orderId: "o-3",
    base: [],
    sent: ["trufada"],
    own: ["i-1"],
    launched: ["smash"],
    keys: { "order|s-1": "k-old" },
    gone: [],
    resumes: 0,
    round: 0,
  };
  const adopted = {
    sessionId: null,
    opened: false,
    resumed: false,
    orderId: null,
    base: null,
    sent: [],
    own: [],
    launched: ["smash"],
    keys: { "order|s-1": "k-old" },
    gone: ["o-3"],
    resumes: 0,
    round: 1,
  };
  for (const merged of [mergeProgress(adopted, old), mergeProgress(old, adopted)]) {
    assert.equal(merged.sessionId, null, "a sessao velha voltou");
    assert.equal(merged.orderId, null);
    assert.deepEqual(merged.sent, []);
    assert.equal(merged.opened, false);
    assert.equal(merged.round, 1);
    assert.deepEqual(merged.launched, ["smash"]);
    assert.deepEqual(merged.gone, ["o-3"]);
    assert.equal(merged.keys["order|s-1"], "k-old", "a chave de um passo feito sumiu");
  }
});

/* ---------------------------------- B3 ----------------------------------- */

const pudins = (count) =>
  Array.from({ length: count }, (_, index) => ({
    id: `i-w${index}`,
    productId: "chopp",
    quantity: 2,
    status: "DRAFT",
    unitPriceCents: 1200,
    totalCents: 2400,
    product: { name: `Pudim da Casa ${index + 1}` },
  }));

test("B3: rascunho alheio com 2, 3 e 6 linhas e pouco lugar: o caixa ve sempre o primeiro nome (nunca so '+ N itens'), antes e depois do 'Enviar junto'", async () => {
  for (const count of [2, 3, 6]) {
    document.body.innerHTML = "";
    foreignRoom = 73;
    const sal = salao(occupied({ draftItems: pudins(count) }));
    const { view } = await openMesa(sal);
    await click(tableTile("03"));
    await waitFor(() => $("#np-together"), "o rascunho alheio nao apareceu");
    await waitFor(() => $(".np-foreign .np-tmore"), `${count} linhas: a lista nao foi medida`);
    const named = $$(".np-foreign li[data-row]:not([data-off])");
    assert.ok(named.length >= 1, `${count} linhas: nenhum nome a vista, so "+ N itens"`);
    assert.match(named[0].textContent, /Pudim da Casa 1/);
    await click($("#np-together"));
    await waitFor(() => $(".np-foreign[data-done]"), "o 'Enviar junto' nao confirmou");
    await settle(30);
    const after = $$(".np-foreign li[data-row]:not([data-off])");
    assert.ok(after.length >= 1, `${count} linhas: depois do 'Enviar junto' nenhum nome a vista`);
    await view.unmount();
  }
});

const LONG = [
  "Hamburguer artesanal de costela com cheddar e bacon",
  "Porcao de batata rustica com alecrim e maionese defumada",
  "Salada caesar com frango grelhado e croutons da casa",
];

test("B3: o '+ N itens' do rascunho alheio e um botao que abre a lista inteira ali, em paginas medidas (nunca rola), e a mesa trocada volta fechada", async () => {
  // 100 px: fechada cabem 1 linha e o botao; aberta, sem contar a paginacao e
  // o "Recolher" (94 px), caberiam 2 linhas por pagina e o pe estouraria.
  foreignRoom = 100;
  const waiter = LONG.map((name, index) => ({
    id: `i-l${index}`,
    productId: `pl${index}`,
    quantity: index + 1,
    status: "DRAFT",
    unitPriceCents: 1500,
    totalCents: 1500 * (index + 1),
    product: { name },
  }));
  const sal = salao(occupied({ draftItems: waiter }));
  const { view } = await openMesa(sal);
  await click(tableTile("03"));
  await waitFor(() => $(".np-foreign .np-tmore-btn"), "o '+ N itens' nao virou botao");
  const named = () => $$(".np-foreign li[data-row]:not([data-off])").map((row) => row.textContent);
  const toggle = () => $(".np-foreign .np-tmore-btn");
  // Fechada: o primeiro nome e o botao com o resto (unidades e valor).
  assert.deepEqual(named(), [`novoPedido.mesa.lineQty 1 ${LONG[0]}R$ 15,00`]);
  assert.equal(toggle().getAttribute("aria-expanded"), "false");
  assert.match(toggle().textContent, /novoPedido\.mesa\.moreLines 5R\$ 75,00/);
  assert.equal(toggle().tagName, "BUTTON", "o '+ N itens' nao abre pelo teclado (Enter e Espaco)");
  assert.equal(toggle().getAttribute("aria-controls"), $(".np-foreign .np-tlines-fit").id);
  // Aberta: nao cabe nem com a conta cedendo, entao vai em paginas, uma linha cada.
  await click(toggle());
  await waitFor(() => toggle()?.getAttribute("aria-expanded") === "true", "o botao nao abriu a lista");
  assert.match(toggle().textContent, /novoPedido\.mesa\.foreignLess/);
  const pager = () => $(".np-foreign .np-pager");
  await waitFor(() => pager(), "a lista aberta que nao cabe nao paginou");
  const seen = [];
  for (let index = 0; index < LONG.length; index += 1) {
    assert.match(pager().textContent, new RegExp(`novoPedido\\.catalog\\.page ${index + 1} ${LONG.length}`));
    assert.equal(named().length, 1, `pagina ${index + 1}: ${named().join(" | ")}`);
    seen.push(named()[0]);
    const next = $$(".np-foreign .np-pager button").at(-1);
    if (index < LONG.length - 1) await click(next);
    else assert.equal(next.getAttribute("aria-disabled"), "true");
  }
  assert.deepEqual(
    seen,
    LONG.map((name, index) => `novoPedido.mesa.lineQty ${index + 1} ${name}R$ ${(15 * (index + 1)).toFixed(2).replace(".", ",")}`),
    "a lista aberta nao mostrou todos os nomes inteiros, com quantidade e valor",
  );
  // O "Enviar junto" fica.
  assert.ok($("#np-together"), "o 'Enviar junto' saiu do cartao com a lista aberta");
  // Trocar de mesa e voltar: fechada.
  await click(tableTile("05"));
  await waitFor(() => !$(".np-foreign"), "a mesa nao trocou");
  await click(tableTile("03"));
  await waitFor(() => toggle(), "o rascunho alheio nao voltou");
  assert.equal(toggle().getAttribute("aria-expanded"), "false", "a lista voltou aberta depois de trocar de mesa");
  assert.equal(named().length, 1);
  await view.unmount();
});

test("B3: no cartao, a conta ja enviada cede o lugar antes do rascunho alheio (sem o teto de 40%)", () => {
  const css = readFileSync(new URL("../features/novo-pedido/mesa/novo-pedido-mesa.css", import.meta.url), "utf8");
  const rule = (selector) => {
    const at = css.indexOf(`${selector} {`);
    assert.ok(at >= 0, `faltou a regra ${selector}`);
    return css.slice(at, css.indexOf("}", at));
  };
  assert.doesNotMatch(rule(".np-foreign"), /max-height/, "o rascunho alheio voltou a ter teto de altura");
  assert.match(rule(".np-tdetail > .np-tlines-fit:not(.np-tlines-full)"), /flex: 1 1 0;/, "a conta enviada nao cede primeiro");
});

/* ---------------------------------- B4 ----------------------------------- */

test("B4: depois do 'Enviar junto' o Total e o do botao (seus itens + vai junto)", async () => {
  const sal = salao(occupied({ draftItems: pudins(1) }));
  const { view } = await openMesa(sal);
  await pickAndItems("03", ["Coca-Cola Lata"]);
  await click($("#np-step1") ?? $("#np-who-sum"));
  await waitFor(() => $("#np-together"));
  await click($("#np-together"));
  await waitFor(() => $(".np-foreign[data-done]"));
  const cents = (text) => [...String(text).matchAll(/R\$ (\d+),(\d{2})/g)].map((match) => Number(match[1]) * 100 + Number(match[2]));
  // Coca R$ 8,00 + 2x Pudim R$ 24,00 = R$ 32,00, no Total e no botao.
  await waitFor(() => cents($("#np-total")?.textContent)[0] === 3200, `o Total ficou ${$("#np-total")?.textContent}`);
  assert.equal(cents($(".np-primary").textContent).at(-1), 3200, "o botao e o Total dizem valores diferentes");
  assert.match($("#np-table-together")?.textContent ?? "", /novoPedido\.totals\.tableTogether/, "o Total somou sem dizer o que vai junto");
  await view.unmount();
});

// So de 1280 px para cima (abaixo, desregistrado; nunca pulado).
if (DESENHO_NOVO) test("B4 com onCreated: o tiquete do 'Pedido criado' diz o total do botao (seus itens + vai junto)", async () => {
  const sal = salao(occupied({ draftItems: pudins(1) }));
  const np = setupNovoPedido({ table: true, tableServer: sal.server });
  const created = [];
  const view = await np.open({ onCreated: (outcome) => created.push(outcome) });
  await click(button("novoPedido.channel.mesa"));
  await waitFor(() => $(".np-table"), "a grade de mesas nao abriu");
  await pickAndItems("03", ["Coca-Cola Lata"]);
  await click($("#np-step1") ?? $("#np-who-sum"));
  await waitFor(() => $("#np-together"));
  await click($("#np-together"));
  await waitFor(() => $(".np-foreign[data-done]"));
  await waitFor(() => /R\$ 32,00/.test($(".np-primary")?.textContent ?? ""), `o botao ficou ${$(".np-primary")?.textContent}`);
  await click($(".np-primary"));
  for (let round = 0; round < 6 && !$(".npd"); round += 1) await settle(400);
  assert.ok($(".npd"), "a tela 'Pedido criado' da mesa nao apareceu");
  assert.equal(created.length, 1);
  // Coca R$ 8,00 + 2x Pudim R$ 24,00 = R$ 32,00 (3 itens), como no botao.
  assert.match($(".npd-tk").textContent, /novoPedido\.done\.ticketItems 3 R\$ 32,00/, `o tiquete disse ${$(".npd-tk").textContent}`);
  await view.unmount();
});

/* ---------------------------------- B5 ----------------------------------- */

test("B5: o tempo da mesa fala em horas a partir de 60 min, na linha das pessoas (a cabeca fica numa linha), sem separar o numero da unidade", async () => {
  for (const [minutes, expected] of [
    [45, /^novoPedido\.mesa\.peopleCount 4 · novoPedido\.mesa\.sinceMin 45$/],
    [125, /^novoPedido\.mesa\.peopleCount 4 · novoPedido\.mesa\.sinceHm 2 05$/],
    [2411, /^novoPedido\.mesa\.peopleCount 4 · novoPedido\.mesa\.sinceHours 40$/],
  ]) {
    document.body.innerHTML = "";
    const tables = occupied();
    for (const session of tables.sessions) session.openedAt = new Date(Date.now() - minutes * 60_000 - 5_000).toISOString();
    const sal = salao(tables);
    const { view } = await openMesa(sal);
    await click(tableTile("03"));
    await waitFor(() => $(".np-thead"), "o cartao nao abriu");
    // A cabeca e so "Mesa 03 · ocupada": nada de minutos que quebram a linha.
    assert.match($(".np-thead").textContent, /^novoPedido\.mesa\.head 03 \S+$/);
    assert.match($("#np-tsince")?.textContent ?? "", expected, `${minutes} min: ${$("#np-tsince")?.textContent}`);
    await view.unmount();
  }
  for (const file of ["pt-BR", "en-US"]) {
    const source = readFileSync(new URL(`../i18n/locales/parts/${file}.novoPedido.ts`, import.meta.url), "utf8");
    const line = (name) => source.split(/\r?\n/).find((text) => text.trim().startsWith(`${name}:`)) ?? "";
    assert.match(line("sinceMin"), /\{\{minutes\}\}\\u00a0min"/, `${file}: o numero pode separar da unidade`);
    assert.match(line("sinceHm"), /\{\{hours\}\}\\u00a0h\\u00a0\{\{mins\}\}"/, `${file}: horas e minutos podem quebrar`);
    assert.match(line("sinceHours"), /\{\{hours\}\}\\u00a0h"/, `${file}: o numero pode separar da unidade`);
  }
});

/* ---------------------------------- B6 ----------------------------------- */

const quarenta = () => ({ tables: Array.from({ length: 40 }, (_, index) => freeTable(`t${index + 1}`, String(index + 1).padStart(2, "0"))) });

test("B6: na grade de 40 mesas, PgDn e PgUp viram a pagina e o foco vai a primeira mesa dela; o Tab pula a seta que nao anda", async () => {
  const { view } = await openMesa(salao(quarenta()));
  await waitFor(() => $(".np-table"), "a grade nao abriu");
  const codes = () => $$(".np-tables .np-table").map((element) => element.querySelector("b").textContent);
  const page1 = codes();
  assert.ok(page1.length < 40, "a prova precisa de mais de uma pagina");
  // A seta que nao anda (primeira pagina) sai do Tab.
  const prev = $$(".np-mesa-grid .np-pager button")[0];
  assert.equal(prev.getAttribute("aria-disabled"), "true");
  assert.equal(prev.tabIndex, -1, "o Tab ainda para em 'Mesas anteriores' sem paginas antes");
  $(".np-table").focus();
  await key(document.activeElement, { key: "PageDown" });
  await waitFor(() => codes()[0] !== page1[0], "o PgDn nao virou a pagina da grade");
  assert.equal(codes()[0], String(page1.length + 1).padStart(2, "0"));
  await waitFor(() => document.activeElement?.id === "np-table-first", "o foco nao foi a primeira mesa da pagina nova");
  await key(document.activeElement, { key: "PageUp" });
  await waitFor(() => codes()[0] === page1[0], "o PgUp nao voltou a pagina");
  await view.unmount();
});

/* ---------------------------------- B7 ----------------------------------- */

test("B7: o envio sem resposta (a cozinha pode ja ter o pedido): as linhas dizem 'a confirmar'; item sem resposta nao muda as outras", async () => {
  const sal = salao(occupied());
  // O servidor grava o envio e a resposta se perde.
  sal.fail((method, path) => method === "PATCH" && path.endsWith("/send"), offline, true);
  const { view } = await openMesa(sal);
  await pickAndItems("03");
  await click($(".np-primary"));
  await waitFor(() => $(".np-primary")?.getAttribute("data-state") === "unknown", "o envio incerto nao apareceu");
  const marks = $$(".np-sentline");
  assert.equal(marks.length, 2);
  for (const mark of marks) {
    assert.match(mark.textContent, /novoPedido\.mesa\.lineUnsure/, "a linha afirmou 'falta enviar a cozinha' com o envio incerto");
    assert.equal(mark.hasAttribute("data-done"), false);
  }
  await view.unmount();

  // So o item ficou sem resposta: o envio nao saiu, a linha que entrou segue "falta enviar".
  document.body.innerHTML = "";
  const other = salao(occupied());
  other.fail((method, path, body) => method === "POST" && /\/items$/.test(path) && body?.productId === "coca", offline);
  const second = await openMesa(other);
  await pickAndItems("03");
  await click($(".np-primary"));
  await waitFor(() => $(".np-primary")?.getAttribute("data-state") === "unknown");
  assert.match($(".np-sentline").textContent, /novoPedido\.mesa\.lineSent/);
  await second.view.unmount();
});

/* ---------------------------------- B8 ----------------------------------- */

test("B8: com uma linha ja no rascunho da mesa, 'Esvaziar a sacola' pergunta pelo que sai (a da mesa fica)", async () => {
  const sal = salao(occupied());
  // A Coca e recusada: a Batata ja esta no rascunho da mesa e o envio para.
  sal.fail(coca, refused("Produto indisponivel agora"));
  const { view } = await openMesa(sal);
  await pickAndItems("03", ["Batata Trufada", "Coca-Cola Lata", "Coca-Cola Lata"]);
  await click($(".np-primary"));
  await waitFor(() => $(".np-sentline"), "a Batata nao entrou no rascunho da mesa");
  await click($("#np-cartmenu"));
  await waitFor(() => $$(".np-pop-item").find((item) => item.textContent.includes("novoPedido.cart.empty")), "o menu nao abriu");
  await click($$(".np-pop-item").find((item) => item.textContent.includes("novoPedido.cart.empty")));
  await waitFor(() => /novoPedido\.cart\.emptyConfirm/.test($(".np-pop-confirm")?.textContent ?? ""));
  // 2 Cocas saem; a Batata (no rascunho da mesa) fica.
  assert.match($(".np-pop-confirm").textContent, /novoPedido\.cart\.emptyConfirm 2/, "a pergunta contou a linha que fica");
  await view.unmount();
});
