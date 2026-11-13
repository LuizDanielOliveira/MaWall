import assert from "node:assert/strict";
import test from "node:test";
import { click, input, waitFor } from "./test-support/component-harness.mjs";
import { $, $$, button, clearHeld, DESENHO_NOVO, key, settle, setupNovoPedido, tile, unmountAll, waitOutcome } from "./test-support/novo-pedido-fixture.mjs";

/*
 * DINHEIRO E REGRAS DA FILIAL NO NOVO PEDIDO (revisao W0-W3, achados 22, 23,
 * 29, 31, 55 e 76).
 *
 * - Sobrepagamento vem das flags operacionais, como no Vender (o garcom de
 *   fabrica nao tem `settings.view`); sem as configuracoes o teto do troco e
 *   desconhecido e a tela nao barra (o servidor decide).
 * - Vale com "Cobrar agora" e recebido como a Conta e o Vender registram
 *   (VOUCHER), nunca criado e esquecido.
 * - Sem o preparo do servidor, a entrega nao promete horario.
 * - Item que a loja principal nao vende e que e de duas marcas pede a marca:
 *   o pedido nunca sai sem `brandId` (#500).
 */

test.beforeEach(() => {
  clearHeld();
  document.body.innerHTML = "";
});

test.afterEach(async () => {
  await unmountAll();
});

const BILL = { id: "bill-1", totalCents: 2890, paidCents: 0, status: "OPEN" };

test("garcom sem settings.view: sobrepagamento das flags; dinheiro R$ 50 vai como 'troco para' e e recebido inteiro", async () => {
  const np = setupNovoPedido({ settings: null, allowOverpayment: true, directResults: [{ bill: BILL }] });
  const view = await np.open();
  await click(tile("Batata Trufada"));
  await click($("#np-pay-first"));
  await waitFor(() => $("#np-cash-first"));
  await click(button("R$ 50", $(".np-cash")));
  await click($(".np-primary"));
  await waitOutcome(np, 1);
  assert.deepEqual(np.calls.direct[0].body.payment, { paymentIntent: "CASH_ON_DELIVERY", cashTenderedCents: 5000 });
  assert.deepEqual(np.calls.payments[0].body, { method: "CASH", amountCents: 5000 });
  await view.unmount();
});

test("vale com 'Cobrar agora' (vindo da entrega): o balcao cria e recebe o vale (VOUCHER), nunca cria e esquece", async () => {
  const np = setupNovoPedido({ delivery: true, acceptsVoucher: true, directResults: [{ bill: BILL }] });
  const view = await np.open();
  await click(tile("Batata Trufada"));
  // Balcao: dinheiro liga o "Cobrar agora".
  await click($("#np-pay-first"));
  await waitFor(() => $("#np-cash-first"));
  // Na entrega, o vale (a loja aceita).
  await click(button("novoPedido.channel.entrega"));
  await waitFor(() => button("novoPedido.pay.voucher"), "o vale nao apareceu na entrega");
  await click(button("novoPedido.pay.voucher"));
  await click(button("novoPedido.channel.balcao"));
  if (DESENHO_NOVO) {
    // Comanda viva (pagamento sempre aberto): o Vale e so da entrega; no
    // balcao a forma volta a vazia e o Vale nao vira um quinto botao.
    await waitFor(() => $(".np-pay .np-payopts"), "o pagamento do balcao nao abriu");
    assert.ok(button("novoPedido.pay.voucher") === undefined, "o Vale apareceu no balcao");
    assert.ok($(".np-pay .np-payopt[aria-checked='true']") === null, "a forma da entrega ficou marcada no balcao");
    // Sem forma o botao nao cria (nada de Vale invisivel no balcao).
    await click($(".np-primary"));
    await settle(60);
    assert.equal(np.calls.direct.length, 0, "o balcao criou sem forma depois do Vale da entrega");
    // O operador escolhe Dinheiro: cria e recebe em dinheiro, nunca o Vale.
    await click($("#np-pay-first"));
    await waitFor(() => $("#np-cash-first"), "o dinheiro nao abriu");
    await click(button("R$ 50", $(".np-cash")));
    await click($(".np-primary"));
    await waitOutcome(np, 1, "nao terminou de receber o dinheiro");
    assert.equal(np.calls.direct.length, 1);
    // Sem sobrepagamento na filial: recebe o total e devolve o troco.
    assert.deepEqual(np.calls.direct[0].body.payment, { paymentIntent: "CASH_ON_DELIVERY", cashTenderedCents: null });
    assert.deepEqual(np.calls.payments.map((call) => call.body), [{ method: "CASH", amountCents: 2890 }]);
    await view.unmount();
    return;
  }
  await waitFor(() => /novoPedido\.pay\.sumVoucher/.test($(".np-pay")?.textContent ?? ""), "o balcao nao disse que e vale");
  await click($(".np-primary"));
  await waitOutcome(np, 1, "nao terminou de receber o vale");
  assert.equal(np.calls.direct[0].body.payment.paymentIntent, "VOUCHER_ON_DELIVERY");
  assert.deepEqual(np.calls.payments.map((call) => call.body), [{ method: "VOUCHER", amountCents: 2890 }]);
  await view.unmount();
});

