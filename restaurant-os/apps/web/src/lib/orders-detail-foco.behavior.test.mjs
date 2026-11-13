import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { initPtBrI18n, registerTsxHooks } from "./testing/mount-tsx.mjs";

/**
 * A COLUNA DA ACAO MONTADA DE VERDADE (passe de acabamento, 11/11/2026).
 *
 * `orders-detail-acao.behavior` le o markup estatico; aqui o painel monta num
 * DOM, recebe cliques e teclado, e a resposta do servidor chega. Prende o que
 * so aparece em interacao:
 *  - A1: responder a disputa com o formulario aberto devolve a coluna (o foco
 *    nao fica preso escondendo o proximo passo);
 *  - A2: um formulario de coleta aberto ao lado de "Avisar pronto" nao vira
 *    um segundo lider;
 *  - A8: abrir um formulario pelo pe leva o foco do teclado para ele, e
 *    "Voltar" devolve o foco a quem abriu.
 */
registerTsxHooks({
  stubs: {
    "/lib/api.ts":
      "export const api = new Proxy({}, { get: (_t, key) => (...args) => globalThis.__ordersApi[key](...args) }); export class ApiError extends Error {}",
    "/components/remote-data/use-online-status.ts":
      "export function useOnlineStatus() { return true; }",
  },
});
const React = await import("react");
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { OrderDetailPanel } = await import("../components/orders/OrderDetailPanel.tsx");
const { configureFormatting } = await import("../ui/formatters.ts");
configureFormatting({ locale: "pt-BR", currency: "BRL", timeZone: "America/Sao_Paulo" });
const i18n = await initPtBrI18n();

const NOW = Date.now();
const ago = (min) => new Date(NOW - min * 60_000).toISOString();
const ahead = (min) => new Date(NOW + min * 60_000).toISOString();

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
    fulfillmentNote: null,
    subtotalCents: 3000,
    totalCents: 3000,
    createdAt: ago(10),
    sentAt: ago(9),
    session: null,
    delivery: null,
    bill: null,
    items: [],
    channelLink: { orderTiming: "IMMEDIATE", deliveredBy: null, cancellation: null },
    kitchenTickets: [
      { id: "kt1", status: "READY", readyAt: ago(2), createdAt: ago(9), kitchenStation: { name: "Cozinha", type: "KITCHEN" } },
    ],
    ...extra,
  };
}

function logistica(extra = {}) {
  return {
    pickupCode: null, customerPhoneLocalizer: null, deliveredBy: null, courier: null,
    timeline: [], trackingAvailable: false, schedule: null, payment: { methods: [] },
    benefits: [], customerDocument: null, dispute: null, cancellationQuota: [],
    cancellation: null, consumerCancellation: null,
    ...extra,
  };
}

