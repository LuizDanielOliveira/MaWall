import assert from "node:assert/strict";
import test from "node:test";
import { act, click, input, waitFor } from "./test-support/component-harness.mjs";
import { $, $$, button, clearHeld, comanda, DESENHO_NOVO, key, OWNER, settle, setupNovoPedido, tile, unmountAll, waitOutcome } from "./test-support/novo-pedido-fixture.mjs";
import { occupied, openMesa, salao, tableTile } from "./test-support/salao-fake.mjs";

/*
 * AS FOLHAS DA ENTREGA E DA MESA E O "PEDIDO CRIADO" (Comanda viva, prototipo
 * aprovado pelo dono em 13/11/2026; so de 1280 px para cima):
 * - o passo 1 da Entrega ("Cliente e endereco") e da Mesa ("Qual mesa?") e uma
 *   folha sobre o trilho e o cardapio, com a comanda a vista; a barra de
 *   passos nao existe; "Itens primeiro" e o Esc fecham a folha sem perder nada;
 * - a faixa sobre o mapa diz o estado (confirmar, a taxa, o fora da area);
 * - a Mesa: ladrilhos grandes, a contagem, "Lancar nesta mesa" e, com a
 *   intencao de reabrir, "Reabrir e lancar aqui";
 * - "Pedido criado" (decisao 6): com `onCreated`, o host recebe o pedido na
 *   hora, uma vez so, e a tela espera o operador (N = novo pedido no mesmo
 *   canal; Esc = fecha com `empty`). Sem a prop, fecha sozinho como sempre;
 * - os acertos: o texto de apoio da forma, o Vale que nao passa da entrega e
 *   o F2 so na Entrega e na Mesa.
 * Abaixo de 1280 px fica tudo como hoje (os envelopes de 1024).
 */

/*
 * So de 1280 px para cima: abaixo, o caso NAO E REGISTRADO (o portao dos
 * contratos exige zero pulados; nada de `skip`).
 */
const testNovo = (name, options, fn) => {
  if (DESENHO_NOVO) test(name, options, fn);
};

test.beforeEach(() => {
  clearHeld();
  document.body.innerHTML = "";
});

test.afterEach(async () => {
  await unmountAll();
});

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

async function openDelivery(options = {}, props = {}) {
  const np = setupNovoPedido({ delivery: true, search: () => [AGUIRRE], ...options });
  const view = await np.open(props);
  await click(button("novoPedido.channel.entrega"));
  await waitFor(() => $("#np-phone"), "a folha da entrega nao abriu");
  return { np, view };
}

async function pickAguirre() {
  await input($("#np-addr"), "rua aguirre");
  await settle(380);
  await waitFor(() => $("#np-addrlist .np-pop-item"), "a busca nao listou");
  await click($("#np-addrlist .np-pop-item"));
  await waitFor(() => $("#np-confirm"), "o Confirmar endereco nao apareceu");
}

/* -------------------------------- Entrega -------------------------------- */

testNovo("entrega: o passo 1 e a folha 'Cliente e endereco' sobre o trilho e o cardapio, sem a barra de passos", { timeout: 20_000 }, async () => {
  const { view } = await openDelivery();
  const sheet = $(".np-col.npf-col .npf");
  assert.ok(sheet, "o passo 1 nao e uma folha");
  assert.match($(".npf-t").textContent, /novoPedido\.sheet\.client/);
  assert.ok($(".npf-h #np-skip"), "o 'Itens primeiro' nao esta no cabecalho");
  assert.match($("#np-skip").textContent, /novoPedido\.sheet\.itemsFirst/);
  assert.ok($(".npf-esc"), "a folha nao mostra o Esc");
  assert.ok($(".np-prog") === null, "a barra de passos voltou");
  assert.ok($(".npc-rail") === null, "o trilho ficou ao lado da folha");
  assert.ok(comanda()?.classList.contains("npk"), "a comanda saiu de vista");
  // Formulario a esquerda e o mapa a direita (com a faixa das zonas por cima).
  assert.ok($(".npe .np-s1-form #np-phone") && $(".npe .np-s1-side .np-map"), "o formulario e o mapa nao estao lado a lado");
  assert.ok($(".npe-band .np-zones"), "sem endereco a faixa nao mostrou as faixas de entrega");
  // Falta algo: o rodape diz o que (o mesmo Falta do pedido) e o botao leva ate o campo.
  assert.match($(".npf-sum").textContent, /novoPedido\.missing\.label/);
  const next = $("#np-sheet-next");
  assert.ok(next?.hasAttribute("data-need"), "o botao do rodape nao disse que falta algo");
  assert.ok($("#np-go-menu") === null, "'Pronto, escolher itens' apareceu com o cliente incompleto");
  await click(next);
  await waitFor(() => ["np-phone", "np-name"].includes(document.activeElement?.id), "o botao do rodape nao levou ao campo");
  assert.ok($("#np-phone"), "o botao do rodape fechou a folha");
  await view.unmount();
});

