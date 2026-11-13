import assert from "node:assert/strict";
import test from "node:test";
import { act, click, input, waitFor } from "./test-support/component-harness.mjs";
import { $, $$, button, clearHeld, DESENHO_NOVO, key, settle, setupNovoPedido, tile, unmountAll, waitOutcome } from "./test-support/novo-pedido-fixture.mjs";

/*
 * A ENTREGA DENTRO DO "NOVO PEDIDO" (W3, 09/11/2026).
 *
 * Porta as provas de `address-precision.behavior` (o modal antigo de entrega
 * e o `AddressPicker`) para o passo 1 do modal novo, e prende o que a critica
 * do prototipo achou:
 * - cotacao atrasada de um ponto velho nunca substitui a da casa nova;
 * - endereco interpolado (o mapa achou a rua, nao a porta) pede conferencia;
 * - sem numero pede o numero ou "Sem numero" explicito (A1: o campo #np-num
 *   existe e recebe o foco; tres "Trocar" deixam um cartao e nenhum id
 *   repetido);
 * - criar so com endereco revisado + cotacao pronta + forma de pagamento;
 * - cotacao que falhou: "Tentar de novo" e nunca taxa zero;
 * - cliente salvo: o ultimo endereco e cotado pelo ponto, sem nova busca;
 * - fora da area: "Virar retirada" mantem a sacola; "Entregar mesmo assim"
 *   so para quem libera, com motivo;
 * - `POST /delivery` com a chave do rascunho (a mesma ao tentar de novo);
 * - o passo NUNCA muda sozinho: ir para os itens e sempre um gesto (Enter no
 *   ultimo campo, "Ir para os itens", o cliente salvo aceito). Quem digita a
 *   referencia com pausas, com a cotacao chegando no meio, continua no campo.
 */

test.beforeEach(() => {
  clearHeld();
  document.body.innerHTML = "";
});

test.afterEach(async () => {
  await unmountAll();
});

const candidate = (id, street, houseNumber, extra = {}) => ({
  id,
  label: houseNumber ? `${street}, ${houseNumber}` : street,
  fullLabel: `${street}${houseNumber ? `, ${houseNumber}` : ""}, Centro, Sorocaba, SP`,
  lat: -23.51,
  lng: -47.46,
  precisionMeters: 8,
  street,
  houseNumber,
  accuracy: houseNumber ? "rooftop" : null,
  numberMatched: houseNumber ? true : null,
  kind: houseNumber ? "address" : "street",
  postalCode: null,
  city: "Sorocaba",
  state: "SP",
  district: "Centro",
  distanceKm: 2.1,
  feeCents: 500,
  outOfRange: false,
  ...extra,
});

const AGUIRRE = candidate("aguirre", "Rua Dom Aguirre", "1500");
const IPATINGA = candidate("ipatinga", "Estrada do Ipatinga", null, { lat: -23.6, lng: -47.5 });

async function openDelivery(options = {}) {
  const np = setupNovoPedido({
    delivery: true,
    search: (query) => (/ipatinga/i.test(query) ? [IPATINGA] : /aguirre/i.test(query) ? [AGUIRRE] : []),
    ...options,
  });
  const view = await np.open();
  await click(button("novoPedido.channel.entrega"));
  await waitFor(() => $("#np-phone"), "o passo 1 da entrega nao abriu");
  return { np, view };
}

async function typeAddress(text) {
  await input($("#np-addr"), text);
  await settle(380);
  await waitFor(() => $("#np-addrlist .np-pop-item"), `a busca por "${text}" nao listou`);
}

async function fillName(name = "Juliana Prado") {
  await input($("#np-name"), name);
}

test("A1: endereco sem numero mostra o Numero e poe o foco nele; Enter so confirma com numero", async () => {
  const { np, view } = await openDelivery();
  await fillName();
  await typeAddress("estrada ipatinga");
  await key($("#np-addr"), { key: "Enter" });
  await waitFor(() => $("#np-num"), "o campo Numero nao existe depois de escolher o endereco");
  await waitFor(() => document.activeElement?.id === "np-num", "o foco nao foi para o Numero");
  assert.equal($$("#np-addr").length, 0, "a busca velha continua na tela");
  assert.equal($$(".np-addr-card").length, 1);
  // Sem numero, confirmar nao cota: pede o numero (ou "Sem numero").
  await key($("#np-num"), { key: "Enter" });
  assert.equal(np.calls.quotes.length, 0, "cotou sem numero");
  assert.equal($("#np-num").getAttribute("aria-invalid"), "true");
  await view.unmount();
});

test("A1: tres 'Trocar' deixam um cartao, uma busca e nenhum id repetido", async () => {
  const { view } = await openDelivery();
  for (let round = 0; round < 3; round += 1) {
    await typeAddress(round % 2 ? "rua aguirre" : "estrada ipatinga");
    await click($("#np-addrlist .np-pop-item"));
    await waitFor(() => $(".np-addr-card"), "o cartao nao apareceu");
    await click($("#np-addr-change"));
    await waitFor(() => $("#np-addr"), "a busca nao voltou");
  }
  await typeAddress("rua aguirre");
  await click($("#np-addrlist .np-pop-item"));
  await waitFor(() => $(".np-addr-card"));
  assert.equal($$(".np-addr-card").length, 1);
  assert.equal($$("#np-addr").length, 0);
  const ids = $$("[id]").map((element) => element.id);
  const repeated = ids.filter((id, index) => ids.indexOf(id) !== index);
  assert.deepEqual(repeated, [], `ids repetidos: ${repeated.join(", ")}`);
  await view.unmount();
});

test("interpolado pede conferencia; 'Sem numero' e explicito; conferido, cota pelo ponto", async () => {
  const { np, view } = await openDelivery();
  await fillName();
  await typeAddress("estrada ipatinga");
  await click($("#np-addrlist .np-pop-item"));
  await waitFor(() => $("#np-num"));
  await click($(".np-numrow input[type='checkbox']"));
  assert.equal($("#np-num").disabled, true, "Sem numero nao travou o Numero");
  // A rua (sem a porta) e aproximada: confirmar pede a conferencia.
  await waitFor(() => $("#np-approx"), "o aproximado nao pediu conferencia");
  await click($("#np-confirm"));
  assert.equal(np.calls.quotes.length, 0, "cotou sem conferir o aproximado");
  await click($("#np-approx"));
  await click($("#np-confirm"));
  await waitFor(() => np.calls.quotes.length === 1, "nao cotou depois de conferido");
  assert.deepEqual(np.calls.quotes[0].point, { lat: IPATINGA.lat, lng: IPATINGA.lng });
  assert.match(np.calls.quotes[0].label, /^Estrada do Ipatinga, S\/N/);
  await view.unmount();
});

