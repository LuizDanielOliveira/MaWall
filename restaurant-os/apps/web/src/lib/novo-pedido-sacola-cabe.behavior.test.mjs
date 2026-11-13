import assert from "node:assert/strict";
import test from "node:test";
import { click, waitFor } from "./test-support/component-harness.mjs";
import { $, button, clearHeld, DESENHO_NOVO, product, settle, setupNovoPedido, tile, unmountAll } from "./test-support/novo-pedido-fixture.mjs";

/*
 * A SACOLA CABE INTEIRA A 1280 x 640 (portao do segundo construtor, 09/11/2026).
 *
 * Numa janela de notebook com a barra do navegador, a coluna da sacola
 * estourava: com a pizza montando (sacola vazia), "Criar e produzir" saia 32
 * px cortado embaixo e o desenho da sacola vazia sumia atras da Observacao;
 * com o dinheiro sem valor, o Falta e o botao saiam cortados (70 px). Agora,
 * faltando altura, cede um por vez: a forma de pagar vira uma linha, o
 * desenho da sacola vazia sai (nunca cortado) e, com a forma inteira
 * obrigatoria, o botao da Observacao sai. Tudo volta quando cabe.
 *
 * O jsdom nao mede. Aqui a lista, a forma e a Observacao dividem ROOM px: a
 * linha tem 49, o desenho da sacola vazia 58, a Observacao 44, a forma
 * inteira 140 (186 com as notas do dinheiro) e a linha da forma 44. A lista
 * nunca fica abaixo de 49 (o minimo dela), e o que passa disso estoura a
 * coluna, como no navegador.
 */
const LINE = 49;
const EMPTY = 58;
const EXTRAS = 44;
const PAY = 140;
const PAY_CASH = 186;
const COMPACT = 44;
const COL = 500;
let room = 200;

const height = (element) => {
  if (element.hasAttribute("data-line")) return LINE;
  if (element.classList.contains("np-cart-empty")) return EMPTY;
  if (element.classList.contains("np-extras")) return EXTRAS;
  if (element.id === "np-pay-compact") return COMPACT;
  if (element.classList.contains("np-pay")) return element.querySelector("#np-cash-first") ? PAY_CASH : PAY;
  return 0;
};
const isColumn = (element) => [...element.children].some((kid) => kid.classList.contains("np-lines"));
const floorOf = (lines) => (lines.hasAttribute("data-bare") ? 0 : LINE);
// A forma e a Observacao (o que cede); a lista leva o resto, nunca menos que o minimo.
const taken = (column) => {
  const pay = column.querySelector(".np-pay, #np-pay-compact");
  const extras = column.querySelector(".np-extras");
  return (pay ? height(pay) : 0) + (extras ? height(extras) : 0);
};
const proto = window.HTMLElement.prototype;
const baseClient = Object.getOwnPropertyDescriptor(proto, "clientHeight");
const baseScroll = Object.getOwnPropertyDescriptor(proto, "scrollHeight");
Object.defineProperty(proto, "offsetHeight", {
  configurable: true,
  get() {
    return height(this);
  },
});
Object.defineProperty(proto, "clientHeight", {
  configurable: true,
  get() {
    if (this.classList.contains("np-lines") && this.parentElement) return Math.max(floorOf(this), room - taken(this.parentElement));
    if (isColumn(this)) return COL;
    return baseClient.get.call(this);
  },
});
Object.defineProperty(proto, "scrollHeight", {
  configurable: true,
  get() {
    if (this.classList.contains("np-lines")) {
      const content = [...this.children].reduce((total, kid) => total + (kid.hasAttribute("data-off") ? 0 : height(kid)), 0);
      return Math.max(this.clientHeight, content);
    }
    if (isColumn(this)) {
      const lines = this.querySelector(".np-lines");
      return COL + Math.max(0, taken(this) + (lines ? floorOf(lines) : 0) - room);
    }
    return baseScroll.get.call(this);
  },
});