// So de 1280 px para cima (abaixo, desregistrado; nunca pulado).
if (DESENHO_NOVO) test("Comanda viva: a entrega com Vale cria com VOUCHER_ON_DELIVERY e nada e recebido na hora", { timeout: 20_000 }, async () => {
  const AGUIRRE = {
    id: "aguirre",
    label: "Rua Dom Aguirre, 1500",
    fullLabel: "Rua Dom Aguirre, 1500, Centro, Sorocaba, SP",
    lat: -23.51,
    lng: -47.46,
    precisionMeters: 8,
    street: "Rua Dom Aguirre",
    houseNumber: "1500",
    accuracy: "rooftop",
    numberMatched: true,
    kind: "address",
    postalCode: null,
    city: "Sorocaba",
    state: "SP",
    district: "Centro",
    distanceKm: 2.1,
    feeCents: 500,
    outOfRange: false,
  };
  const np = setupNovoPedido({ delivery: true, acceptsVoucher: true, search: () => [AGUIRRE] });
  const view = await np.open();
  await click(button("novoPedido.channel.entrega"));
  await waitFor(() => $("#np-phone"), "a folha da entrega nao abriu");
  await input($("#np-phone"), "15996302214");
  await input($("#np-name"), "Juliana Prado");
  await input($("#np-addr"), "rua aguirre");
  await settle(380);
  await waitFor(() => $("#np-addrlist .np-pop-item"), "a busca nao listou");
  await click($("#np-addrlist .np-pop-item"));
  await waitFor(() => $("#np-confirm"), "o Confirmar endereco nao apareceu");
  await click($("#np-confirm"));
  await waitFor(() => $("#np-go-menu"), "a taxa nao chegou");
  await click($("#np-go-menu"));
  await waitFor(() => tile("Batata Trufada"), "nao seguiu aos itens");
  await click(tile("Batata Trufada"));
  await waitFor(() => button("novoPedido.pay.voucher"), "o Vale nao apareceu na entrega");
  await click(button("novoPedido.pay.voucher"));
  await click($(".np-primary"));
  await waitFor(() => np.calls.delivery.length === 1, "a entrega com Vale nao foi criada");
  await waitOutcome(np, 1, "a entrega com Vale nao fechou");
  assert.deepEqual(np.calls.delivery[0].body.payment, { paymentIntent: "VOUCHER_ON_DELIVERY", cashTenderedCents: null });
  assert.equal(np.calls.direct.length, 0);
  assert.equal(np.calls.payments.length, 0, "a entrega com Vale recebeu na hora");
  assert.equal(np.outcomes[0].kind, "created");
  await view.unmount();
});