test("cotacao atrasada de um ponto velho nunca substitui a da casa nova", async () => {
  let releaseFirst;
  const { np, view } = await openDelivery({
    quote: (label, point, n) =>
      n === 1
        ? new Promise((done) =>
            (releaseFirst = () =>
              done({ lat: point.lat, lng: point.lng, label, distanceKm: 9.9, feeCents: 1200, outOfRange: false, originConfigured: true, estimated: false, etaMinutes: 30, geometry: null, zoneIndex: 2, maxKm: 10, courierPay: null })),
          )
        : { lat: point.lat, lng: point.lng, label, distanceKm: 2.4, feeCents: 500, outOfRange: false, originConfigured: true, estimated: false, etaMinutes: 12, geometry: null, zoneIndex: 0, maxKm: 10, courierPay: null },
  });
  await fillName();
  await typeAddress("rua aguirre");
  await click($("#np-addrlist .np-pop-item"));
  await click($("#np-confirm"));
  await waitFor(() => np.calls.quotes.length === 1);
  // O caixa troca o numero antes da primeira resposta: a casa e outra.
  await input($("#np-num"), "1600");
  await click($("#np-approx"));
  await click($("#np-confirm"));
  await waitFor(() => np.calls.quotes.length === 2);
  // A taxa fica na sacola (que o largo mostra ao lado do passo 1).
  await waitFor(() => /novoPedido\.totals\.fee R\$ 5,00/.test($(".np-totals")?.textContent ?? ""), "a taxa nova nao chegou");
  releaseFirst();
  await settle(30);
  const fee = $(".np-totals").textContent;
  assert.match(fee, /R\$ 5,00/, `a taxa velha venceu: ${fee}`);
  assert.doesNotMatch(fee, /12,00/);
  await view.unmount();
});

test("cotacao que falhou: 'Tentar de novo', nunca taxa zero, e o botao nao cria", async () => {
  let fail = true;
  const { np, view } = await openDelivery({
    quote: () => (fail ? new Error("timeout") : undefined),
  });
  await click(button("novoPedido.channel.balcao"));
  await click(tile("Batata Trufada"));
  await click(button("novoPedido.channel.entrega"));
  await waitFor(() => $("#np-phone"));
  await fillName();
  await typeAddress("rua aguirre");
  await click($("#np-addrlist .np-pop-item"));
  await click($("#np-confirm"));
  await waitFor(() => $("#np-quote-retry"), "a falha da cotacao nao ofereceu Tentar de novo");
  assert.match($(".np-totals").textContent, /novoPedido\.totals\.feeRetry/);
  assert.doesNotMatch($(".np-totals").textContent, /novoPedido\.totals\.fee R\$ 0,00/);
  await click($(".np-primary"));
  assert.equal(np.calls.delivery.length, 0, "criou sem taxa");
  fail = false;
  await click($("#np-quote-retry"));
  await waitFor(() => /R\$ 5,00/.test($(".np-fee")?.textContent ?? ""), "Tentar de novo nao cotou");
  await view.unmount();
});

test("criar: so com endereco revisado + taxa pronta + forma; corpo, ponto e chave fixa", async () => {
  const { np, view } = await openDelivery({
    intake: { features: ["item-notes", "delivery-note"], store: null, prepMinutes: { min: 20, max: 30 }, brands: [] },
    deliveryResults: [{ error: Object.assign(new Error("rede"), { status: 0 }) }],
  });
  await input($("#np-phone"), "15996302214");
  await fillName();
  await typeAddress("rua aguirre");
  await click($("#np-addrlist .np-pop-item"));
  await input($("#np-compl"), "Apto 12");
  await input($("#np-ref"), "portao azul");
  await click($("#np-confirm"));
  await waitFor(() => /novoPedido\.totals\.fee R\$ 5,00/.test($(".np-totals")?.textContent ?? ""), "a taxa nao chegou");
  // Cliente pronto: o passo continua o mesmo ate o gesto ("Ir para os itens").
  assert.equal(tile("Batata Trufada"), undefined, "o passo mudou sozinho");
  await click($("#np-go-menu"));
  await waitFor(() => tile("Batata Trufada"), "nao seguiu para os itens");
  // Sem itens e sem forma o botao nao cria.
  await click($(".np-primary"));
  assert.equal(np.calls.delivery.length, 0);
  await click(tile("Batata Trufada"));
  await click($(".np-primary"));
  assert.equal(np.calls.delivery.length, 0, "criou sem a forma de pagamento");
  await click(button("novoPedido.pay.card"));
  await click($(".np-primary"));
  await waitFor(() => np.calls.delivery.length === 1, "nao criou");
  const sent = np.calls.delivery[0];
  // O numero conferido e o que foi cotado (72).
  assert.match(np.calls.quotes.at(-1).label, /^Rua Dom Aguirre, 1500/);
  assert.equal(sent.body.customerName, "Juliana Prado");
  assert.equal(sent.body.phone, "15996302214");
  assert.equal(sent.body.address, "Rua Dom Aguirre, 1500 — Apto 12, Centro, Sorocaba, SP · Ref.: portao azul");
  assert.equal(sent.body.lat, AGUIRRE.lat);
  assert.equal(sent.body.lng, AGUIRRE.lng);
  assert.deepEqual(sent.body.payment, { paymentIntent: "CARD_ON_DELIVERY", cashTenderedCents: null });
  assert.deepEqual(sent.body.items, [{ productId: "trufada", qty: 1 }]);
  assert.ok(sent.key, "sem chave de idempotencia");
  // A rede caiu: Tentar de novo reenvia o MESMO corpo com a MESMA chave.
  await waitFor(() => $("#np-falta.np-err, .np-falta")?.textContent.includes("novoPedido.submit.unknown"), "o incerto nao apareceu");
  await click($(".np-primary"));
  await waitFor(() => np.calls.delivery.length === 2);
  assert.equal(np.calls.delivery[1].key, sent.key);
  assert.deepEqual(np.calls.delivery[1].body, sent.body);
  await waitOutcome(np, 1, "a entrega criada nao fechou o modal");
  assert.equal(np.outcomes[0].kind, "created");
  assert.equal(np.outcomes[0].orderId, "order-9");
  await view.unmount();
});

