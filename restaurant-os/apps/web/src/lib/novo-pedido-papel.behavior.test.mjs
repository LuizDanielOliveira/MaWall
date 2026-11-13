import assert from "node:assert/strict";
import test from "node:test";
import { click, input, waitFor } from "./test-support/component-harness.mjs";
import { $, $$, button, clearHeld, DESENHO_NOVO, key, setupNovoPedido, tile, unmountAll, waitOutcome } from "./test-support/novo-pedido-fixture.mjs";

/*
 * O PAGAMENTO NO PAPEL (revisao W0-W3, achados 33, 78 e 79).
 *
 * A comanda e o que o caixa e a cozinha leem: a forma que o cliente disse e o
 * "troco para" chegam nela como o #513 imprimia, com "Cobrar agora" ou
 * "Cobrar depois", com ou sem a permissao de receber. A nota nunca some
 * calada: abaixo do total ou com troco acima do teto da loja, o envio espera
 * e o "Falta" diz por que.
 */

test.beforeEach(() => {
  clearHeld();
  document.body.innerHTML = "";
});

test.afterEach(async () => {
  await unmountAll();
});

const BILL = { id: "bill-1", totalCents: 2890, paidCents: 0, status: "OPEN" };
const chip = (scope, text) => $$(`${scope} .np-chip`).find((element) => element.textContent === text);

test("78: 'Cobrar depois' guarda a forma que o cliente disse; com troco no balcao, o 'troco para' vai junto", async () => {
  const np = setupNovoPedido({ allowOverpayment: true });
  const view = await np.open();
  await click(tile("Batata Trufada"));
  // O balcao nasce em "Depois": a linha "Vai pagar com" e opcional.
  await waitFor(() => $("#np-later-dinheiro"), "a forma do Cobrar depois nao apareceu");
  assert.equal($(".np-falta")?.textContent ?? "", "", "a forma do Cobrar depois virou obrigatoria");
  await click($("#np-later-dinheiro"));
  assert.equal($("#np-later-dinheiro").getAttribute("aria-pressed"), "true");
  await waitFor(() => chip(".np-laterhow", "R$ 50"), "o 'troco para' nao apareceu");
  await click(chip(".np-laterhow", "R$ 50"));
  assert.match($(".np-primary").textContent, /novoPedido\.primary\.createAndProduce/);
  await click($(".np-primary"));
  await waitOutcome(np, 1);
  assert.deepEqual(np.calls.direct[0].body.payment, { paymentIntent: "CASH_ON_DELIVERY", cashTenderedCents: 5000 });
  assert.equal(np.calls.payments.length, 0, "Cobrar depois cobrou");
  await view.unmount();
});

test("78: trocar 'Cobrar agora' por 'Depois' nao apaga a forma; sem troco no balcao a nota nao vai", async () => {
  const np = setupNovoPedido();
  const view = await np.open();
  await click(tile("Batata Trufada"));
  await click(button("novoPedido.pay.card"));
  await click(button("novoPedido.pay.later"));
  assert.equal($("#np-later-cartao").getAttribute("aria-pressed"), "true", "o Depois apagou a forma escolhida");
  // Loja sem troco no balcao: dinheiro no Cobrar depois nao pergunta a nota.
  await click($("#np-later-dinheiro"));
  assert.ok($(".np-laterhow .np-cash") === null);
  await click($(".np-primary"));
  await waitOutcome(np, 1);
  assert.deepEqual(np.calls.direct[0].body.payment, { paymentIntent: "CASH_ON_DELIVERY", cashTenderedCents: null });
  await view.unmount();
});

test("78: sem a permissao de receber, a forma que o cliente disse vai na comanda", async () => {
  const np = setupNovoPedido({ receive: false });
  const view = await np.open();
  await click(tile("Batata Trufada"));
  assert.match($(".np-pay").textContent, /novoPedido\.pay\.noReceive/);
  await click($("#np-later-cartao"));
  assert.equal($("#np-later-cartao").getAttribute("aria-pressed"), "true");
  await click($(".np-primary"));
  await waitOutcome(np, 1);
  assert.deepEqual(np.calls.direct[0].body.payment, { paymentIntent: "CARD_ON_DELIVERY", cashTenderedCents: null });
  assert.equal(np.calls.payments.length, 0);
  await view.unmount();
});

