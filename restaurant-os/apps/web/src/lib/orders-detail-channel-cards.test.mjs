import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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
 * O DETALHE DO PEDIDO DO iFOOD, MONTADO — o que o operador le no balcao.
 *
 * O painel real, com a resposta de logistica semeada no cache (a mesma que
 * `GET /channel-orders/:id/logistics` devolve), em tres pedidos que a
 * homologacao cobra: o 8208 CANCELADO pelo iFood (entrega propria, dois
 * cartoes pre-pagos), um PRONTO que o entregador do iFood coleta, e um PRONTO
 * de entrega propria para COBRAR na porta com troco.
 *
 * Os defeitos que este arquivo prende, medidos no painel de 12/09/2026:
 *  - barra de acao presa no FUNDO com um "Ver cozinha" solto por cima da linha
 *    do tempo (e conteudo pintado por baixo dela);
 *  - "CANCELLED" cru no fim da logistica e na lista de producao;
 *  - a nota do servidor impressa crua ("Pago no aplicativo — NAO cobrar"),
 *    repetindo o pagamento, e "Cancelado pelo iFood" dito tres vezes;
 *  - "Conferir codigo da coleta" oferecido num pedido ja cancelado;
 *  - a faixa-resumo com "Criado por #ISTEMA".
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

/*
 * O Node tem `navigator`, mas sem `onLine`: `useOnlineStatus` leria
 * "offline" e a logistica viraria "offline-stale" — autoridade desconhecida,
 * nenhum comando de canal. O painel no navegador conectado e o que se mede.
 */
if (globalThis.navigator && globalThis.navigator.onLine !== true) {
  Object.defineProperty(globalThis.navigator, "onLine", {
    configurable: true,
    get: () => true,
  });
}

const detailSource = readFileSync(
  new URL("../components/orders/OrderDetailPanel.tsx", import.meta.url),
  "utf8",
);

const NOTA_PAGA = [
  "Entrega: Rua das Flores, 120 (Apto 32 · Jardim Botanico)",
  "Ref.: Portao verde ao lado da farmacia",
  "Taxa de entrega: R$ 5,00",
  "Taxas adicionais do parceiro: R$ 1,00",
  "Pago no aplicativo — NAO cobrar na entrega.",
].join("\n");

function pedido(extra = {}) {
  return {
    id: "ord-8208",
    code: "8208",
    origin: "IFOOD",
    originRef: "ifood-8208",
    channel: "DELIVERY",
    status: "CANCELLED",
    customerName: "Cliente iFood",
    customerPhone: "0800 705 4050",
    fulfillmentNote: NOTA_PAGA,
    subtotalCents: 2100,
    totalCents: 2700,
    createdAt: "2026-09-12T17:05:00.000Z",
    sentAt: "2026-09-12T17:06:00.000Z",
    cancelledAt: "2026-09-12T17:13:00.000Z",
    cancelReason:
      "Cancelado no canal pelo parceiro (origem: IFOOD, codigo 501, ocorrencia: ORDER_CANCELLED_BY_CONSUMER): Cliente desistiu",
    session: null,
    delivery: null,
    bill: null,
    items: [
      {
        id: "i1",
        productId: "p1",
        quantity: 1,
        unitPriceCents: 1100,
        status: "SENT",
        product: { name: "Combo da casa" },
      },
    ],
    channelLink: {
      orderTiming: "IMMEDIATE",
      scheduledTo: null,
      preparationStartAt: null,
      deliveredBy: "MERCHANT",
      cancellation: "CANCELLED_BY_PARTNER",
    },
    kitchenTickets: [
      {
        id: "kt1",
        status: "CANCELLED",
        createdAt: "2026-09-12T17:06:00.000Z",
        kitchenStation: { name: "Cozinha Principal", type: "KITCHEN" },
      },
    ],
    ...extra,
  };
}

function logistica(extra = {}) {
  return {
    pickupCode: "2931",
    customerPhoneLocalizer: "59562917",
    deliveredBy: "MERCHANT",
    courier: null,
    timeline: [
      { fullCode: "DELIVERY_DROP_CODE_REQUESTED", at: "2026-09-12T17:12:00.000Z" },
      { fullCode: "CANCELLED", at: "2026-09-12T17:13:00.000Z" },
    ],
    trackingAvailable: false,
    schedule: null,
    payment: {
      methods: [
        { method: "CREDIT", brand: "Visa", prepaid: true, changeForCents: null },
        { method: "CREDIT", brand: "Master", prepaid: true, changeForCents: null },
      ],
    },
    benefits: [],
    customerDocument: null,
    dispute: null,
    cancellationQuota: [],
    cancellation: {
      state: "CANCELLED_BY_PARTNER",
      commandStatus: null,
      requestedAt: null,
      requestedBy: null,
      requestedByName: null,
      reason: null,
      cancellationCode: null,
      partnerReason: null,
      canReopen: false,
    },
    consumerCancellation: null,
    ...extra,
  };
}