test("cliente salvo: Enter aceita e o ultimo endereco e cotado pelo ponto, sem nova busca", async () => {
  const { np, view } = await openDelivery({
    customers: [
      {
        id: "c-gustavo",
        name: "Gustavo Reis",
        phone: "15998124410",
        lastDelivery: { label: "Rua Dom Aguirre, 1500, Santa Rosalia, Sorocaba", lat: -23.49, lng: -47.44, at: "2026-11-01T12:00:00.000Z" },
      },
    ],
  });
  await input($("#np-phone"), "159981");
  await settle(300);
  await waitFor(() => $("#np-sug .np-pop-item"), "o cliente salvo nao apareceu");
  await key($("#np-phone"), { key: "Enter" });
  // Aceitar o cartao e o gesto de seguir: o endereco salvo ja esta confirmado.
  await waitFor(() => tile("Batata Trufada"), "aceitar o cliente salvo nao seguiu para os itens");
  await waitFor(() => np.calls.quotes.length === 1, "o endereco salvo nao foi cotado");
  assert.deepEqual(np.calls.quotes[0].point, { lat: -23.49, lng: -47.44 });
  assert.equal(np.calls.searches.length, 0, "buscou de novo o endereco salvo");
  await waitFor(() => $("#np-who-sum")?.hasAttribute("data-done"), "o resumo na sacola nao fechou o cliente");
  assert.match($("#np-who-sum").textContent, /Gustavo Reis/);
  assert.match($("#np-who-sum").textContent, /Rua Dom Aguirre/);
  await view.unmount();
});

test("B6 (critico): a sugestao de cliente salvo mostra a rua e o numero numa linha propria, inteira; o telefone depois", async () => {
  const { view } = await openDelivery({
    customers: [
      {
        id: "c-gustavo",
        name: "Gustavo Reis",
        phone: "15988881005",
        lastDelivery: { label: "Rua Humberto de Campos, 120 \u2014 Apto 3, Centro, Sorocaba", lat: -23.49, lng: -47.44, at: "2026-11-01T12:00:00.000Z" },
      },
    ],
  });
  await input($("#np-phone"), "159888");
  await settle(300);
  await waitFor(() => $("#np-sug .np-pop-item"), "o cliente salvo nao apareceu");
  const item = $("#np-sug .np-pop-item");
  const [street, phone] = [...item.querySelectorAll(".np-tx small")];
  // A rua inteira com o numero (a FitStreet abrevia e quebra antes de cortar).
  assert.ok(street.classList.contains("np-addrline"));
  assert.equal(street.textContent, "Rua Humberto de Campos, 120");
  assert.equal(phone.textContent, "(15) 98888-1005");
  await view.unmount();
});

test("fora da area: 'Virar retirada' mantem a sacola; sem permissao, so gerente libera", async () => {
  const out = (label, point) => ({ lat: point.lat, lng: point.lng, label, distanceKm: 12.4, feeCents: 1200, outOfRange: true, originConfigured: true, estimated: false, etaMinutes: 35, geometry: null, zoneIndex: -1, maxKm: 10, courierPay: null });
  const { view } = await openDelivery({ quote: out });
  await click(button("novoPedido.channel.balcao"));
  await click(tile("Coca-Cola Lata"));
  await click(button("novoPedido.channel.entrega"));
  await waitFor(() => $("#np-phone"));
  await fillName();
  await typeAddress("rua aguirre");
  await click($("#np-addrlist .np-pop-item"));
  await click($("#np-confirm"));
  await waitFor(() => $("#np-out-first"), "o fora da area nao apareceu");
  assert.equal(button("novoPedido.entrega.force"), undefined, "quem nao libera viu Entregar mesmo assim");
  assert.ok($(".np-lockline"), "faltou o aviso de que so gerente libera");
  await click($("#np-out-first"));
  assert.equal($(".np-seg [aria-checked='true']").textContent.includes("novoPedido.channel.retirada"), true);
  assert.match($(".np-lines").textContent, /Coca-Cola Lata/);
  // Comanda viva: a retirada mostra o nome no proprio campo do cartao da comanda.
  assert.match(DESENHO_NOVO ? $("#np-who-name").value : $("#np-who-sum").textContent, /Juliana Prado/, "virar retirada perdeu o nome");
  await view.unmount();
});

test("fora da area liberado: o motivo vai como outOfRangeReason e a taxa e a mais distante", async () => {
  const out = (label, point) => ({ lat: point.lat, lng: point.lng, label, distanceKm: 12.4, feeCents: 1200, outOfRange: true, originConfigured: true, estimated: false, etaMinutes: 35, geometry: null, zoneIndex: -1, maxKm: 10, courierPay: null });
  const { np, view } = await openDelivery({ quote: out, outOfRange: true });
  await click(button("novoPedido.channel.balcao"));
  await click(tile("Coca-Cola Lata"));
  await click(button("novoPedido.channel.entrega"));
  await waitFor(() => $("#np-phone"));
  await fillName();
  await typeAddress("rua aguirre");
  await click($("#np-addrlist .np-pop-item"));
  await click($("#np-confirm"));
  await waitFor(() => $("#np-out-first"));
  await click(button("novoPedido.entrega.force"));
  await waitFor(() => $("#np-reason"));
  await input($("#np-reason"), "Cliente antigo, gerente liberou");
  await click(button("novoPedido.pay.pix"));
  await click($(".np-primary"));
  await waitFor(() => np.calls.delivery.length === 1, "nao criou a entrega liberada");
  assert.equal(np.calls.delivery[0].body.outOfRangeReason, "Cliente antigo, gerente liberou");
  assert.match($(".np-totals").textContent, /R\$ 12,00/);
  await view.unmount();
});

test("a lista da busca so diz a distancia aproximada; a taxa e so do ponto escolhido, por rota", async () => {
  const { np, view } = await openDelivery();
  await typeAddress("rua aguirre");
  const item = $("#np-addrlist .np-pop-item");
  assert.match(item.querySelector(".np-end").textContent, /novoPedido\.entrega\.kmApprox/);
  assert.doesNotMatch(item.textContent, /R\$/, "a lista mostrou taxa como se fosse a final");
  assert.equal(np.calls.quotes.length, 0, "cotou antes de escolher e confirmar");
  await view.unmount();
});