async function montar(t, { order, logistics, api = {}, props = {} }) {
  const dom = new JSDOM('<div id="root"></div>', {
    url: "https://mawall.test/app/orders",
    pretendToBeVisual: true,
  });
  dom.window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  dom.window.HTMLElement.prototype.scrollIntoView = function () {};
  const scrolled = [];
  dom.window.HTMLElement.prototype.scrollTo = function (options) {
    scrolled.push({ className: this.className, options });
  };
  let current = logistics;
  globalThis.__ordersApi = {
    fetchChannelOrderLogistics: async () => current,
    fetchChannelCancellationReasons: async () => [
      { code: "501", description: "Item indisponivel" },
    ],
    ...api,
  };
  const globals = {
    window: dom.window, document: dom.window.document, navigator: dom.window.navigator,
    HTMLElement: dom.window.HTMLElement, Node: dom.window.Node, IS_REACT_ACT_ENVIRONMENT: true,
  };
  const originals = new Map(Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(dom.window.document.getElementById("root"));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  client.setQueryData(["channel-orders", "logistics", order.id], logistics);
  t.after(async () => {
    await React.act(async () => root.unmount());
    client.clear();
    dom.window.close();
    for (const [key, value] of originals) {
      if (value) Object.defineProperty(globalThis, key, value);
      else delete globalThis[key];
    }
  });
  const draw = (extra) =>
    root.render(
      React.createElement(QueryClientProvider, { client },
        React.createElement(OrderDetailPanel, {
          token: "t", order, loading: false, canCancel: true, cancelling: false,
          canReview: true, canSignalReady: true, canConfirmDelivery: true, canDispatch: true,
          remoteAuthorityKnown: true, reviewing: false,
          onAccept: async () => true, onReject: async () => true, onCancel: async () => true,
          onCancelChannel: async () => true, onOpenTable() {}, onGoToKitchen() {},
          onGoToBar() {}, onGoToBilling() {}, onClose() {},
          ...props, ...extra,
        })),
    );
  await React.act(async () => draw({}));
  await settle();
  const document = dom.window.document;
  return {
    document,
    scrolled,
    // A2 (Onda 3): o servidor manda logistica nova (ex.: chega a disputa).
    async arrive(next) {
      current = next;
      await React.act(async () => client.setQueryData(["channel-orders", "logistics", order.id], next));
      await settle();
    },
    // Revisao 3.1: a logistica de OUTRO pedido ja no cache (troca sem buraco).
    seed(orderId, next) {
      client.setQueryData(["channel-orders", "logistics", orderId], next);
    },
    setLogistics(next) { current = next; },
    async rerender(extra) {
      await React.act(async () => draw(extra));
      await settle();
    },
    leads: () => [...document.querySelectorAll("[data-lead-action]")],
    button: (text) =>
      [...document.querySelectorAll("button")].find((node) => node.textContent.trim() === text) ?? null,
    async click(node) {
      await React.act(async () => {
        node.focus();
        node.click();
      });
      await settle();
    },
    async type(node, value) {
      await React.act(async () => {
        const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value").set;
        setter.call(node, value);
        node.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
      });
      await settle();
    },
  };
}

async function settle() {
  await React.act(async () => new Promise((done) => setTimeout(done, 20)));
}

const disputa = (extra = {}) => ({
  disputeId: "d1", action: null, scenario: "DELAY", expiresAt: ahead(10),
  alternatives: [], acceptReasons: [], timeoutAction: null, ...extra,
});

test("A1: responder a disputa com o formulario aberto devolve a coluna e o proximo passo volta a liderar", async (t) => {
  const respostas = [];
  const view = await montar(t, {
    order: pedido(),
    logistics: logistica({ dispute: disputa() }),
    api: {
      respondChannelDispute: async (_token, disputeId, response) => {
        respostas.push({ disputeId, response });
        return { ok: true };
      },
    },
  });
  const acao = () => view.document.querySelector(".order-action");

  await view.click(view.button(i18n.t("orders.channelDispute.reject")));
  assert.equal(acao().getAttribute("data-focus"), "form", "o formulario da disputa nao tomou a coluna");
  assert.ok(!view.document.querySelector(".order-path"), "o caminho ficou ao lado do formulario");
  assert.equal(view.leads().length, 1, "o formulario em foco tem um lider so: o enviar dele");
  await view.type(view.document.getElementById("channel-dispute-reject-reason"), "Pedido saiu no prazo");
  await view.click(view.button(i18n.t("orders.channelDispute.rejectSend")));

  assert.equal(respostas.length, 1, "a resposta nao saiu");
  assert.equal(
    acao().getAttribute("data-focus"),
    null,
    "a disputa foi respondida e o foco continuou preso, escondendo o resto da coluna",
  );
  assert.ok(!view.document.getElementById("channel-dispute-reject-reason"), "o formulario da disputa nao fechou");
  const lideres = view.leads();
  assert.equal(lideres.length, 1);
  assert.equal(lideres[0].textContent.trim(), i18n.t("orders.channelReady.button"));
  assert.ok(view.document.querySelector(".order-path"), "o caminho nao voltou");
  // 4b: respondida, a disputa nao pede mais decisao e o relogio da fila volta.
  const lead = view.document.querySelector(".order-action-lead");
  assert.ok(lead, "a disputa foi respondida e o numero grande nao voltou");
  assert.ok(
    lead.textContent.includes(i18n.t("orders.detail.lead.readySince")),
    "o numero grande que voltou nao e o 'Pronto ha' do proximo passo",
  );
});

test("4b: negado o cancelamento do cliente, o numero grande do proximo passo volta", async (t) => {
  const decisoes = [];
  const view = await montar(t, {
    order: pedido({ status: "IN_PREPARATION", kitchenTickets: [] }),
    logistics: logistica({
      consumerCancellation: {
        state: "PENDING", requestedAt: ago(1), expiresAt: ahead(4), reason: null,
        code: null, decision: null, partnerReason: null, canDecide: true,
      },
    }),
    api: {
      decideConsumerCancellation: async (_token, orderId, decision) => {
        decisoes.push({ orderId, decision });
        return { ok: true };
      },
    },
  });
  assert.ok(!view.document.querySelector(".order-action-lead"), "com o cliente pendente o prazo grande e o da secao");
  await view.click(view.button(i18n.t("orders.consumerCancel.deny")));
  assert.equal(decisoes.length, 1, "a decisao nao saiu");
  const lead = view.document.querySelector(".order-action-lead");
  assert.ok(lead, "a decisao foi enviada e o numero grande nao voltou");
  assert.ok(
    lead.textContent.includes(i18n.t("orders.detail.lead.inKitchenSince")),
    "o numero grande que voltou nao e o 'Na cozinha ha'",
  );
});

test("A2: Avisar pronto com o formulario de coleta aberto continua com UM lider", async (t) => {
  const view = await montar(t, {
    order: pedido({ channel: "DELIVERY" }),
    logistics: logistica({ deliveredBy: "IFOOD", pickupCode: "4471" }),
  });
  assert.equal(view.leads().length, 1);
  await view.click(view.button(i18n.t("orders.channelLogistics.checkPickup")));
  assert.ok(view.document.getElementById("channel-pickup-check-input"), "o campo da coleta nao abriu");
  const lideres = view.leads();
  assert.equal(lideres.length, 1, "o conferir da coleta virou um segundo lider");
  assert.equal(lideres[0].textContent.trim(), i18n.t("orders.channelReady.button"));
  const conferir = view.button(i18n.t("orders.channelLogistics.checkAction"));
  assert.equal(conferir.hasAttribute("data-lead-action"), false);
});

test("A8: Cancelar no iFood leva rolagem e foco ao formulario; Voltar devolve o foco a quem abriu", async (t) => {
  const view = await montar(t, {
    order: pedido({ channel: "DELIVERY", status: "IN_PREPARATION", kitchenTickets: [] }),
    logistics: logistica({ deliveredBy: "IFOOD" }),
  });
  const abrir = view.button(i18n.t("orders.review.cancelOnPartner"));
  assert.ok(abrir, "o pe nao oferece Cancelar no iFood");
  await view.click(abrir);
  const titulo = view.document.querySelector(".order-detail-confirm [data-focus-start]");
  assert.ok(titulo, "o formulario nao abriu");
  assert.ok(view.document.activeElement === titulo, "o foco do teclado nao entrou no formulario");
  assert.ok(
    view.scrolled.some((entry) => String(entry.className).split(" ").includes("order-action")),
    "rolou quem nao rola (o painel), nao a coluna da acao",
  );

  await view.click(view.button(i18n.t("common.back")));
  assert.ok(!view.document.querySelector(".order-detail-confirm"), "Voltar nao fechou o formulario");
  assert.equal(
    view.document.activeElement?.textContent.trim(),
    i18n.t("orders.review.cancelOnPartner"),
    "Voltar perdeu o foco",
  );
});

test("A8: Recusar o aceite leva o foco a lista de motivos; Voltar devolve ao Recusar", async (t) => {
  const view = await montar(t, {
    order: pedido({ status: "DRAFT", sentAt: null, kitchenTickets: [] }),
    logistics: logistica(),
  });
  await view.click(view.button(i18n.t("orders.review.reject")));
  const motivo = view.document.activeElement;
  assert.ok(motivo?.classList.contains("order-reject-pick"), "o foco nao foi para os motivos");
  await view.click(view.button(i18n.t("common.back")));
  assert.equal(view.document.activeElement?.textContent.trim(), i18n.t("orders.review.reject"));
});

test("R7: o formulario de ACEITE da disputa recebe o foco, Voltar devolve ao Aceitar e o envio pousa na coluna", async (t) => {
  const respostas = [];
  const view = await montar(t, {
    order: pedido(),
    logistics: logistica({ dispute: disputa({ acceptReasons: ["CUSTOMER_ASKED"] }) }),
    api: {
      respondChannelDispute: async (_token, disputeId, response) => {
        respostas.push({ disputeId, response });
        return { ok: true };
      },
    },
  });
  const aceitar = () => view.button(i18n.t("orders.channelDispute.accept"));
  await view.click(aceitar());
  const inicio = view.document.querySelector(".channel-dispute-form [data-focus-start]");
  assert.ok(inicio, "o formulario do aceite nao abriu");
  assert.ok(view.document.activeElement === inicio, "o foco caiu fora do formulario do aceite");

  await view.click(view.button(i18n.t("common.back")));
  assert.ok(!view.document.querySelector(".channel-dispute-form"), "o formulario da disputa nao fechou");
  assert.ok(view.document.activeElement === aceitar(), "Voltar nao devolveu o foco ao Aceitar");

  await view.click(aceitar());
  const motivo = view.document.querySelector('input[name="channel-dispute-accept-reason"]');
  await view.click(motivo);
  await view.click(view.button(i18n.t("orders.channelDispute.acceptSend")));
  assert.equal(respostas.length, 1, "a resposta nao saiu");
  assert.ok(!view.document.querySelector(".channel-dispute-form"), "o formulario da disputa nao fechou");
  assert.ok(
    view.document.activeElement === view.document.querySelector(".order-action"),
    "depois do envio o foco caiu no <body>",
  );
});

test("R7: depois de cancelar no iFood com sucesso o foco pousa na coluna da acao", async (t) => {
  const view = await montar(t, {
    order: pedido({ channel: "DELIVERY", status: "IN_PREPARATION", kitchenTickets: [] }),
    logistics: logistica({ deliveredBy: "IFOOD" }),
  });
  await view.click(view.button(i18n.t("orders.review.cancelOnPartner")));
  await view.click(view.document.querySelector('input[name="channel-reject-reason-code"]'));
  await view.click(view.button(i18n.t("orders.review.cancelOnPartnerConfirm")));
  assert.ok(!view.document.querySelector(".order-detail-confirm"), "o formulario nao fechou");
  assert.ok(
    view.document.activeElement === view.document.querySelector(".order-action"),
    "depois de cancelar o foco nao pousou na coluna da acao",
  );
});

test("4c: o atraso e anunciado uma vez; os minutos andam fora da regiao viva", async (t) => {
  const view = await montar(t, {
    order: pedido({ status: "IN_PREPARATION", sentAt: ago(30), createdAt: ago(31), kitchenTickets: [] }),
    // Cliente pedindo SEM prazo: a decisao na frente tira o numero grande,
    // e o relogio da coluna e o `now` da fila (sem o relogio de 1 s).
    logistics: logistica({
      consumerCancellation: {
        state: "PENDING", requestedAt: ago(1), expiresAt: null, reason: null,
        code: null, decision: null, partnerReason: null, canDecide: true,
      },
    }),
    props: { now: NOW },
  });
  const linha = () => view.document.querySelector(".order-action-late");
  assert.ok(linha(), "o atraso nao virou linha de alerta");
  const viva = linha().querySelector('[role="status"]');
  assert.ok(viva, "a linha do atraso nao tem regiao viva");
  assert.ok(!linha().hasAttribute("role"), "a linha inteira continua viva: cada minuto seria reanunciado");
  const antes = { linha: linha().textContent, viva: viva.textContent };
  assert.equal(antes.viva, i18n.t("orders.card.late"));

  await view.rerender({ now: NOW + 2 * 60_000 });
  const depois = linha().querySelector('[role="status"]');
  assert.ok(depois === viva, "a regiao viva foi recriada: o leitor de tela anuncia de novo");
  assert.equal(depois.textContent, antes.viva, "o texto da regiao viva mudou com o minuto");
  assert.ok(linha().textContent !== antes.linha, "os minutos visiveis nao andaram");
});

/*
 * A1 (Onda 3): O CONTADOR DA DECISAO FICA FORA DA REGIAO VIVA. A secao
 * inteira era `role="alert"` e o mm:ss muda a cada segundo: o leitor de tela
 * reanunciaria a secao sem parar. O aviso fixo continua vivo (anunciado uma
 * vez) e o contador e `role="timer"` (aria-live "off" por padrao), legivel
 * para quem navega ate ele. O relogio de 1 s anda de verdade aqui.
 */
const regioesVivas = (document) => [
  ...document.querySelectorAll(
    '.order-action [role="alert"], .order-action [role="status"], .order-action [role="log"], .order-action [aria-live]:not([aria-live="off"])',
  ),
];

async function contadorAnda(contador) {
  const antes = contador.textContent;
  for (let i = 0; i < 150 && contador.textContent === antes; i += 1) await settle();
  return contador.textContent !== antes;
}

for (const caso of [
  {
    nome: "a disputa do iFood",
    secao: ".channel-dispute",
    aviso: () => i18n.t("orders.channelDispute.title"),
    logistics: () => logistica({ dispute: disputa() }),
  },
  {
    nome: "o cancelamento pedido pelo cliente",
    secao: ".channel-consumer-cancel",
    aviso: () => i18n.t("orders.consumerCancel.title"),
    logistics: () =>
      logistica({
        consumerCancellation: {
          state: "PENDING", requestedAt: ago(1), expiresAt: ahead(4), reason: null,
          code: null, decision: null, partnerReason: null, canDecide: true,
        },
      }),
  },
]) {
  test(`A1: em ${caso.nome}, o contador anda fora da regiao viva e o aviso fixo continua anunciado`, async (t) => {
    const view = await montar(t, {
      order: pedido({ status: "IN_PREPARATION", kitchenTickets: [] }),
      logistics: caso.logistics(),
    });
    const contador = view.document.querySelector(`${caso.secao} .channel-dispute-countdown`);
    assert.ok(contador, "sem o contador: o caso nao prova nada");
    assert.ok(contador.getAttribute("role") === "timer", "o contador nao e um timer");
    const avisos = () =>
      regioesVivas(view.document).filter((node) => node.closest(caso.secao) && node.textContent.includes(caso.aviso()));
    const aviso = avisos()[0];
    assert.ok(aviso && aviso.getAttribute("role") === "alert", "o aviso fixo deixou de ser anunciado");
    const textoDoAviso = aviso.textContent;

    assert.ok(await contadorAnda(contador), "o relogio de 1 s nao andou: o caso nao prova nada");
    const contadorAgora = view.document.querySelector(`${caso.secao} .channel-dispute-countdown`);
    for (const viva of regioesVivas(view.document)) {
      assert.ok(
        !viva.contains(contadorAgora),
        `o contador mora dentro de uma regiao viva (${viva.className || viva.tagName}): seria reanunciado a cada segundo`,
      );
    }
    assert.ok(avisos()[0] === aviso, "a regiao viva do aviso foi recriada: o leitor de tela anuncia de novo");
    assert.ok(aviso.textContent === textoDoAviso, "o texto da regiao viva mudou com o relogio");
  });
}

/*
 * 2b (D5): A DECISAO DO iFOOD NA FRENTE TOMA A COLUNA. Por atributo e CSS (os
 * nos ficam no DOM, na ordem que os contratos prendem). jsdom nao calcula
 * `display` de folha externa: prova-se o par atributo no DOM + regra na folha.
 */
const folhaV3 = async () => {
  const { readFileSync } = await import("node:fs");
  return readFileSync(new URL("../components/orders/orders-v3.css", import.meta.url), "utf8")
    .replace(/\r\n/g, "\n")
    .replace(/\/\*[\s\S]*?\*\//g, "");
};

test("2b: disputa acionavel na frente: data-focus='decision', e a folha esconde producao, faixa viva, pronto, historico e pe", async (t) => {
  const respostas = [];
  const view = await montar(t, {
    order: pedido(),
    logistics: logistica({ dispute: disputa() }),
    api: {
      respondChannelDispute: async (_token, disputeId, response) => {
        respostas.push({ disputeId, response });
        return { ok: true };
      },
    },
  });
  const acao = () => view.document.querySelector(".order-action");
  assert.equal(acao().getAttribute("data-focus"), "decision", "a decisao na frente nao tomou a coluna");
  // Os nos continuam no DOM (contratos de ordem): so a folha os esconde.
  assert.ok(view.button(i18n.t("orders.channelReady.button")), "o Avisar pronto saiu do DOM");

  const folha = await folhaV3();
  const escondidos = [...folha.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter(([, , corpo]) => /display:\s*none/.test(corpo))
    .flatMap(([, seletores]) => seletores.split(",").map((s) => s.trim()))
    .filter((seletor) => seletor.includes('.order-action[data-focus="decision"]'));
  for (const peca of [".order-production-card", "> .channel-ready", ".channel-live-strip", ".order-timeline", "> .order-action-foot"]) {
    assert.ok(escondidos.some((seletor) => seletor.endsWith(peca)), `a folha nao esconde ${peca} com a decisao na frente`);
  }

  // Respondida pelo Aceitar direto, a decisao sai e a coluna volta.
  await view.click(view.button(i18n.t("orders.channelDispute.accept")));
  assert.equal(respostas.length, 1, "a resposta nao saiu");
  assert.equal(acao().getAttribute("data-focus"), null, "respondida, a decisao continuou tomando a coluna");
});

test("2b: sem permissao para a disputa, o proximo passo fica: 'Avisar pronto' lider, prazo grande, so faixa viva e historico saem", async (t) => {
  const view = await montar(t, {
    order: pedido(),
    logistics: logistica({ dispute: disputa() }),
    props: { canCancel: false },
  });
  assert.equal(view.document.querySelector(".order-action").getAttribute("data-focus"), "locked");
  assert.ok(view.document.querySelector(".channel-dispute-deadline"), "sem permissao o prazo deixou de ser grande");
  const lideres = view.leads();
  assert.equal(lideres.length, 1);
  assert.equal(lideres[0].textContent.trim(), i18n.t("orders.channelReady.button"));

  // A folha, com a decisao travada, nunca esconde o proximo passo nem o pe.
  const folha = await folhaV3();
  const travados = [...folha.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter(([, , corpo]) => /display:\s*none/.test(corpo))
    .flatMap(([, seletores]) => seletores.split(",").map((s) => s.trim()))
    .filter((seletor) => seletor.includes('.order-action[data-focus="locked"]'));
  assert.ok(travados.some((s) => s.endsWith(".channel-live-strip")), "a faixa viva continua empurrando a coluna");
  assert.ok(travados.some((s) => s.endsWith(".order-timeline")), "o historico continua empurrando a coluna");
  for (const s of travados) {
    assert.ok(!/channel-ready|order-action-foot|order-production-card/.test(s), `${s} esconde o que a regra A2 manda manter`);
  }
});

test("2b: formulario aberto vence a decisao: data-focus='form'", async (t) => {
  const view = await montar(t, { order: pedido(), logistics: logistica({ dispute: disputa() }) });
  await view.click(view.button(i18n.t("orders.channelDispute.reject")));
  assert.equal(view.document.querySelector(".order-action").getAttribute("data-focus"), "form");
});

test("3a: 'Entendi' tira o aviso de sem corrida e o foco pousa na coluna", async (t) => {
  const view = await montar(t, {
    order: pedido({ origin: "PUBLIC_LINK", originRef: null, channel: "DELIVERY", status: "IN_PREPARATION", delivery: null, channelLink: null, kitchenTickets: [] }),
    logistics: logistica(),
  });
  const aviso = () =>
    [...view.document.querySelectorAll(".order-action-lines > p")].some(
      (node) => node.textContent.includes(i18n.t("orders.storefrontInbox.noRunTitle")),
    );
  assert.ok(aviso(), "sem o aviso de sem corrida");
  await view.click(view.button(i18n.t("orders.storefrontInbox.noRunDismiss")));
  assert.ok(!aviso(), "Entendi nao tirou o aviso");
  assert.equal(view.leads().length, 0, "sem o aviso, nada lidera na cozinha");
  const coluna = view.document.querySelector(".order-action");
  for (let i = 0; i < 20 && view.document.activeElement !== coluna; i += 1) await settle();
  assert.ok(view.document.activeElement === coluna, "o foco caiu fora da coluna depois do Entendi");
  // O numero grande continua: o pedido segue na cozinha.
  assert.ok(view.document.querySelector(".order-action-lead"));
});

/*
 * A2 (Onda 3): O FOCO NAO SOME QUANDO A DECISAO TOMA A COLUNA. A disputa que
 * chega com o foco num no que o novo `data-focus` esconde por CSS (o campo da
 * coleta mora na faixa viva) leva o foco ao inicio da decisao ou a propria
 * coluna, nunca ao <body>. jsdom nao esconde por folha: sem o efeito o foco
 * fica no no escondido, e o teste pega isso.
 */
async function esperarFoco(view, longeDe) {
  for (let i = 0; i < 20 && view.document.activeElement === longeDe; i += 1) await settle();
  return view.document.activeElement;
}

test("A2 (Onda 3): foco no campo da coleta e chega a disputa: o foco vai para a decisao ou a coluna, nunca para o body", async (t) => {
  const base = { deliveredBy: "IFOOD", pickupCode: "4471" };
  const view = await montar(t, { order: pedido({ channel: "DELIVERY" }), logistics: logistica(base) });
  await view.click(view.button(i18n.t("orders.channelLogistics.checkPickup")));
  const campo = view.document.getElementById("channel-pickup-check-input");
  assert.ok(campo, "o campo da coleta nao abriu");
  await React.act(async () => campo.focus());
  assert.ok(view.document.activeElement === campo, "o caso nao prova nada: o campo nao tem o foco");
  const coluna = view.document.querySelector(".order-action");
  assert.equal(coluna.getAttribute("data-focus"), null);

  await view.arrive(logistica({ ...base, dispute: disputa() }));
  assert.equal(coluna.getAttribute("data-focus"), "decision", "a disputa nao tomou a coluna");
  assert.ok(campo.isConnected && campo.closest(".channel-live-strip"), "o campo saiu do DOM: o caso e outro (a folha e que esconde)");
  const alvo = await esperarFoco(view, campo);
  assert.ok(alvo !== view.document.body, "o foco caiu no <body>");
  assert.ok(
    alvo === coluna || (alvo?.hasAttribute("data-focus-start") && coluna.contains(alvo)),
    `o foco ficou num no que a decisao esconde (${alvo?.id || alvo?.tagName})`,
  );
});

test("A2 (Onda 3): a disputa que chega nao rouba o foco de quem esta fora da coluna", async (t) => {
  const base = { deliveredBy: "IFOOD", pickupCode: "4471" };
  const view = await montar(t, { order: pedido({ channel: "DELIVERY" }), logistics: logistica(base) });
  const busca = view.document.createElement("input");
  view.document.body.appendChild(busca);
  await React.act(async () => busca.focus());
  assert.ok(view.document.activeElement === busca);
  await view.arrive(logistica({ ...base, dispute: disputa() }));
  assert.equal(view.document.querySelector(".order-action").getAttribute("data-focus"), "decision");
  await settle();
  assert.ok(view.document.activeElement === busca, "a disputa roubou o foco de fora da coluna");
});

test("A2 (Onda 3): sem permissao (locked), o foco no 'Avisar pronto' fica: o modo nao o esconde", async (t) => {
  const view = await montar(t, { order: pedido(), logistics: logistica(), props: { canCancel: false } });
  const pronto = view.button(i18n.t("orders.channelReady.button"));
  assert.ok(pronto, "sem o Avisar pronto: o caso nao prova nada");
  await React.act(async () => pronto.focus());
  await view.arrive(logistica({ dispute: disputa() }));
  assert.equal(view.document.querySelector(".order-action").getAttribute("data-focus"), "locked");
  await settle();
  assert.ok(view.document.activeElement === view.button(i18n.t("orders.channelReady.button")), "o foco saiu de um botao que continua a vista");
});

test("A2 (Onda 3) / T3: a lista do que cada data-focus esconde (ao lado do efeito) e a mesma do bloco data-focus da folha", async () => {
  const { readFileSync } = await import("node:fs");
  const fonte = readFileSync(new URL("../components/orders/OrderDetailPanel.tsx", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const bloco = /const ACTION_FOCUS_HIDDEN[^=]*=\s*\{([\s\S]*?)\n\};/.exec(fonte);
  assert.ok(bloco, "a lista ACTION_FOCUS_HIDDEN sumiu do painel");
  const lista = new Map(
    [...bloco[1].matchAll(/(\w+):\s*\[([\s\S]*?)\]/g)].map(([, modo, itens]) => [
      modo,
      [...itens.matchAll(/"([^"]+)"/g)].map(([, s]) => s).sort(),
    ]),
  );
  const folha = await folhaV3();
  const prefixo = /^\.orders-center \.order-action\[data-focus="(\w+)"\]\s+(.+)$/;
  const css = new Map();
  for (const [, seletores, corpo] of folha.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    for (const seletor of seletores.split(",").map((s) => s.trim().replace(/\s+/g, " "))) {
      if (!seletor.includes("[data-focus=")) continue;
      const m = prefixo.exec(seletor);
      assert.ok(m, `seletor de data-focus fora do molde que a lista entende: ${seletor}`);
      assert.match(corpo, /display:\s*none/, `regra de data-focus que nao esconde: ${seletor}`);
      css.set(m[1], [...(css.get(m[1]) ?? []), m[2]]);
    }
  }
  assert.ok(css.size > 0, "a folha perdeu o bloco data-focus: o contrato nao prova nada");
  assert.deepEqual([...lista.keys()].sort(), [...css.keys()].sort(), "os modos da lista e da folha diferem");
  for (const [modo, seletores] of css) {
    assert.deepEqual(lista.get(modo), [...seletores].sort(), `a lista do modo ${modo} difere da folha`);
  }
});

/*
 * Revisao do PR 3.1: O NO EM FOCO SAI DO DOM. O operador escreve o motivo no
 * formulario da disputa; a disputa e respondida em outro aparelho (ou vence)
 * e o formulario sai do DOM. O foco vai para o inicio da decisao ou para a
 * coluna, nunca para o <body>. Mas quem saiu da coluna por vontade propria
 * (clicou fora) nao e puxado de volta.
 */
test("revisao 3.1: o formulario da disputa sai do DOM com o foco nele: o foco vai para a coluna, nunca para o body", async (t) => {
  const view = await montar(t, { order: pedido(), logistics: logistica({ dispute: disputa() }) });
  await view.click(view.button(i18n.t("orders.channelDispute.reject")));
  const campo = view.document.getElementById("channel-dispute-reject-reason");
  assert.ok(campo, "o formulario da disputa nao abriu");
  await React.act(async () => campo.focus());
  assert.ok(view.document.activeElement === campo, "o caso nao prova nada: o campo nao tem o foco");

  await view.arrive(logistica({ dispute: null }));
  assert.ok(!campo.isConnected, "o formulario nao saiu do DOM: o caso e outro");
  const coluna = view.document.querySelector(".order-action");
  const alvo = await esperarFoco(view, view.document.body);
  assert.ok(alvo !== view.document.body, "o foco caiu no <body>");
  assert.ok(
    alvo === coluna || (alvo?.hasAttribute("data-focus-start") && coluna.contains(alvo)),
    `o foco foi parar fora da coluna (${alvo?.id || alvo?.tagName})`,
  );
});

test("revisao 3.1: quem saiu da coluna (clicou fora) nao e puxado de volta quando o formulario some", async (t) => {
  const view = await montar(t, { order: pedido(), logistics: logistica({ dispute: disputa() }) });
  await view.click(view.button(i18n.t("orders.channelDispute.reject")));
  const campo = view.document.getElementById("channel-dispute-reject-reason");
  await React.act(async () => campo.focus());
  // Clicou num ponto sem foco fora da coluna: o navegador solta o foco no <body>.
  await React.act(async () => campo.blur());
  assert.ok(view.document.activeElement === view.document.body);
  await view.arrive(logistica({ dispute: null }));
  assert.ok(!campo.isConnected, "o formulario nao saiu do DOM: o caso e outro");
  await settle();
  assert.ok(view.document.activeElement === view.document.body, "o painel puxou o foco de quem tinha saido da coluna");
});

/*
 * Revisao do PR 3.1: TROCAR DE DECISAO REANUNCIA. O no do alerta reaproveitado
 * com o mesmo texto nao e reanunciado pelo leitor de tela: a secao tem `key`
 * pela disputa (e, no cliente, pelo pedido). O estado do formulario mora no
 * painel: uma atualizacao do MESMO pedido nao o fecha.
 */
const clientePendente = (extra = {}) => ({
  state: "PENDING", requestedAt: ago(1), expiresAt: ahead(4), reason: null,
  code: null, decision: null, partnerReason: null, canDecide: true, ...extra,
});

test("revisao 3.1: outro pedido com outra disputa recria o alerta (o leitor de tela anuncia de novo)", async (t) => {
  const view = await montar(t, { order: pedido(), logistics: logistica({ dispute: disputa() }) });
  const alerta = () => view.document.querySelector('.channel-dispute [role="alert"]');
  const antes = alerta();
  assert.ok(antes, "sem o alerta da disputa");
  view.seed("ord-2", logistica({ dispute: disputa({ disputeId: "d2" }) }));
  await view.rerender({ order: pedido({ id: "ord-2", code: "4822" }) });
  const depois = alerta();
  assert.ok(depois, "o outro pedido ficou sem o alerta da disputa");
  assert.ok(depois !== antes, "o no do alerta foi reaproveitado: a disputa nova nao seria anunciada");
});

test("revisao 3.1: outro pedido com o cliente pedindo para cancelar recria o alerta", async (t) => {
  const order = pedido({ status: "IN_PREPARATION", kitchenTickets: [] });
  const view = await montar(t, { order, logistics: logistica({ consumerCancellation: clientePendente() }) });
  const alerta = () => view.document.querySelector('.channel-consumer-cancel [role="alert"]');
  const antes = alerta();
  assert.ok(antes, "sem o alerta do cliente");
  view.seed("ord-2", logistica({ consumerCancellation: clientePendente() }));
  await view.rerender({ order: { ...order, id: "ord-2", code: "4822" } });
  const depois = alerta();
  assert.ok(depois, "o outro pedido ficou sem o alerta do cliente");
  assert.ok(depois !== antes, "o no do alerta foi reaproveitado: o pedido novo nao seria anunciado");
});

test("revisao 3.1: atualizacao do MESMO pedido com o formulario da disputa aberto nao fecha o formulario nem recria o alerta", async (t) => {
  const view = await montar(t, { order: pedido(), logistics: logistica({ dispute: disputa() }) });
  const alerta = view.document.querySelector('.channel-dispute [role="alert"]');
  await view.click(view.button(i18n.t("orders.channelDispute.reject")));
  const campo = view.document.getElementById("channel-dispute-reject-reason");
  assert.ok(campo, "o formulario da disputa nao abriu");
  await view.type(campo, "Pedido saiu no prazo");
  await view.arrive(logistica({ dispute: disputa(), timeline: [{ fullCode: "COLLECTED", at: ago(1) }] }));
  const agora = view.document.getElementById("channel-dispute-reject-reason");
  assert.ok(agora === campo, "a atualizacao do mesmo pedido recriou o formulario");
  assert.equal(agora.value, "Pedido saiu no prazo", "o motivo digitado se perdeu");
  assert.ok(view.document.querySelector('.channel-dispute [role="alert"]') === alerta, "o alerta foi recriado sem disputa nova");
});