async function painel(order, logistics) {
  resetRecordedElements();
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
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
      }),
    ),
  );
}

/** Texto visivel: tags fora, entidades basicas de volta. */
const textOf = (markup) =>
  markup
    .replace(/<[^>]+>/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ");

const count = (haystack, needle) => haystack.split(needle).length - 1;

test("8208 cancelado: bloco do topo primeiro, sem barra de comando e sem faixa-resumo", async () => {
  const markup = await painel(pedido(), logistica());

  const aside = findRecorded((props) => props.className === "order-detail-panel");
  assert.ok(aside, "o painel nao montou");
  const primeiro = [].concat(aside.props.children).flat(2).find(Boolean);
  assert.equal(
    primeiro?.props?.className,
    "order-detail-top",
    "o bloco preso do topo precisa ser o primeiro filho do painel",
  );
  assert.ok(markup.includes("#8208"), "o codigo do pedido some do cabecalho");

  // Cancelado pelo iFood: nenhum comando, nenhum erro — nenhuma barra.
  assert.equal(
    filterRecorded((props) => props.className === "order-detail-actions").length,
    0,
    "a barra de comando sobrou num pedido sem comando",
  );
  // Comanda cancelada nao justifica atalho para a cozinha.
  assert.ok(!markup.includes(i18n.t("orders.detail.viewKitchen")));
  // A faixa-resumo saiu ("Criado por #ISTEMA").
  assert.ok(!markup.includes("order-detail-summary"));
  assert.ok(!markup.includes(i18n.t("orders.detail.createdBy")));
});

test("8208 cancelado: dois cartoes, um aviso de pago, nada cru e 'Cancelado pelo iFood' uma vez", async () => {
  const markup = await painel(pedido(), logistica());
  const text = textOf(markup);

  assert.equal(
    filterRecorded((props) =>
      String(props.className ?? "").split(" ").includes("channel-card"),
    ).length,
    2,
    "ENTREGA e PAGAMENTO precisam ser dois cartoes",
  );
  const avisos = filterRecorded(
    (props) => props.className === "channel-payment-callout",
  );
  assert.equal(avisos.length, 1, "o pagamento decide com UM aviso");
  assert.equal(avisos[0].props["data-tone"], "success");
  assert.equal(count(text, i18n.t("orders.channelPayment.prepaid")), 1);
  assert.ok(!/NAO cobrar/.test(text), "a nota crua do servidor voltou");
  assert.ok(text.includes(i18n.t("orders.channelPayment.prepaidHint")));

  // Os fatos da nota no lugar certo.
  assert.ok(text.includes("Rua das Flores, 120"));
  assert.ok(text.includes("Apto 32 · Jardim Botanico"));
  assert.ok(text.includes("Ref.: Portao verde ao lado da farmacia"));
  assert.match(text, /Taxa de entrega R\$ 5,00/);
  assert.match(text, /Taxas do iFood R\$ 1,00/);
  assert.ok(!markup.includes('class="order-fulfillment-note"'), "sobrou linha crua");

  // Nenhum enum em caixa alta chega ao operador.
  const crus = text.match(/\b[A-Z][A-Z_]{4,}\b/g) ?? [];
  assert.deepEqual(crus, [], `enum cru na tela: ${crus.join(", ")}`);
  assert.ok(text.includes(i18n.t("orders.channelLogistics.events.cancelled")));
  assert.ok(text.includes(`Cozinha Principal ${i18n.t("orders.ticketStatus.cancelled")}`));

  // O chip do cabecalho ja diz; a secao nao repete.
  assert.equal(
    count(text, i18n.t("orders.channelCancel.chip.cancelledByPartner")),
    1,
  );
  // O historico mostra so o texto livre do motivo do parceiro.
  assert.ok(text.includes("Pedido cancelado: Cliente desistiu"));
});

test("pedido encerrado mostra os codigos como historico e nao oferece conferencia", async () => {
  const markup = await painel(pedido(), logistica());
  assert.ok(markup.includes(">2931</code>"));
  assert.ok(markup.includes(">59562917</code>"));
  assert.ok(!markup.includes(i18n.t("orders.channelLogistics.checkPickup")));
  assert.ok(!markup.includes(i18n.t("orders.channelLogistics.confirmDelivery")));
  const ladrilhos = filterRecorded(
    (props) => props.className === "channel-code-tile",
  );
  assert.equal(ladrilhos.length, 2);
  for (const ladrilho of ladrilhos) {
    assert.equal(ladrilho.props["data-muted"], "true");
  }
  assert.ok(markup.includes(i18n.t("orders.channelCard.codeHistory")));
  // O telefone do cliente mora no ladrilho do localizador.
  const localizador = ladrilhos[1];
  const filhos = [].concat(localizador.props.children).flat(3);
  assert.ok(
    filhos.some((filho) => filho?.props?.className === "channel-code-phone"),
    "o 0800 precisa estar junto do localizador",
  );
});

test("PRONTO com entregador do iFood: coleta conferivel, rastreio, sem confirmar entrega", async () => {
  const markup = await painel(
    pedido({
      id: "ord-5120",
      code: "5120",
      status: "READY",
      cancelledAt: null,
      cancelReason: null,
      fulfillmentNote:
        "Entrega: Rua das Flores, 120\nLogistica do parceiro — entregador do iFood.\nPago no aplicativo — NAO cobrar na entrega.",
      channelLink: { orderTiming: "IMMEDIATE", deliveredBy: "IFOOD", cancellation: null },
      kitchenTickets: [
        {
          id: "kt2",
          status: "READY",
          readyAt: "2026-09-12T17:20:00.000Z",
          createdAt: "2026-09-12T17:06:00.000Z",
          kitchenStation: { name: "Cozinha Principal", type: "KITCHEN" },
        },
      ],
    }),
    logistica({
      deliveredBy: "IFOOD",
      courier: { name: "Diego", vehicleType: "MOTORCYCLE", photoUrl: null },
      trackingAvailable: true,
      timeline: [{ fullCode: "ASSIGN_DRIVER", at: "2026-09-12T17:21:00.000Z" }],
      cancellation: null,
    }),
  );
  const text = textOf(markup);
  assert.ok(text.includes(i18n.t("orders.channelCard.modeIfood")));
  assert.ok(text.includes(i18n.t("orders.channelLogistics.checkPickup")));
  assert.ok(text.includes(i18n.t("orders.channelLogistics.trackingButton")));
  assert.ok(!text.includes(i18n.t("orders.channelLogistics.confirmDelivery")));
  assert.ok(text.includes("Diego"));
  // Pedido vivo: o cancelamento no parceiro fica na barra do topo.
  const barra = findRecorded((props) => props.className === "order-detail-actions");
  assert.ok(barra, "pedido aceito do iFood perdeu a barra de comando");
  assert.ok(text.includes(i18n.t("orders.review.cancelOnPartner")));
  assert.ok(text.includes(i18n.t("orders.detail.viewKitchen")));
  // Os botoes da entrega usam a pele do Design System, nunca a do navegador.
  const botoes = filterRecorded(
    (props, element) =>
      element.type === "button" &&
      String(props.className ?? "").includes("ros-button"),
  );
  assert.ok(botoes.length >= 2);
  for (const botao of botoes) {
    assert.match(String(botao.props.className), /\bds-btn\b/);
  }
});

test("PRONTO de entrega propria a cobrar: aviso warning com valor e troco", async () => {
  const markup = await painel(
    pedido({
      id: "ord-7310",
      code: "7310",
      status: "READY",
      cancelledAt: null,
      cancelReason: null,
      fulfillmentNote:
        "Entrega: Rua das Flores, 120\nTaxa de entrega: R$ 5,00\nA receber na entrega: R$ 27,00",
      channelLink: { orderTiming: "IMMEDIATE", deliveredBy: "MERCHANT", cancellation: null },
    }),
    logistica({
      payment: {
        methods: [
          { method: "CASH", brand: null, prepaid: false, changeForCents: 10000 },
        ],
      },
      timeline: [],
      cancellation: null,
    }),
  );
  const text = textOf(markup);
  const aviso = findRecorded(
    (props) => props.className === "channel-payment-callout",
  );
  assert.equal(aviso?.props["data-tone"], "warning");
  assert.ok(text.includes("Cobrar na entrega · R$ 27,00"));
  assert.match(text, /Levar troco para R\$\s100,00/);
  assert.ok(!text.includes(i18n.t("orders.channelPayment.prepaid")));
  assert.ok(text.includes(i18n.t("orders.channelLogistics.confirmDelivery")));
  assert.ok(!text.includes(i18n.t("orders.channelLogistics.trackingButton")));
});

test("DELIVERED do passe antigo preserva a confirmacao enquanto o parceiro esta em rota", async () => {
  const markup = await painel(
    pedido({
      status: "DELIVERED",
      cancelledAt: null,
      cancelReason: null,
      channelLink: { deliveredBy: "MERCHANT", externalStatus: "DSP" },
    }),
    logistica({ cancellation: null, timeline: [] }),
  );
  assert.ok(textOf(markup).includes(i18n.t("orders.channelLogistics.confirmDelivery")));
  assert.ok(!textOf(markup).includes(i18n.t("orders.channelCard.codeHistory")));
});

test("CON/CAN do parceiro encerram as conferencias mesmo com READY local", async () => {
  for (const externalStatus of ["CON", "CONCLUDED", "CAN", "CANCELLED"]) {
    const markup = await painel(
      pedido({
        status: "READY",
        cancelledAt: null,
        cancelReason: null,
        channelLink: { deliveredBy: "MERCHANT", externalStatus },
      }),
      logistica({ cancellation: null, timeline: [] }),
    );
    const text = textOf(markup);
    assert.ok(!text.includes(i18n.t("orders.channelLogistics.confirmDelivery")), externalStatus);
    assert.ok(!text.includes(i18n.t("orders.channelLogistics.checkPickup")), externalStatus);
    assert.ok(text.includes(i18n.t("orders.channelCard.codeHistory")), externalStatus);
  }
});

test("os formularios de confirmacao nascem no alto da coluna da acao, antes do corpo", () => {
  // Onda 1 (11/11/2026): o detalhe virou COMANDA | ACAO. A intencao continua
  // a mesma: o formulario aberto nasce A VISTA, no alto da coluna em que o
  // operador age, e nunca abaixo do corpo comprido. A ordem no fonte e a
  // ordem na coluna: estado e linhas de retorno, formularios, corpo, e so
  // depois os atalhos e a barra de comando quieta no pe.
  const painelReal = detailSource.indexOf(
    '<aside className="order-detail-panel" ref={panelRef}>',
  );
  const inicioTopo = detailSource.indexOf(
    'className="order-detail-top"',
    painelReal,
  );
  const acao = detailSource.indexOf('className="order-action"', painelReal);
  const linhas = detailSource.indexOf('className="order-action-lines"', acao);
  const cancelarNoParceiro = detailSource.indexOf("{showReject && canCancelOnPartner && (");
  const cancelarPedido = detailSource.indexOf(
    "{showCancel && canCancel && channelCommandAuthorityKnown && (",
  );
  const corpo = detailSource.indexOf('className="order-detail-body"', painelReal);
  const barra = detailSource.indexOf('<footer className="order-detail-actions">', corpo);
  assert.ok(painelReal > 0, "o painel de verdade sumiu do fonte");
  assert.ok(
    inicioTopo > painelReal && acao > inicioTopo && linhas > acao && corpo > linhas && barra > corpo,
    "topo, coluna da acao, linhas, corpo e barra fora de ordem no painel de verdade",
  );
  for (const formulario of [cancelarNoParceiro, cancelarPedido]) {
    assert.ok(
      formulario > linhas && formulario < corpo,
      "formulario de confirmacao fora do intervalo entre as linhas de retorno e o corpo",
    );
  }
  // Abrir leva o painel ao topo, sem rolagem suave.
  assert.match(detailSource, /scrollTo\(\{ top: 0, behavior: "instant" \}\)/);
});

/* ========================================================================== */
/* RODADA DE 12/09 A NOITE: a conta do PAGAMENTO volta a ficar a vista.       */
/* ========================================================================== */

/*
 * Medido na bancada (1920x915): para fechar os dois cartoes na mesma linha, o
 * PAGAMENTO virou coluna flex com `margin-block-start: auto` na conta. A sobra
 * de altura da ENTREGA (entregador, conferencias, eventos) virou um VAZIO de
 * 116 px (#8208) a 315 px (#5120) entre os meios e a conta, e o total e o CPF
 * do #5120 foram para baixo da dobra. O conserto tira a parte viva da ENTREGA
 * para uma faixa de largura inteira embaixo dos cartoes, e a conta volta a vir
 * logo depois dos meios.
 */

const ordersSheet = readFileSync(
  new URL("../components/orders/orders-v3.css", import.meta.url),
  "utf8",
).replace(/\/\*[\s\S]*?\*\//g, "");

/** Corpo da primeira regra com exatamente este seletor. */
function regra(seletor) {
  const inicio = ordersSheet.indexOf(`${seletor} {`);
  assert.ok(inicio >= 0, `regra ausente: ${seletor}`);
  return ordersSheet.slice(inicio, ordersSheet.indexOf("}", inicio));
}

/** Corpo da regra cuja lista de seletores contem este seletor. */
function regraDaLista(seletor) {
  const inicio = ordersSheet.indexOf(seletor);
  assert.ok(inicio >= 0, `regra ausente: ${seletor}`);
  return ordersSheet.slice(ordersSheet.indexOf("{", inicio), ordersSheet.indexOf("}", inicio));
}

/** Algum descendente gravado (por `props.children`) satisfaz o predicado? */
function contem(elemento, predicado) {
  const pilha = [].concat(elemento?.props?.children ?? []);
  while (pilha.length > 0) {
    const no = pilha.pop();
    if (Array.isArray(no)) {
      pilha.push(...no);
      continue;
    }
    if (!no || typeof no !== "object" || !no.props) continue;
    if (predicado(no.props, no)) return true;
    pilha.push(...[].concat(no.props.children ?? []));
  }
  return false;
}

const temClasse = (nome) => (props) =>
  String(props.className ?? "").split(" ").includes(nome);

function pedido5120() {
  return pedido({
    id: "ord-5120",
    code: "5120",
    status: "READY",
    cancelledAt: null,
    cancelReason: null,
    fulfillmentNote:
      "Entrega: Rua das Flores, 120\nLogistica do parceiro — entregador do iFood.\nPago no aplicativo — NAO cobrar na entrega.",
    channelLink: { orderTiming: "IMMEDIATE", deliveredBy: "IFOOD", cancellation: null },
    kitchenTickets: [
      {
        id: "kt2",
        status: "READY",
        readyAt: "2026-09-12T17:20:00.000Z",
        createdAt: "2026-09-12T17:06:00.000Z",
        kitchenStation: { name: "Cozinha Principal", type: "KITCHEN" },
      },
    ],
  });
}

function logistica5120() {
  return logistica({
    deliveredBy: "IFOOD",
    courier: { name: "Diego", vehicleType: "MOTORCYCLE", photoUrl: null },
    trackingAvailable: true,
    timeline: [{ fullCode: "ASSIGN_DRIVER", at: "2026-09-12T17:21:00.000Z" }],
    benefits: [{ valueCents: 1000, sponsor: "IFOOD", description: "Cupom" }],
    customerDocument: "123.456.789-09",
    cancellation: null,
  });
}

test("a parte viva da entrega mora na coluna da acao, nunca dentro de um cartao do papel", async () => {
  // Onda 1 (11/11/2026): os dois cartoes do canal viraram partes da COMANDA
  // (a conta e o destino no papel) e a faixa viva foi para a ACAO. A
  // intencao de 12/09 continua: nada vivo estica um cartao, e o que se
  // confere no balcao (codigos, ultimo evento) fica no cartao ENTREGA.
  const markup = await painel(pedido5120(), logistica5120());

  const faixa = findRecorded(temClasse("channel-live-strip"));
  assert.ok(faixa, "a faixa viva da entrega nao montou");
  assert.ok(!temClasse("channel-card")(faixa.props), "a faixa nao e um terceiro cartao");
  for (const parte of [
    "channel-courier",
    "channel-live-actions",
    "channel-tracking",
    "channel-events",
  ]) {
    assert.ok(contem(faixa, temClasse(parte)), `${parte} saiu da faixa viva`);
  }

  const cartoes = filterRecorded(temClasse("channel-card"));
  assert.equal(cartoes.length, 2, "ENTREGA e PAGAMENTO continuam dois cartoes");
  for (const cartao of cartoes) {
    for (const parte of [
      "channel-courier",
      "channel-live-actions",
      "channel-code-check",
      "channel-tracking",
      "channel-events",
    ]) {
      assert.ok(
        !contem(cartao, temClasse(parte)),
        `${parte} voltou para dentro de um cartao e o estica de novo`,
      );
    }
  }
  const entrega = cartoes.find((cartao) =>
    temClasse("channel-fulfillment")(cartao.props),
  );
  assert.ok(contem(entrega, temClasse("channel-code-tile")));
  assert.ok(contem(entrega, temClasse("channel-event-latest")));

  // Os dois cartoes moram no papel; a faixa viva, na coluna da acao.
  const comanda = findRecorded(temClasse("order-comanda"));
  const acao = findRecorded(temClasse("order-action"));
  assert.ok(comanda && acao, "a folha nao se dividiu em comanda e acao");
  assert.ok(contem(comanda, temClasse("channel-fulfillment")));
  assert.ok(contem(comanda, temClasse("channel-payment")));
  assert.ok(!contem(comanda, temClasse("channel-live-strip")));
  assert.ok(contem(acao, temClasse("channel-live-strip")));
  assert.equal(
    filterRecorded(temClasse("channel-cards")).length,
    0,
    "a grade antiga dos cartoes voltou",
  );

  // Desconto com o hifen ASCII do resto do dinheiro; CPF intacto.
  const text = textOf(markup);
  assert.match(text, /-R\$\s10,00/);
  assert.ok(!text.includes("−"), "o sinal de menos tipografico voltou");
  assert.ok(markup.includes(">123.456.789-09</code>"));
});

test("sem entregador, sem acao viva e sem evento, a faixa nao vira cartao em branco", async () => {
  await painel(
    pedido({ id: "ord-8209", code: "8209" }),
    logistica({ timeline: [], courier: null }),
  );
  assert.equal(filterRecorded(temClasse("channel-live-strip")).length, 0);

  // Encerrado com eventos: a faixa so conta a historia.
  await painel(pedido(), logistica());
  const faixa = findRecorded(temClasse("channel-live-strip"));
  assert.ok(faixa, "a historia do 8208 sumiu");
  assert.ok(contem(faixa, temClasse("channel-events")));
  assert.ok(
    !contem(faixa, temClasse("channel-live-actions")),
    "pedido encerrado ganhou acao viva",
  );
});

test("PAGAMENTO se le em ordem: aviso, meios, conta logo depois, CPF — sem margem automatica", () => {
  // Nenhuma regra do PAGAMENTO empurra a conta para o pe.
  const regras = [...ordersSheet.matchAll(/([^{}]+)\{([^{}]*)\}/g)];
  const doPagamento = regras.filter((hit) => /channel-payment/.test(hit[1]));
  assert.ok(doPagamento.length > 5, `leitura vazia: ${doPagamento.length} regras`);
  for (const [, seletor, corpo] of doPagamento) {
    assert.doesNotMatch(
      corpo,
      /margin(-block-start|-block|-top)?\s*:[^;]*\bauto\b/,
      `${seletor.trim()} empurra a conta com margem automatica`,
    );
    assert.doesNotMatch(
      corpo,
      /justify-content\s*:\s*(space-between|space-around|space-evenly|flex-end|end)\b[\s\S]*flex-direction\s*:\s*column|flex-direction\s*:\s*column[\s\S]*justify-content\s*:\s*(space-between|space-around|space-evenly|flex-end|end)\b/,
      `${seletor.trim()} distribui o PAGAMENTO pela altura`,
    );
  }
  // No papel, a conta mora na coluna da direita e o resto na da esquerda:
  // a soma fica ao lado do carimbo, nunca empurrada para baixo dele. Desde o
  // passe de acabamento (B9) a esquerda tem duas trilhas (desde 12/11 toda
  // peca dela ocupa as duas, 1 / 3): a soma e a TERCEIRA, a ultima.
  const grade = regraDaLista(".orders-center .order-paper > .channel-payment {");
  const trilhas = /grid-template-columns:\s*([^;]+);/.exec(grade)?.[1] ?? "";
  const quantas = trilhas.trim().split(/\s+(?![^(]*\))/).length;
  assert.equal(quantas, 3, `trilhas lidas: ${trilhas}`);
  assert.match(
    regraDaLista(".orders-center .order-paper > .channel-payment > .channel-payment-sum"),
    new RegExp(`grid-column:\\s*${quantas};`),
    "a soma saiu da ultima coluna (a da direita)",
  );
  assert.match(
    regraDaLista(".orders-center .order-paper > .channel-payment > .channel-payment-sum"),
    /grid-row:\s*1 \/ span 8;/,
  );

  // No fonte, entre o fim dos meios e a conta so cabe a linha do troco.
  const inicio = detailSource.indexOf(
    'className="order-detail-section channel-card channel-payment"',
  );
  const fim = detailSource.indexOf("</section>", inicio);
  const cartao = detailSource.slice(inicio, fim);
  const aviso = cartao.indexOf('className="channel-payment-callout"');
  const meios = cartao.indexOf('<ul className="channel-payment-methods">');
  const fimDosMeios = cartao.indexOf("</ul>", meios);
  const conta = cartao.indexOf('<dl className="channel-payment-sum">');
  const cpf = cartao.indexOf('className="channel-payment-document-row"');
  assert.ok(
    inicio > 0 && aviso > 0 && meios > aviso && conta > meios && cpf > conta,
    "ordem do PAGAMENTO trocada",
  );
  const entreMeiosEConta = cartao
    .slice(fimDosMeios + "</ul>".length, conta)
    .replace(
      /\{!mustCollect && hasChangeNotes && \(\s*<div className="channel-payment-changes" role="status">\s*\{changeNotes\}\s*<\/div>\s*\)\}/,
      "",
    )
    .replace(/[\s)}]/g, "");
  assert.equal(entreMeiosEConta, "", "algo novo entrou entre os meios e a conta");
});