test("trocar o endereco com a cotacao pendente: a resposta velha e descartada", async () => {
  let release;
  const { np, view } = await openDelivery({
    quote: (label, point) =>
      new Promise((done) =>
        (release = () =>
          done({ lat: point.lat, lng: point.lng, label, distanceKm: 5, feeCents: 1000, outOfRange: false, originConfigured: true, estimated: false, etaMinutes: 20, geometry: null, zoneIndex: 1, maxKm: 10, courierPay: null })),
      ),
  });
  await typeAddress("rua aguirre");
  await click($("#np-addrlist .np-pop-item"));
  await click($("#np-confirm"));
  await waitFor(() => np.calls.quotes.length === 1);
  await click($("#np-addr-change"));
  await waitFor(() => $("#np-addr"));
  release();
  await settle(30);
  assert.doesNotMatch($(".np-totals").textContent, /10,00/, "a taxa do endereco trocado voltou");
  assert.equal($(".np-fee"), null);
  await view.unmount();
});

test("so a rua: mover o pino nao certifica o numero; S/N e escolha explicita", async () => {
  const { np, view } = await openDelivery();
  await fillName();
  await typeAddress("estrada ipatinga");
  await click($("#np-addrlist .np-pop-item"));
  await waitFor(() => np.calls.map?.point, "o mapa nao recebeu o ponto");
  const { act } = await import("./test-support/component-harness.mjs");
  await act(async () => np.calls.map.onPinMove({ lat: -23.61, lng: -47.51 }));
  await click($("#np-confirm"));
  assert.equal(np.calls.quotes.length, 0, "o pino certificou uma porta sem numero");
  assert.equal($("#np-num").getAttribute("aria-invalid"), "true");
  await click($(".np-numrow input[type='checkbox']"));
  await click($("#np-confirm"));
  await waitFor(() => np.calls.quotes.length === 1, "S/N com o pino movido nao cotou");
  assert.deepEqual(np.calls.quotes[0].point, { lat: -23.61, lng: -47.51 }, "a cotacao nao usou o pino do operador");
  await view.unmount();
});

test("o passo nunca muda sozinho: digitar a referencia com pausas, com a cotacao chegando no meio", async () => {
  let release;
  const { np, view } = await openDelivery({
    quote: (label, point) =>
      new Promise((done) =>
        (release = () =>
          done({ lat: point.lat, lng: point.lng, label, distanceKm: 2.4, feeCents: 500, outOfRange: false, originConfigured: true, estimated: false, etaMinutes: 12, geometry: null, zoneIndex: 0, maxKm: 10, courierPay: null })),
      ),
  });
  const { act } = await import("./test-support/component-harness.mjs");
  await fillName();
  await typeAddress("rua aguirre");
  await click($("#np-addrlist .np-pop-item"));
  await click($("#np-confirm"));
  await waitFor(() => np.calls.quotes.length === 1, "nao cotou");
  const ref = $("#np-ref");
  await act(async () => ref.focus());
  for (const [index, typed] of ["po", "port", "portao", "portao az", "portao azul"].entries()) {
    await input($("#np-ref"), typed);
    // A resposta da cotacao chega no meio da digitacao.
    if (index === 2) release();
    await settle(index === 2 ? 60 : 450);
    assert.ok($(".np-client"), `o passo 1 sumiu depois de "${typed}"`);
    assert.equal(tile("Batata Trufada"), undefined, `o cardapio entrou sozinho depois de "${typed}"`);
    assert.equal(document.activeElement?.id, "np-ref", `o foco saiu da referencia depois de "${typed}"`);
  }
  assert.equal($("#np-ref").value, "portao azul");
  await waitFor(() => /R\$ 5,00/.test($(".np-fee")?.textContent ?? ""), "a taxa nao chegou");
  assert.equal(document.activeElement?.id, "np-ref", "a taxa pronta tirou o foco do campo");
  // Enter no ultimo campo do cliente e o gesto: agora sim, os itens.
  await key($("#np-ref"), { key: "Enter" });
  await waitFor(() => tile("Batata Trufada"), "Enter na referencia nao seguiu para os itens");
  await waitFor(() => document.activeElement?.id === "np-search", "o foco nao foi para a busca do cardapio");
  await view.unmount();
});

test("14/16: abrir a Entrega leva o foco ao Telefone (o passo chega sob demanda)", async () => {
  const { view } = await openDelivery();
  await waitFor(() => document.activeElement?.id === "np-phone", "o foco nao foi para o Telefone");
  await view.unmount();
});

test("19: Esc com a lista de enderecos aberta fecha so a lista; o texto e o foco ficam, e o Esc seguinte guarda", async () => {
  const { np, view } = await openDelivery();
  await typeAddress("rua aguirre");
  $("#np-addr").focus();
  await key($("#np-addr"), { key: "Escape" });
  assert.deepEqual(np.outcomes, [], "o Esc da lista pos o pedido em espera");
  assert.equal($("#np-addrlist"), null, "a lista continuou aberta");
  assert.equal($("#np-addr").value, "rua aguirre");
  assert.equal(document.activeElement?.id, "np-addr");
  await key($("#np-addr"), { key: "Escape" });
  if (DESENHO_NOVO) {
    // Comanda viva: o 2o Esc fecha a folha "Cliente e endereco" (volta aos
    // itens, nada se perde); o 3o guarda.
    await waitFor(() => !$("#np-addr") && tile("Batata Trufada"), "o segundo Esc nao fechou a folha");
    assert.deepEqual(np.outcomes, [], "o Esc da folha pos o pedido em espera");
    await key(document.activeElement ?? document.body, { key: "Escape" });
  }
  await waitFor(() => np.outcomes.length === 1, "o segundo Esc nao guardou");
  assert.equal(np.outcomes[0].kind, "held");
  await view.unmount();
});

test("39: o Conferir mostra a taxa da entrega no rodape", async () => {
  const { view } = await openDelivery();
  await input($("#np-phone"), "15996302214");
  await fillName();
  await typeAddress("rua aguirre");
  await click($("#np-addrlist .np-pop-item"));
  await click($("#np-confirm"));
  await waitFor(() => /novoPedido\.totals\.fee R\$ 5,00/.test($(".np-totals")?.textContent ?? ""), "a taxa nao chegou");
  await click($("#np-go-menu"));
  await waitFor(() => tile("Batata Trufada"));
  await click(tile("Batata Trufada"));
  await click($("#np-cartmenu"));
  const open = await waitFor(() => $$("button").find((element) => element.textContent.includes("novoPedido.cart.conferir")), "o Conferir nao apareceu no menu");
  void open;
  await click($$("button").find((element) => element.textContent.includes("novoPedido.cart.conferir")));
  await waitFor(() => $("#np-cf-fee"), "o Conferir nao mostrou a taxa");
  assert.match($("#np-cf-fee").textContent, /novoPedido\.totals\.fee R\$ 5,00/);
  await view.unmount();
});

