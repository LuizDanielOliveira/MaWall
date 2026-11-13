import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { readCatalogSource } from "./locale-catalog.mjs";

/**
 * Contrato da INTEGRIDADE DO CANCELAMENTO de pedido de canal (auditoria de
 * 22/08/2026, itens P1).
 *
 * O que este arquivo prende:
 *  1. a rota de REABRIR existe nos dois lados, letra por letra, com a mesma
 *     permissao do cancelamento — um typo vira 404 mudo atras do guard
 *     fail-closed;
 *  2. o estado do cancelamento vem do BACKEND (`logistics.cancellation` e
 *     `channelLink.cancellation`), nunca deduzido do status do pedido: o
 *     pedido CANCELLED do iFood nao e "cancelado" ate o parceiro confirmar;
 *  3. o chip e UM componente para o cartao e o painel — duas tabelas
 *     divergiriam na primeira correcao;
 *  4. "Reabrir" so aparece com `canReopen` do backend + permissao local, e
 *     o sucesso nunca afirma "cancelado";
 *  5. toda string nova existe nos DOIS catalogos e toda classe nova tem
 *     regra de CSS (classe sem regra = estilo do navegador).
 */

// CRLF normalizado: o checkout no Windows (autocrlf) entrega \r\n e as
// regex multilinha deste arquivo comparam por \n.
const read = (relative) =>
  readFileSync(new URL(relative, import.meta.url), "utf8").replace(
    /\r\n/g,
    "\n",
  );

const apiSource = read("./api.ts");
const detailPanel = read("../components/orders/OrderDetailPanel.tsx");
const orderCard = read("../components/orders/OrderCard.tsx");
const chip = read("../components/orders/ChannelCancellationChip.tsx");
const ordersCss = read("../features/commerce/commerce-v2.css");
const controller = read(
  "../../../../services/api/src/integrations/channel-orders.controller.ts",
);
const stateModule = read(
  "../../../../services/api/src/integrations/channel-cancellation-state.ts",
);
const ptBR = readCatalogSource("pt-BR");
const enUS = readCatalogSource("en-US");

test("the reopen route exists on both sides with the cancellation permission", () => {
  assert.match(apiSource, /reopenChannelOrder\(token: string, id: string\)/);
  assert.match(apiSource, /`\/channel-orders\/\$\{id\}\/reopen`/);
  const reopenBlock = apiSource.slice(
    apiSource.indexOf("reopenChannelOrder(token"),
    apiSource.indexOf("fetchChannelCancellationReasons(token"),
  );
  assert.match(reopenBlock, /method: "POST"/);

  const controllerBlock = controller.slice(
    controller.indexOf("@RateLimitFailClosed()\n  @Post(':id/reopen')"),
    controller.indexOf("reopen(@CurrentUser()"),
  );
  assert.ok(
    controllerBlock.startsWith("@RateLimitFailClosed()"),
    "controller sem @RateLimitFailClosed() + @Post(':id/reopen')",
  );
  assert.match(controllerBlock, /@RequirePermissions\('order\.item\.cancel'\)/);
});

test("the cancellation state is a backend verdict with the five honest states", () => {
  for (const state of [
    "REQUESTED",
    "CANCELLED_BY_PARTNER",
    "REFUSED_BY_PARTNER",
    "UNCONFIRMED_BY_PARTNER",
    "NOT_DELIVERED_TO_PARTNER",
  ]) {
    assert.ok(
      apiSource.includes(`| "${state}"`),
      `api.ts sem o estado ${state}`,
    );
    assert.ok(
      stateModule.includes(`| '${state}'`),
      `backend sem o estado ${state}`,
    );
  }
  assert.match(apiSource, /cancellation: ChannelOrderCancellation \| null;/);
  assert.match(apiSource, /canReopen: boolean;/);
  assert.match(apiSource, /cancellation\?: ChannelCancellationState \| null;/);
  // O backend decide "pode reabrir" SO quando o parceiro NAO cancelou.
  assert.match(stateModule, /const canReopen =\s*!partnerCancelled &&/);
});