test("33: retirada em dinheiro pergunta o 'troco para' quando a loja registra troco, e ele vai na comanda", async () => {
  const np = setupNovoPedido({ allowOverpayment: true });
  const view = await np.open();
  await click(button("novoPedido.channel.retirada"));
  await waitFor(() => $("#np-who-name"), "o passo 1 da retirada nao abriu");
  await input($("#np-who-name"), "Rita");
  await key($("#np-who-name"), { key: "Enter" });
  await waitFor(() => tile("Batata Trufada"), "o Enter nao foi aos itens");
  await click(tile("Batata Trufada"));
  await click(button("novoPedido.pay.cash"));
  await waitFor(() => chip(".np-cash", "R$ 50"), "a retirada nao perguntou o troco");
  await click(chip(".np-cash", "R$ 50"));
  // Comanda viva: a forma fica aberta, com o dinheiro e a nota marcados (sem o resumo).
  if (DESENHO_NOVO) {
    assert.equal(chip(".np-cash", "R$ 50").getAttribute("aria-checked"), "true");
    assert.match($(".np-payopt[aria-checked='true']").textContent, /novoPedido\.pay\.cash/);
  } else assert.match($(".np-pay-sum").textContent, /novoPedido\.pay\.sumPickupCashChange R\$ 50/);
  await click($(".np-primary"));
  await waitOutcome(np, 1);
  assert.deepEqual(np.calls.direct[0].body.payment, { paymentIntent: "CASH_ON_DELIVERY", cashTenderedCents: 5000 });
  await view.unmount();
});

test("33: retirada numa loja sem troco: dinheiro fecha na hora e a comanda diz valor exato", async () => {
  const np = setupNovoPedido();
  const view = await np.open();
  await click(button("novoPedido.channel.retirada"));
  await waitFor(() => $("#np-who-name"));
  await input($("#np-who-name"), "Rita");
  await key($("#np-who-name"), { key: "Enter" });
  await waitFor(() => tile("Batata Trufada"));
  await click(tile("Batata Trufada"));
  await click(button("novoPedido.pay.cash"));
  assert.ok($(".np-cash") === null, "perguntou um troco que a loja nao registra");
  if (DESENHO_NOVO) assert.match($(".np-payopt[aria-checked='true']").textContent, /novoPedido\.pay\.cash/);
  else assert.match($(".np-pay-sum").textContent, /novoPedido\.pay\.sumPickupCash/);
  await click($(".np-primary"));
  await waitOutcome(np, 1);
  assert.deepEqual(np.calls.direct[0].body.payment, { paymentIntent: "CASH_ON_DELIVERY", cashTenderedCents: null });
  await view.unmount();
});

test("79: Cobrar agora com troco acima do teto da loja: as notas ficam, o Falta diz o teto e nada sai", async () => {
  const np = setupNovoPedido({ allowOverpayment: true, directResults: [{ bill: BILL }] });
  const view = await np.open();
  await click(tile("Batata Trufada"));
  await click(button("novoPedido.pay.cash"));
  await input($("#np-cash-other"), "200");
  assert.match($(".np-falta").textContent, /novoPedido\.missing\.changeMax\s+R\$ 100,00/);
  assert.ok($$(".np-pay .np-msg").some((element) => /novoPedido\.pay\.changeMax R\$ 100,00/.test(element.textContent)));
  await click($(".np-primary"));
  assert.equal(np.calls.direct.length, 0, "saiu com a nota que o servidor recusaria (ou a comanda diria valor exato)");
  // Dentro do teto, a nota vai na comanda.
  await input($("#np-cash-other"), "100");
  assert.doesNotMatch($(".np-falta")?.textContent ?? "", /changeMax/);
  await click($(".np-primary"));
  await waitOutcome(np, 1);
  assert.deepEqual(np.calls.direct[0].body.payment, { paymentIntent: "CASH_ON_DELIVERY", cashTenderedCents: 10_000 });
  await view.unmount();
});