testNovo("entrega: a faixa sobre o mapa: confirmar, e a taxa com km e previsao; pronto, o rodape leva aos itens", { timeout: 20_000 }, async () => {
  const { view } = await openDelivery({ intake: { features: [], store: null, prepMinutes: { min: 20, max: 30 }, brands: [] } });
  await input($("#np-phone"), "15996302214");
  await input($("#np-name"), "Juliana Prado");
  await pickAguirre();
  assert.ok($(".npe-band #np-confirm"), "o Confirmar endereco nao esta na faixa");
  assert.match($(".npe-band").textContent, /novoPedido\.entrega\.confirmBand/);
  await click($("#np-confirm"));
  await waitFor(() => /R\$ 5,00/.test($(".npe-band .np-fee")?.textContent ?? ""), "a taxa nao chegou na faixa");
  const band = $(".npe-band").textContent;
  assert.match(band, /novoPedido\.entrega\.bandFee/);
  assert.match(band, /novoPedido\.entrega\.km/);
  assert.match(band, /novoPedido\.entrega\.bandZone/, "a faixa de entrega nao foi dita");
  assert.match(band, /novoPedido\.entrega\.bandEta/, "a previsao nao foi dita");
  assert.equal($(".npe-band").getAttribute("role"), null);
  assert.equal($(".npe-band .np-fee").getAttribute("role"), "status");
  // Pronto: "Nome · rua" no rodape e o botao vira o caminho dos itens.
  await waitFor(() => $("#np-go-menu"), "o rodape nao ofereceu ir aos itens");
  assert.match($(".npf-sum").textContent, /Juliana Prado · Rua Dom Aguirre, 1500/);
  assert.match($("#np-go-menu").textContent, /novoPedido\.sheet\.ready/);
  await click($("#np-go-menu"));
  await waitFor(() => tile("Batata Trufada"), "o rodape nao levou aos itens");
  assert.ok($(".npf") === null);
  await view.unmount();
});

testNovo("entrega: Esc fecha a folha sem perder o digitado; o F2 a reabre com tudo", { timeout: 20_000 }, async () => {
  const { np, view } = await openDelivery();
  await input($("#np-phone"), "15996302214");
  await input($("#np-name"), "Juliana Prado");
  await key($("#np-name"), { key: "Escape" });
  await waitFor(() => tile("Batata Trufada"), "o Esc nao fechou a folha");
  assert.deepEqual(np.outcomes, [], "o Esc da folha fechou o pedido");
  await key(document.activeElement ?? document.body, { key: "F2" });
  await waitFor(() => $("#np-phone"), "o F2 nao reabriu a folha");
  assert.equal($("#np-name").value, "Juliana Prado", "o nome se perdeu");
  assert.equal($("#np-phone").value, "(15) 99630-2214", "o telefone se perdeu");
  await view.unmount();
});