test("a conta do papel: a esquerda nunca mora numa trilha estreita e a forma quebra em vez de vazar na soma", () => {
  // 12/11/2026, medido em 1280 px: a dica ("Nao cobrar na entrega") morava so
  // na trilha 1 (max-content, ~129 px) e a lista das formas ficava com a sobra
  // da 2 (18 px); "Visa · Credito", sem quebra, vazava 16 px por cima da soma
  // (e "Mastercard · Credito" vazava 8 px ate em 1366). Toda peca da esquerda
  // ocupa 1 / 3; a soma e a unica na ultima trilha.
  const daEsquerda = [...ordersSheet.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, seletores]) =>
    seletores
      .split(",")
      .some((s) => /\.order-paper > \.channel-payment > /.test(s) && !/channel-payment-sum/.test(s)),
  );
  assert.ok(daEsquerda.length >= 4, `leitura vazia: ${daEsquerda.length} regras`);
  let comColuna = 0;
  for (const [, seletores, corpo] of daEsquerda) {
    const coluna = /grid-column:\s*([^;]+);/.exec(corpo)?.[1]?.trim();
    if (coluna === undefined) continue;
    comColuna += 1;
    assert.equal(coluna, "1 / 3", `${seletores.trim()} pos uma peca da esquerda numa trilha so`);
  }
  assert.ok(comColuna >= 3, `so ${comColuna} regras com grid-column`);
  assert.match(
    regra(
      '.orders-center .order-paper > .channel-payment > .channel-payment-callout[data-tone="success"] > .channel-payment-callout-text > span',
    ),
    /grid-column:\s*1 \/ 3;/,
    "a dica voltou a dividir a linha com a lista das formas",
  );

  // A forma quebra por item e, se uma so for maior que a esquerda, por dentro.
  const forma = regra(".orders-center .order-paper .channel-payment-methods .channel-payment-method");
  assert.doesNotMatch(forma, /white-space:\s*nowrap/, "a forma voltou a nao quebrar (vaza na soma)");
  assert.match(forma, /overflow-wrap:\s*anywhere;/);
  assert.match(forma, /min-inline-size:\s*0;/);

  // O CANCELADO nao estica na largura da esquerda (a ponta girada subia na regua).
  assert.match(
    regra(".orders-center .order-paper > .channel-payment > .order-stamp"),
    /justify-self:\s*start;/,
  );

  // O giro (-4 graus, eixo a esquerda) levanta a ponta direita em largura x
  // sen 4 (< 7%): cada carimbo da CONTA do canal reserva, em % da largura da
  // area, a folga acima dele, para a ponta nunca cruzar a regua tracejada
  // (medido em 12/11: 3 a 10 px por cima dela).
  const giro = regraDaLista(".orders-center .order-paper .order-stamp {");
  assert.match(giro, /transform:\s*rotate\(-4deg\);/, "o giro mudou: refazer a conta da folga");
  assert.match(giro, /transform-origin:\s*left center;/, "o eixo mudou: refazer a conta da folga");
  for (const [seletor, respiro] of [
    ['.orders-center .order-paper > .channel-payment > .channel-payment-callout[data-tone="success"] > .channel-payment-callout-text > strong', "0\\.375rem"],
    [".orders-center .order-paper > .channel-payment > .order-stamp", "0\\.375rem"],
    ['.orders-center .order-paper > .channel-payment > .channel-payment-callout[data-tone="warning"] > .channel-payment-callout-text > strong', "0\\.625rem"],
  ]) {
    assert.match(
      regra(seletor),
      new RegExp(`margin-block-start:\\s*max\\(0px, calc\\(7% - ${respiro}\\)\\);`),
      `${seletor} perdeu a folga do giro`,
    );
  }
});