async function createCashDelivery(result) {
  const { np, view } = await openDelivery({ deliveryResults: [{ result }] });
  await input($("#np-phone"), "15996302214");
  await fillName();
  await typeAddress("rua aguirre");
  await click($("#np-addrlist .np-pop-item"));
  await click($("#np-confirm"));
  await waitFor(() => /novoPedido\.totals\.fee R\$ 5,00/.test($(".np-totals")?.textContent ?? ""), "a taxa nao chegou");
  await click($("#np-go-menu"));
  await waitFor(() => tile("Batata Trufada"));
  await click(tile("Batata Trufada"));
  await click(button("novoPedido.pay.cash"));
  await waitFor(() => $$(".np-cash .np-chip").find((element) => element.textContent === "R$ 50"), "sem a nota de R$ 50");
  await click($$(".np-cash .np-chip").find((element) => element.textContent === "R$ 50"));
  await click($(".np-primary"));
  await waitOutcome(np, 1, "a entrega criada nao fechou o modal");
  return { np, view };
}

test("L2-8: o servidor mediu a taxa de novo e mudou o troco: o pouso diz o troco que vale, em alerta", async () => {
  // Tela: 28,90 + 5,00 = 33,90, troco para 50 = 16,10. Servidor: taxa 7,00, total 35,90, troco 14,10.
  const { np, view } = await createCashDelivery({ totalCents: 3590, deliveryFeeCents: 700 });
  assert.equal(np.outcomes[0].tone, "warn");
  assert.equal(np.outcomes[0].feedback, "novoPedido.landed.feeChangedCash R$ 14,10 R$ 16,10");
  await view.unmount();
});

test("L2-8: a mesma taxa: o pouso de sempre", async () => {
  const { np, view } = await createCashDelivery({ totalCents: 3390, deliveryFeeCents: 500 });
  assert.equal(np.outcomes[0].tone, "ok");
  assert.equal(np.outcomes[0].feedback, "novoPedido.landed.delivery R$ 33,90");
  await view.unmount();
});

test("um foco que nao achou o campo nunca e cumprido depois, no meio da digitacao", async () => {
  const { np, view } = await openDelivery();
  await fillName();
  await typeAddress("rua aguirre");
  await click($("#np-addrlist .np-pop-item"));
  await input($("#np-num"), "1600");
  // Conferir o aproximado pede o foco no "Confirmar"; o clique rapido confirma
  // antes do quadro, o botao some e o foco pedido fica sem alvo (pendente).
  await click($("#np-approx"));
  await click($("#np-confirm"));
  await waitFor(() => np.calls.quotes.length === 1, "nao cotou");
  await settle(80);
  // Corrigir o numero desfaz a confirmacao: o "Confirmar" volta a existir, e o
  // foco velho nao pode ser cumprido no meio da digitacao.
  $("#np-num").focus();
  await input($("#np-num"), "160");
  await input($("#np-num"), "1602");
  await settle(80);
  assert.equal(document.activeElement?.id, "np-num", "um foco velho tirou o caixa do Numero");
  await view.unmount();
});

/* ------------------ revisao da Mesa: o foco no passo da entrega ------------------ */

const OUT_QUOTE = (label, point) => ({
  lat: point.lat,
  lng: point.lng,
  label,
  distanceKm: 12.4,
  feeCents: 1200,
  outOfRange: true,
  originConfigured: true,
  estimated: false,
  etaMinutes: 30,
  geometry: null,
  zoneIndex: null,
  maxKm: 10,
  courierPay: null,
});

async function pickAguirre() {
  await input($("#np-phone"), "15996302214");
  await fillName();
  await typeAddress("rua aguirre");
  await click($("#np-addrlist .np-pop-item"));
  await waitFor(() => $("#np-num"), "o Numero nao apareceu");
}

test("19: fora da area pelo teclado: o 2o Enter vai ao 'Virar retirada', nunca aos itens sem decidir", async () => {
  const { view } = await openDelivery({ quote: OUT_QUOTE });
  await pickAguirre();
  $("#np-num").focus();
  await key($("#np-num"), { key: "Enter" });
  await waitFor(() => $("#np-out-first"), "a cotacao fora da area nao chegou");
  assert.equal(document.activeElement?.id, "np-num", "a resposta tirou o caixa do Numero");
  await key($("#np-num"), { key: "Enter" });
  await waitFor(() => document.activeElement?.id === "np-out-first", "o Enter nao levou a decisao");
  assert.equal(tile("Batata Trufada"), undefined, "o Enter foi aos itens sem a decisao");
  await view.unmount();
});

test("19: Enter com a taxa calculando: a resposta cumpre o pedido de seguir (tambem no 'Tentar de novo')", async () => {
  let release;
  const { view } = await openDelivery({ quote: () => new Promise((done) => (release = done)) });
  await pickAguirre();
  await click($("#np-confirm"));
  $("#np-compl").focus();
  await key($("#np-compl"), { key: "Enter" });
  assert.equal(tile("Batata Trufada"), undefined, "seguiu sem a taxa");
  await act(async () => release(undefined));
  await waitFor(() => tile("Batata Trufada"), "a taxa chegou e o pedido de seguir se perdeu");
  await view.unmount();

  // A cotacao refeita pelo "Tentar de novo" (sem o avanco do Confirmar).
  let attempt = 0;
  let later;
  const second = await openDelivery({
    quote: () => {
      attempt += 1;
      return attempt === 1 ? new Error("timeout") : new Promise((done) => (later = done));
    },
  });
  await pickAguirre();
  await click($("#np-confirm"));
  await waitFor(() => $("#np-quote-retry"), "a falha nao ofereceu Tentar de novo");
  $("#np-quote-retry").focus();
  await click($("#np-quote-retry"));
  $("#np-compl").focus();
  await key($("#np-compl"), { key: "Enter" });
  assert.equal(tile("Batata Trufada"), undefined, "seguiu sem a taxa");
  await act(async () => later(undefined));
  await waitFor(() => tile("Batata Trufada"), "a taxa refeita chegou e o pedido de seguir se perdeu");
  await second.view.unmount();
});