test("the panel draws the chip; the queue row says the state through the next-action table", () => {
  assert.match(chip, /export function ChannelCancellationChip\(/);
  assert.match(chip, /if \(!state\) return null;/);
  assert.match(detailPanel, /import \{ ChannelCancellationChip \} from "\.\/ChannelCancellationChip";/);
  /*
   * ONDA 2: a LINHA da fila deixou de desenhar o selo. O estado do
   * cancelamento virou PROXIMO PASSO da tabela unica ("iFood negou",
   * "Aguardando o iFood"), no lugar da situacao, e o cancelado negado subiu
   * para "Precisa de voce". O comportamento e provado montando a linha
   * (`orders-row-situation.behavior.test.mjs`) e na tabela (O1 de
   * `orders-next-action.test.mjs`); aqui fica so a fronteira: um selo a mais
   * na linha diria o mesmo estado duas vezes, em duas cores.
   */
  assert.doesNotMatch(orderCard, /<ChannelCancellationChip/);
  assert.match(orderCard, /const next = orderNextAction\(nextInput\);/);
  // Painel: a logistica manda; a lista e retaguarda.
  assert.match(
    detailPanel,
    /channelCancellation\?\.state \?\?\s*order\.channelLink\?\.cancellation \?\?\s*null/,
  );
  assert.match(detailPanel, /const channelCancellation = logistics\?\.cancellation \?\? null;/);
});

test("reopen is gated by the backend verdict and local permission, with remote authority", () => {
  assert.match(detailPanel, /\{channelCancellation\?\.canReopen && canCancel && \(/);
  assert.match(detailPanel, /api\.reopenChannelOrder\(token as string, orderId as string\)/);
  // A mutation confere a autoridade no instante do clique, como as outras.
  const reopenMutation = detailPanel.slice(
    detailPanel.indexOf("const reopenChannel = useMutation({"),
    detailPanel.indexOf("onSuccess", detailPanel.indexOf("const reopenChannel = useMutation({")),
  );
  assert.match(reopenMutation, /if \(!cancelAuthorityRef\.current\)/);
  // Desabilitado enquanto a autoridade remota e desconhecida.
  assert.match(
    detailPanel,
    /disabled=\{\s*reopenChannel\.isPending \|\| !channelCommandAuthorityKnown\s*\}/,
  );
  // A recusa antiga continua alta, agora tambem pelo veredito do diario.
  assert.match(
    detailPanel,
    /const cancellationRefused = \(logistics\?\.timeline \?\? \[\]\)\.some\(/,
  );
  assert.match(detailPanel, /channelCancellation\?\.state === "REFUSED_BY_PARTNER"/);
});

test("the polled cancellation requests are labeled in the timeline, bilingual", () => {
  for (const fullCode of [
    "CANCELLATION_REQUESTED",
    "CONSUMER_CANCELLATION_REQUESTED",
    "DELIVERY_CANCELLATION_REQUESTED",
    "CONSUMER_CANCELLATION_ACCEPTED",
    "CONSUMER_CANCELLATION_DENIED",
  ]) {
    assert.ok(
      new RegExp(`${fullCode}:\\s*"orders\\.channelLogistics\\.events\\.`).test(
        detailPanel,
      ),
      `painel sem rotulo para ${fullCode}`,
    );
  }
  for (const [name, catalogue] of [
    ["pt-BR", ptBR],
    ["en-US", enUS],
  ]) {
    for (const key of [
      "cancellationRequested:",
      "consumerCancellationRequested:",
      "deliveryCancellationRequested:",
      "consumerCancellationAccepted:",
      "consumerCancellationDenied:",
      "cancelledByPartner:",
      "unconfirmed:",
      "notDelivered:",
      "requestedTitle:",
      "requestedBody:",
      "requestedBy:",
      "requestedReason:",
      "cancelledByPartnerTitle:",
      "unconfirmedTitle:",
      "notDeliveredTitle:",
      "partnerReason:",
      "reopenHint:",
      "reopen:",
      "reopening:",
      "reopened:",
      "reopenError:",
    ]) {
      assert.ok(catalogue.includes(key), `${name} sem ${key}`);
    }
  }
});

test("the success copy never claims the order is cancelled before the partner confirms", () => {
  for (const [name, catalogue] of [
    ["pt-BR", ptBR],
    ["en-US", enUS],
  ]) {
    const requested = catalogue.match(/requested: "([^"]+)"/)?.[1] ?? "";
    assert.ok(requested.length > 0, `${name} sem chip.requested`);
    assert.doesNotMatch(
      requested,
      /^(Cancelado|Cancelled)$/,
      `${name}: "solicitado" nao pode ler como fato consumado`,
    );
    const reopened = catalogue.match(/reopened: "([^"]+)"/)?.[1] ?? "";
    assert.doesNotMatch(reopened, /cancelad|cancell/i);
  }
});

test("every new class has a stylesheet rule (no browser-default chips)", () => {
  for (const selector of [
    ".channel-cancellation-chip {",
    ".channel-cancellation-chip.is-pending {",
    ".channel-cancellation-chip.is-done {",
    ".channel-cancellation-chip.is-alert {",
    ".channel-cancel-state,",
    ".channel-cancel-reopen {",
    ".channel-cancel-request {",
    ".channel-cancel-refused,",
  ]) {
    assert.ok(ordersCss.includes(selector), `commerce-v2.css sem ${selector}`);
  }
  // O alerta (recusado/nao confirmado) e `role="status"`: leitor de tela ouve.
  assert.match(chip, /role=\{chip\.tone === "alert" \? "status" : undefined\}/);
});