testNovo("entrega: o F2 com a montagem aberta guarda a montagem como 'Montando' (nada de montagem fantasma)", { timeout: 20_000 }, async () => {
  const { np, view } = await openDelivery();
  await click($("#np-skip"));
  await waitFor(() => tile("Smash Duplo"), "o 'Itens primeiro' nao levou ao cardapio");
  await click(tile("Smash Duplo"));
  await waitFor(() => $(".npm [data-flv], .npm [data-opt]"), "a montagem nao abriu");
  await click($(".npm [data-flv], .npm [data-opt]"));
  await key(document.activeElement ?? document.body, { key: "F2" });
  await waitFor(() => $("#np-phone"), "o F2 nao abriu a folha");
  assert.ok(!$(".npm"), "a montagem ficou aberta atras da folha");
  assert.equal($$("[data-hold]").length, 1, "a montagem nao virou 'Montando'");
  assert.match($("#np-falta").textContent, /novoPedido\.missing\.finishHeld/);
  await key($("#np-phone"), { key: "Escape" });
  await waitFor(() => tile("Smash Duplo"), "o Esc nao fechou a folha");
  // O "Falta: terminar montagem" tem para onde levar: o Retomar esta na comanda.
  assert.ok($("[data-hold] .np-held-resume"), "o Retomar da montagem guardada nao esta na comanda");
  await click($("[data-hold] .np-held-resume"));
  await waitFor(() => $(".npm"), "o Retomar nao reabriu a montagem");
  assert.deepEqual(np.outcomes, []);
  await view.unmount();
});

testNovo("entrega: fora da area na faixa: 'Virar retirada' sempre; 'Entregar mesmo assim' so com a permissao, e o motivo sobe ao formulario", { timeout: 20_000 }, async () => {
  const out = (label, point) => ({ lat: point.lat, lng: point.lng, label, distanceKm: 12.4, feeCents: 1200, outOfRange: true, originConfigured: true, estimated: false, etaMinutes: 35, geometry: null, zoneIndex: -1, maxKm: 10, courierPay: null });
  for (const outOfRange of [false, true]) {
    clearHeld();
    document.body.innerHTML = "";
    const { view } = await openDelivery({ quote: out, outOfRange });
    await input($("#np-phone"), "15996302214");
    await input($("#np-name"), "Juliana Prado");
    await pickAguirre();
    await click($("#np-confirm"));
    await waitFor(() => $(".npe-band #np-out-first"), "o fora da area nao apareceu na faixa");
    assert.equal($(".npe-band").getAttribute("data-tone"), "out");
    const force = button("novoPedido.entrega.force", $(".npe-band"));
    if (!outOfRange) {
      assert.ok(force === undefined, "liberou sem a permissao");
      assert.match($(".npe-band").textContent, /novoPedido\.entrega\.managerOnly/);
    } else {
      await click(force);
      await waitFor(() => document.activeElement?.id === "np-reason", "o foco nao foi ao motivo");
      assert.ok($(".npe .np-s1-form #np-reason"), "o motivo nao esta no formulario");
      assert.match($(".npe-band").textContent, /novoPedido\.entrega\.farthest/);
    }
    await view.unmount();
  }
});

/* --------------------------------- Mesa ---------------------------------- */

testNovo("mesa: 'Qual mesa?' em folha com a contagem; ladrilhos grandes; 'Lancar nesta mesa' leva aos itens", {}, async () => {
  const { view } = await openMesa(salao(occupied()));
  assert.match($(".npf-t").textContent, /novoPedido\.sheet\.table/);
  assert.match($(".npf-tag").textContent, /novoPedido\.sheet\.tablesCount 3 2/);
  assert.ok($(".np-mesa.npt"), "a grade nao e a da folha (ladrilhos grandes)");
  assert.ok($(".npf-h #np-skip"), "o 'Itens primeiro' nao esta no cabecalho");
  assert.ok($("#np-go-menu") === null, "'Lancar' apareceu sem mesa escolhida");
  assert.match($(".npf-sum").textContent, /novoPedido\.missing\.label/);
  await click(tableTile("01"));
  await waitFor(() => $("#np-go-menu"), "faltou o 'Lancar nesta mesa'");
  assert.match($("#np-go-menu").textContent, /novoPedido\.mesa\.useHere/);
  assert.equal($("#np-go-menu").getAttribute("aria-describedby"), "np-usehere-hint");
  assert.match($("#np-usehere-hint").textContent, /novoPedido\.mesa\.useHereHint/);
  // Pessoas de 1 a 20 seguem no lado direito.
  assert.ok($(".np-mesa-side #np-people-more"), "as pessoas sairam do lado da mesa");
  await click($("#np-go-menu"));
  await waitFor(() => tile("Batata Trufada"), "nao seguiu aos itens");
  assert.ok($(".npf") === null);
  await view.unmount();
});

