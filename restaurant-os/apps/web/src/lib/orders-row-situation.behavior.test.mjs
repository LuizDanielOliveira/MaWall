import assert from "node:assert/strict";
import test from "node:test";
import { initPtBrI18n, registerTsxHooks, staticMarkup } from "./testing/mount-tsx.mjs";

/*
 * O QUE A LINHA DIZ A DIREITA (Onda 2, passo 3) -- montada com o catalogo
 * pt-BR de verdade e a parte da rota (`orders.queueRow`), que a propria linha
 * registra.
 *
 *  L1. "saiu ha N min": a hora em que a corrida saiu ja vem na lista.
 *  L2. Disputa e cancelamento do cliente: "situacao · prazo", em perigo, e
 *      vencem o atraso.
 *  L3. Cancelamento de canal: dito pela tabela, no lugar da situacao; a
 *      terceira faixa com o selo azul saiu.
 *  L4. Entrega da loja online sem corrida: "Sem corrida".
 *  L5. Com o cancelamento do cliente na linha da lista (S4), o agrupador e a
 *      linha concordam.
 *
 * A prova e o texto que a linha escreve (string), nunca um no do DOM.
 */
registerTsxHooks();

const { createElement } = await import("react");
const { configureFormatting } = await import("../ui/formatters.ts");
configureFormatting({
  locale: "pt-BR",
  currency: "BRL",
  timeZone: "America/Sao_Paulo",
});
await initPtBrI18n();
const { OrderCard } = await import("../components/orders/OrderCard.tsx");
const { buildOrdersGroups } = await import(
  "../components/orders/orders-summary-scope.ts"
);
const { isOrderLate } = await import("../components/orders/orders.utils.ts");

/**
 * A cor da linha: o estado (`data-state`) e o contorno de atraso. A prova de
 * que o CASO esta atrasado e `isOrderLate` (a regra de quem esta atrasado),
 * nunca a propria tinta. A TINTA segue o pedido atrasado, diga a linha o que
 * disser (D1 do coordenador, Onda 3): o chip "Atrasados N" conta por ela.
 */
function cor(html) {
  const state = /data-state="([a-z]+)"/.exec(html)?.[1] ?? null;
  const cls = /<button class="([^"]*)"/.exec(html)?.[1] ?? "";
  return { state, late: /\bis-late\b/.test(cls), critical: /\bis-critical\b/.test(cls) };
}
const COM_TINTA_DE_ATRASO = (html, quem) => {
  const c = cor(html);
  assert.ok(c.state === "late" && c.late, `${quem}: atrasado sem a tinta de atrasado (${JSON.stringify(c)})`);
};

const AGORA = Date.parse("2026-09-12T19:18:30.000Z");
const ha = (min) => new Date(AGORA - min * 60_000).toISOString();
const daqui = (ms) => new Date(AGORA + ms).toISOString();

const pedido = (extra = {}) => ({
  id: "ord-8208",
  code: "8208",
  origin: "IFOOD",
  channel: "DELIVERY",
  status: "IN_PREPARATION",
  createdAt: ha(5),
  sentAt: ha(5),
  items: [],
  kitchenTickets: [],
  totalCents: 2700,
  delivery: null,
  channelLink: null,
  fulfillmentNote: null,
  ...extra,
});

/** `channelLink.consumerCancellation` como `GET /orders` o manda (Onda 2, S4). */
const pedidoComCliente = ({ pending, expiresAt }, extra = {}) =>
  pedido({
    channelLink: {
      externalStatus: "CFM",
      consumerCancellation: {
        state: pending ? "PENDING" : "DECISION_SENT",
        pending,
        requestedAt: ha(1),
        expiresAt,
      },
    },
    ...extra,
  });

function linha(order, props = {}) {
  return staticMarkup(
    createElement(OrderCard, {
      order,
      selected: false,
      now: AGORA,
      onSelect: () => {},
      ...props,
    }),
  );
}

/** O texto e o tom do lugar da situacao, ou null. */
function situacao(html) {
  const match = /class="order-next-chip" data-tone="([a-z]+)">([^<]*)</.exec(html);
  return match ? { tone: match[1], text: match[2] } : null;
}