test("entrega sem o preparo do servidor: nada de horario prometido ('Chega ~'); com o preparo, o horario volta", async () => {
  const AGUIRRE = {
    id: "aguirre",
    label: "Rua Dom Aguirre, 1500",
    fullLabel: "Rua Dom Aguirre, 1500, Centro, Sorocaba, SP",
    lat: -23.51,
    lng: -47.46,
    precisionMeters: 8,
    street: "Rua Dom Aguirre",
    houseNumber: "1500",
    accuracy: "rooftop",
    numberMatched: true,
    kind: "address",
    postalCode: null,
    city: "Sorocaba",
    state: "SP",
    district: "Centro",
    distanceKm: 2.1,
    feeCents: 500,
    outOfRange: false,
  };
  for (const prepMinutes of [null, { min: 20, max: 30 }]) {
    clearHeld();
    document.body.innerHTML = "";
    const np = setupNovoPedido({
      delivery: true,
      search: () => [AGUIRRE],
      intake: { features: [], store: null, prepMinutes, brands: [] },
    });
    const view = await np.open();
    await click(button("novoPedido.channel.entrega"));
    await waitFor(() => $("#np-phone"));
    await input($("#np-phone"), "15996302214");
    await input($("#np-name"), "Juliana Prado");
    await input($("#np-addr"), "rua aguirre");
    await settle(380);
    await waitFor(() => $("#np-addrlist .np-pop-item"));
    await click($("#np-addrlist .np-pop-item"));
    await click($("#np-confirm"));
    await waitFor(() => /novoPedido\.totals\.fee R\$ 5,00/.test($(".np-totals")?.textContent ?? ""), "a taxa nao chegou");
    // Comanda viva: a previsao mora no rotulo do cartao "para quem".
    const text = $(DESENHO_NOVO ? ".npk-wt" : ".np-extras")?.textContent ?? "";
    if (prepMinutes) assert.match(text, /novoPedido\.extras\.arrives/, "com o preparo, o horario devia aparecer");
    else {
      assert.doesNotMatch(text, /novoPedido\.extras\.arrives/, "prometeu horario sem o preparo do servidor");
      assert.match(text, /novoPedido\.extras\.deliverNow/);
    }
    await view.unmount();
  }
});

test("item fora da loja principal e de duas marcas: pede a marca e nunca sai sem brandId (#500)", async () => {
  const hidden = {
    id: "pizzas",
    name: "Pizzas",
    sortOrder: 3,
    isActive: true,
    mainStoreHidden: true,
    brands: [{ brandId: "b-sabor" }, { brandId: "b-dom" }],
  };
  const pizza = {
    id: "calabresa",
    name: "Pizza Calabresa",
    priceCents: 4500,
    isActive: true,
    isAvailable: true,
    sortOrder: 0,
    categoryId: "pizzas",
    category: hidden,
    kitchenStationId: "k",
    kitchenStation: { id: "k", isActive: true },
    modifierGroups: [],
  };
  const np = setupNovoPedido({
    products: [pizza],
    intake: {
      features: [],
      store: null,
      prepMinutes: null,
      brands: [
        { id: "b-sabor", name: "Sabor" },
        { id: "b-dom", name: "Dom" },
      ],
    },
  });
  const view = await np.open();
  await click(tile("Pizza Calabresa"));
  await click($(".np-primary"));
  assert.equal(np.calls.direct.length, 0, "saiu sem marca um item que a principal nao vende");
  assert.match($("#np-falta").textContent, /novoPedido\.missing\.pickBrand/);
  if (DESENHO_NOVO) {
    // >= 1280 px (Comanda viva): as marcas sao botoes no cabecalho.
    await click($$(".npc-brands button").find((element) => /Sabor/.test(element.textContent)));
  } else {
    await click($("#np-brand"));
    const sabor = await waitFor(() => $$(".np-pop button").find((element) => /Sabor/.test(element.textContent)), "a escolha da marca nao abriu");
    void sabor;
    await click($$(".np-pop button").find((element) => /Sabor/.test(element.textContent)));
  }
  await click($(".np-primary"));
  await waitOutcome(np, 1);
  assert.equal(np.calls.direct[0].body.brandId, "b-sabor");
  await view.unmount();
});

