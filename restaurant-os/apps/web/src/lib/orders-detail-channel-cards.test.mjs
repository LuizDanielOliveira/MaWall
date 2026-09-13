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

test("os formularios de confirmacao nascem logo abaixo do bloco do topo", () => {
  // A ordem no fonte e a ordem no painel: topo, formularios, corpo. O painel
  // CARREGANDO tambem tem um bloco do topo, mais acima no arquivo; a ancora e o
  // painel de verdade (o que leva o ref de rolagem) e o fim do bloco dele, a
  // barra de comando.
  const painelReal = detailSource.indexOf(
    '<aside className="order-detail-panel" ref={panelRef}>',
  );
  const inicioTopo = detailSource.indexOf(
    'className="order-detail-top"',
    painelReal,
  );
  const barraDoTopo = detailSource.indexOf(
    '<footer className="order-detail-actions">',
    inicioTopo,
  );
  const cancelarNoParceiro = detailSource.indexOf("{showReject && canCancelOnPartner && (");
  const cancelarPedido = detailSource.indexOf(
    "{showCancel && canCancel && channelCommandAuthorityKnown && (",
  );
  const corpo = detailSource.indexOf('className="order-detail-body"', painelReal);
  assert.ok(painelReal > 0, "o painel de verdade sumiu do fonte");
  assert.ok(
    inicioTopo > painelReal && barraDoTopo > inicioTopo && corpo > barraDoTopo,
    "topo, barra de comando e corpo fora de ordem no painel de verdade",
  );
  for (const formulario of [cancelarNoParceiro, cancelarPedido]) {
    assert.ok(
      formulario > barraDoTopo && formulario < corpo,
      "formulario de confirmacao fora do intervalo entre o bloco do topo e o corpo",
    );
  }
  // Abrir leva o painel ao topo, sem rolagem suave.
  assert.match(detailSource, /scrollTo\(\{ top: 0, behavior: "instant" \}\)/);
});

test("lado a lado, ENTREGA e PAGAMENTO fecham na mesma linha e a conta desce ao pe", () => {
  // Medido na bancada em 12/09: com `align-items: start` os pes dos dois
  // cartoes diferiam 108 px (#8208) a 307 px (#5120 com entregador), deixando
  // uma coluna de fundo vazio ao lado da ENTREGA.
  const css = readFileSync(
    new URL("../components/orders/orders-v3.css", import.meta.url),
    "utf8",
  ).replace(/\/\*[\s\S]*?\*\//g, "");
  const regra = (seletor) => {
    const inicio = css.indexOf(`${seletor} {`);
    assert.ok(inicio >= 0, `regra ausente: ${seletor}`);
    return css.slice(inicio, css.indexOf("}", inicio));
  };
  assert.match(regra(".orders-center .channel-cards"), /align-items:\s*stretch;/);
  assert.match(
    regra(".orders-center .channel-cards > .channel-payment"),
    /display:\s*flex;[\s\S]*flex-direction:\s*column;/,
  );
  assert.match(
    regra(".orders-center .channel-cards > .channel-payment > .channel-payment-sum"),
    /margin-block-start:\s*auto;/,
  );
  // A conta continua depois do aviso e dos meios no fonte (o pe do cartao).
  const aviso = detailSource.indexOf('className="channel-payment-callout"');
  const meios = detailSource.indexOf('<ul className="channel-payment-methods">');
  const conta = detailSource.indexOf('<dl className="channel-payment-sum">');
  assert.ok(aviso > 0 && meios > aviso && conta > meios);
});