test("61: confirmar com a cotacao instantanea: o foco fica no Numero", async () => {
  const { view } = await openDelivery();
  await pickAguirre();
  $("#np-confirm").focus();
  await click($("#np-confirm"));
  assert.equal(document.activeElement?.id, "np-num", "o foco nao foi ao campo vizinho na hora");
  await settle(80);
  assert.equal(document.activeElement?.id, "np-num", "a cotacao rapida tirou o foco do Numero");
  await view.unmount();
});

test("63: a falta 'taxa falhou' leva ao 'Tentar de novo'; Enter no Telefone com S/N confirmado vai ao Complemento", async () => {
  const { view } = await openDelivery({ quote: () => new Error("timeout") });
  await click(button("novoPedido.channel.balcao"));
  await click(tile("Batata Trufada"));
  await click(button("novoPedido.channel.entrega"));
  await waitFor(() => $("#np-phone"));
  await input($("#np-phone"), "15996302214");
  await fillName();
  await typeAddress("rua aguirre");
  await click($("#np-addrlist .np-pop-item"));
  await click($("#np-confirm"));
  await waitFor(() => $("#np-quote-retry"), "a falha nao ofereceu Tentar de novo");
  $("#np-name").focus();
  await click($(".np-primary"));
  await waitFor(() => document.activeElement?.id === "np-quote-retry", "a falta nao levou ao Tentar de novo");
  await view.unmount();

  const second = await openDelivery();
  await fillName();
  await typeAddress("estrada ipatinga");
  await click($("#np-addrlist .np-pop-item"));
  await click($(".np-numrow input[type='checkbox']"));
  await waitFor(() => $("#np-approx"), "S/N nao pediu a conferencia");
  await click($("#np-approx"));
  await click($("#np-confirm"));
  await waitFor(() => second.np.calls.quotes.length === 1, "S/N conferido nao cotou");
  $("#np-phone").focus();
  await key($("#np-phone"), { key: "Enter" });
  await waitFor(() => document.activeElement?.id === "np-compl", "Enter no Telefone parou no Numero desabilitado");
  await second.view.unmount();
});

test("71: 'Tentar de novo' da cotacao deixa o foco no Numero, nunca no body", async () => {
  let fail = true;
  const { view } = await openDelivery({ quote: () => (fail ? new Error("timeout") : undefined) });
  await pickAguirre();
  await click($("#np-confirm"));
  await waitFor(() => $("#np-quote-retry"));
  fail = false;
  $("#np-quote-retry").focus();
  await click($("#np-quote-retry"));
  await settle(80);
  assert.equal(document.activeElement?.id, "np-num", "o foco caiu no body");
  await waitFor(() => /R\$ 5,00/.test($(".np-fee")?.textContent ?? ""), "Tentar de novo nao cotou");
  await view.unmount();
});

/* ------------- revisao da Mesa: o cliente salvo nunca troca calado (4, 41) ------------- */

const MARIANA = {
  id: "c-mariana",
  name: "Mariana Costa",
  phone: "15991112222",
  lastDelivery: { label: "Rua das Flores, 120, Centro, Sorocaba", lat: -23.5, lng: -47.45, at: "2026-11-01T12:00:00.000Z" },
};
const GUSTAVO = {
  id: "c-gustavo",
  name: "Gustavo Reis",
  phone: "15998124410",
  lastDelivery: { label: "Rua Dom Aguirre, 1500, Santa Rosalia, Sorocaba", lat: -23.49, lng: -47.44, at: "2026-11-01T12:00:00.000Z" },
};
const PAULA = {
  id: "c-paula",
  name: "Paula Nunes",
  phone: "15997700000",
  lastDelivery: { label: "Rua das Palmeiras, 80, Jardim, Sorocaba", lat: -23.52, lng: -47.47, at: "2026-11-02T12:00:00.000Z" },
};

test("4: telefone novo digitado + 'Ana' no Nome + Enter: o Nome nao busca e nada troca", async () => {
  const { np, view } = await openDelivery({ customers: [MARIANA] });
  await input($("#np-phone"), "15996302214");
  await input($("#np-name"), "Ana");
  await settle(300);
  assert.equal($("#np-sug"), null, "o Nome buscou com o telefone completo digitado");
  await key($("#np-name"), { key: "Enter" });
  assert.equal($("#np-phone").value, "(15) 99630-2214", "o telefone digitado foi trocado");
  assert.equal($("#np-name").value, "Ana");
  await waitFor(() => document.activeElement?.id === "np-addr", "o Enter no Nome nao seguiu para o endereco");
  assert.equal(np.calls.quotes.length, 0, "cotou o endereco de outra pessoa");
  await view.unmount();
});

test("4: a lista vinda do Nome nao vem marcada: o Enter segue o campo; so a seta escolhe", async () => {
  const { view } = await openDelivery({ customers: [MARIANA] });
  await input($("#np-name"), "Ana");
  await settle(300);
  await waitFor(() => $("#np-sug .np-pop-item"), "a busca pelo nome nao listou");
  assert.equal($("#np-sug [aria-selected='true']"), null, "a lista do Nome veio com um marcado");
  await key($("#np-name"), { key: "Enter" });
  assert.equal($("#np-name").value, "Ana", "o Enter aceitou um cliente que ninguem escolheu");
  await waitFor(() => document.activeElement?.id === "np-addr");
  // Com a seta, a escolha e explicita: o Enter aceita.
  $("#np-name").focus();
  await input($("#np-name"), "Ana ");
  await settle(300);
  await waitFor(() => $("#np-sug .np-pop-item"));
  await key($("#np-name"), { key: "ArrowDown" });
  await key($("#np-name"), { key: "Enter" });
  await waitFor(() => $("#np-name")?.value === "Mariana Costa" || tile("Batata Trufada"), "a seta e o Enter nao aceitaram");
  await view.unmount();
});

test("4: a busca por trecho trocou o telefone completo digitado: fica no passo e o campo diz o de antes", async () => {
  const typo = { ...MARIANA, phone: "15996302214" };
  const { view } = await openDelivery({ customers: [typo] });
  await input($("#np-phone"), "1599630221");
  await settle(300);
  await waitFor(() => $("#np-sug .np-pop-item"), "a busca pelo telefone nao listou");
  await key($("#np-phone"), { key: "Enter" });
  await waitFor(() => $("#np-phone-swap"), "a troca do telefone foi calada");
  assert.match($("#np-phone-swap").textContent, /novoPedido\.entrega\.phoneSwapped \(15\) 9963-0221/);
  assert.equal(tile("Batata Trufada"), undefined, "pulou para os itens com o telefone trocado");
  await view.unmount();
});

