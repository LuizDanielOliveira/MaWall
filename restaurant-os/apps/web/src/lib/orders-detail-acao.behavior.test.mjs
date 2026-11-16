import assert from "node:assert/strict";
import test from "node:test";
import {
  filterRecorded,
  findRecorded,
  resetRecordedElements,
} from "./testing/jsx-recorder.mjs";
import {
  initPtBrI18n,
  registerTsxHooks,
  staticMarkup,
} from "./testing/mount-tsx.mjs";

/**
 * A COLUNA DA ACAO, montada (Onda 1, 11/11/2026, prototipo aprovado).
 *
 * O que se prende aqui: com varias decisoes ao mesmo tempo ha UMA em frente
 * (a precedencia e a ordem do corpo) e nenhum botao some; o numero grande le
 * o relogio da fila; o caminho do pedido so aparece fora das decisoes do
 * iFood; e a comanda corta os itens em quatro ANUNCIANDO o resto.
 */
registerTsxHooks({
  recordJsx: true,
  stubs: {
    "/lib/api.ts":
      "export const api = {}; export class ApiError extends Error {}",
  },
});

const { OrderDetailPanel } = await import(
  "../components/orders/OrderDetailPanel.tsx"
);
const { createElement } = await import("react");
const { QueryClient, QueryClientProvider } = await import(
  "@tanstack/react-query"
);
const { configureFormatting } = await import("../ui/formatters.ts");
configureFormatting({
  locale: "pt-BR",
  currency: "BRL",
  timeZone: "America/Sao_Paulo",
});
const i18n = await initPtBrI18n();

if (globalThis.navigator && globalThis.navigator.onLine !== true) {
  Object.defineProperty(globalThis.navigator, "onLine", {
    configurable: true,
    get: () => true,
  });
}

// Relogio real: com prazo correndo (disputa, cliente) o painel le o proprio
// relogio de 1 s, nao o `now` da fila.
const NOW = Date.now();
const ago = (min) => new Date(NOW - min * 60_000).toISOString();
const ahead = (min) => new Date(NOW + min * 60_000).toISOString();

function item(id, quantity = 1) {
  return {
    id,
    productId: id,
    quantity,
    unitPriceCents: 1000,
    status: "SENT",
    product: { name: `Produto ${id}` },
  };
}

function pedido(extra = {}) {
  return {
    id: "ord-1",
    code: "4821",
    origin: "IFOOD",
    originRef: "ifood-4821",
    channel: "TAKEAWAY",
    status: "READY",
    customerName: "Marina Couto",
    customerPhone: null,
    fulfillmentNote: "Pago no aplicativo — NAO cobrar na entrega.",
    subtotalCents: 3000,
    totalCents: 3000,
    createdAt: ago(30),
    sentAt: ago(29),
    session: null,
    delivery: null,
    bill: null,
    items: [item("a"), item("b"), item("c")],
    channelLink: { orderTiming: "IMMEDIATE", deliveredBy: null, cancellation: null },
    kitchenTickets: [
      {
        id: "kt1",
        status: "READY",
        readyAt: ago(2),
        createdAt: ago(29),
        kitchenStation: { name: "Cozinha", type: "KITCHEN" },
      },
    ],
    ...extra,
  };
}

function logistica(extra = {}) {
  return {
    pickupCode: null,
    customerPhoneLocalizer: null,
    deliveredBy: null,
    courier: null,
    timeline: [],
    trackingAvailable: false,
    schedule: null,
    payment: { methods: [] },
    benefits: [],
    customerDocument: null,
    dispute: null,
    cancellationQuota: [],
    cancellation: null,
    consumerCancellation: null,
    ...extra,
  };
}

async function painel(order, logistics, props = {}) {
  resetRecordedElements();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(["channel-orders", "logistics", order.id], logistics);
  return staticMarkup(
    createElement(
      QueryClientProvider,
      { client },
      createElement(OrderDetailPanel, {
        token: "t",
        order,
        loading: false,
        canCancel: true,
        cancelling: false,
        canReview: true,
        canSignalReady: true,
        canConfirmDelivery: true,
        canDispatch: true,
        remoteAuthorityKnown: true,
        reviewing: false,
        onAccept: async () => true,
        onReject: async () => true,
        onCancel: async () => true,
        onCancelChannel: async () => true,
        onOpenTable: () => {},
        onGoToKitchen: () => {},
        onGoToBar: () => {},
        onGoToBilling: () => {},
        onClose: () => {},
        now: NOW,
        ...props,
      }),
    ),
  );
}