test("a folha divide comanda e acao pela grade da bancada; cobrar vira carimbo de perigo", async () => {
  // Onda 1 (11/11/2026): a grade dos dois cartoes (`.channel-cards`, com o
  // PAGAMENTO primeiro quando empilhado) saiu. O que ela garantia — o valor
  // da porta a vista sem rolar — agora e o papel inteiro na coluna da
  // comanda, com a conta no meio dele; e a acao tem a trilha propria.
  const bancada = readFileSync(
    new URL("../components/orders/orders-workbench.css", import.meta.url),
    "utf8",
  ).replace(/\/\*[\s\S]*?\*\//g, "");
  const folha = bancada.slice(
    bancada.indexOf(".orders-workbench .order-sheet {"),
    bancada.indexOf("}", bancada.indexOf(".orders-workbench .order-sheet {")),
  );
  assert.match(
    folha,
    /grid-template-columns:\s*minmax\(0, 1fr\) var\(--orders-col-acao\);/,
  );
  assert.doesNotMatch(ordersSheet, /\.channel-cards\b/, "a grade antiga voltou");

  // O pedido a COBRAR: o aviso warning continua sendo o unico aviso, e no
  // papel ele e o carimbo na tinta de perigo.
  await painel(
    pedido({
      id: "ord-7310",
      code: "7310",
      status: "READY",
      cancelledAt: null,
      cancelReason: null,
      fulfillmentNote:
        "Entrega: Rua das Flores, 120\nTaxa de entrega: R$ 5,00\nA receber na entrega: R$ 27,00",
      channelLink: { orderTiming: "IMMEDIATE", deliveredBy: "MERCHANT", cancellation: null },
    }),
    logistica({
      payment: {
        methods: [
          { method: "CASH", brand: null, prepaid: false, changeForCents: 10000 },
        ],
      },
      timeline: [],
      cancellation: null,
    }),
  );
  const avisos = filterRecorded((props) => props.className === "channel-payment-callout");
  assert.equal(avisos.length, 1);
  assert.equal(avisos[0].props["data-tone"], "warning");
  assert.match(
    regraDaLista('.orders-center .order-paper .channel-payment-callout[data-tone="warning"]'),
    /color:\s*var\(--orders-stamp-due\);/,
  );
});

test("logistica atrasada, sem rede ou indisponivel: aviso legivel no cartao do papel", () => {
  // O texto do aviso ganha a largura do cartao; o botao desce para baixo dele.
  const aviso = regra(".orders-center .channel-card .remote-data-state");
  assert.match(aviso, /display:\s*grid;/);
  assert.match(aviso, /grid-template-columns:\s*auto minmax\(0, 1fr\);/);
  assert.match(
    regra(".orders-center .channel-card .remote-data-state > button"),
    /grid-column:\s*2;/,
  );
  // A fronteira da logistica continua dentro do cartao ENTREGA, no papel.
  const entrega = detailSource.indexOf(
    'className="order-detail-section channel-card channel-fulfillment channel-logistics"',
  );
  const fronteira = detailSource.indexOf("<RemoteDataBoundary", entrega);
  const fimDaEntrega = detailSource.indexOf("</RemoteDataBoundary>", fronteira);
  const comanda = detailSource.indexOf('className="order-comanda"');
  const acao = detailSource.indexOf('className="order-action"');
  assert.ok(
    comanda > 0 && entrega > comanda && fronteira > entrega && fimDaEntrega < acao,
    "a fronteira da logistica saiu do papel",
  );
});

test("'Avisar que esta pronto' e 'Saiu para entrega' sao os primarios do corpo da acao: 44 px e o alcance dito", async () => {
  const painelReal = detailSource.indexOf(
    '<aside className="order-detail-panel" ref={panelRef}>',
  );
  const acao = detailSource.indexOf('className="order-action"', painelReal);
  const corpo = detailSource.indexOf('className="order-detail-body"', painelReal);
  const pronto = detailSource.indexOf("{canNotifyReady && (", corpo);
  const saiu = detailSource.indexOf("{canDispatchOrder && (", corpo);
  const faixa = detailSource.indexOf("{logistics && hasLogisticsStrip && (", corpo);
  const historia = detailSource.indexOf("<OrderTimeline order={order} />", corpo);
  assert.ok(
    painelReal > 0 && acao > painelReal && corpo > acao && pronto > corpo &&
      saiu > pronto && faixa > saiu && historia > faixa,
    "os comandos do parceiro sairam do corpo da acao, antes da faixa viva e da historia",
  );
  assert.match(
    regra(".orders-center .order-detail-body > .channel-ready > .ds-btn"),
    /min-block-size:\s*2\.75rem;/,
  );

  const markup = await painel(pedido5120(), logistica5120());
  const text = textOf(markup);
  assert.ok(text.includes(i18n.t("orders.channelReady.button")));
  assert.ok(text.includes(i18n.t("orders.channelCard.readyHintCourier")));
});