test("41: aceitar o cliente errado, corrigir o telefone: a lista reabre e o certo traz o endereco dele", async () => {
  const { np, view } = await openDelivery({ customers: [GUSTAVO, PAULA] });
  await input($("#np-phone"), "159981");
  await settle(300);
  await waitFor(() => $("#np-sug .np-pop-item"));
  await key($("#np-phone"), { key: "Enter" });
  await waitFor(() => tile("Batata Trufada"), "aceitar o Gustavo nao seguiu");
  await waitFor(() => np.calls.quotes.length === 1);
  // Era a Paula: volta ao passo 1 e reescreve o telefone.
  await click($("#np-who-sum"));
  await waitFor(() => $("#np-phone"));
  await input($("#np-compl"), "Apto 12");
  $("#np-phone").focus();
  await input($("#np-phone"), "159977");
  await waitFor(() => $("#np-confirm"), "o endereco do Gustavo continuou confirmado com o telefone de outra pessoa");
  await settle(300);
  await waitFor(() => $("#np-sug .np-pop-item"), "a lista nao reabriu depois do cliente aceito");
  assert.match($("#np-sug").textContent, /Paula Nunes/);
  await key($("#np-phone"), { key: "Enter" });
  await waitFor(() => np.calls.quotes.length === 2, "o endereco da Paula nao foi cotado");
  assert.deepEqual(np.calls.quotes[1].point, { lat: -23.52, lng: -47.47 }, "ficou o endereco do Gustavo");
  await waitFor(() => tile("Batata Trufada"), "aceitar a Paula nao seguiu");
  await click($("#np-who-sum"));
  await waitFor(() => $("#np-compl"), "o passo 1 nao voltou");
  assert.equal($("#np-compl").value, "", "o complemento do Gustavo foi para a Paula");
  await view.unmount();
});

test("41: o cliente certo sem endereco salvo nao herda o endereco salvo do errado", async () => {
  const RITA = { id: "c-rita", name: "Rita Alves", phone: "15993330000", lastDelivery: null };
  const { view } = await openDelivery({ customers: [GUSTAVO, RITA] });
  await input($("#np-phone"), "159981");
  await settle(300);
  await waitFor(() => $("#np-sug .np-pop-item"));
  await key($("#np-phone"), { key: "Enter" });
  await waitFor(() => tile("Batata Trufada"));
  await click($("#np-who-sum"));
  await waitFor(() => $("#np-phone"));
  $("#np-phone").focus();
  await input($("#np-phone"), "159933");
  await settle(300);
  await waitFor(() => $("#np-sug .np-pop-item"), "a lista nao reabriu");
  await key($("#np-phone"), { key: "Enter" });
  await waitFor(() => $("#np-addr"), "o endereco salvo do Gustavo ficou com a Rita");
  assert.equal($(".np-addr-card"), null);
  await view.unmount();
});

/* ---------------- S3: a chave propria para liberar fora do raio ---------------- */

async function outOfArea(options) {
  const { np, view } = await openDelivery({ quote: OUT_QUOTE, ...options });
  await click(button("novoPedido.channel.balcao"));
  await click(tile("Coca-Cola Lata"));
  await click(button("novoPedido.channel.entrega"));
  await waitFor(() => $("#np-phone"));
  await fillName();
  await typeAddress("rua aguirre");
  await click($("#np-addrlist .np-pop-item"));
  await click($("#np-confirm"));
  await waitFor(() => $("#np-out-first"), "a cotacao fora da area nao chegou");
  return { np, view };
}

const S3 = { features: ["out-of-range-permission"], store: null, prepMinutes: null, brands: [] };

test("S3: com o recurso anunciado, 'Entregar mesmo assim' exige delivery.out_of_range; sem ele, vale a regra de antes", async () => {
  const force = () => $$("button").find((element) => element.textContent.includes("novoPedido.entrega.force"));
  // Anunciado: quem so configura a entrega nao libera; quem tem a chave, sim.
  let run = await outOfArea({ intake: S3, outOfRange: true, outOfRangeServer: false });
  assert.equal(force(), undefined, "a regra de tela venceu a chave do servidor");
  assert.match($(".np-lockline").textContent, /novoPedido\.entrega\.managerOnly/);
  await run.view.unmount();
  run = await outOfArea({ intake: S3, outOfRange: false, outOfRangeServer: true });
  assert.ok(force(), "quem tem delivery.out_of_range nao pode liberar");
  await run.view.unmount();
  // Sem o recurso (servidor antigo): a regra de antes (delivery.config.manage).
  run = await outOfArea({ outOfRange: true, outOfRangeServer: false });
  assert.ok(force(), "sem a S3, o gerente perdeu a liberacao");
  await run.view.unmount();
  run = await outOfArea({ outOfRange: false, outOfRangeServer: true });
  assert.equal(force(), undefined, "sem a S3 anunciada, a chave nova liberou sozinha");
  await run.view.unmount();
});

test("S3: o servidor recusa a liberacao (403): a caixa do fora da area diz que so gerente libera, nada e criado", async () => {
  const forbidden = Object.assign(new Error("Somente gerente libera entrega fora do raio."), {
    status: 403,
    payload: { code: "DELIVERY_OUT_OF_RANGE_FORBIDDEN" },
  });
  const { np, view } = await outOfArea({ outOfRange: true, deliveryResults: [{ error: forbidden }] });
  await click(button("novoPedido.entrega.force"));
  await waitFor(() => $("#np-reason"));
  await input($("#np-reason"), "Cliente antigo");
  await click(button("novoPedido.pay.pix"));
  await click($(".np-primary"));
  await waitFor(() => np.calls.delivery.length === 1, "nao tentou criar");
  await waitFor(() => $("#np-out-forbidden"), "a recusa nao virou frase no elemento");
  assert.equal($("#np-out-forbidden").getAttribute("role"), "alert");
  assert.match($("#np-out-forbidden").textContent, /novoPedido\.entrega\.outForbidden/);
  assert.equal(
    $$("button").find((element) => element.textContent.includes("novoPedido.entrega.force")),
    undefined,
    "o 'Entregar mesmo assim' continuou depois da recusa",
  );
  await waitFor(() => document.activeElement?.id === "np-out-first", "o foco nao foi ao 'Virar retirada'");
  assert.deepEqual(np.outcomes, [], "o modal fechou como se tivesse criado");
  await view.unmount();
});