const column = () => $(".np-lines")?.parentElement ?? null;
const spill = () => column().scrollHeight - column().clientHeight;
const lines = () => $(".np-lines");

const TWO = [product("coca", "Coca-Cola Lata", 800), product("onion", "Onion Rings", 2400)];

/**
 * O encaixe sem rolagem da Sacola (a forma que vira linha, o "N acima") so
 * existe abaixo de 1280 px; na Comanda viva as linhas ROLAM (decisao 7) e a
 * forma fica sempre aberta (`novo-pedido-comanda.behavior`). A 1024 px
 * (`abaixo-1280-suites-3`) estes casos seguem valendo inteiros; de 1280 px
 * para cima eles NAO SAO REGISTRADOS (o portao dos contratos exige zero
 * pulados) e o caso da Comanda viva no fim do arquivo prova a regra de la.
 */
const testSacola = (name, fn) => {
  if (!DESENHO_NOVO) test(name, fn);
};

test.beforeEach(() => {
  clearHeld();
  document.body.innerHTML = "";
  room = 200;
});

test.afterEach(async () => {
  await unmountAll();
});

testSacola("1280 x 640, sacola vazia: a forma vira uma linha, o desenho cabe inteiro e nada estoura (antes: 32 px cortados)", async () => {
  const np = setupNovoPedido({ products: TWO });
  const view = await np.open();
  await settle(60);
  await waitFor(() => $("#np-pay-compact"), "a forma nao virou uma linha com a sacola vazia");
  assert.ok(!$(".np-pay"), "a forma inteira seguiu na tela");
  assert.ok($(".np-cart-empty"), "o desenho da sacola vazia sumiu sem precisar");
  assert.ok(lines().clientHeight >= EMPTY, "o desenho da sacola vazia ficou cortado");
  assert.equal(spill(), 0, "a coluna ainda estoura");
  await view.unmount();
});

testSacola("com a forma aberta (Trocar) e a sacola vazia, o desenho sai inteiro, sem corte; saindo da forma, ele volta", async () => {
  const np = setupNovoPedido({ products: TWO });
  const view = await np.open();
  await waitFor(() => $("#np-pay-compact"), "a forma nao virou uma linha");
  await click($("#np-pay-compact #np-pay-first"));
  await waitFor(() => $(".np-payopts"), "o Trocar nao abriu a forma inteira");
  await waitFor(() => $(".np-paywrap")?.contains(document.activeElement), "o foco nao foi para a forma");
  await waitFor(() => !$(".np-cart-empty"), "o desenho ficou cortado atras da forma");
  assert.ok(lines().hasAttribute("data-bare"));
  assert.equal(spill(), 0, "a coluna estoura com a forma aberta");
  // O foco sai da forma: ela volta a ser a linha, e o desenho volta inteiro.
  tile("Coca-Cola Lata").focus();
  await settle(60);
  await waitFor(() => $("#np-pay-compact"), "a forma nao voltou a ser a linha");
  await waitFor(() => $(".np-cart-empty"), "o desenho nao voltou com espaco");
  assert.ok(!lines().hasAttribute("data-bare"), "a lista seguiu sem o minimo");
  await view.unmount();
});

testSacola("dinheiro sem valor numa janela baixa: a forma fica inteira, a Observacao cede e nada estoura (antes: 70 px cortados)", async () => {
  room = 240;
  const np = setupNovoPedido({ products: TWO });
  const view = await np.open();
  await click(tile("Coca-Cola Lata"));
  await settle(60);
  if ($("#np-pay-compact")) {
    await click($("#np-pay-compact #np-pay-first"));
    await waitFor(() => $(".np-payopts"));
  }
  await click(button("novoPedido.pay.cash"));
  await waitFor(() => $("#np-cash-first"), "as notas do dinheiro nao apareceram");
  tile("Onion Rings").focus();
  await settle(60);
  await waitFor(() => !$(".np-extras"), "a Observacao nao cedeu");
  assert.ok($("#np-cash-first"), "o que falta (o valor) ficou escondido");
  assert.equal(spill(), 0, "a coluna ainda estoura: o Falta e o botao saem cortados");
  // Com altura de sobra (a janela cresce), a Observacao volta.
  room = 400;
  await click(tile("Onion Rings"));
  tile("Coca-Cola Lata").focus();
  await settle(60);
  await waitFor(() => $(".np-extras"), "a Observacao nao voltou com espaco");
  assert.equal(spill(), 0);
  await view.unmount();
});

