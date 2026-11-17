import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { readCatalogSource } from "./locale-catalog.mjs";

/**
 * Contrato da auditoria Order/Catalog/Merchant de 22/08/2026 (A-02, A-03,
 * A-04) no cliente.
 *
 * O que prende:
 *  1. "Saiu para entrega" pela tela: rota, metodo, tipo do fio e o gate
 *     (iFood + ENTREGA + frota propria + aceito + nao despachado + agendado
 *     so depois do preparo) — e a permissao `delivery.dispatch` atravessando
 *     dashboard -> central -> painel;
 *  2. o cancelamento pedido pelo CLIENTE: as duas rotas, o card com os dois
 *     botoes, o prazo SO quando o parceiro o publicou, e o gate de permissao
 *     (`order.item.cancel`, a mesma do cancelamento);
 *  3. o SOM quando uma disputa NOVA chega — nunca na primeira leitura e uma
 *     vez por disputa;
 *  4. toda string nova nos DOIS catalogos.
 */

const read = (relative) =>
  readFileSync(new URL(relative, import.meta.url), "utf8");

const apiSource = read("./api.ts");
const detailPanel = read("../components/orders/OrderDetailPanel.tsx");
const dispatchGate = read("../components/orders/channel-dispatch-gate.ts");
const ordersCenter = read("../components/orders/OrdersCenter.tsx");
const dashboard = read("../pages/OperationalDashboard.tsx");
const sectionAccess = read("./section-access.js");
const ordersCss = read("../features/commerce/commerce-v2.css");
const ptBR = readCatalogSource("pt-BR");
const enUS = readCatalogSource("en-US");

