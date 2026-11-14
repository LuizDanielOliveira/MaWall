import assert from "node:assert/strict";
import test from "node:test";
import { click, waitFor } from "./test-support/component-harness.mjs";
import { $, $$, button, clearHeld, DESENHO_NOVO, product, settle, setupNovoPedido, tile, unmountAll } from "./test-support/novo-pedido-fixture.mjs";

/*
 * M2 (critico, 09/11/2026): A SACOLA MOSTRA PELO MENOS 4 LINHAS.
 *
 * No fluxo padrao do balcao a 1366 x 768, a forma de pagar (as quatro
 * opcoes e o "Vai pagar com") comia a lista: 2 de 5 linhas a vista ("3
 * acima"), 1 de 5 com o dinheiro aberto. O prototipo (A4) pede ao menos 4.
 * Agora, sem o minimo a vista, a forma vira uma linha (como com a observacao
 * aberta, 68); "Trocar" a abre inteira enquanto o operador mexe nela; e o
 * que falta da forma (o Falta) a deixa sempre inteira.
 *
 * O jsdom nao mede: aqui cada linha tem 49 px, a forma inteira 170 e a linha
 * dela 44, e lista + forma dividem 290 px (2 linhas com a forma inteira, 5
 * com a linha).
 */
const LINE = 49;
const FULL = 170;
const COMPACT = 44;
const SPACE = 290;
const proto = window.HTMLElement.prototype;
const baseClientHeight = Object.getOwnPropertyDescriptor(proto, "clientHeight");
Object.defineProperty(proto, "offsetHeight", {
  configurable: true,
  get() {
    if (this.hasAttribute("data-line")) return LINE;
    if (this.id === "np-pay-compact") return COMPACT;
    if (this.classList.contains("np-pay")) return FULL;
    return 0;
  },
});
Object.defineProperty(proto, "clientHeight", {
  configurable: true,
  get() {
    if (this.classList.contains("np-lines")) {
      const pay = this.parentElement?.querySelector(".np-pay, #np-pay-compact");
      return SPACE - (pay ? pay.offsetHeight : 0);
    }
    return baseClientHeight.get.call(this);
  },
});

const FIVE = [
  product("coca", "Coca-Cola Lata", 800),
  product("guarana", "Guarana Lata", 700),
  product("rustica", "Batata Rustica", 2190),
  product("onion", "Onion Rings", 2400),
  product("mandioca", "Mandioca Frita", 2300),
];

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
});

test.afterEach(async () => {
  await unmountAll();
});

const visibleLines = () => $$(".np-lines [data-line]:not([data-off])").length;

testSacola("M2: com 5 itens, a forma vira uma linha e as 5 linhas ficam a vista (antes: 2 e '3 acima')", async () => {
  const np = setupNovoPedido({ products: FIVE });
  const view = await np.open();
  for (const item of FIVE) await click(tile(item.name));
  await settle(60);
  await waitFor(() => $("#np-pay-compact"), "a forma nao virou uma linha");
  assert.ok($(".np-pay") === null);
  assert.equal(visibleLines(), 5, "a sacola nao mostrou as 5 linhas");
  assert.ok($(".np-more") === null, "sobrou o 'N acima'");
  // A linha diz a forma de agora (cobrar depois, o padrao do balcao).
  assert.match($("#np-pay-compact").textContent, /novoPedido\.conferir\.payLater/);
  await view.unmount();
});

testSacola("M2: 'Trocar' abre a forma inteira enquanto o operador mexe nela; saindo, volta a linha", async () => {
  const np = setupNovoPedido({ products: FIVE });
  const view = await np.open();
  for (const item of FIVE) await click(tile(item.name));
  await waitFor(() => $("#np-pay-compact"), "a forma nao virou uma linha");
  await click($("#np-pay-compact #np-pay-first"));
  await waitFor(() => $(".np-payopts"), "o Trocar nao abriu a forma inteira");
  await waitFor(() => $(".np-payopts")?.contains(document.activeElement), "o foco nao foi para as opcoes");
  // Escolhe Pix: a forma esta resolvida; o foco sai para o cardapio e ela
  // volta a ser a linha, agora dizendo Pix.
  await click(button("novoPedido.pay.pix"));
  // O foco segue na forma (o "Trocar" do resumo); enquanto isso ela e inteira.
  await waitFor(() => $(".np-paywrap")?.contains(document.activeElement), "o foco saiu da forma");
  assert.ok($("#np-pay-compact") === null);
  tile("Coca-Cola Lata").focus();
  await settle(60);
  await waitFor(() => $("#np-pay-compact"), "a forma nao voltou a ser a linha");
  assert.match($("#np-pay-compact").textContent, /novoPedido\.pay|Pix|pix/i);
  assert.equal(visibleLines(), 5);
  await view.unmount();
});

testSacola("M2: com 2 itens a lista cabe: a forma fica inteira", async () => {
  const np = setupNovoPedido({ products: FIVE });
  const view = await np.open();
  await click(tile("Coca-Cola Lata"));
  await click(tile("Onion Rings"));
  await settle(60);
  assert.ok($(".np-payopts"), "a forma encolheu sem precisar");
  assert.ok($("#np-pay-compact") === null);
  assert.equal(visibleLines(), 2);
  await view.unmount();
});

testSacola("M2: o que falta da forma a deixa inteira, mesmo apertada (o Falta leva as opcoes)", async () => {
  const np = setupNovoPedido({ products: FIVE });
  const view = await np.open();
  for (const item of FIVE) await click(tile(item.name));
  await waitFor(() => $("#np-pay-compact"), "a forma nao virou uma linha");
  // Cobrar agora em dinheiro, sem dizer quanto: falta o valor.
  await click($("#np-pay-compact #np-pay-first"));
  await waitFor(() => $(".np-payopts"));
  await click(button("novoPedido.pay.cash"));
  await waitFor(() => $(".np-paywrap")?.contains(document.activeElement), "o foco saiu da forma");
  tile("Coca-Cola Lata").focus();
  await settle(60);
  assert.ok($(".np-payopts"), "com o valor faltando, a forma encolheu e escondeu as notas");
  assert.ok($("#np-cash-first"), "as notas do dinheiro sumiram");
  await view.unmount();
});

/*
 * M2 na Comanda viva (de 1280 px para cima, decisao 7): as linhas ROLAM, entao
 * as 5 ficam na lista (nenhuma escondida, sem "N acima") e a forma de pagar
 * fica inteira, sem virar uma linha.
 */
if (DESENHO_NOVO) test("M2 na Comanda viva: com 5 itens as 5 linhas ficam na regiao que rola, sem 'N acima', e a forma fica inteira", async () => {
  const np = setupNovoPedido({ products: FIVE });
  const view = await np.open();
  for (const item of FIVE) await click(tile(item.name));
  await settle(60);
  const lines = $(".npk-lines");
  assert.ok(lines, "as linhas nao sao a regiao que rola");
  await waitFor(() => lines.querySelectorAll(".np-line[data-k]").length === 5, "as 5 linhas nao entraram");
  assert.equal(visibleLines(), 5, "alguma linha saiu da lista");
  assert.ok($(".np-more") === null, "a comanda voltou a dizer 'N acima'");
  assert.ok($("#np-pay-compact") === null, "a forma virou uma linha na Comanda viva");
  assert.equal($(".npk-dock")?.querySelectorAll(".np-payopts .np-payopt").length, 4, "a forma nao ficou inteira");
  await view.unmount();
});