/** O texto VISIVEL: sem tags e sem o que e so para leitor de tela (`sr-only`). */
const semTags = (html) =>
  html.replace(/<span class="sr-only">[^<]*<\/span>/g, " ").replace(/<[^>]+>/g, " ");

/** O relogio da direita ("pronto ha 03:00") e o tom dele, ou null. */
function relogio(html) {
  const match = /class="order-row-clock" data-tone="([a-z]+)">([^<]*)</.exec(html);
  return match ? { tone: match[1], text: match[2] } : null;
}

test("L1: em rota, a linha diz ha quanto tempo a corrida saiu", async () => {
  const emRota = (delivery) =>
    pedido({ origin: "PUBLIC_LINK", status: "READY", sentAt: ha(12), delivery });
  const html = await linha(
    emRota({ status: "DISPATCHED", dispatchedAt: ha(8) }),
  );
  assert.ok(semTags(html).includes("saiu há 8 min"), semTags(html));
  // Sem a hora da saida, a situacao fala -- nunca um "saiu ha" inventado.
  const semHora = await linha(emRota({ status: "DISPATCHED" }));
  assert.doesNotMatch(semTags(semHora), /saiu há/);
  assert.equal(situacao(semHora)?.text, "Em rota");
});

test("L1: em rota e com mais de 20 min de pedido, a linha continua dizendo 'saiu ha', nao 'Atrasado'", async () => {
  // O atraso conta 20 min desde o envio: quase toda entrega em rota ja passou
  // dele, e o "saiu ha" nunca aparecia. Em rota o pedido ja saiu da loja.
  for (const minutos of [28, 50]) {
    const emRota = (delivery) =>
      pedido({ origin: "PUBLIC_LINK", status: "READY", createdAt: ha(minutos), sentAt: ha(minutos), delivery });
    const caso = emRota({ status: "DISPATCHED", dispatchedAt: ha(8) });
    assert.ok(isOrderLate(caso, AGORA), `${minutos} min: o caso nao ficou atrasado`);
    const html = await linha(caso);
    const texto = semTags(html);
    assert.ok(texto.includes("saiu há 8 min"), texto);
    assert.ok(!texto.includes("Atrasado") && !texto.includes("Crítico"), `${minutos} min: ${texto}`);
    // A tinta diz que esta atrasado; o texto diz a situacao (D1).
    COM_TINTA_DE_ATRASO(html, `${minutos} min`);
    // Sem a hora da saida, "Em rota" sozinho -- sem "Atrasado" e sem a idade.
    const semHora = await linha(emRota({ status: "DISPATCHED" }));
    assert.equal(situacao(semHora)?.text, "Em rota", `${minutos} min`);
    assert.ok(!semTags(semHora).includes("Atrasado") && !semTags(semHora).includes("Crítico"), `${minutos} min, sem hora`);
    assert.doesNotMatch(semHora, /order-row-age/, `${minutos} min, sem hora: a idade voltou`);
    COM_TINTA_DE_ATRASO(semHora, `${minutos} min, sem hora`);
  }
});