testNovo("mesa: conta pedida trava o 'Lancar'; reabrir (so a intencao) troca o botao por 'Reabrir e lancar aqui'", {}, async () => {
  const sal = salao(occupied({ billStatus: "PAYMENT_REQUESTED", tableStatus: "WAITING_PAYMENT" }));
  const { view } = await openMesa(sal, { tableReopen: true });
  await click(tableTile("03"));
  await waitFor(() => $("#np-reopen"), "a conta pedida nao ofereceu reabrir");
  assert.equal($("#np-go-menu").getAttribute("aria-disabled"), "true");
  assert.equal($("#np-go-menu").getAttribute("aria-describedby"), "np-bill-lock");
  // O clique no "Lancar" travado nao anda para os itens nem chama o servidor.
  await click($("#np-go-menu"));
  await settle(60);
  assert.ok(tile("Batata Trufada") === undefined, "o 'Lancar' travado abriu o cardapio");
  assert.ok($(".npf #np-reopen"), "o 'Lancar' travado fechou a folha");
  assert.equal(sal.log.length, 0, "o 'Lancar' travado chamou o servidor");
  await click($("#np-reopen"));
  await waitFor(() => /novoPedido\.mesa\.reopenHere/.test($("#np-go-menu")?.textContent ?? ""), "o botao nao disse que reabre");
  assert.equal($("#np-go-menu").getAttribute("aria-disabled"), null);
  assert.equal(sal.log.length, 0, "reabrir saiu antes de lancar");
  await click($("#np-go-menu"));
  await waitFor(() => tile("Batata Trufada"), "nao seguiu aos itens");
  await view.unmount();
});

testNovo("mesa: com a conta pedida o Esc nao anda para os itens (segue para o fim) e nada vai ao servidor", {}, async () => {
  const sal = salao(occupied({ billStatus: "PAYMENT_REQUESTED", tableStatus: "WAITING_PAYMENT" }));
  const { np, view } = await openMesa(sal, { tableReopen: true });
  await click(tableTile("03"));
  await waitFor(() => $("#np-reopen"), "a conta pedida nao ofereceu reabrir");
  await key($("#np-reopen"), { key: "Escape" });
  await settle(60);
  assert.ok(tile("Batata Trufada") === undefined, "o Esc com a mesa travada abriu o cardapio");
  assert.equal(np.outcomes.length, 1, "o Esc com a mesa travada nao seguiu para o fim");
  assert.equal(sal.log.length, 0, "o Esc com a mesa travada chamou o servidor");
  await view.unmount();
});

/* ----------------------------- Pedido criado ----------------------------- */

testNovo("sem onCreated: o modal fecha sozinho com o pedido, como sempre", {}, async () => {
  const np = setupNovoPedido();
  const view = await np.open();
  await click(tile("Batata Trufada"));
  await click(button("novoPedido.pay.later"));
  await click($(".np-primary"));
  await waitOutcome(np, 1);
  assert.equal(np.outcomes[0].kind, "created");
  assert.ok($(".npd") === null, "a tela 'Pedido criado' apareceu sem o host pedir");
  await view.unmount();
});