test("A-03: 'Saiu para entrega' chama POST /channel-orders/:id/dispatch com o tipo do fio", () => {
  assert.match(apiSource, /dispatchChannelOrder\(token: string, orderId: string\)/);
  assert.match(
    apiSource,
    /apiFetch<\{ enqueued: boolean \}>\(\s*`\/channel-orders\/\$\{orderId\}\/dispatch`,\s*\{ method: "POST", token \},/,
  );
  // Idempotency-Key: `apiFetch` carimba todo metodo inseguro sem chave
  // explicita — a rota e REQUIRED no inventario do servidor.
  assert.match(apiSource, /options = \{ \.\.\.options, idempotencyKey: randomRequestKey\(\) \};/);
});

test("A-03: o botao so existe para iFood + ENTREGA + frota propria + PRONTO + nao despachado", () => {
  // O portao mora num modulo puro desde 11/09/2026, e la ele e AVALIADO de
  // verdade (`channel-dispatch-gate.test.mjs`). Aqui fica o contrato do texto e
  // a prova de que o painel usa o portao, com a logistica e a autoridade reais.
  const gate = dispatchGate.slice(
    dispatchGate.indexOf("export function canOfferChannelDispatch"),
  );
  assert.match(gate, /input\.canDispatch &&/);
  // "E de marketplace?" — iFood ou, desde 13/11/2026, 99Food. Que o iFood
  // continua dentro esta AVALIADO em `channel-origin.test.mjs`.
  assert.match(gate, /isMarketplaceOrigin\(order\.origin\) &&/);
  assert.match(gate, /order\.channel === "DELIVERY"/);
  assert.match(gate, /!isPartnerDelivery\(input\.deliveredBy\)/);
  // Pedido 6124 do iFood, 14/11/2026: despachado ainda em preparo, a comanda
  // sumiu do passe. So sai o que esta PRONTO (READY), ja entregue aqui
  // (DELIVERED, o caso 6374 abaixo) ou sem etapa de preparo (o servidor manda
  // `dispatchReady`) — DRAFT, CANCELLED e a cozinha ficam fora.
  assert.match(gate, /order\.status !== "DRAFT"/);
  assert.match(gate, /order\.status !== "CANCELLED"/);
  assert.match(gate, /order\.status === "READY" \|\|/);
  assert.match(gate, /order\.status === "DELIVERED" \|\|/);
  assert.match(gate, /input\.dispatchReady === true/);
  // Homologacao do iFood, 11/09/2026: o DELIVERED local escondia o despacho
  // dos pedidos 6374, 6230 e 7936, que tinham levado "Entregue ao salão" no
  // passe sem despacho nenhum. Quem diz "ja saiu" e a corrida ou o parceiro.
  assert.doesNotMatch(gate, /order\.status !== "DELIVERED"/);
  assert.match(gate, /!channelOrderDispatched\(order\)/);
  assert.match(gate, /!input\.preparationNotDue/);
  // "Ja despachado" le a corrida local E o status do parceiro, nos DOIS
  // vocabularios do vinculo (registro e codigo curto do evento).
  assert.match(dispatchGate, /order\.delivery\?\.status === "DISPATCHED"/);
  assert.match(dispatchGate, /order\.delivery\?\.status === "DELIVERED"/);
  assert.match(
    dispatchGate,
    /const PARTNER_DISPATCHED_STATUSES = \["DISPATCHED", "DSP", "CONCLUDED", "CON"\];/,
  );
  // E o pedido que o parceiro ENCERROU nao recebe despacho: a MESMA lista com
  // que o servidor responde 409 CHANNEL_DISPATCH_ALREADY_CONCLUDED. Sem ela, o
  // pedido entregue pelo passe antigo e depois cancelado no iFood voltava a
  // oferecer o botao, e o clique so podia comprar o mesmo erro.
  assert.match(
    dispatchGate,
    /const PARTNER_CLOSED_STATUSES = \["CONCLUDED", "CON", "CANCELLED", "CAN"\];/,
  );
  assert.match(gate, /!channelOrderClosedByPartner\(order\)/);
  assert.match(detailPanel, /const canDispatchOrder = canOfferChannelDispatch\(\{/);
  assert.match(detailPanel, /authorityKnown: channelCommandAuthorityKnown,/);
  assert.match(detailPanel, /deliveredBy: logistics\?\.deliveredBy,/);
  assert.match(detailPanel, /preparationNotDue,/);
  // Sucesso trava o botao (o desfecho real chega como evento) — e o 409 de
  // pedido que o parceiro ja encerrou tambem trava, com mensagem propria em vez
  // do "tente de novo" generico.
  assert.match(
    detailPanel,
    /dispatchNotify\.isPending \|\|\s*dispatchNotify\.isSuccess \|\|/,
  );
  assert.match(
    detailPanel,
    /channelDispatchAlreadyConcluded\(dispatchNotify\.error\)/,
  );
  // O 409 do cancelamento aberto (trava 3, H2-5) mostra a frase do servidor
  // antes do texto de sempre.
  assert.match(
    detailPanel,
    /\{channelDispatchRefusal\(dispatchNotify\.error\) \?\?\s*t\(channelDispatchErrorKey\(dispatchNotify\.error\)\)\}/,
  );
  assert.match(detailPanel, /api\.dispatchChannelOrder\(token as string, orderId as string\)/);
  // A autoridade remota entra na ref, como nos outros comandos de canal.
  assert.match(detailPanel, /dispatchAuthorityRef\.current = canDispatch && channelCommandAuthorityKnown;/);
});

test("A-03: `delivery.dispatch` atravessa secao -> dashboard -> central -> painel", () => {
  assert.match(
    sectionAccess,
    /action\("channel-dispatch", \{ allOf: \["delivery\.dispatch"\] \}\)/,
  );
  assert.match(
    dashboard,
    /canDispatch=\{sectionAllowsAction\(\s*"orders",\s*"channel-dispatch",\s*sectionAccessContext,\s*\)\}/,
  );
  assert.match(ordersCenter, /canDispatch: boolean;/);
  assert.match(ordersCenter, /canDispatch=\{canDispatch && orderAuthorityKnown\}/);
  assert.match(detailPanel, /canDispatch: boolean;/);
});

test("A-04: as duas rotas da decisao e o card com os dois botoes", () => {
  assert.match(
    apiSource,
    /decideConsumerCancellation\(\s*token: string,\s*orderId: string,\s*decision: "accept" \| "deny",\s*\)/,
  );
  // Dois caminhos literais: o contrato de rotas so enxerga rota por extenso.
  assert.match(
    apiSource,
    /`\/channel-orders\/\$\{orderId\}\/consumer-cancellation\/accept`,\s*\{ method: "POST", token \},/,
  );
  assert.match(
    apiSource,
    /`\/channel-orders\/\$\{orderId\}\/consumer-cancellation\/deny`,\s*\{ method: "POST", token \},/,
  );
  assert.match(
    apiSource,
    /consumerCancellation\?: ChannelConsumerCancellation \| null;/,
  );
  // O estado vem do backend — a tela nunca o deduz da linha do tempo.
  assert.match(detailPanel, /const consumerCancellation = logistics\?\.consumerCancellation \?\? null;/);
  assert.doesNotMatch(detailPanel, /fullCode === "CONSUMER_CANCELLATION_REQUESTED"/);
  assert.match(detailPanel, /consumerDecide\.mutate\("accept"\)/);
  assert.match(detailPanel, /consumerDecide\.mutate\("deny"\)/);
  // Os botoes respeitam `canDecide` (pendente, no prazo, sem decisao) e a
  // autoridade remota; a permissao e a do cancelamento (`cancelAuthorityRef`).
  assert.match(detailPanel, /!consumerCancellation\.canDecide \|\|\s*!channelCommandAuthorityKnown/);
  const mutation = detailPanel.slice(
    detailPanel.indexOf("const consumerDecide = useMutation"),
    detailPanel.indexOf("// Tracking so existe na logistica do IFOOD"),
  );
  assert.match(mutation, /if \(!cancelAuthorityRef\.current\)/);
  assert.match(mutation, /api\.decideConsumerCancellation\(/);
  // Prazo SO quando o parceiro o publicou (`expiresAt` pode ser null), e o
  // relogio de 1s liga por causa dele.
  assert.match(detailPanel, /const consumerExpiresMs = consumerCancellation\?\.expiresAt/);
  assert.match(detailPanel, /Boolean\(dispute\) \|\| isScheduled \|\| consumerExpiresMs !== null;/);
  assert.match(detailPanel, /consumerExpiresMs > nowTs && \(/);
  // Sem permissao, a tela diz quem resolve em vez de oferecer 403.
  assert.match(detailPanel, /orders\.consumerCancel\.locked/);
  // O card tem regra de CSS (classe sem regra = estilo do navegador).
  assert.match(ordersCss, /\.channel-consumer-cancel \{/);
  assert.match(ordersCss, /\.channel-dispute-limits \{/);
});

test("A-02: uma disputa NOVA toca o alerta — nunca na primeira leitura, uma vez por disputa", () => {
  assert.match(ordersCenter, /import \{ playAlertSound, primeAlertSound \} from "\.\.\/\.\.\/lib\/alert-sound";/);
  const block = ordersCenter.slice(
    ordersCenter.indexOf("const seenDisputeIdsRef"),
    ordersCenter.indexOf("// O navegador bloqueia audio ate um gesto"),
  );
  assert.match(block, /if \(!seen\) return;/);
  assert.match(block, /\[\.\.\.current\]\.some\(\(id\) => !seen\.has\(id\)\)/);
  assert.match(block, /if \(arrived\) playAlertSound\(true\);/);
  assert.match(ordersCenter, /const prime = \(\) => primeAlertSound\(\);/);
});

test("toda string nova existe nos DOIS catalogos", () => {
  const blocks = {
    "channelDispute: {": [
      "refundMax:",
      "refundAllowed:",
      "minutesAllowed:",
      "minutesChip_one:",
      "minutesChip_other:",
      "unsupportedAlternatives:",
    ],
    "consumerCancel: {": [
      "chip:",
      "title:",
      "requestedAt:",
      "deadline:",
      "accept:",
      "deny:",
      "sending:",
      "decisionSent:",
      "decisionRefused:",
      "accepted:",
      "denied:",
      "expired:",
      "locked:",
      "error:",
    ],
    "channelDispatch: {": [
      "button:",
      "sending:",
      "done:",
      "hint:",
      "error:",
      "alreadyConcluded:",
    ],
  };
  for (const [name, catalogue] of [
    ["pt-BR", ptBR],
    ["en-US", enUS],
  ]) {
    for (const [marker, expectedKeys] of Object.entries(blocks)) {
      const start = catalogue.indexOf(marker);
      assert.ok(start > -1, `${name} sem o bloco ${marker}`);
      const block = catalogue.slice(start, start + 2600);
      for (const key of expectedKeys) {
        assert.ok(block.includes(key), `${name} sem a chave ${key} em ${marker}`);
      }
    }
  }
});