test("L2: disputa e cancelamento do cliente dizem a situacao com o prazo, em perigo -- e vencem o atraso", async () => {
  const disputa = await linha(pedido({ status: "READY" }), {
    disputeDeadlineByOrderId: new Map([["ord-8208", daqui(12 * 60_000 + 30_000)]]),
  });
  assert.deepEqual(situacao(disputa), { tone: "danger", text: "Negociação · 12:30" });

  const cliente = await linha(pedidoComCliente({ pending: true, expiresAt: daqui(4 * 60_000 + 10_000) }));
  assert.deepEqual(situacao(cliente), { tone: "danger", text: "Cancelamento · 04:10" });
  // Com prazo a direita, a idade nao se repete.
  assert.doesNotMatch(cliente, /order-row-age/);

  // Pedido atrasado (90 min na cozinha) com disputa: o prazo do dinheiro fala.
  const atrasado = await linha(pedido({ createdAt: ha(90), sentAt: ha(90) }), {
    disputeDeadlineByOrderId: new Map([["ord-8208", daqui(2 * 60_000)]]),
  });
  assert.equal(situacao(atrasado)?.text, "Negociação · 02:00");
  assert.doesNotMatch(atrasado, /class="order-delay/, "o atraso tomou o lugar da disputa");
  // A linha diz "Negociacao"; a tinta continua dizendo que esta atrasado (D1).
  COM_TINTA_DE_ATRASO(atrasado, "disputa atrasada");

  // Disputa sem prazo publicado: so a situacao, como no prototipo -- sem a
  // idade ao lado (Onda 3, A7).
  const semPrazo = await linha(pedido({ status: "READY" }), {
    disputeDeadlineByOrderId: new Map([["ord-8208", null]]),
  });
  assert.deepEqual(situacao(semPrazo), { tone: "danger", text: "Negociação" });
  assert.doesNotMatch(semPrazo, /order-row-age/);
});

test("L3: o cancelamento de canal e dito pela tabela, sem selo e sem terceira faixa", async () => {
  const cancelado = (cancellation) =>
    pedido({ status: "CANCELLED", channelLink: { externalStatus: "CONFIRMED", cancellation } });
  const ESPERADO = {
    REQUESTED: { tone: "warning", text: "Aguardando o iFood" },
    REFUSED_BY_PARTNER: { tone: "danger", text: "iFood negou" },
    UNCONFIRMED_BY_PARTNER: { tone: "warning", text: "Sem resposta" },
    NOT_DELIVERED_TO_PARTNER: { tone: "warning", text: "iFood não avisado" },
    CANCELLED_BY_PARTNER: { tone: "danger", text: "Cancelado no iFood" },
  };
  for (const [state, esperado] of Object.entries(ESPERADO)) {
    const html = await linha(cancelado(state));
    assert.deepEqual(situacao(html), esperado, state);
    assert.doesNotMatch(html, /channel-cancellation-chip/, `${state}: o selo voltou para a linha`);
    assert.doesNotMatch(html, /order-row-chips/, `${state}: a terceira faixa voltou`);
    // A situacao fala sozinha, como no prototipo: sem a idade (Onda 3, A7).
    assert.doesNotMatch(html, /order-row-age/, `${state}: a idade voltou ao lado da situacao`);
  }
  // Cancelado sem passar pelo parceiro: o de sempre.
  assert.deepEqual(situacao(await linha(cancelado(null))), { tone: "neutral", text: "Cancelado" });
});

test("L4: entrega da loja online sem corrida diz 'Sem corrida', sozinho (sem a idade, Onda 3)", async () => {
  const html = await linha(
    pedido({ origin: "PUBLIC_LINK", channel: "DELIVERY", status: "IN_PREPARATION", delivery: null }),
  );
  assert.deepEqual(situacao(html), { tone: "danger", text: "Sem corrida" });
  assert.ok(!semTags(html).includes("há 5 min"), semTags(html));
  assert.doesNotMatch(html, /order-row-age/);
  // Com corrida viva, o relogio da cozinha de sempre.
  const comCorrida = await linha(
    pedido({ origin: "PUBLIC_LINK", channel: "DELIVERY", delivery: { status: "ASSIGNED" } }),
  );
  assert.equal(situacao(comCorrida), null);
});

test("L5: com o cancelamento do cliente na linha da lista, o agrupador e a linha falam do mesmo pedido", async () => {
  const pedindo = pedidoComCliente({ pending: true, expiresAt: daqui(3 * 60_000) }, { id: "cliente", status: "READY" });
  const agrupar = (order) =>
    buildOrdersGroups({
      orders: [order],
      readyOrders: [],
      chip: null,
      now: AGORA,
      disputeDeadlineByOrderId: new Map(),
      summary: undefined,
      coversList: true,
    }).map((grupo) => grupo.key);

  assert.deepEqual(agrupar(pedindo), ["decidir"]);
  assert.deepEqual(situacao(await linha(pedindo)), { tone: "danger", text: "Cancelamento · 03:00" });
  // Ja respondido (ou nunca houve, ou API antiga sem o campo): os dois no pronto, juntos.
  const respondido = pedidoComCliente({ pending: false, expiresAt: daqui(3 * 60_000) }, { id: "cliente", status: "READY" });
  for (const order of [respondido, pedido({ id: "cliente", status: "READY", channelLink: { externalStatus: "CFM" } })]) {
    assert.deepEqual(agrupar(order), ["prontos"]);
    assert.notEqual(situacao(await linha(order))?.text, "Cancelamento · 03:00");
  }
});

test("L6 (D6): loja online pronta com corrida e sem despacho diz 'Falta despachar' em alerta, no lugar de 'pronto ha'", async () => {
  const html = await linha(
    pedido({
      origin: "PUBLIC_LINK",
      status: "READY",
      createdAt: ha(9),
      sentAt: ha(9),
      delivery: { id: "d1", status: "PENDING" },
      kitchenTickets: [{ id: "k1", status: "READY", readyAt: ha(3), createdAt: ha(9), kitchenStation: { name: "Cozinha", type: "KITCHEN" } }],
    }),
  );
  assert.deepEqual(situacao(html), { tone: "warning", text: "Falta despachar" });
  assert.ok(!/pronto há/i.test(semTags(html)), "a linha ainda diz 'pronto ha'");
});

/*
 * L7. A SITUACAO QUE DIZ O QUE FALTA VENCE O ATRASO (prototipo, `rowInfo`). A
 * tabela ja dizia "sem corrida vence o atraso", mas a linha punha "Atrasado"
 * (e "Critico") na frente: o pedido que ninguem vai levar parecia so atrasado.
 */
test("L7: loja sem corrida E atrasada (ou critica) diz 'Sem corrida', nunca so 'Atrasado'", async () => {
  for (const minutos of [25, 70]) {
    const caso = pedido({
      origin: "PUBLIC_LINK",
      channel: "DELIVERY",
      status: "IN_PREPARATION",
      createdAt: ha(minutos),
      sentAt: ha(minutos),
      delivery: null,
    });
    // O pedido esta mesmo atrasado (a regra de quem esta atrasado nao mudou).
    assert.ok(isOrderLate(caso, AGORA), `${minutos} min: o caso nao ficou atrasado`);
    const html = await linha(caso);
    assert.deepEqual(situacao(html), { tone: "danger", text: "Sem corrida" }, `${minutos} min`);
    const texto = semTags(html);
    assert.ok(!texto.includes("Atrasado"), `${minutos} min: 'Atrasado' por cima de 'Sem corrida'`);
    assert.ok(!texto.includes("Crítico"), `${minutos} min: 'Critico' por cima de 'Sem corrida'`);
    // Onda 3 (A7): a situacao sozinha, sem a idade; a tinta diz o atraso (D1).
    assert.doesNotMatch(html, /order-row-age/, `${minutos} min: a idade ao lado da situacao`);
    COM_TINTA_DE_ATRASO(html, `${minutos} min`);
  }
});

test("L7: loja pronta sem despacho E atrasada diz 'Falta despachar'; o iFood de frota propria diz 'pronto ha', nunca 'Atrasado'", async () => {
  const pronto = (extra) =>
    pedido({
      status: "READY",
      createdAt: ha(30),
      sentAt: ha(30),
      kitchenTickets: [{ id: "k1", status: "READY", readyAt: ha(3), createdAt: ha(30), kitchenStation: { name: "Cozinha", type: "KITCHEN" } }],
      ...extra,
    });
  const casoDaLoja = pronto({ origin: "PUBLIC_LINK", delivery: { id: "d1", status: "PENDING" } });
  assert.ok(isOrderLate(casoDaLoja, AGORA), "o caso da loja nao ficou atrasado");
  const loja = await linha(casoDaLoja);
  assert.deepEqual(situacao(loja), { tone: "warning", text: "Falta despachar" });
  assert.ok(!semTags(loja).includes("Atrasado"), "'Atrasado' por cima de 'Falta despachar'");
  assert.doesNotMatch(loja, /order-row-age/, "a idade ao lado de 'Falta despachar'");
  COM_TINTA_DE_ATRASO(loja, "loja");

  const ifood = await linha(
    pronto({ channelLink: { orderTiming: "IMMEDIATE", deliveredBy: "MERCHANT", cancellation: null } }),
  );
  // Onda 3 (A5): pronto com o relogio de "pronto ha" diz ha quanto tempo esta
  // no balcao, a palavra do prototipo; "Atrasado" escondia isso.
  assert.ok(semTags(ifood).includes("pronto há 03:00"), semTags(ifood));
  assert.ok(!semTags(ifood).includes("Atrasado"), "'Atrasado' por cima de 'pronto ha'");
  // ... em tom de ALERTA: o atraso nao perde o sinal ao perder a palavra.
  assert.deepEqual(relogio(ifood), { tone: "warning", text: "pronto há 03:00" });
  assert.ok(situacao(ifood) === null, "o iFood ganhou a situacao da loja");

  // Pronto SEM a hora do pronto nao tem "pronto ha" para dizer: o atraso fala.
  const semHora = await linha(
    pronto({ kitchenTickets: [], channelLink: { orderTiming: "IMMEDIATE", deliveredBy: "MERCHANT", cancellation: null } }),
  );
  assert.ok(semTags(semHora).includes("Atrasado"), semTags(semHora));
  assert.ok(!/pronto há/.test(semTags(semHora)), semTags(semHora));
});

/*
 * L10 (Onda 3, A5): PRONTO E ATRASADO DIZ "pronto ha", a palavra do
 * prototipo, em tom de alerta; NA COZINHA e atrasado continua "Atrasado" (e
 * "Critico") com a idade. Quem esta atrasado nao muda: so a palavra e o tom.
 */
test("L10: pronto e atrasado diz 'pronto ha' em alerta; na cozinha e atrasado continua 'Atrasado'", async () => {
  const pronto = (minutos, prontoHa) =>
    pedido({
      origin: "INTERNAL",
      channel: "TAKEAWAY",
      status: "READY",
      createdAt: ha(minutos),
      sentAt: ha(minutos),
      kitchenTickets: [{ id: "k1", status: "READY", readyAt: ha(prontoHa), createdAt: ha(minutos), kitchenStation: { name: "Cozinha", type: "KITCHEN" } }],
    });
  // Atrasado (25 min), pronto ha 4 min: o relogio fala, em alerta.
  const atrasado = await linha(pronto(25, 4));
  assert.deepEqual(relogio(atrasado), { tone: "warning", text: "pronto há 04:00" });
  assert.ok(!/Atrasado|Crítico/.test(semTags(atrasado)), semTags(atrasado));
  // A tinta diz o atraso (D1), e sem a idade (Onda 3, A7).
  COM_TINTA_DE_ATRASO(atrasado, "pronto atrasado");
  assert.doesNotMatch(atrasado, /order-row-age/);
  // Critico (40 min): a mesma coisa -- e o relogio que ja passou de 10 min no
  // balcao continua no perigo dele, nunca rebaixado para alerta.
  const critico40 = await linha(pronto(40, 4));
  assert.deepEqual(relogio(critico40), { tone: "warning", text: "pronto há 04:00" });
  assert.deepEqual(cor(critico40), { state: "late", late: true, critical: true });
  assert.deepEqual(relogio(await linha(pronto(40, 12))), { tone: "danger", text: "pronto há 12:00" });
  // Sem atraso (15 min): o tom calmo de sempre.
  assert.deepEqual(relogio(await linha(pronto(15, 4))), { tone: "plain", text: "pronto há 04:00" });

  // Na cozinha e atrasado: a palavra, e a idade ao lado.
  const cozinha = (minutos) =>
    pedido({ origin: "INTERNAL", channel: "TAKEAWAY", status: "IN_PREPARATION", createdAt: ha(minutos), sentAt: ha(minutos) });
  const late = await linha(cozinha(25));
  assert.match(late, /class="order-delay">Atrasado</);
  assert.match(late, /class="order-row-age">há 25 min</);
  assert.ok(relogio(late) === null, "o relogio da cozinha apareceu no lugar de 'Atrasado'");
  // Dizendo "Atrasado", a linha se pinta de atrasada.
  assert.deepEqual(cor(late), { state: "late", late: true, critical: false });
  const critico = await linha(cozinha(40));
  assert.match(critico, /class="order-delay critical">Crítico</);
  assert.match(critico, /class="order-row-age">há 40 min</);
  assert.deepEqual(cor(critico), { state: "late", late: true, critical: true });
  // Na cozinha sem atraso: o relogio da cozinha, sem idade repetida.
  const emDia = await linha(cozinha(5));
  assert.deepEqual(relogio(emDia), { tone: "plain", text: "há 5 min" });
  assert.doesNotMatch(emDia, /order-row-age/);
  assert.equal(cor(emDia).state, "prep");
});

/*
 * L11 (D2 do coordenador, Onda 3): ATRASO NUNCA SO POR COR. Atrasado e a
 * linha diz a situacao no lugar de "Atrasado": a palavra vai so para o leitor
 * de tela (`sr-only`), uma vez. Quem ja escreve "Atrasado", e quem nao esta
 * atrasado, nao ganha nada.
 */
test("L11: atrasado sem a palavra na linha ganha 'Atrasado' so para o leitor de tela", async () => {
  const soLeitor = (html) => [...html.matchAll(/<span class="sr-only">([^<]*)<\/span>/g)].map((m) => m[1]);
  const pronto = (extra = {}) =>
    pedido({
      origin: "INTERNAL",
      channel: "TAKEAWAY",
      status: "READY",
      createdAt: ha(30),
      sentAt: ha(30),
      kitchenTickets: [{ id: "k1", status: "READY", readyAt: ha(3), createdAt: ha(30), kitchenStation: { name: "Cozinha", type: "KITCHEN" } }],
      ...extra,
    });
  const CASOS = [
    ["pronto ha", pronto()],
    ["em rota", pronto({ origin: "PUBLIC_LINK", channel: "DELIVERY", delivery: { status: "DISPATCHED", dispatchedAt: ha(8) } })],
    ["falta despachar", pronto({ origin: "PUBLIC_LINK", channel: "DELIVERY", delivery: { id: "d1", status: "PENDING" } })],
    ["sem corrida", pedido({ origin: "PUBLIC_LINK", status: "IN_PREPARATION", createdAt: ha(30), sentAt: ha(30), delivery: null })],
  ];
  for (const [caso, order] of CASOS) {
    assert.ok(isOrderLate(order, AGORA), `${caso}: o caso nao esta atrasado`);
    const html = await linha(order);
    assert.ok(!semTags(html).includes("Atrasado"), `${caso}: 'Atrasado' visivel`);
    assert.deepEqual(soLeitor(html), ["Atrasado"], caso);
    // Critico (35 min ou mais): o leitor de tela ouve "Critico", como o
    // contorno `is-critical` diz a quem ve.
    const critico = await linha({ ...order, createdAt: ha(40), sentAt: ha(40) });
    assert.ok(cor(critico).critical, `${caso}: o caso critico nao ficou critico`);
    assert.ok(!/Crítico|Atrasado/.test(semTags(critico)), `${caso}: palavra visivel no critico`);
    assert.deepEqual(soLeitor(critico), ["Crítico"], `${caso} critico`);
  }
  // Disputa com 90 min: critica.
  const disputa = await linha(pedido({ createdAt: ha(90), sentAt: ha(90) }), {
    disputeDeadlineByOrderId: new Map([["ord-8208", daqui(2 * 60_000)]]),
  });
  assert.deepEqual(soLeitor(disputa), ["Crítico"], "disputa critica");
  const disputaAtrasada = await linha(pedido({ createdAt: ha(25), sentAt: ha(25) }), {
    disputeDeadlineByOrderId: new Map([["ord-8208", daqui(2 * 60_000)]]),
  });
  assert.deepEqual(soLeitor(disputaAtrasada), ["Atrasado"], "disputa atrasada");

  // Ja escreve "Atrasado": nada a mais. Sem atraso: nada.
  const naCozinha = await linha(pedido({ createdAt: ha(25), sentAt: ha(25) }));
  assert.match(naCozinha, /class="order-delay">Atrasado</);
  assert.deepEqual(soLeitor(naCozinha), []);
  assert.deepEqual(soLeitor(await linha(pronto({ createdAt: ha(9), sentAt: ha(9) }))), []);
  // Nenhuma regiao viva nova na linha.
  assert.doesNotMatch(disputa, /aria-live/);
});

/*
 * L12 (D3 do coordenador): QUEM PEDE DECISAO DIZ A SITUACAO. iFood cancelado
 * la (CAN) com a comanda daqui pronta, enviado ha 30 min: a linha dizia
 * "Atrasado ha 30 min"; o prototipo (`pc-partner`) diz sempre "Cancelado no
 * iFood".
 */
test("L12: cancelado no iFood e atrasado diz 'Cancelado no iFood', nunca 'Atrasado'", async () => {
  for (const externalStatus of ["CAN", "CANCELLED"]) {
    const caso = pedido({ status: "READY", createdAt: ha(30), sentAt: ha(30), channelLink: { externalStatus } });
    assert.ok(isOrderLate(caso, AGORA), `${externalStatus}: o caso nao esta atrasado`);
    const html = await linha(caso);
    assert.deepEqual(situacao(html), { tone: "danger", text: "Cancelado no iFood" }, externalStatus);
    assert.ok(!/Atrasado|Crítico/.test(semTags(html)), `${externalStatus}: ${semTags(html)}`);
    assert.doesNotMatch(html, /order-row-age/, `${externalStatus}: a idade ao lado da situacao`);
    // A tinta diz o atraso (D1), e o leitor de tela ouve a palavra (D2).
    COM_TINTA_DE_ATRASO(html, externalStatus);
    assert.match(html, /<span class="sr-only">Atrasado<\/span>/);
  }
});

/*
 * L13 (D6 do coordenador): CONCLUIDO MOSTRA A HORA, como o prototipo
 * (`rowInfo`): "15:48" no tom apagado; o do iFood, "Concluido · 15:48". A hora
 * e a da ultima comanda entregue; sem ela, so "Concluido". Cancelado continua
 * "Cancelado", sem hora.
 */
test("L13: concluido mostra a hora da conclusao; o do iFood, 'Concluido · HH:MM'; cancelado sem hora", async () => {
  const comanda = (deliveredAt) => ({
    id: "k1", status: "DELIVERED", readyAt: ha(40), deliveredAt, createdAt: ha(60),
    kitchenStation: { name: "Cozinha", type: "KITCHEN" },
  });
  // AGORA = 16:18 em Sao Paulo: entregue ha 30 min = 15:48; a ultima comanda vence.
  const daCasa = pedido({
    origin: "INTERNAL",
    channel: "TAKEAWAY",
    status: "DELIVERED",
    kitchenTickets: [comanda(ha(50)), { ...comanda(ha(30)), id: "k2" }],
  });
  assert.deepEqual(situacao(await linha(daCasa)), { tone: "neutral", text: "15:48" });
  const doIfood = pedido({
    status: "DELIVERED",
    channelLink: { externalStatus: "CON" },
    kitchenTickets: [comanda(ha(30))],
  });
  assert.deepEqual(situacao(await linha(doIfood)), { tone: "neutral", text: "Concluído · 15:48" });
  // Com comanda ainda nao entregue: so "Concluido", sem hora inventada.
  assert.deepEqual(
    situacao(await linha({ ...daCasa, kitchenTickets: [comanda(null)] })),
    { tone: "neutral", text: "Concluído" },
  );
  // SEM PRODUCAO (nenhuma comanda): nasce concluido no envio, e a hora e o
  // `sentAt` (enviado ha 12 min = 16:06). Sem nem ele: so "Concluido".
  assert.deepEqual(
    situacao(await linha({ ...daCasa, kitchenTickets: [], sentAt: ha(12) })),
    { tone: "neutral", text: "16:06" },
  );
  assert.deepEqual(
    situacao(await linha({ ...daCasa, kitchenTickets: [], sentAt: null })),
    { tone: "neutral", text: "Concluído" },
  );
  // Cancelado: "Cancelado", sem hora, mesmo com comanda entregue.
  const cancelado = await linha({ ...daCasa, status: "CANCELLED" });
  assert.deepEqual(situacao(cancelado), { tone: "neutral", text: "Cancelado" });
  assert.doesNotMatch(semTags(cancelado), /\d{2}:\d{2}/);
});

test("L8 (D5): o pedido do link agendado diz 'abre às HH:MM' com o promotesAt; sem ele, a hora combinada", async () => {
  const { TicketRow } = await import("../components/orders/TicketRow.tsx");
  const ticket = (extra) => ({
    id: "t1",
    status: "PENDING",
    customerName: "Ana",
    customerPhone: "11999990000",
    customerNote: null,
    itemsSnapshot: [{ productId: "p1", name: "Pizza", quantity: 1, note: null }],
    subtotalCents: 6000,
    totalCents: 6000,
    createdAt: ha(5),
    expiresAt: daqui(60 * 60_000),
    scheduledFor: "2026-09-12T23:30:00.000Z",
    ...extra,
  });
  const linhaDoTicket = (entry) =>
    staticMarkup(createElement(TicketRow, { entry, selected: false, now: AGORA, onSelect: () => {} }));
  const comPromocao = semTags(
    await linhaDoTicket({ id: "ticket:t1", scheduled: true, ticket: ticket({ promotesAt: "2026-09-12T22:50:00.000Z" }) }),
  );
  assert.ok(comPromocao.includes("abre às 19:50"), comPromocao);
  assert.ok(!comPromocao.includes("Agendado"), comPromocao);
  const semPromocao = semTags(await linhaDoTicket({ id: "ticket:t1", scheduled: true, ticket: ticket({}) }));
  // A data relativa ("hoje") e contada do relogio de verdade: so o texto e a hora.
  assert.ok(/Agendado · .*20:30/.test(semPromocao), semPromocao);
  assert.ok(!semPromocao.includes("abre às"), semPromocao);
});

test("L9: o agendado que abre em OUTRO dia diz o dia, e a hora combinada continua na linha", async () => {
  const { TicketRow } = await import("../components/orders/TicketRow.tsx");
  const ticket = (promotesAt, scheduledFor) => ({
    id: "t1",
    status: "PENDING",
    customerName: "Ana",
    customerPhone: "11999990000",
    customerNote: null,
    itemsSnapshot: [{ productId: "p1", name: "Pizza", quantity: 1, note: null }],
    subtotalCents: 6000,
    totalCents: 6000,
    createdAt: ha(5),
    expiresAt: daqui(60 * 60_000),
    scheduledFor,
    promotesAt,
  });
  const texto = async (promotesAt, scheduledFor) =>
    semTags(
      await staticMarkup(
        createElement(TicketRow, {
          entry: { id: "ticket:t1", scheduled: true, ticket: ticket(promotesAt, scheduledFor) },
          selected: false,
          now: AGORA,
          onSelect: () => {},
        }),
      ),
    ).replace(/\s+/g, " ");
  // Hoje (AGORA = 12/09 16:18 em Sao Paulo): so a hora, e a combinada embaixo.
  const hoje = await texto("2026-09-12T22:50:00.000Z", "2026-09-12T23:30:00.000Z");
  assert.ok(hoje.includes("abre às 19:50"), hoje);
  assert.ok(hoje.includes("para hoje às 20:30"), hoje);
  // Amanha.
  const amanha = await texto("2026-09-13T22:50:00.000Z", "2026-09-13T23:30:00.000Z");
  assert.ok(amanha.includes("abre amanhã às 19:50"), amanha);
  assert.ok(amanha.includes("para amanhã às 20:30"), amanha);
  // Daqui a 3 dias: a data explicita.
  const depois = await texto("2026-09-15T22:50:00.000Z", "2026-09-15T23:30:00.000Z");
  assert.ok(/abre \S*15\/09\S* às 19:50/.test(depois), depois);
  assert.ok(/para \S*15\/09\S* às 20:30/.test(depois), depois);
  assert.ok(!depois.includes("abre às"), depois);

  // A hora combinada tem faixa propria. Dentro da faixa de origem e tipo, que
  // corta no fim, ela sumia a 1366 ao lado do total ("para hoje…").
  const html = await staticMarkup(
    createElement(TicketRow, {
      entry: {
        id: "ticket:t1",
        scheduled: true,
        ticket: ticket("2026-09-13T22:50:00.000Z", "2026-09-13T23:30:00.000Z"),
      },
      selected: false,
      now: AGORA,
      onSelect: () => {},
    }),
  );
  const faixaDeOrigem = html.slice(
    html.indexOf('class="order-row-trail"'),
    html.indexOf('class="order-row-total"'),
  );
  assert.ok(faixaDeOrigem.length > 0, "a faixa de origem existe");
  assert.ok(!faixaDeOrigem.includes("para amanhã"), faixaDeOrigem);
  assert.ok(
    /class="order-row-chips"[^>]*>\s*<span class="order-row-scheduled-for"[^>]*>para amanhã às 20:30<\/span>/.test(
      html,
    ),
    html,
  );
});