testNovo("com onCreated: o host recebe na hora (uma vez), a tela espera; N = novo pedido no mesmo canal; Esc fecha com empty", { timeout: 20_000 }, async () => {
  const np = setupNovoPedido();
  const created = [];
  const view = await np.open({ onCreated: (outcome) => created.push(outcome) });
  await click(button("novoPedido.channel.retirada"));
  await input($("#np-who-name"), "Ana");
  await click(tile("Batata Trufada"));
  await click($(".np-primary"));
  await waitFor(() => $(".npd"), "a tela 'Pedido criado' nao apareceu");
  assert.equal(created.length, 1, "o host nao recebeu o pedido na hora");
  assert.equal(created[0].kind, "created");
  assert.equal(created[0].code, "#B-4F21A");
  assert.deepEqual(np.outcomes, [], "o modal fechou sozinho");
  const ticket = $(".npd-tk").textContent;
  assert.match(ticket, /#B-4F21A/);
  assert.match(ticket, /novoPedido\.channel\.retirada · Ana/i);
  assert.match(ticket, /novoPedido\.done\.ticketItems/);
  assert.match($(".npd-t").textContent, /novoPedido\.done\.title/);
  await waitFor(() => document.activeElement?.id === "np-again", "o foco nao foi ao 'Novo pedido'");
  // Espera: nada fecha sozinho.
  await settle(900);
  assert.deepEqual(np.outcomes, []);
  assert.equal(created.length, 1, "o pouso veio em dobro");
  // N: a sessao nasce de novo, no mesmo canal, com a comanda vazia.
  await key(document.activeElement, { key: "n" });
  await waitFor(() => !$(".npd") && tile("Batata Trufada"), "o N nao abriu um pedido novo");
  assert.equal($(".np-seg [aria-checked='true']").textContent.includes("novoPedido.channel.retirada"), true, "o canal nao ficou o mesmo");
  assert.equal($("#np-who-name").value, "", "o pedido novo herdou o nome");
  assert.equal($$(".np-lines .np-line[data-k]").length, 0, "o pedido novo herdou os itens");
  assert.deepEqual(np.outcomes, []);
  // Outro pedido; agora o Esc fecha (o pouso ja aconteceu: `empty`).
  await input($("#np-who-name"), "Bia");
  await click(tile("Batata Trufada"));
  await click($(".np-primary"));
  await waitFor(() => $(".npd"), "o 2o 'Pedido criado' nao apareceu");
  assert.equal(created.length, 2);
  await key(document.activeElement ?? document.body, { key: "Escape" });
  await waitOutcome(np, 1, "o Esc nao fechou");
  assert.deepEqual(np.outcomes, [{ kind: "empty" }]);
  assert.equal(created.length, 2, "o Esc pousou de novo");
  await view.unmount();
});

testNovo("com onCreated: o cabecalho do 'Pedido criado' e so titulo e X (sem 'Em espera', busca, canal); o N num campo e do campo; o X fecha com empty", { timeout: 20_000 }, async () => {
  // Um rascunho em espera (o "Em espera (1)" do cabecalho existe antes do envio).
  const first = setupNovoPedido();
  const firstView = await first.open();
  await click(tile("Batata Trufada"));
  await click($("#np-close"));
  assert.deepEqual(first.outcomes, [{ kind: "held" }]);
  await firstView.unmount();
  document.body.innerHTML = "";
  const np = setupNovoPedido();
  const created = [];
  const view = await np.open({ onCreated: (outcome) => created.push(outcome) });
  assert.ok($("#np-espera"), "o rascunho em espera nao apareceu no cabecalho");
  await click(button("novoPedido.channel.retirada"));
  await input($("#np-who-name"), "Ana");
  await click(tile("Coca-Cola Lata"));
  await click($(".np-primary"));
  await waitFor(() => $(".npd"), "a tela 'Pedido criado' nao apareceu");
  assert.equal(created.length, 1);
  const head = $(".np-head");
  assert.ok(!$("#np-espera"), "o 'Em espera' ficou no 'Pedido criado' (retomar guardaria o pedido ja criado)");
  assert.ok(!head.querySelector("#np-search"), "a busca ficou no cabecalho do 'Pedido criado'");
  assert.ok(!head.querySelector(".np-seg"), "o canal ficou no cabecalho do 'Pedido criado'");
  assert.ok(head.querySelector("#np-close"), "o X saiu do cabecalho");
  // O N num campo de texto e do campo: nunca abre um pedido novo.
  const field = document.createElement("input");
  $(".npd").append(field);
  field.focus();
  await key(field, { key: "n" });
  await settle(30);
  assert.ok($(".npd"), "o N num campo abriu um pedido novo");
  field.remove();
  // O X fecha (o pouso ja aconteceu: `empty`), sem pousar de novo nem guardar o criado.
  await click($("#np-close"));
  await waitOutcome(np, 1, "o X nao fechou o 'Pedido criado'");
  assert.deepEqual(np.outcomes, [{ kind: "empty" }]);
  assert.equal(created.length, 1, "o X pousou de novo");
  const held = np.store.readHeld(OWNER);
  assert.equal(held.length, 1, "o pedido criado foi para a espera");
  assert.match(held[0].lines[0].name, /Batata Trufada/);
  await view.unmount();
});

testNovo("com onCreated: o veu fecha o 'Pedido criado' com empty, uma vez so", { timeout: 20_000 }, async () => {
  const np = setupNovoPedido();
  const created = [];
  const view = await np.open({ onCreated: (outcome) => created.push(outcome) });
  await click(button("novoPedido.channel.retirada"));
  await input($("#np-who-name"), "Ana");
  await click(tile("Batata Trufada"));
  await click($(".np-primary"));
  await waitFor(() => $(".npd"), "a tela 'Pedido criado' nao apareceu");
  const scrim = $(".np-scrim");
  await act(async () => {
    scrim.dispatchEvent(new window.MouseEvent("mousedown", { bubbles: true, cancelable: true }));
  });
  await waitOutcome(np, 1, "o veu nao fechou o 'Pedido criado'");
  assert.deepEqual(np.outcomes, [{ kind: "empty" }]);
  assert.equal(created.length, 1, "o veu pousou de novo");
  await view.unmount();
});

testNovo("com onCreated, entrega: o 'Novo pedido' reabre a folha 'Cliente e endereco'", { timeout: 20_000 }, async () => {
  const created = [];
  const { np, view } = await openDelivery({}, { onCreated: (outcome) => created.push(outcome) });
  await input($("#np-phone"), "15996302214");
  await input($("#np-name"), "Juliana Prado");
  await pickAguirre();
  await click($("#np-confirm"));
  await waitFor(() => $("#np-go-menu"), "a taxa nao chegou");
  await click($("#np-go-menu"));
  await waitFor(() => tile("Batata Trufada"));
  await click(tile("Batata Trufada"));
  await click(button("novoPedido.pay.pix"));
  await click($(".np-primary"));
  await waitFor(() => $(".npd"), "a tela 'Pedido criado' nao apareceu");
  assert.equal(created.length, 1);
  assert.equal(created[0].channel, "entrega");
  assert.match($(".npd-tk").textContent, /#D-77A1/);
  // O Enter no "Novo pedido" e do botao (a ativacao nativa vira o clique):
  // a moldura nao abre outro junto (seriam dois pedidos novos seguidos).
  const again = $("#np-again");
  const enter = new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
  await act(async () => {
    again.dispatchEvent(enter);
  });
  assert.equal(enter.defaultPrevented, false, "a moldura agiu no Enter do 'Novo pedido' (o clique viria em dobro)");
  assert.ok($(".npd"), "o Enter no botao abriu o pedido novo pela moldura");
  await click(again);
  await waitFor(() => $(".npf #np-phone"), "o pedido novo da entrega nao abriu a folha");
  assert.equal($("#np-phone").value, "");
  assert.deepEqual(np.outcomes, []);
  assert.equal(created.length, 1, "o 'Novo pedido' pousou de novo");
  await view.unmount();
});

testNovo("com onCreated e cobrar agora: a tela so vem depois do recebimento (com o troco); a falha fica na comanda e o 'Cobrar depois' fecha como hoje", { timeout: 20_000 }, async () => {
  const BILL = { id: "bill-1", totalCents: 2890, paidCents: 0, status: "OPEN" };
  // Recebido em dinheiro: o tiquete diz o troco e o host recebe uma vez.
  let np = setupNovoPedido({ directResults: [{ bill: BILL }] });
  let created = [];
  let view = await np.open({ onCreated: (outcome) => created.push(outcome) });
  await click(tile("Batata Trufada"));
  await click($("#np-pay-first"));
  await waitFor(() => $("#np-cash-first"));
  await click(button("R$ 50", $(".np-cash")));
  await click($(".np-primary"));
  await waitFor(() => $(".npd"), "a tela nao veio depois do recebimento");
  assert.equal(np.calls.payments.length, 1, "a tela veio antes de receber");
  assert.equal(np.calls.direct.length, 1);
  // Sem sobrepagamento na filial: recebe o total e devolve o troco.
  assert.deepEqual(np.calls.direct[0].body.payment, { paymentIntent: "CASH_ON_DELIVERY", cashTenderedCents: null });
  assert.deepEqual(np.calls.payments[0].body, { method: "CASH", amountCents: 2890 });
  assert.equal(created.length, 1);
  assert.ok($(".npd-tk").textContent.includes("novoPedido.landed.change R$ 21,10"), "o tiquete nao disse o troco");
  await view.unmount();
  // A maquininha recusou: nada de "Pedido criado"; o "Cobrar depois" fecha
  // devendo pelo caminho de sempre (o host pousa pelo onClose, uma vez so).
  clearHeld();
  document.body.innerHTML = "";
  const declined = Object.assign(new Error("A maquininha recusou."), { status: 422 });
  np = setupNovoPedido({ directResults: [{ bill: BILL }], paymentResults: [{ error: declined }] });
  created = [];
  view = await np.open({ onCreated: (outcome) => created.push(outcome) });
  await click(tile("Batata Trufada"));
  await click(button("novoPedido.pay.card"));
  await click(button("novoPedido.pay.debit"));
  await click($(".np-primary"));
  await waitFor(() => $("#np-retry-pay"), "a falha do pagamento nao apareceu");
  assert.ok($(".npd") === null, "a falha virou 'Pedido criado'");
  assert.equal(created.length, 0);
  await click($("#np-pay-later"));
  await waitOutcome(np, 1);
  assert.equal(np.outcomes[0].kind, "created");
  assert.equal(np.outcomes[0].tone, "warn");
  assert.equal(created.length, 0, "o pouso veio em dobro");
  await view.unmount();
});

testNovo("com onCreated e cobrar agora: o toque duplo no botao final cria e recebe uma vez so (o modal agora nao fecha)", { timeout: 20_000 }, async () => {
  const BILL = { id: "bill-1", totalCents: 2890, paidCents: 0, status: "OPEN" };
  const np = setupNovoPedido({ directResults: [{ bill: BILL }] });
  const created = [];
  const view = await np.open({ onCreated: (outcome) => created.push(outcome) });
  await click(tile("Batata Trufada"));
  await click($("#np-pay-first"));
  await waitFor(() => $("#np-cash-first"));
  await click(button("R$ 50", $(".np-cash")));
  const primary = $(".np-primary");
  await act(async () => {
    primary.click();
    primary.click();
  });
  await waitFor(() => $(".npd"), "a tela nao veio depois do recebimento");
  // O 2o toque (e o Enter seguido) no lugar do botao, ja com a tela na frente.
  await settle(60);
  const repeat = new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, repeat: true });
  await act(async () => {
    (document.activeElement ?? document.body).dispatchEvent(repeat);
  });
  await settle(60);
  assert.equal(np.calls.direct.length, 1, "o toque duplo criou dois pedidos");
  assert.equal(np.calls.payments.length, 1, "o toque duplo recebeu duas vezes");
  assert.equal(created.length, 1, "o toque duplo pousou duas vezes");
  assert.ok($(".npd"), "o Enter repetido saiu do 'Pedido criado'");
  assert.deepEqual(np.outcomes, []);
  await view.unmount();
});