/*
 * A3 (critico, 09/11/2026): A OBSERVACAO DA ENTREGA NUNCA SAI CORTADA CALADA.
 *
 * O servidor junta endereco + " · Fora do raio liberado: " + motivo +
 * " · Obs.: " + observacao numa linha e corta em 300
 * (`delivery-fulfillment-note.ts`). O contador dizia 200/200 e a comanda
 * saia "...trabalho...". Agora ele mostra o que sobra de verdade, e passar
 * disso barra no Falta.
 */
const NOTE_INTAKE = { features: ["item-notes", "delivery-note"], store: null, prepMinutes: null, brands: [] };
// O que o servidor monta (`deliveryFulfillmentNote`), para conferir o corpo.
const serverNote = (body) =>
  [body.address, body.outOfRangeReason ? `Fora do raio liberado: ${body.outOfRangeReason}` : null, body.note ? `Obs.: ${body.note}` : null]
    .filter(Boolean)
    .join(" · ");

async function deliveryWithNote({ np, complement, reference, note, reason = null }) {
  await input($("#np-phone"), "15996302214");
  await fillName();
  await typeAddress("rua aguirre");
  await click($("#np-addrlist .np-pop-item"));
  await input($("#np-compl"), complement);
  await input($("#np-ref"), reference);
  await click($("#np-confirm"));
  if (reason) {
    await waitFor(() => $("#np-out-first"), "o fora da area nao apareceu");
    await click(button("novoPedido.entrega.force"));
    await waitFor(() => $("#np-reason"));
    await input($("#np-reason"), reason);
  } else {
    await waitFor(() => /novoPedido\.totals\.fee/.test($(".np-totals")?.textContent ?? ""), "a taxa nao chegou");
  }
  await click($("#np-go-menu"));
  await waitFor(() => tile("Batata Trufada"), "nao seguiu para os itens");
  await click(tile("Batata Trufada"));
  await click(button("novoPedido.pay.card"));
  await click($("#np-note-btn"));
  await waitFor(() => $("#np-note"));
  await input($("#np-note"), note);
  return np;
}

const LONG_REFERENCE = "portao azul ao lado da padaria do seu joao, casa de esquina com muro alto e cachorro bravo";
const ADDRESS_LONG =
  "Rua Dom Aguirre, 1500 — Apto 12 bloco B fundos, Centro, Sorocaba, SP · Ref.: " + LONG_REFERENCE;
const ROOM_LONG = 300 - (Array.from(ADDRESS_LONG).length + " · ".length + "Obs.: ".length);

test("A3: endereco longo: o contador diz o espaco que sobra, passar barra no Falta e o enviado cabe inteiro", async () => {
  const { np, view } = await openDelivery({ intake: NOTE_INTAKE });
  assert.ok(ROOM_LONG > 0 && ROOM_LONG < 200, `o teste precisa de um endereco que coma a nota (sobra ${ROOM_LONG})`);
  const note = "Interfone quebrado, ligar ao chegar. ".repeat(6).trim().slice(0, 200);
  await deliveryWithNote({ np, complement: "Apto 12 bloco B fundos", reference: LONG_REFERENCE, note });
  // 200 escritos: o contador conta contra o que sobra, nao contra 200.
  assert.match($("#np-note-count").textContent, new RegExp(`novoPedido\\.extras\\.noteCount 200 ${ROOM_LONG}`));
  assert.equal($("#np-note-count").hasAttribute("data-over"), true);
  assert.equal($("#np-note").getAttribute("aria-invalid"), "true");
  assert.match($(".np-falta").textContent, new RegExp(`novoPedido\\.missing\\.noteLong ${200 - ROOM_LONG}`));
  await click($(".np-primary"));
  assert.equal(np.calls.delivery.length, 0, "criou com a observacao que o servidor cortaria");
  // Encurtada ao que cabe: cria, e a nota da comanda cabe inteira nos 300.
  const fits = note.slice(0, ROOM_LONG).trimEnd();
  await input($("#np-note"), fits);
  assert.equal($("#np-note-count").hasAttribute("data-over"), false);
  await click($(".np-primary"));
  await waitFor(() => np.calls.delivery.length === 1, "nao criou com a observacao que cabe");
  const body = np.calls.delivery[0].body;
  assert.equal(body.address, ADDRESS_LONG);
  assert.equal(body.note, fits, "a observacao foi cortada no corpo");
  assert.ok(Array.from(serverNote(body)).length <= 300, "a nota da comanda passaria de 300 (o servidor cortaria)");
  await view.unmount();
});

test("A3: o motivo do fora da area tambem ocupa a nota: o contador desconta e o enviado cabe", async () => {
  const out = (label, point) => ({ lat: point.lat, lng: point.lng, label, distanceKm: 12.4, feeCents: 1200, outOfRange: true, originConfigured: true, estimated: false, etaMinutes: 35, geometry: null, zoneIndex: -1, maxKm: 10, courierPay: null });
  const { np, view } = await openDelivery({ intake: NOTE_INTAKE, quote: out, outOfRange: true });
  const reason = "Cliente antigo da casa, o gerente liberou por telefone: entregar com o motoboy da noite";
  const address = "Rua Dom Aguirre, 1500 — Apto 12, Centro, Sorocaba, SP · Ref.: portao azul";
  const room =
    300 -
    (Array.from(address).length + " · ".length + Array.from(`Fora do raio liberado: ${reason}`).length + " · ".length + "Obs.: ".length);
  assert.ok(room > 0 && room < 200, `o teste precisa de um motivo que coma a nota (sobra ${room})`);
  const note = "b".repeat(room + 5);
  await deliveryWithNote({ np, complement: "Apto 12", reference: "portao azul", note, reason });
  assert.match($("#np-note-count").textContent, new RegExp(`novoPedido\\.extras\\.noteCount ${room + 5} ${room}`));
  assert.match($(".np-falta").textContent, /novoPedido\.missing\.noteLong 5/);
  await click($(".np-primary"));
  assert.equal(np.calls.delivery.length, 0);
  await input($("#np-note"), "b".repeat(room));
  await click($(".np-primary"));
  await waitFor(() => np.calls.delivery.length === 1, "nao criou");
  const body = np.calls.delivery[0].body;
  assert.equal(body.outOfRangeReason, reason);
  assert.equal(body.note, "b".repeat(room));
  assert.equal(Array.from(serverNote(body)).length, 300, "a nota da comanda nao bateu exatamente o teto");
  await view.unmount();
});