const textOf = (markup) =>
  markup
    .replace(/<[^>]+>/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ");

const temClasse = (nome) => (props) =>
  String(props.className ?? "").split(" ").includes(nome);

test("disputa, cancelamento do cliente e pronto ao mesmo tempo: a disputa na frente e nada some", async () => {
  const markup = await painel(
    pedido(),
    logistica({
      dispute: {
        disputeId: "d1",
        action: null,
        scenario: "DELAY",
        // O prazo mais proximo lidera (passe de acabamento): a disputa vence
        // antes do cancelamento do cliente.
        expiresAt: ahead(3),
        alternatives: [],
        acceptReasons: [],
        timeoutAction: null,
      },
      consumerCancellation: {
        state: "PENDING",
        requestedAt: ago(1),
        expiresAt: ahead(4),
        reason: null,
        code: null,
        decision: null,
        partnerReason: null,
        canDecide: true,
      },
    }),
  );
  const text = textOf(markup);

  const corpo = findRecorded(temClasse("order-detail-body"));
  assert.equal(corpo.props["data-lead"], "dispute", "a disputa nao ficou na frente");

  // Todas as decisoes continuam alcancaveis, cada uma com o proprio botao.
  assert.ok(text.includes(i18n.t("orders.channelDispute.accept")));
  assert.ok(text.includes(i18n.t("orders.channelDispute.reject")));
  assert.ok(text.includes(i18n.t("orders.consumerCancel.accept")));
  assert.ok(text.includes(i18n.t("orders.consumerCancel.deny")));
  assert.ok(text.includes(i18n.t("orders.channelReady.button")));

  // O prazo grande e o da propria disputa: o numero grande nao repete, e o
  // caminho do pedido espera a decisao.
  assert.equal(filterRecorded(temClasse("order-action-lead")).length, 0);
  assert.equal(filterRecorded(temClasse("order-path")).length, 0);
});

test("sem decisao do iFood: o numero grande le o relogio da fila e o caminho aparece", async () => {
  const markup = await painel(pedido(), logistica());
  const lead = findRecorded(temClasse("order-action-lead"));
  assert.ok(lead, "o numero grande nao montou");
  const text = textOf(markup);
  assert.ok(text.includes(i18n.t("orders.detail.lead.readySince")));
  assert.match(text, /02:00/, "o relogio nao e o da fila");

  const corpo = findRecorded(temClasse("order-detail-body"));
  assert.equal(corpo.props["data-lead"], undefined);

  const passos = filterRecorded(temClasse("order-path-step"));
  assert.deepEqual(
    passos.map((passo) => passo.props["data-state"]),
    ["done", "done", "now", "todo"],
  );
  assert.ok(text.includes(i18n.t("orders.detail.path.pickedUp")));
});

test("cancelado: o numero grande e a hora do cancelamento; o papel leva o carimbo", async () => {
  const markup = await painel(
    pedido({
      origin: "INTERNAL",
      channel: "COUNTER",
      status: "CANCELLED",
      cancelledAt: ago(5),
      fulfillmentNote: null,
      channelLink: null,
      kitchenTickets: [],
    }),
    logistica(),
  );
  const text = textOf(markup);
  assert.ok(text.includes(i18n.t("orders.detail.lead.cancelledAt")));
  const carimbo = findRecorded(temClasse("order-stamp"));
  assert.equal(carimbo?.props["data-tone"], "danger");
  assert.ok(text.includes(i18n.t("orders.detail.path.cancelled")));
});

test("a comanda mostra quatro itens e anuncia o resto", async () => {
  const markup = await painel(
    pedido({ items: ["a", "b", "c", "d", "e", "f"].map((id) => item(id)) }),
    logistica(),
  );
  const text = textOf(markup);
  assert.equal(filterRecorded(temClasse("order-detail-item")).length, 4);
  assert.ok(text.includes(i18n.t("orders.detail.moreItems", { count: 2 })));
  const botao = findRecorded(temClasse("order-items-toggle"));
  assert.equal(botao.props.type, "button");
  assert.equal(botao.props["aria-expanded"], false);

  // Quatro ou menos: nenhum botao.
  await painel(pedido(), logistica());
  assert.equal(filterRecorded(temClasse("order-items-toggle")).length, 0);
});

test("o primario vem antes do fantasma: Aceitar antes de Recusar", async () => {
  const markup = await painel(
    pedido({ status: "DRAFT", sentAt: null, kitchenTickets: [] }),
    logistica(),
  );
  const aceitar = markup.indexOf(i18n.t("orders.review.accept"));
  const recusar = markup.indexOf(`>${i18n.t("orders.review.reject")}<`);
  assert.ok(aceitar > 0 && recusar > aceitar, "o primario saiu de cima");
  const corpo = findRecorded(temClasse("order-detail-body"));
  assert.equal(corpo.props["data-lead"], "review");
});

/*
 * UM LIDER POR VEZ (passe de acabamento, A2). O lider e o primeiro bloco
 * ACIONAVEL: disputa e cancelamento do cliente (o de prazo mais proximo),
 * aceite, e o proximo passo. Bloqueado (sem permissao, sem `canDecide`) mostra
 * a nota e passa a vez. Conta-se o botao marcado `data-lead-action`.
 */
const lideres = () =>
  filterRecorded((props) => props["data-lead-action"] === "true");
const disputaAberta = (extra = {}) => ({
  disputeId: "d1",
  action: null,
  scenario: "DELAY",
  expiresAt: ahead(6),
  alternatives: [],
  acceptReasons: [],
  timeoutAction: null,
  ...extra,
});
const clientePedindo = (extra = {}) => ({
  state: "PENDING",
  requestedAt: ago(1),
  expiresAt: ahead(3),
  reason: null,
  code: null,
  decision: null,
  partnerReason: null,
  canDecide: true,
  ...extra,
});

test("atrasado + disputa + cancelamento do cliente: um lider (o prazo mais proximo) e o atraso vira linha de alerta", async () => {
  const markup = await painel(
    pedido({ status: "IN_PREPARATION", kitchenTickets: [] }),
    logistica({ dispute: disputaAberta(), consumerCancellation: clientePedindo() }),
  );
  const unicos = lideres();
  assert.equal(unicos.length, 1, "mais de um botao lider");
  assert.equal(
    findRecorded(temClasse("order-detail-body")).props["data-lead"],
    "consumer",
    "o cancelamento do cliente vence em 3 min e a disputa em 6: ele lidera",
  );
  assert.ok(textOf(markup).includes(i18n.t("orders.consumerCancel.deny")));
  // Sem numero grande, o atraso continua dito.
  assert.equal(filterRecorded(temClasse("order-action-lead")).length, 0);
  const atraso = findRecorded(temClasse("order-action-late"));
  assert.ok(atraso, "o atraso sumiu da coluna");
  assert.ok(
    textOf(markup).includes(`${i18n.t("orders.card.late")} · `),
    "a linha do atraso nao diz 'Atrasado · ha N min'",
  );
});

test("pronto e atrasado com a decisao na frente: a coluna nao diz 'Atrasado', como a linha (a regra unica, Onda 3)", async () => {
  // O pedido padrao esta pronto ha 2 min e chegou ha 29: atrasado, com o
  // relogio de "pronto ha". A linha da fila diz "pronto ha"; a coluna diz igual.
  const markup = await painel(
    pedido(),
    logistica({ consumerCancellation: clientePedindo() }),
  );
  assert.equal(filterRecorded(temClasse("order-action-lead")).length, 0, "a decisao nao tomou o numero grande");
  assert.ok(!findRecorded(temClasse("order-action-late")), "a coluna ganhou a linha 'Atrasado' de um pedido pronto");
  assert.ok(!textOf(markup).includes(`${i18n.t("orders.card.late")} · `));
});

test("sem permissao para a disputa: nota de bloqueio e o proximo passo lidera", async () => {
  const markup = await painel(pedido(), logistica({ dispute: disputaAberta() }), {
    canCancel: false,
  });
  assert.ok(textOf(markup).includes(i18n.t("orders.channelDispute.locked")));
  const unicos = lideres();
  assert.equal(unicos.length, 1, "o pronto virou fantasma e ninguem lidera");
  assert.ok(temClasse("ds-btn-primary")(unicos[0].props));
  assert.equal(
    findRecorded(temClasse("order-detail-body")).props["data-lead"],
    undefined,
  );
});

test("cancelamento do cliente sem canDecide nao segura a vez", async () => {
  await painel(
    pedido(),
    logistica({ consumerCancellation: clientePedindo({ canDecide: false }) }),
  );
  const unicos = lideres();
  assert.equal(unicos.length, 1);
  assert.equal(
    findRecorded(temClasse("order-detail-body")).props["data-lead"],
    undefined,
  );
});

test("nada acionavel (pedido da casa cancelado): zero lideres", async () => {
  await painel(
    pedido({
      origin: "INTERNAL",
      channel: "COUNTER",
      status: "CANCELLED",
      cancelledAt: ago(5),
      fulfillmentNote: null,
      channelLink: null,
      kitchenTickets: [],
    }),
    logistica(),
  );
  assert.equal(lideres().length, 0);
});

test("aguardando aceite: Aceitar e o unico lider", async () => {
  await painel(
    pedido({ status: "DRAFT", sentAt: null, kitchenTickets: [] }),
    logistica(),
  );
  const unicos = lideres();
  assert.equal(unicos.length, 1);
  assert.ok(JSON.stringify(unicos[0].props.children).includes(i18n.t("orders.review.accept")));
});

test("disputa vencida num pedido aceito: nada de prazo sob 'Aceite em'; o numero grande e o do proximo passo (A3, 4b)", async () => {
  const markup = await painel(
    pedido({ sentAt: ago(9), createdAt: ago(10) }),
    logistica({ dispute: disputaAberta({ expiresAt: ago(1) }) }),
  );
  const text = textOf(markup);
  assert.ok(!text.includes(i18n.t("orders.detail.lead.acceptIn")), "o prazo da disputa saiu como prazo de aceite");
  assert.ok(!text.includes(i18n.t("orders.row.overdue")));
  // 4b: a disputa vencida nao pede mais decisao; o relogio da fila volta.
  const lead = findRecorded(temClasse("order-action-lead"));
  assert.ok(lead, "a disputa venceu e o numero grande continuou sumido");
  assert.ok(text.includes(i18n.t("orders.detail.lead.readySince")), "o numero grande nao e o 'Pronto ha' do proximo passo");
});

test("pronto e atrasado: o 'Pronto ha' grande fica em ALERTA, o mesmo tom do 'pronto ha' da fila (A4; Onda 3, A5)", async () => {
  await painel(
    pedido({ sentAt: ago(25), createdAt: ago(26) }),
    logistica(),
  );
  const lead = findRecorded(temClasse("order-action-lead"));
  assert.equal(lead.props["data-tone"], "warning");
  // Pronto ha mais de 10 min no balcao: o perigo do proprio relogio fica.
  await painel(
    pedido({
      sentAt: ago(25),
      createdAt: ago(26),
      kitchenTickets: [{ id: "kt1", status: "READY", readyAt: ago(12), createdAt: ago(25), kitchenStation: { name: "Cozinha", type: "KITCHEN" } }],
    }),
    logistica(),
  );
  assert.equal(findRecorded(temClasse("order-action-lead")).props["data-tone"], "danger");
  // Na cozinha e atrasado: perigo, como o "Atrasado" da fila.
  await painel(pedido({ status: "IN_PREPARATION", sentAt: ago(25), createdAt: ago(26), kitchenTickets: [] }), logistica());
  assert.equal(findRecorded(temClasse("order-action-lead")).props["data-tone"], "danger");
  // Pronto sem atraso continua neutro.
  await painel(pedido({ sentAt: ago(9), createdAt: ago(10) }), logistica());
  assert.equal(findRecorded(temClasse("order-action-lead")).props["data-tone"], "plain");
});

test("'Falta despachar': a linha da fila e o numero grande do detalhe no MESMO tom, com o mesmo pedido", async () => {
  const { OrderCard } = await import("../components/orders/OrderCard.tsx");
  const lojaPronta = (enviadoHa, prontoHa) =>
    pedido({
      origin: "PUBLIC_LINK",
      originRef: null,
      channel: "DELIVERY",
      status: "READY",
      fulfillmentNote: null,
      channelLink: null,
      sentAt: ago(enviadoHa),
      createdAt: ago(enviadoHa + 1),
      delivery: { id: "d1", code: "D1", addressLine: "R. A, 1", status: "PENDING", deliveryFeeCents: 700, courierId: null },
      kitchenTickets: [{ id: "kt1", status: "READY", readyAt: ago(prontoHa), createdAt: ago(enviadoHa), kitchenStation: { name: "Cozinha", type: "KITCHEN" } }],
    });
  const tomDaLinha = async (order) => {
    const html = await staticMarkup(createElement(OrderCard, { order, selected: false, now: NOW, onSelect: () => {} }));
    const chip = /class="order-next-chip" data-tone="([a-z]+)">([^<]*)</.exec(html);
    assert.ok(chip && chip[2] === i18n.t("orders.queueRow.awaitDispatch"), `a linha nao diz 'Falta despachar': ${html}`);
    return chip[1];
  };
  const tomDoDetalhe = async (order) => {
    await painel(order, logistica());
    return findRecorded(temClasse("order-action-lead")).props["data-tone"];
  };
  // Pronto ha 12 min no balcao: perigo nos dois (vale o mais grave), atrasado
  // ou nao.
  for (const enviadoHa of [15, 25]) {
    const order = lojaPronta(enviadoHa, 12);
    assert.equal(await tomDaLinha(order), "danger", `linha, enviado ha ${enviadoHa}`);
    assert.equal(await tomDoDetalhe(order), "danger", `detalhe, enviado ha ${enviadoHa}`);
  }
  // Pronto ha 4 min e atrasado: alerta nos dois.
  const quatro = lojaPronta(25, 4);
  assert.equal(await tomDaLinha(quatro), "warning", "linha, pronto ha 4 min");
  assert.equal(await tomDoDetalhe(quatro), "warning", "detalhe, pronto ha 4 min");
});

test("D7: 'Sem corrida' atrasado: o numero grande fica em PERIGO, o mesmo tom do 'Sem corrida' da fila", async () => {
  await painel(
    pedido({
      origin: "PUBLIC_LINK",
      originRef: null,
      channel: "DELIVERY",
      status: "IN_PREPARATION",
      fulfillmentNote: null,
      channelLink: null,
      delivery: null,
      kitchenTickets: [],
      sentAt: ago(25),
      createdAt: ago(26),
    }),
    logistica(),
  );
  const lead = findRecorded(temClasse("order-action-lead"));
  assert.ok(lead, "sem numero grande");
  assert.equal(lead.props["data-tone"], "danger", "o detalhe rebaixou o 'Sem corrida' atrasado");
});

test("D3: cancelado no iFood (CAN) e atrasado: a coluna nao diz 'Atrasado · ha N min'", async () => {
  // A comanda daqui esta pronta, enviada ha 29 min (o pedido padrao): atrasado.
  const markup = await painel(
    pedido({ channel: "DELIVERY", channelLink: { orderTiming: "IMMEDIATE", deliveredBy: null, cancellation: null, externalStatus: "CAN" } }),
    logistica(),
  );
  const coluna = colunaDaAcao(markup);
  assert.ok(!coluna.includes(`${i18n.t("orders.card.late")} · `), "a coluna diz 'Atrasado · ha N min' do cancelado no iFood");
  assert.ok(!findRecorded(temClasse("order-action-late")), "a linha de atraso voltou");
});

test("D2: o numero grande com o tom do atraso diz 'Atrasado' ao leitor de tela, sem regiao viva", async () => {
  const lead = (markup) => /class="order-action-lead"[^>]*>([\s\S]*?)<\/div>/.exec(markup)?.[1] ?? null;
  const soLeitor = (trecho) => [...(trecho ?? "").matchAll(/<span class="sr-only">([^<]*)<\/span>/g)].map((m) => m[1]);
  // Pronto e atrasado ("Pronto ha" em alerta) e na cozinha atrasado (perigo).
  for (const [caso, order] of [
    ["pronto", pedido({ sentAt: ago(25), createdAt: ago(26) })],
    ["cozinha", pedido({ status: "IN_PREPARATION", sentAt: ago(25), createdAt: ago(26), kitchenTickets: [] })],
  ]) {
    const trecho = lead(await painel(order, logistica()));
    assert.ok(trecho, `${caso}: sem numero grande`);
    assert.deepEqual(soLeitor(trecho), [i18n.t("orders.card.late")], caso);
    assert.doesNotMatch(trecho, /aria-live|role=/, `${caso}: regiao viva no numero grande`);
  }
  // Critico (35 min ou mais): "Critico", nos dois casos.
  for (const [caso, order] of [
    ["pronto", pedido({ sentAt: ago(40), createdAt: ago(41) })],
    ["cozinha", pedido({ status: "IN_PREPARATION", sentAt: ago(40), createdAt: ago(41), kitchenTickets: [] })],
  ]) {
    assert.deepEqual(soLeitor(lead(await painel(order, logistica()))), [i18n.t("orders.card.critical")], `${caso} critico`);
  }
  // Sem atraso, nada.
  assert.deepEqual(soLeitor(lead(await painel(pedido({ sentAt: ago(9), createdAt: ago(10) }), logistica()))), []);
});

test("na folha, so o botao marcado como lider e alto: nenhuma outra regra da acao da 56 px", async () => {
  const { readFileSync } = await import("node:fs");
  const folha = readFileSync(
    new URL("../components/orders/orders-v3.css", import.meta.url),
    "utf8",
  ).replace(/\/\*[\s\S]*?\*\//g, "");
  const altas = [...folha.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter(([, , corpo]) => /min-block-size:\s*3\.5rem/.test(corpo))
    .flatMap(([, seletores]) => seletores.split(",").map((s) => s.trim()))
    .filter((seletor) => seletor.includes(".order-action"));
  assert.ok(altas.length > 0, "a regra do lider sumiu");
  for (const seletor of altas) {
    assert.match(seletor, /\[data-lead-action\]/, `${seletor} deixa mais de um botao alto`);
  }
});

test("C2: as linhas de retorno grudam no alto da coluna que rola", async () => {
  const { readFileSync } = await import("node:fs");
  const bancada = readFileSync(
    new URL("../components/orders/orders-workbench.css", import.meta.url),
    "utf8",
  );
  const regra = (seletor) => {
    const de = bancada.indexOf(`${seletor} {`);
    assert.ok(de >= 0, `nao achei ${seletor}`);
    return bancada.slice(de, bancada.indexOf("}", de));
  };
  assert.match(regra(".orders-workbench .order-action"), /overflow-y:\s*auto/);
  const linhas = regra(".orders-workbench .order-action > .order-action-lines");
  assert.match(linhas, /position:\s*sticky/);
  assert.match(linhas, /inset-block-start:\s*0/);
  assert.match(linhas, /background:/, "grudada sem fundo, o texto rolado passaria por baixo");

  // E o erro mora mesmo nas linhas, filhas diretas da coluna.
  await painel(pedido(), logistica(), { actionError: "O iFood recusou" });
  const acao = findRecorded(temClasse("order-action"));
  const filhas = [acao.props.children].flat(Infinity).filter(Boolean);
  const bloco = filhas.find((filho) => temClasse("order-action-lines")(filho.props ?? {}));
  assert.ok(bloco, "as linhas de retorno sairam de filhas diretas da coluna da acao");
});

test("B1: sem fileira de selo no topo; o fechar fica no canto e o cancelamento em curso e o rotulo", async () => {
  await painel(pedido(), logistica());
  assert.equal(filterRecorded(temClasse("order-status-pill")).length, 0);
  assert.equal(filterRecorded(temClasse("order-action-state")).length, 0);
  assert.ok(findRecorded(temClasse("order-detail-close")));

  const markup = await painel(
    pedido({ status: "CANCELLED", cancelledAt: ago(2), kitchenTickets: [] }),
    logistica({
      cancellation: {
        state: "REQUESTED", requestedAt: ago(2), requestedByName: "Luiz",
        reason: "Item indisponivel", cancellationCode: "501", partnerReason: null, canReopen: false,
      },
    }),
  );
  assert.ok(findRecorded(temClasse("order-action-state")));
  assert.ok(textOf(markup).includes(i18n.t("orders.channelCancel.chip.requested")));
});

test("D: em rota, o numero grande diz 'Saiu ha' com a hora da coleta registrada", async () => {
  const markup = await painel(
    pedido({ channel: "DELIVERY", channelLink: { orderTiming: "IMMEDIATE", deliveredBy: "IFOOD", externalStatus: "DSP", cancellation: null } }),
    logistica({ deliveredBy: "IFOOD", timeline: [{ fullCode: "COLLECTED", at: ago(7) }] }),
  );
  const text = textOf(markup);
  assert.ok(text.includes(i18n.t("orders.detail.lead.dispatchedSince")), "o relogio da rota nunca liga");
  assert.ok(text.includes(i18n.t("orders.detail.lead.minutes", { count: 7 })));
});

/**
 * O PEDIDO 6124 DO IFOOD (Caserita, 14/11/2026): "Saiu para entrega" clicado
 * com a comida EM PREPARO. O vinculo virou DISPATCHED, a comanda sumiu do
 * passe e a Central recusou a saida. Desde entao o botao nem existe na
 * cozinha; ele so aparece pronto, ou sem etapa de preparo aqui (o servidor
 * diz em `dispatchReady`).
 */
test("R1: na cozinha nao ha lider nem 'Saiu para entrega'; pronto, ele lidera; sem etapa de preparo, ele aparece", async () => {
  const entregaPropria = (status, tickets) =>
    pedido({
      channel: "DELIVERY",
      status,
      sentAt: ago(9),
      createdAt: ago(10),
      channelLink: { orderTiming: "IMMEDIATE", deliveredBy: "MERCHANT", cancellation: null },
      kitchenTickets: tickets,
    });
  const saiuParaEntrega = () =>
    findRecorded(
      (props) => temClasse("ds-btn-primary")(props) && [props.children].flat().includes(i18n.t("orders.channelDispatch.button")),
    );
  const merchant = logistica({ deliveredBy: "MERCHANT" });
  for (const status of ["SENT", "IN_PREPARATION", "PARTIALLY_READY"]) {
    await painel(
      entregaPropria(status, [
        { id: "kt1", status: "IN_PREPARATION", startedAt: ago(8), createdAt: ago(9), kitchenStation: { name: "Cozinha", type: "KITCHEN" } },
      ]),
      merchant,
    );
    assert.equal(lideres().length, 0, `${status}: a cozinha ainda trabalha e a coluna ja tem cor de destaque`);
    // `assert.ok(a === b)`, nunca `assert.equal` com no React: a falha
    // serializaria a arvore inteira e come gigabytes.
    assert.ok(saiuParaEntrega() === undefined, `${status}: 'Saiu para entrega' com a comida ainda na cozinha`);
  }

  await painel(entregaPropria("READY", []), merchant);
  const unicos = lideres();
  assert.equal(unicos.length, 1);
  assert.ok([unicos[0].props.children].flat().includes(i18n.t("orders.channelDispatch.button")));

  // Sem etapa de preparo aqui (cozinha no PDV externo): o servidor libera.
  await painel(entregaPropria("SENT", []), logistica({ deliveredBy: "MERCHANT", dispatchReady: true }));
  const semCozinha = saiuParaEntrega();
  assert.ok(semCozinha, "pedido sem etapa de preparo perdeu o unico caminho para avisar o parceiro");
  assert.equal(semCozinha.props.disabled, false);
  assert.equal(typeof semCozinha.props.onClick, "function");
});

test("R2: aguardando aceite nao oferece conferir coleta nem confirmar entrega; aceito, oferece", async () => {
  const comCodigos = logistica({ deliveredBy: "MERCHANT", pickupCode: "4471" });
  const draft = await painel(
    pedido({ channel: "DELIVERY", status: "DRAFT", sentAt: null, kitchenTickets: [] }),
    comCodigos,
  );
  assert.ok(!textOf(draft).includes(i18n.t("orders.channelLogistics.checkPickup")));
  assert.ok(!textOf(draft).includes(i18n.t("orders.channelLogistics.confirmDelivery")));
  const aceito = await painel(
    pedido({ channel: "DELIVERY", status: "IN_PREPARATION", kitchenTickets: [] }),
    comCodigos,
  );
  assert.ok(textOf(aceito).includes(i18n.t("orders.channelLogistics.checkPickup")));
  assert.ok(textOf(aceito).includes(i18n.t("orders.channelLogistics.confirmDelivery")));
});

/*
 * 4a (D4): A PRACA POR ITEM no papel so quando o pedido passa por mais de uma.
 * A regra antiga (B8) escondia o selo inteiro com os itens na mesma situacao,
 * e a praca ia junto. Le-se o texto do bloco dos itens no markup.
 */
const itensDoPapel = (markup) => {
  const de = markup.indexOf('class="order-detail-items"');
  assert.ok(de >= 0, "o papel nao tem a lista de itens");
  return textOf(markup.slice(de, markup.indexOf("</section>", de)));
};
const itemNa = (id, station, status = "SENT") => ({
  ...item(id),
  status,
  product: { name: `Produto ${id}`, kitchenStation: { name: station } },
});
const ticketDa = (id, name, type) => ({
  id, status: "IN_PREPARATION", createdAt: ago(9), kitchenStation: { name, type },
});

test("4a: duas pracas e todos os itens enviados: cada item diz a praca, nenhum diz 'Enviado'", async () => {
  const markup = await painel(
    pedido({
      status: "IN_PREPARATION",
      items: [itemNa("a", "Cozinha"), itemNa("b", "Bar")],
      kitchenTickets: [ticketDa("k1", "Cozinha", "KITCHEN"), ticketDa("k2", "Bar", "BAR")],
    }),
    logistica(),
  );
  const itens = itensDoPapel(markup);
  assert.ok(itens.includes("Produto a Cozinha"), "o item da cozinha perdeu a praca");
  assert.ok(itens.includes("Produto b Bar"), "o item do bar perdeu a praca");
  assert.ok(!itens.includes(i18n.t("orders.itemStatus.sent")), "a situacao repetida voltou ao papel");
  // E nenhuma regra da folha esconde o selo por item (a B8 levava a praca).
  const { readFileSync } = await import("node:fs");
  const folha = readFileSync(
    new URL("../components/orders/orders-v3.css", import.meta.url),
    "utf8",
  ).replace(/\r\n/g, "\n");
  assert.ok(!folha.includes("data-uniform-status"), "a folha ainda esconde o selo por item");
});

test("4a: uma praca so: nenhum selo por item", async () => {
  const markup = await painel(
    pedido({
      status: "IN_PREPARATION",
      items: [itemNa("a", "Cozinha"), itemNa("b", "Cozinha")],
      kitchenTickets: [ticketDa("k1", "Cozinha", "KITCHEN")],
    }),
    logistica(),
  );
  const itens = itensDoPapel(markup);
  assert.ok(!itens.includes("Cozinha"), "com uma praca so, a praca repete em cada item");
  assert.ok(!itens.includes(i18n.t("orders.itemStatus.sent")));
});

test("4a: situacoes diferentes em duas pracas: 'Pronto · Bar' e 'Em preparo · Cozinha'", async () => {
  const markup = await painel(
    pedido({
      status: "IN_PREPARATION",
      items: [itemNa("a", "Cozinha", "IN_PREPARATION"), itemNa("b", "Bar", "READY")],
      kitchenTickets: [ticketDa("k1", "Cozinha", "KITCHEN"), ticketDa("k2", "Bar", "BAR")],
    }),
    logistica(),
  );
  const itens = itensDoPapel(markup);
  assert.ok(itens.includes(`${i18n.t("orders.itemStatus.ready")} · Bar`));
  assert.ok(itens.includes(`${i18n.t("orders.itemStatus.inPreparation")} · Cozinha`));
});

/*
 * ITEM 1a: o rotulo do cancelamento na coluna da acao tem o tom do prototipo
 * por estado, nunca o azul de informacao. O chip leva o estado cru.
 */
test("1a: o chip do cancelamento leva o estado, e a coluna pinta alerta ou perigo, sem azul", async () => {
  const { readFileSync } = await import("node:fs");
  await painel(
    pedido({ status: "CANCELLED", cancelledAt: ago(2), kitchenTickets: [] }),
    logistica({
      cancellation: {
        state: "REQUESTED", requestedAt: ago(2), requestedByName: "Luiz",
        reason: "Item indisponivel", cancellationCode: "501", partnerReason: null, canReopen: false,
      },
    }),
  );
  const chip = findRecorded(temClasse("channel-cancellation-chip"));
  assert.ok(chip, "o chip nao montou");
  assert.equal(chip.props["data-state"], "REQUESTED");

  const folha = readFileSync(
    new URL("../components/orders/orders-v3.css", import.meta.url),
    "utf8",
  )
    .replace(/\r\n/g, "\n")
    .replace(/\/\*[\s\S]*?\*\//g, "");
  const regras = [...folha.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, seletor, corpo]) => ({
    seletor: seletor.trim(),
    corpo,
  }));
  const daColuna = regras.filter(
    ({ seletor }) => seletor.includes(".order-action") && seletor.includes(".channel-cancellation-chip"),
  );
  for (const { seletor, corpo } of daColuna) {
    assert.ok(!/--ros-info/.test(corpo), `${seletor} pinta o rotulo de azul`);
  }
  const tomDe = (estado) =>
    daColuna.find(({ seletor }) => seletor.includes(`[data-state="${estado}"]`))?.corpo ?? "";
  for (const estado of ["REQUESTED", "UNCONFIRMED_BY_PARTNER", "NOT_DELIVERED_TO_PARTNER"]) {
    assert.match(tomDe(estado), /color:\s*var\(--ros-warning-strong\)/, `${estado} sem o tom de alerta`);
  }
  for (const estado of ["REFUSED_BY_PARTNER", "CANCELLED_BY_PARTNER"]) {
    assert.match(tomDe(estado), /color:\s*var\(--ros-danger-strong\)/, `${estado} sem o tom de perigo`);
  }
});

/*
 * ITEM 1b: o estado do cancelamento e dito UMA vez na coluna (o rotulo); a
 * hora vai na linha de quem pediu; "Reabrir pedido" lidera em tinta.
 */
const colunaDaAcao = (markup) => {
  const de = markup.indexOf('class="order-action"');
  assert.ok(de >= 0, "a coluna da acao nao montou");
  return textOf(markup.slice(de));
};
const vezes = (texto, trecho) => texto.split(trecho).length - 1;
const cancelamento = (extra = {}) => ({
  state: "REQUESTED", requestedAt: ago(2), requestedByName: "Luiz",
  reason: "Item indisponivel", cancellationCode: "501", partnerReason: null, canReopen: false,
  ...extra,
});

test("1b: cancelamento pedido ao iFood e dito uma vez; 'Pedido por Luiz · HH:MM' e o motivo ficam", async () => {
  const { formatOrderTime } = await import("../components/orders/orders.utils.ts");
  const requestedAt = ago(2);
  const markup = await painel(
    pedido({ status: "CANCELLED", cancelledAt: ago(2), kitchenTickets: [] }),
    logistica({ cancellation: cancelamento({ requestedAt }) }),
  );
  const coluna = colunaDaAcao(markup);
  assert.equal(vezes(coluna, i18n.t("orders.channelCancel.chip.requested")), 1, "o estado do cancelamento repetido na coluna");
  assert.ok(
    coluna.includes(`${i18n.t("orders.channelCancel.requestedBy", { name: "Luiz" })} · ${formatOrderTime(requestedAt)}`),
    "quem pediu perdeu a hora",
  );
  assert.ok(coluna.includes(i18n.t("orders.channelCancel.requestedReason", { reason: "Item indisponivel" })));
  assert.ok(coluna.includes(i18n.t("orders.detail.path.cancelRequested")), "o caminho perdeu o passo de agora");
});

/*
 * A3 (Onda 3): o caminho do detalhe diz QUEM cancelou. iFood nem avisado:
 * "Cancelado só aqui"; o iFood cancelou: "Cancelado no iFood". Os textos vem
 * da parte da rota (`parts/*.ordersQueue.ts`), registrada pelo painel.
 */
const caminhoDe = (markup) => {
  const de = markup.indexOf('<ol class="order-path"');
  assert.ok(de >= 0, "o caminho do pedido nao montou");
  return textOf(markup.slice(de, markup.indexOf("</ol>", de)));
};

test("A3: iFood nem avisado, o caminho diz 'Cancelado só aqui' e nao 'Cancelamento pedido'", async () => {
  const markup = await painel(
    pedido({ status: "CANCELLED", cancelledAt: ago(2), kitchenTickets: [] }),
    logistica({ cancellation: cancelamento({ state: "NOT_DELIVERED_TO_PARTNER" }) }),
  );
  const caminho = caminhoDe(markup);
  assert.ok(caminho.includes("Cancelado só aqui"), `o caminho nao diz 'Cancelado só aqui': ${caminho}`);
  assert.ok(!caminho.includes(i18n.t("orders.detail.path.cancelRequested")), "o caminho diz que o cancelamento foi pedido ao iFood");
});

test("A3: o iFood cancelou, o caminho diz 'Cancelado no iFood' e nao so 'Cancelado'", async () => {
  const markup = await painel(
    pedido({
      status: "CANCELLED", cancelledAt: ago(2), kitchenTickets: [],
      channelLink: { orderTiming: "IMMEDIATE", deliveredBy: null, cancellation: "CANCELLED_BY_PARTNER", externalStatus: "CAN" },
    }),
    logistica({ cancellation: cancelamento({ state: "CANCELLED_BY_PARTNER" }) }),
  );
  const caminho = caminhoDe(markup);
  assert.ok(caminho.includes("Cancelado no iFood"), `o caminho nao diz 'Cancelado no iFood': ${caminho}`);
  assert.ok(!caminho.includes("orders."), "o caminho mostra a chave crua");
});

test("1b: negado com rotulo: a recusa e dita uma vez e 'Reabrir pedido' e o unico lider", async () => {
  const markup = await painel(
    pedido({ status: "CANCELLED", cancelledAt: ago(2), kitchenTickets: [] }),
    logistica({ cancellation: cancelamento({ state: "REFUSED_BY_PARTNER", canReopen: true }) }),
  );
  const coluna = colunaDaAcao(markup);
  assert.equal(
    vezes(coluna, i18n.t("orders.channelCancel.chip.refused")) +
      vezes(coluna, i18n.t("orders.channelCancel.refusedTitle")),
    1,
    "a recusa repetida na coluna",
  );
  const unicos = lideres();
  assert.equal(unicos.length, 1);
  assert.ok([unicos[0].props.children].flat().includes(i18n.t("orders.channelCancel.reopen")));
});

test("1b: a recusa vinda so da linha do tempo, sem estado, continua com o titulo", async () => {
  const markup = await painel(
    pedido({ status: "CANCELLED", cancelledAt: ago(2), kitchenTickets: [], channelLink: { orderTiming: "IMMEDIATE", deliveredBy: null, cancellation: null } }),
    logistica({ timeline: [{ fullCode: "CANCELLATION_REQUEST_FAILED", at: ago(1) }] }),
  );
  assert.ok(colunaDaAcao(markup).includes(i18n.t("orders.channelCancel.refusedTitle")));
});

test("1b: 'Reabrir pedido' lider em tinta, como o confirmar destrutivo", async () => {
  const { readFileSync } = await import("node:fs");
  const folha = readFileSync(
    new URL("../components/orders/orders-v3.css", import.meta.url),
    "utf8",
  )
    .replace(/\r\n/g, "\n")
    .replace(/\/\*[\s\S]*?\*\//g, "");
  const tinta = [...folha.matchAll(/([^{}]+)\{([^{}]*)\}/g)].find(
    ([, seletor, corpo]) =>
      seletor.includes(".channel-cancel-reopen .ds-btn-primary[data-lead-action]") &&
      !seletor.includes(":disabled") &&
      /background:\s*var\(--ros-text\)/.test(corpo),
  );
  assert.ok(tinta, "o Reabrir lider ficou na cor de destaque");
  assert.match(tinta[2], /color:\s*var\(--ros-canvas\)/);
  // E ocupa a linha, como todo lider da coluna: a moldura antiga da secao
  // (`justify-self: start`) o deixava encostado a esquerda, estreito.
  const largo = [...folha.matchAll(/([^{}]+)\{([^{}]*)\}/g)].find(
    ([, seletor, corpo]) =>
      seletor.includes(".channel-cancel-reopen .ds-btn-primary[data-lead-action]") &&
      /justify-self:\s*stretch/.test(corpo),
  );
  assert.ok(largo, "o Reabrir lider continua estreito, encostado a esquerda");
});

test("1b: a recusa pela linha do tempo com o rotulo de OUTRO estado continua com o titulo", async () => {
  // O rotulo diz "sem resposta" e a secao da recusa abre pelo evento: sem o
  // titulo, "A recusa vale aqui..." ficava sem o fato que a explica.
  const markup = await painel(
    pedido({ status: "CANCELLED", cancelledAt: ago(2), kitchenTickets: [] }),
    logistica({
      cancellation: cancelamento({ state: "UNCONFIRMED_BY_PARTNER" }),
      timeline: [{ fullCode: "CANCELLATION_REQUEST_FAILED", at: ago(1) }],
    }),
  );
  const coluna = colunaDaAcao(markup);
  assert.ok(coluna.includes(i18n.t("orders.channelCancel.refusedBody")), "a secao da recusa nao abriu: o caso nao prova nada");
  assert.ok(coluna.includes(i18n.t("orders.channelCancel.refusedTitle")), "a recusa ficou sem o titulo");
});

/*
 * ITEM 2a: no prazo da decisao da FRENTE, rotulo e numero separados (o
 * numero sozinho, grande). A decisao de tras continua com a frase pequena.
 * O rotulo e chave propria da parte da rota (D7), nunca recorte de frase.
 */
const PRAZO_GRANDE =
  /<span class="channel-dispute-deadline"><span class="channel-dispute-eyebrow">([^<]+)<\/span><strong class="channel-dispute-countdown" role="timer">([^<]+)<\/strong><\/span>/g;
const prazosGrandes = (markup) => [...markup.matchAll(PRAZO_GRANDE)].map(([, rotulo, numero]) => ({ rotulo, numero }));
const secao = (markup, classe) => {
  const de = markup.indexOf(`order-detail-section ${classe}`);
  assert.ok(de >= 0, `sem a secao ${classe}`);
  return markup.slice(de, markup.indexOf("</section>", de));
};

test("2a: a disputa na frente tem 'Responda em' em cima e so o mm:ss grande embaixo", async () => {
  const markup = await painel(pedido(), logistica({ dispute: disputaAberta() }));
  const grandes = prazosGrandes(markup);
  assert.equal(grandes.length, 1, "o prazo da frente nao saiu separado em rotulo e numero");
  assert.equal(grandes[0].rotulo, i18n.t("orders.detailAction.replyIn"));
  assert.equal(grandes[0].rotulo, "Responda em");
  assert.match(grandes[0].numero, /^\d{2}:\d{2}$/, "o numero grande carrega mais que o mm:ss");
  assert.ok(secao(markup, "channel-dispute").includes("channel-dispute-deadline"));
});

test("2a: cliente vence antes da disputa: o grande e o do cliente; a disputa fica na frase pequena", async () => {
  const markup = await painel(
    pedido(),
    logistica({ dispute: disputaAberta({ expiresAt: ahead(6) }), consumerCancellation: clientePedindo({ expiresAt: ahead(3) }) }),
  );
  const grandes = prazosGrandes(markup);
  assert.equal(grandes.length, 1, "dois prazos grandes na coluna");
  assert.ok(secao(markup, "channel-consumer-cancel").includes("channel-dispute-deadline"), "o grande nao e o do cliente");
  const disputa = textOf(secao(markup, "channel-dispute"));
  assert.match(disputa, /Responda em \d{2}:\d{2}/, "a disputa de tras perdeu a frase pequena");
});

test("2a: sem permissao, o prazo continua grande (e o fato mais urgente da coluna)", async () => {
  const markup = await painel(pedido(), logistica({ dispute: disputaAberta() }), { canCancel: false });
  assert.equal(prazosGrandes(markup).length, 1);
});

test("2a: o rotulo 'Responda em' mora na parte da rota, nos dois idiomas, e nao no nucleo", async () => {
  const pt = (await import("../i18n/locales/parts/pt-BR.ordersQueue.ts")).default;
  const en = (await import("../i18n/locales/parts/en-US.ordersQueue.ts")).default;
  assert.equal(pt.orders.detailAction.replyIn, "Responda em");
  assert.equal(en.orders.detailAction.replyIn, "Reply within");
  const { readFileSync } = await import("node:fs");
  const nucleo = readFileSync(new URL("../i18n/locales/pt-BR.ts", import.meta.url), "utf8");
  assert.ok(!nucleo.includes("detailAction"), "a chave nova entrou no catalogo nucleo");
});

/*
 * ITEM 3a: a loja online no detalhe com o que ja existe. Esperando despacho:
 * linha de alerta "Aguardando despacho", "Pronto ha" grande, nenhum lider e o
 * atalho para a Central. Sem corrida: o aviso, a nota, "Entendi" lider e
 * "Na cozinha ha" grande (a linha da fila diz "Sem corrida").
 */
const loja = (extra = {}) =>
  pedido({
    origin: "PUBLIC_LINK",
    originRef: null,
    channel: "DELIVERY",
    fulfillmentNote: null,
    channelLink: null,
    customerName: "Marina Couto",
    ...extra,
  });

test("3a: loja pronta com corrida e sem despacho: 'Falta despachar', 'Pronto ha', zero lideres e o atalho da Central", async () => {
  const markup = await painel(
    loja({ status: "READY", delivery: { id: "d1", code: "D1", addressLine: "R. A, 1", status: "PENDING", deliveryFeeCents: 700, courierId: null } }),
    logistica(),
    { onGoToDelivery: () => {} },
  );
  const linhas = findRecorded(temClasse("order-action-lines"));
  assert.ok(linhas, "sem linha de alerta");
  const texto = textOf(markup);
  // A palavra e a da tabela, a mesma da linha da fila ("Falta despachar").
  assert.ok(texto.includes(i18n.t("orders.queueRow.awaitDispatch")), "a coluna nao diz o que falta");
  assert.equal(i18n.t("orders.queueRow.awaitDispatch"), "Falta despachar");
  const lead = findRecorded(temClasse("order-action-lead"));
  assert.ok(lead, "sem numero grande");
  assert.ok(texto.includes(i18n.t("orders.detail.lead.readySince")), "o numero grande nao e o 'Pronto ha'");
  assert.equal(lideres().length, 0, "esperar o despacho nao tem lider aqui: a saida e na Central");
  assert.ok(texto.includes(i18n.t("nav.delivery.label")), "sem o atalho da Central de Rotas");

  // Sem a secao alcancavel, sem atalho.
  const semAtalho = await painel(
    loja({ status: "READY", delivery: { id: "d1", code: "D1", addressLine: "R. A, 1", status: "PENDING", deliveryFeeCents: 700, courierId: null } }),
    logistica(),
  );
  assert.ok(!textOf(semAtalho).includes(i18n.t("nav.delivery.label")));
});

test("3a: loja sem corrida: o aviso, a nota com o nome, 'Entendi' unico lider e 'Na cozinha ha' grande", async () => {
  const markup = await painel(
    loja({ status: "IN_PREPARATION", delivery: null, kitchenTickets: [] }),
    logistica(),
    { onGoToDelivery: () => {} },
  );
  const texto = textOf(markup);
  assert.ok(texto.includes(i18n.t("orders.storefrontInbox.noRunTitle")), "sem o aviso de sem corrida");
  assert.ok(texto.includes(i18n.t("orders.storefrontInbox.noRunBody", { name: "Marina Couto" })), "sem a nota");
  const unicos = lideres();
  assert.equal(unicos.length, 1);
  assert.ok([unicos[0].props.children].flat().includes(i18n.t("orders.storefrontInbox.noRunDismiss")));
  assert.ok(findRecorded(temClasse("order-action-lead")), "sem numero grande");
  assert.ok(texto.includes(i18n.t("orders.detail.lead.inKitchenSince")), "o numero grande nao e o 'Na cozinha ha'");
  assert.ok(texto.includes(i18n.t("nav.delivery.label")));
});

test("3a: o iFood de frota propria pronto nao ganha a linha 'Falta despachar' (so a loja)", async () => {
  const markup = await painel(
    pedido({ channel: "DELIVERY", channelLink: { orderTiming: "IMMEDIATE", deliveredBy: "MERCHANT", cancellation: null } }),
    logistica({ deliveredBy: "MERCHANT" }),
    { onGoToDelivery: () => {} },
  );
  assert.ok(!textOf(markup).includes(i18n.t("orders.queueRow.awaitDispatch")));
  assert.ok(!findRecorded(temClasse("order-storefront-run")), "o iFood ganhou o bloco da loja");
  assert.ok(!textOf(markup).includes(i18n.t("nav.delivery.label")));
});

test("3b: loja em rota: o numero grande diz 'Saiu ha' com a hora em que a corrida saiu, a mesma da linha", async () => {
  const emRota = (dispatchedAt) =>
    loja({
      status: "READY",
      delivery: { id: "d1", code: "D1", addressLine: "R. A, 1", status: "DISPATCHED", dispatchedAt, deliveryFeeCents: 700, courierId: "c1" },
    });
  const text = textOf(await painel(emRota(ago(8)), logistica()));
  assert.ok(text.includes(i18n.t("orders.detail.lead.dispatchedSince")), "a loja em rota ficou sem 'Saiu ha'");
  assert.ok(text.includes(i18n.t("orders.detail.lead.minutes", { count: 8 })), "o numero nao e o da saida da corrida");
  // Sem a hora da saida, sem relogio inventado.
  const semHora = textOf(await painel(emRota(null), logistica()));
  assert.ok(!semHora.includes(i18n.t("orders.detail.lead.dispatchedSince")), "'Saiu ha' sem hora de saida");
});

test("3b: em rota e com mais de 20 min de pedido, 'Saiu ha' nao fica em tom de perigo nem ganha a linha 'Atrasado'", async () => {
  // Na fila a linha em rota diz "saiu ha", nao "Atrasado": a coluna fala igual.
  const emRota = (extra = {}) =>
    loja({
      status: "READY",
      createdAt: ago(29),
      sentAt: ago(28),
      delivery: { id: "d1", code: "D1", addressLine: "R. A, 1", status: "DISPATCHED", dispatchedAt: ago(8), deliveryFeeCents: 700, courierId: "c1" },
      ...extra,
    });
  const markup = await painel(emRota(), logistica());
  const lead = findRecorded(temClasse("order-action-lead"));
  assert.ok(lead, "sem numero grande");
  assert.equal(lead.props["data-tone"], "plain", "'Saiu ha' em tom de perigo");
  assert.ok(!colunaDaAcao(markup).includes(i18n.t("orders.card.late")), "a coluna diz 'Atrasado' de um pedido que ja saiu");

  // O mesmo pedido ainda na loja (pronto, corrida sem despacho) continua com o
  // sinal do atraso: "Pronto ha" em ALERTA, como o "Falta despachar" da fila
  // (Onda 3, A5: a situacao fala no lugar de "Atrasado", sem perder o tom).
  const naLoja = await painel(
    emRota({ delivery: { id: "d1", code: "D1", addressLine: "R. A, 1", status: "PENDING", deliveryFeeCents: 700, courierId: null } }),
    logistica(),
  );
  assert.equal(findRecorded(temClasse("order-action-lead")).props["data-tone"], "warning", "o atraso sumiu de quem ainda esta na loja");
  assert.ok(!colunaDaAcao(naLoja).includes(`${i18n.t("orders.card.late")} · `), "'Atrasado' por cima de 'Falta despachar'");
});

test("3b: no iFood, a coleta registrada pelo parceiro continua valendo antes da hora da corrida local", async () => {
  const markup = await painel(
    pedido({
      channel: "DELIVERY",
      channelLink: { orderTiming: "IMMEDIATE", deliveredBy: "IFOOD", externalStatus: "DSP", cancellation: null },
      delivery: { id: "d1", code: "D1", addressLine: "R. A, 1", status: "DISPATCHED", dispatchedAt: ago(3), deliveryFeeCents: 0, courierId: null },
    }),
    logistica({ deliveredBy: "IFOOD", timeline: [{ fullCode: "COLLECTED", at: ago(7) }] }),
  );
  const text = textOf(markup);
  assert.ok(text.includes(i18n.t("orders.detail.lead.minutes", { count: 7 })), "a coleta do iFood perdeu para a corrida local");
});

test("2a (D8): o prazo da frente tem 68 px; o numero grande dos outros relogios continua 46 px", async () => {
  const { readFileSync } = await import("node:fs");
  const folha = readFileSync(new URL("../components/orders/orders-v3.css", import.meta.url), "utf8")
    .replace(/\r\n/g, "\n")
    .replace(/\/\*[\s\S]*?\*\//g, "");
  const regra = (seletor) =>
    [...folha.matchAll(/([^{}]+)\{([^{}]*)\}/g)].find(([, s]) => s.trim() === seletor)?.[2] ?? "";
  assert.match(
    regra(".orders-center .order-action .order-detail-body > .order-detail-section > header > .channel-dispute-deadline > .channel-dispute-countdown"),
    /font-size:\s*4\.25rem/,
  );
  assert.match(regra(".orders-center .order-action-big"), /font-size:\s*2\.875rem/);
});

/*
 * S7 DO PRONTO PELO TEMPO (15/11/2026): "Avisar que esta pronto" SO com a
 * cozinha pronta. Ate aqui o botao aceitava o pedido EM PREPARO, e o parceiro
 * chamava o cliente (ou o entregador) para uma comida por terminar: a mesma
 * familia do 6124. O servidor recusa com 409 `CHANNEL_READY_NOT_READY`; o
 * detalhe nem oferece o botao onde ele recusaria. Quem passa sem PRONTO e so
 * o pedido sem etapa de preparo aqui, pela palavra do servidor
 * (`readySignalReady` da logistica).
 */
const avisar = () => i18n.t("orders.channelReady.button");
const comandaViva = () => [
  {
    id: "kt1",
    status: "IN_PREPARATION",
    startedAt: ago(8),
    createdAt: ago(9),
    kitchenStation: { name: "Cozinha", type: "KITCHEN" },
  },
];

test("S7: em preparo com comanda viva nao ha 'Avisar'; pronto, ele lidera; sem etapa de preparo aqui, o servidor libera", async () => {
  for (const status of ["SENT", "IN_PREPARATION", "PARTIALLY_READY"]) {
    // Logistica antiga (sem o campo) e a que diz "tem praca viva": nada.
    for (const readySignalReady of [undefined, false]) {
      const markup = await painel(
        pedido({ status, sentAt: ago(9), createdAt: ago(10), kitchenTickets: comandaViva() }),
        logistica({ readySignalReady }),
      );
      assert.ok(
        !textOf(markup).includes(avisar()),
        `${status} (readySignalReady=${readySignalReady}): 'Avisar' com a comida ainda na cozinha`,
      );
    }
  }

  // Pronto: o botao de sempre, lider da coluna.
  const pronto = await painel(pedido({ sentAt: ago(9), createdAt: ago(10) }), logistica());
  assert.ok(textOf(pronto).includes(avisar()), "o pedido pronto perdeu o 'Avisar'");
  const unicos = lideres();
  assert.equal(unicos.length, 1);
  assert.ok([unicos[0].props.children].flat().includes(avisar()), "o 'Avisar' do pronto deixou de liderar");

  // Sem etapa de preparo aqui (cozinha no PDV externo, so servico): o
  // servidor diz que a cozinha nao tem nada a fazer, e o aviso existe.
  const semCozinha = await painel(
    pedido({ status: "SENT", sentAt: ago(9), createdAt: ago(10), kitchenTickets: [] }),
    logistica({ readySignalReady: true }),
  );
  assert.ok(textOf(semCozinha).includes(avisar()), "o pedido sem etapa de preparo perdeu o unico caminho de avisar o parceiro");

  // Ja entregue aqui: o servidor recusa ("ja saiu da producao"), sem botao.
  const entregue = await painel(pedido({ status: "DELIVERED" }), logistica({ readySignalReady: true }));
  assert.ok(!textOf(entregue).includes(avisar()), "'Avisar' num pedido ja entregue");
});

/**
 * Monta o detalhe num DOM de verdade so para o clique do "Avisar": a resposta
 * do servidor chega pelo `api` duble deste arquivo, e tudo e desfeito no fim,
 * mesmo com falha (globais, raiz, cache e a gravacao do JSX).
 */
async function comDetalheMontado(order, logistics, notify, corpo) {
  const React = await import("react");
  const { JSDOM } = await import("jsdom");
  const { api } = await import("./api.ts");
  const dom = new JSDOM('<div id="root"></div>', {
    url: "https://mawall.test/app/orders",
    pretendToBeVisual: true,
  });
  dom.window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  dom.window.HTMLElement.prototype.scrollIntoView = function () {};
  dom.window.HTMLElement.prototype.scrollTo = function () {};
  const globals = {
    window: dom.window,
    document: dom.window.document,
    navigator: dom.window.navigator,
    HTMLElement: dom.window.HTMLElement,
    Node: dom.window.Node,
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  const originals = new Map(
    Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]),
  );
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }
  api.fetchChannelOrderLogistics = async () => logistics;
  api.fetchChannelCancellationReasons = async () => [];
  api.notifyChannelOrderReady = notify;
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(dom.window.document.getElementById("root"));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  client.setQueryData(["channel-orders", "logistics", order.id], logistics);
  const settle = () => React.act(async () => new Promise((done) => setTimeout(done, 20)));
  try {
    await React.act(async () =>
      root.render(
        createElement(
          QueryClientProvider,
          { client },
          createElement(OrderDetailPanel, {
            token: "t",
            order,
            loading: false,
            canCancel: true,
            cancelling: false,
            canReview: true,
            canSignalReady: true,
            canConfirmDelivery: true,
            canDispatch: true,
            remoteAuthorityKnown: true,
            reviewing: false,
            onAccept: async () => true,
            onReject: async () => true,
            onCancel: async () => true,
            onCancelChannel: async () => true,
            onOpenTable: () => {},
            onGoToKitchen: () => {},
            onGoToBar: () => {},
            onGoToBilling: () => {},
            onClose: () => {},
            now: NOW,
          }),
        ),
      ),
    );
    await settle();
    const document = dom.window.document;
    await corpo({
      document,
      button: (text) =>
        [...document.querySelectorAll("button")].find((node) => node.textContent.trim() === text) ?? null,
      async click(node) {
        await React.act(async () => {
          node.click();
        });
        await settle();
      },
    });
  } finally {
    await React.act(async () => root.unmount());
    client.clear();
    dom.window.close();
    delete api.fetchChannelOrderLogistics;
    delete api.fetchChannelCancellationReasons;
    delete api.notifyChannelOrderReady;
    for (const [key, value] of originals) {
      if (value) Object.defineProperty(globalThis, key, value);
      else delete globalThis[key];
    }
    resetRecordedElements();
  }
}

test("S7: a recusa do servidor aparece na linha do botao com a frase dele; outra falha continua 'Tente de novo'", async () => {
  // A classe REAL: e com ela que o tradutor de erro reconhece a resposta.
  const { ApiError } = await import("./api-error.ts");
  const order = pedido({ sentAt: ago(9), createdAt: ago(10) });
  const linhaDoBotao = (document) =>
    document.querySelector(".channel-ready .channel-code-result")?.textContent?.trim() ?? null;

  const bar = "Falta Bar marcar pronto antes de avisar o iFood.";
  const chamadas = [];
  await comDetalheMontado(
    order,
    logistica(),
    async (_token, orderId) => {
      chamadas.push(orderId);
      throw new ApiError(bar, 409, {
        code: "CHANNEL_READY_NOT_READY",
        message: bar,
        details: { stations: ["Bar"] },
      });
    },
    async (view) => {
      const botao = view.button(avisar());
      assert.ok(botao, "sem o 'Avisar' no pedido pronto: o caso nao prova nada");
      assert.equal(linhaDoBotao(view.document), null, "a linha de erro apareceu antes do clique");
      await view.click(botao);
      assert.deepEqual(chamadas, ["ord-1"], "o clique nao chamou o aviso do pedido");
      assert.equal(linhaDoBotao(view.document), bar, "a recusa virou 'Tente de novo'");
      // Repetir continua possivel: quando o Bar terminar, o mesmo toque passa.
      assert.equal(view.button(avisar())?.disabled, false);
    },
  );

  for (const [code, message] of [
    ["CHANNEL_READY_CANCEL_PENDING", "Há pedido de cancelamento: responda antes de avisar."],
    ["CHANNEL_READY_OWN_FLEET", "Entrega própria: o aviso sai quando a corrida sai."],
  ]) {
    await comDetalheMontado(
      order,
      logistica(),
      async () => {
        throw new ApiError(message, 409, { code, message });
      },
      async (view) => {
        await view.click(view.button(avisar()));
        assert.equal(linhaDoBotao(view.document), message, code);
      },
    );
  }

  // Falha que tentar de novo pode resolver: o texto de sempre.
  await comDetalheMontado(
    order,
    logistica(),
    async () => {
      throw new ApiError("Erro HTTP 503 em /channel-orders/ord-1/ready", 503, null);
    },
    async (view) => {
      await view.click(view.button(avisar()));
      assert.equal(linhaDoBotao(view.document), i18n.t("orders.channelReady.error"));
    },
  );
});

/*
 * H11 (declarado: risco 8 da especificacao). "So atrasados" e a contagem dos
 * atrasados sao do SERVIDOR, com 20 min fixos desde o envio; a cor e a palavra
 * da linha seguem `isOrderLate`, a mesma regra. O pronto pelo tempo NAO muda
 * Pedidos neste corte: o prazo gravado na comanda nao entra nessa conta, senao
 * a mesma tela discordaria dela mesma (o chip sem o pedido no filtro, ou o
 * contrario).
 */
test("H11: o 'Atrasado' de Pedidos continua nos 20 min desde o envio, nao no prazo da comanda", async () => {
  const { isOrderCritical, isOrderLate } = await import("../components/orders/orders.utils.ts");
  const { OrderCard } = await import("../components/orders/OrderCard.tsx");
  const comPrazo = (enviadoHa, readyDueAt, readyDeadlineAt) =>
    pedido({
      status: "IN_PREPARATION",
      sentAt: ago(enviadoHa),
      createdAt: ago(enviadoHa + 1),
      kitchenTickets: [
        {
          id: "kt1",
          status: "IN_PREPARATION",
          startedAt: ago(enviadoHa),
          createdAt: ago(enviadoHa),
          readyDueAt,
          readyDeadlineAt,
          readyHow: null,
          kitchenStation: { name: "Cozinha", type: "KITCHEN" },
        },
      ],
    });
  const linha = async (order) => {
    resetRecordedElements();
    await staticMarkup(createElement(OrderCard, { order, selected: false, now: NOW, onSelect: () => {} }));
    const cartao = findRecorded(temClasse("order-card"));
    assert.ok(cartao, "a linha nao montou");
    return {
      tinta: temClasse("is-late")(cartao.props),
      palavra: Boolean(findRecorded(temClasse("order-delay"))),
    };
  };

  // O relogio da comanda ja venceu (devia estar pronto ha 2 min, prazo ha
  // 1 min), mas so 12 min desde o envio: Pedidos nao chama de atrasado.
  const vencidoNoRelogio = comPrazo(12, ago(2), ago(1));
  assert.equal(isOrderLate(vencidoNoRelogio, NOW), false);
  assert.deepEqual(await linha(vencidoNoRelogio), { tinta: false, palavra: false });

  // 25 min desde o envio e o prazo da comanda ainda a frente: atrasado, como
  // o filtro e a contagem do servidor.
  const noPrazo = comPrazo(25, ahead(5), ahead(15));
  assert.equal(isOrderLate(noPrazo, NOW), true);
  assert.deepEqual(await linha(noPrazo), { tinta: true, palavra: true });

  // Critico nos 35 min, diga o prazo o que disser; antes disso, nunca.
  assert.equal(isOrderCritical(comPrazo(36, ahead(5), ahead(15)), NOW), true);
  assert.equal(isOrderCritical(comPrazo(30, ago(20), ago(10)), NOW), false);
});

/*
 * A CENTRAL E O PRONTO QUE PASSOU DO PRAZO (ORDER_READY_OVERDUE, vigia S6): o
 * prazo esta gravado na comanda, entao o aviso e regra, nao palpite. O alvo
 * `tudo` vai pela porta de sempre do painel (`setActiveSection(target.section)`).
 */
test("Central: o aviso do pronto vencido tem confianca alta, e o alvo 'tudo' e uma secao do painel", async () => {
  const { priorityOf } = await import("../components/alerts/alerts-control.ts");
  const aviso = (type) => ({
    id: "al-1",
    severity: "WARNING",
    status: "OPEN",
    type,
    module: "KITCHEN",
    title: "Passou do prazo sem confirmar o pronto",
    message: "",
    entity: "Order",
    entityId: "ord-1",
    metadata: {},
    target: { section: "tudo", entity: "order", entityId: "ord-1", label: "Confirmar o pronto na Tela de Tudo" },
    createdAt: ago(1),
    acknowledgedAt: null,
    acknowledgedBy: null,
    resolvedAt: null,
    resolvedBy: null,
    assignedTo: null,
    assignedAt: null,
    snoozedUntil: null,
    snoozedBy: null,
    note: null,
    resolvedReason: null,
    autoResolved: false,
  });
  assert.equal(priorityOf(aviso("ORDER_READY_OVERDUE"), NOW).confidence, "high");
  // O contraste: o mesmo aviso com um tipo sem regra conhecida fica em media.
  assert.equal(priorityOf(aviso("ORDER_SOMETHING_ELSE"), NOW).confidence, "medium");

  const { DASHBOARD_SECTION_IDS, dashboardSectionPath, parseDashboardRoute } = await import(
    "./dashboard-route.js"
  );
  assert.ok(DASHBOARD_SECTION_IDS.includes("tudo"), "a Tela de Tudo saiu das secoes do painel");
  assert.equal(parseDashboardRoute(dashboardSectionPath("tudo"))?.section, "tudo");
});