/* -------------------------------- Acertos -------------------------------- */

testNovo("o texto de apoio da forma volta numa linha sob os botoes (Pix, Cartao)", {}, async () => {
  const np = setupNovoPedido();
  const view = await np.open();
  await click(tile("Batata Trufada"));
  assert.ok($("#np-pay-text") === null);
  await click(button("novoPedido.pay.pix"));
  await waitFor(() => $("#np-pay-text"), "o texto do Pix nao apareceu");
  assert.match($("#np-pay-text").textContent, /novoPedido\.pay\.sumPix/);
  await click(button("novoPedido.pay.card"));
  await waitFor(() => /novoPedido\.pay\.sumCard/.test($("#np-pay-text")?.textContent ?? ""), "o texto do cartao nao apareceu");
  assert.ok($(".np-payopts").compareDocumentPosition($("#np-pay-text")) & window.Node.DOCUMENT_POSITION_FOLLOWING, "o texto nao esta sob os botoes");
  await view.unmount();
});

testNovo("F2 so e da Entrega e da Mesa: no balcao a tecla segue livre", {}, async () => {
  const np = setupNovoPedido();
  const view = await np.open();
  const event = new window.KeyboardEvent("keydown", { key: "F2", bubbles: true, cancelable: true });
  $("#np-search").dispatchEvent(event);
  await settle(20);
  assert.equal(event.defaultPrevented, false, "o F2 foi capturado no balcao");
  await view.unmount();
});