testSacola("bem baixa: sem o desenho da sacola vazia; o primeiro item volta a segurar a altura de uma linha inteira", async () => {
  room = 120;
  const np = setupNovoPedido({ products: TWO });
  const view = await np.open();
  await settle(60);
  await waitFor(() => $("#np-pay-compact"), "a forma nao virou uma linha");
  await waitFor(() => !$(".np-cart-empty"), "o desenho ficou cortado");
  assert.ok(lines().hasAttribute("data-bare"));
  await click(tile("Coca-Cola Lata"));
  tile("Onion Rings").focus();
  await settle(60);
  await waitFor(() => !lines().hasAttribute("data-bare"), "a lista com item seguiu sem o minimo de uma linha");
  assert.ok(lines().clientHeight >= LINE, "o item ficou cortado");
  assert.equal(spill(), 0, "a coluna estoura com o primeiro item");
  await view.unmount();
});

testSacola("com espaco de sobra, nada cede: forma inteira, desenho e Observacao", async () => {
  room = 400;
  const np = setupNovoPedido({ products: TWO });
  const view = await np.open();
  await settle(60);
  assert.ok($(".np-pay"), "a forma encolheu sem precisar");
  assert.ok($(".np-cart-empty"));
  assert.ok($(".np-extras"));
  assert.equal(spill(), 0);
  await view.unmount();
});

/*
 * A regra equivalente na Comanda viva (de 1280 px para cima, decisao 7): com a
 * mesma janela bem baixa NADA CEDE por altura (a forma inteira, a Observacao e
 * o desenho da comanda vazia ficam) e so as linhas rolam; o total e o botao
 * final ficam na doca, fora da regiao que rola.
 */
if (DESENHO_NOVO) test("Comanda viva, janela bem baixa: nada cede (forma inteira, Observacao, desenho); so as linhas rolam", async () => {
  room = 120;
  const np = setupNovoPedido({ products: TWO });
  const view = await np.open();
  await settle(60);
  const dock = $(".npk-dock");
  assert.ok(dock, "a coluna da direita nao e a Comanda viva");
  assert.ok(lines()?.classList.contains("npk-lines"), "as linhas nao sao a regiao que rola");
  assert.ok($("#np-pay-compact") === null, "a forma virou uma linha na Comanda viva");
  assert.equal(dock.querySelectorAll(".np-payopts .np-payopt").length, 4, "a forma nao ficou inteira");
  assert.ok($(".npk-nil"), "o desenho da comanda vazia cedeu");
  assert.ok(dock.querySelector("#np-note-btn"), "a Observacao cedeu");
  // Dinheiro sem valor: as notas entram e nada cede por isso.
  await click(tile("Coca-Cola Lata"));
  await click(button("novoPedido.pay.cash"));
  await waitFor(() => $("#np-cash-first"), "as notas do dinheiro nao apareceram");
  await settle(60);
  assert.ok($("#np-pay-compact") === null && $(".np-payopts"), "a forma cedeu com o dinheiro aberto");
  assert.ok(dock.querySelector("#np-note-btn"), "a Observacao cedeu com o dinheiro aberto");
  assert.ok(!lines().contains(dock) && dock.contains($("#np-total")) && dock.contains($(".np-primary")), "o total ou o botao entraram na regiao que rola");
  assert.ok($(".np-more") === null, "a comanda voltou a paginar as linhas");
  await view.unmount();
});