/*
 * A1 (critico, 09/11/2026): O "OUTRO VALOR" DO DINHEIRO LE COMO O VENDER.
 *
 * `text.replace(/\./g, "")` apagava o ponto: "10.5" virava R$ 105,00 e o troco
 * de R$ 98,00 era gravado; "50.50" virava R$ 5.050,00. Agora o parser da casa
 * (money-core): "10,5", "10,50" e "1.000,00" valem; "10.5" e "50.50" numa
 * loja de virgula sao ambiguos, ficam recusados no proprio campo e nunca sao
 * cobrados.
 */
async function otherCash(text) {
  await click(tile("Coca-Cola Lata"));
  await click($("#np-pay-first"));
  await waitFor(() => $("#np-cash-other"), "o Outro nao apareceu");
  await input($("#np-cash-other"), text);
}

const COCA_BILL = { id: "bill-1", totalCents: 800, paidCents: 0, status: "OPEN" };

for (const ambiguous of ["10.5", "50.50"]) {
  test(`A1: "${ambiguous}" no Outro e recusado no campo e nunca cobrado`, async () => {
    const np = setupNovoPedido({ allowOverpayment: true, directResults: [{ bill: COCA_BILL }] });
    const view = await np.open();
    await otherCash(ambiguous);
    // Nada vira valor: sem troco desenhado e sem o teto como desculpa (antes
    // "50.50" virava R$ 5.050,00 e so o "Troco maximo" barrava).
    assert.doesNotMatch($(".np-pay").textContent, /R\$ 98|R\$ 5\.0|5042|9700|novoPedido\.pay\.changeMax/);
    await key($("#np-cash-other"), { key: "Enter" });
    assert.equal($("#np-cash-other").getAttribute("aria-invalid"), "true");
    assert.match($(".np-pay").textContent, /novoPedido\.pay\.otherFormat R\$ 10,50/);
    assert.doesNotMatch($(".np-pay").textContent, /novoPedido\.pay\.changeMax/);
    await click($(".np-primary"));
    await settle(60);
    assert.equal(np.calls.direct.length, 0, "criou o pedido com um valor ambiguo");
    assert.equal(np.calls.payments.length, 0, "cobrou um valor ambiguo");
    assert.ok(document.activeElement === $("#np-cash-other"), "o Falta nao levou ao campo recusado");
    await view.unmount();
  });
}

for (const [typed, cents] of [["10,5", 1050], ["10,50", 1050]]) {
  test(`A1: "${typed}" vale R$ 10,50 e o troco e R$ 2,50`, async () => {
    const np = setupNovoPedido({ allowOverpayment: true, directResults: [{ bill: COCA_BILL }] });
    const view = await np.open();
    await otherCash(typed);
    assert.equal($("#np-cash-other").getAttribute("aria-invalid"), null);
    await click($(".np-primary"));
    await waitOutcome(np, 1);
    assert.deepEqual(np.calls.payments[0].body, { method: "CASH", amountCents: cents });
    assert.equal(np.calls.direct[0].body.payment.cashTenderedCents, cents);
    assert.match(np.outcomes[0].feedback, /novoPedido\.landed\.change R\$ 2,50/);
    await view.unmount();
  });
}

test('A1: "1.000,00" e mil reais (milhar com ponto): passa do teto do troco e o campo diz o teto', async () => {
  const np = setupNovoPedido({ allowOverpayment: true, directResults: [{ bill: COCA_BILL }] });
  const view = await np.open();
  await otherCash("1.000,00");
  // Lido como R$ 1.000,00 (e nao R$ 1,00, que seria "falta"): troco acima do teto.
  assert.match($(".np-pay").textContent, /novoPedido\.pay\.changeMax R\$ 100,00/);
  assert.doesNotMatch($(".np-pay").textContent, /novoPedido\.pay\.otherFormat/);
  await click($(".np-primary"));
  await settle(60);
  assert.equal(np.calls.direct.length, 0);
  await view.unmount();
});
