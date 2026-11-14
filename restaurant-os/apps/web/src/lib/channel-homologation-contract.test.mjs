import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { readCatalogSource } from "./locale-catalog.mjs";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";
import { QueryClient } from "@tanstack/react-query";
import { loadCjs } from "./testing/load-cjs.mjs";

/**
 * Contrato da ONDA 1 de homologacao iFood na interface (cancelamento com
 * motivos dinamicos, disputa com prazo, agendados, readyToPickup e exibicao
 * obrigatoria de pagamento).
 *
 * O que este arquivo prende e exatamente o que reprova homologacao ou perde
 * dinheiro se regredir:
 *  1. as CINCO rotas novas do backend, letra por letra — typo vira 404
 *     silencioso atras do guard fail-closed;
 *  2. a lista de motivos de recusa vem SEMPRE da API do parceiro — qualquer
 *     hardcode de codigo/texto reprova o criterio de cancelamento;
 *  3. a disputa tem prazo VIVO (mm:ss) e para de oferecer acao depois do
 *     expiresAt — responder disputa vencida e 409 no backend e silencio no
 *     parceiro;
 *  4. pedido AGENDADO nunca ganha "esta pronto" antes de preparationStartAt —
 *     o SLA do agendado conta a partir dessa hora, nao da chegada;
 *  5. exibicao obrigatoria: bandeira, troco em centavos, cupom com
 *     patrocinador (IFOOD vs LOJA) e CPF/CNPJ;
 *  6. toda string nova existe nos DOIS catalogos;
 *  7. o realtime 'channel.dispute' invalida as chaves certas.
 */

registerTsxHooks({
  stubs: {
    "/lib/api.ts":
      "export const api = {}; export class ApiError extends Error {}",
  },
});

const { channelReadySignalApplies } = await import(
  "../kds/kds-pass-release.ts"
);

const read = (relative) =>
  readFileSync(new URL(relative, import.meta.url), "utf8");

const apiSource = read("./api.ts");
const detailPanel = read("../components/orders/OrderDetailPanel.tsx");
const ordersCenter = read("../components/orders/OrdersCenter.tsx");
const orderCard = read("../components/orders/OrderCard.tsx");
const nextActionTable = read("../components/orders/orders-next-action.ts");
const cancellationChip = read(
  "../components/orders/ChannelCancellationChip.tsx",
);
const ordersCss = read("../features/commerce/commerce-v2.css");
const realtimeRouter = read("../realtime/realtime-query-router.ts");
const ptBR = readCatalogSource("pt-BR");
const enUS = readCatalogSource("en-US");

test("api.ts declares the five homologation routes exactly as the backend serves them", () => {
  assert.match(
    apiSource,
    /fetchChannelCancellationReasons\(token: string, orderId: string\)/,
  );
  assert.match(
    apiSource,
    /`\/channel-orders\/\$\{orderId\}\/cancellation-reasons`/,
  );

  // A recusa agora manda { reason, cancellationCode } no corpo.
  assert.match(
    apiSource,
    /rejectChannelOrder\(\s*token: string,\s*id: string,\s*body: \{ reason: string; cancellationCode\?: string \},\s*\)/,
  );
  assert.match(apiSource, /`\/channel-orders\/\$\{id\}\/reject`/);

  assert.match(apiSource, /channelDisputes\(token: string\)/);
  assert.match(apiSource, /"\/channel-orders\/disputes"/);

  assert.match(
    apiSource,
    /respondChannelDispute\(\s*token: string,\s*disputeId: string,\s*body: ChannelDisputeResponse,\s*\)/,
  );
  assert.match(
    apiSource,
    /`\/channel-orders\/disputes\/\$\{disputeId\}\/respond`/,
  );

  assert.match(
    apiSource,
    /notifyChannelOrderReady\(token: string, orderId: string\)/,
  );
  assert.match(apiSource, /`\/channel-orders\/\$\{orderId\}\/ready`/);
});

test("the api types keep the pinned homologation shapes (money in integer cents)", () => {
  // 03/09/2026: o motivo passa a carregar a COTA do parceiro (5 por codigo a
  // cada 12 h). `quota` e opcional de proposito — backend anterior ao campo
  // nao o devolve e a tela degrada para a lista sem numero nenhum.
  assert.match(
    apiSource,
    /export type ChannelCancellationReason = \{\s*code: string;\s*description: string;\s*quota\?: ChannelCancellationQuota;\s*\};/,
  );
  assert.match(
    apiSource,
    /export type ChannelCancellationQuota = \{[\s\S]*?used: number;[\s\S]*?remaining: number;[\s\S]*?exhausted: boolean;[\s\S]*?maxPerCode: number;[\s\S]*?resetsAt: string \| null;\s*\};/,
  );
  // Resposta de disputa: reembolso em CENTAVOS inteiros, tempo em minutos.
  assert.match(
    apiSource,
    /\{ type: "REFUND"; amountCents: number \}\s*\|\s*\{ type: "ADDITIONAL_TIME"; minutes: number \};/,
  );
  // A logistica ganhou os campos da onda — todos anulaveis, nunca inventados.
  for (const field of [
    "orderTiming: string | null;",
    "scheduledTo: string | null;",
    "preparationStartAt: string | null;",
    "changeForCents: number | null;",
    "customerDocument: string | null;",
    "valueCents: number;",
    "sponsor: string | null;",
  ]) {
    assert.ok(
      apiSource.includes(field),
      `ChannelOrderLogistics sem o campo ${field}`,
    );
  }
  // A-02: a disputa carrega as ALTERNATIVAS do parceiro (opcional: backend
  // anterior ao campo nao o devolve, e a tela degrada para aceitar/rejeitar).
  //
  // 03/09/2026: mais os MOTIVOS DE ACEITE e o `timeoutAction` do mesmo evento
  // — o aceite exige `reason` da lista do parceiro quando ela vem, e o prazo
  // sozinho nao dizia se o silencio aceita (reembolsa) ou rejeita. Os
  // comentarios de campo entram no meio do tipo, por isso o corpo e casado
  // com `[\s\S]*?` em vez de `\s*`.
  assert.match(
    apiSource,
    /dispute: \{\s*disputeId: string;\s*action: string \| null;\s*scenario: string \| null;\s*expiresAt: string \| null;\s*alternatives\?: ChannelDisputeAlternative\[\];[\s\S]*?acceptReasons\?: string\[\];[\s\S]*?timeoutAction\?: string \| null;\s*\} \| null;/,
  );
});

test("rejection reasons are ALWAYS the partner's dynamic list — no hardcoded code or text", () => {
  // A tela itera a resposta do GET; o radio carrega o code e o texto e a
  // descricao que veio do parceiro.
  assert.match(detailPanel, /cancellationReasons\.map\(\(reasonOption\)/);
  assert.match(detailPanel, /value=\{reasonOption\.code\}/);
  assert.match(detailPanel, /\{reasonOption\.description\}/);
  // Nenhum codigo de cancelamento do iFood (501..512) pode existir como
  // literal no cliente — a lista de hoje nao e a lista de amanha.
  for (const source of [detailPanel, apiSource]) {
    assert.doesNotMatch(
      source,
      /["']5(0[1-9]|1[12])["']/,
      "codigo de cancelamento hardcoded no cliente",
    );
  }
  // E os catalogos tambem nao carregam texto de motivo do parceiro.
  for (const catalogue of [ptBR, enUS]) {
    assert.ok(
      !catalogue.includes("cancellationReasons"),
      "catalogo de i18n nao pode conter lista de motivos do parceiro",
    );
  }
  // Estados honestos: carregando, erro com retry e lista vazia.
  assert.match(detailPanel, /reasonsQuery\.isLoading/);
  assert.match(detailPanel, /reasonsQuery\.isError/);
  assert.match(detailPanel, /reasonsRetry/);
  assert.match(detailPanel, /reasonsEmpty/);
});

test("the cancellation quota reaches the operator BEFORE the attempt is wasted", () => {
  // A COTA DO IFOOD (5 por codigo a cada 12 h) chega da API junto de cada
  // motivo: o numero e do backend, nunca uma constante do cliente — o teto e
  // do parceiro e pode mudar sem nos avisar.
  assert.match(detailPanel, /quota\.maxPerCode/);
  assert.doesNotMatch(
    detailPanel,
    /maxPerCode\s*[:=]\s*\d/,
    "teto da cota hardcoded no cliente",
  );
  // Motivo ESGOTADO nao e escolhivel: o iFood ignoraria a tentativa e o
  // pedido continuaria vivo la.
  assert.match(
    detailPanel,
    /disabled=\{reasonOption\.quota\?\.exhausted === true\}/,
  );
  // E o aviso da faixa (4 de 5) existe antes do bloqueio.
  for (const catalogue of [ptBR, enUS]) {
    for (const key of [
      "quotaRemaining",
      "quotaWarning",
      "quotaExhausted",
      "quotaAlert",
    ]) {
      assert.ok(
        catalogue.includes(`${key}:`),
        `catalogo sem orders.review.${key}`,
      );
    }
  }
});

test("dispute ACCEPT reasons are the partner's list too — never a table in the client", () => {
  // Mesma regra dos motivos de cancelamento, agora no ACEITE da disputa: a
  // lista vem de `metadata.acceptCancellationReasons` do proprio evento e a
  // tela so a itera. Com lista, o clique ABRE o formulario (aceitar sem
  // `reason` volta 400 e gasta o prazo); sem lista, aceita direto.
  assert.match(detailPanel, /disputeAcceptReasons\.map\(\(code\)/);
  assert.match(
    detailPanel,
    /disputeAcceptReasons\.length > 0\s*\?\s*setDisputeMode\("ACCEPT"\)\s*:\s*respondDispute\(\{ kind: "ACCEPT" \}\)/,
  );
  // Nenhum codigo de motivo de aceite pode virar literal no cliente nem no
  // catalogo: a lista de hoje nao e a lista de amanha.
  for (const source of [detailPanel, apiSource, ptBR, enUS]) {
    assert.doesNotMatch(
      source,
      /HIGH_STORE_DEMAND|STORE_SYSTEM_ISSUES|LACK_OF_DRIVERS|STORE_INTERNAL_DIFFICULTIES|OTHER_REASONS/,
      "motivo de aceite do parceiro hardcoded no cliente",
    );
  }
  // O `timeoutAction` chega a tela: o prazo sozinho nao dizia se o silencio
  // aceita (e reembolsa) ou rejeita.
  assert.match(detailPanel, /disputeTimeoutLabel\(t, dispute\?\.timeoutAction\)/);
  for (const catalogue of [ptBR, enUS]) {
    for (const key of ["timeoutAccept", "timeoutReject", "timeoutUnknown"]) {
      assert.ok(
        catalogue.includes(`${key}:`),
        `catalogo sem orders.channelDispute.${key}`,
      );
    }
  }
});

test("an iFood rejection requires a partner code; the public link keeps free text", () => {
  // O botao trava sem codigo escolhido (marketplace: iFood e 99Food) ou sem
  // motivo >= 3 (link). `usesPartnerReasons` e `isMarketplaceOrder`, que para
  // o iFood responde o mesmo que `origin === "IFOOD"` (channel-origin.test).
  assert.match(
    detailPanel,
    /\(usesPartnerReasons\s*\?\s*rejectCode === null \|\|[\s\S]{0,400}?:\s*rejectReason\.trim\(\)\.length < 3\)/,
  );
  assert.match(detailPanel, /const usesPartnerReasons = isMarketplaceOrder;/);
  // E o que sobe carrega o code exato que o parceiro devolveu.
  assert.match(detailPanel, /onReject\(reasonText, chosen\.code\)/);
  assert.match(
    ordersCenter,
    /rejectChannelOrder\(reason: string, cancellationCode\?: string\)/,
  );
  assert.match(
    ordersCenter,
    /api\.rejectChannelOrder\(token, selectedOrderId, \{\s*reason,\s*cancellationCode,\s*\}\)/,
  );
});

test("the dispute card has a LIVE mm:ss deadline and stops offering actions after expiry", () => {
  // Contador regressivo real: mm:ss com zero a esquerda, num relogio de 1s
  // que so roda enquanto ha prazo correndo.
  assert.match(
    detailPanel,
    /function disputeCountdown\(expiresAtMs: number, nowMs: number\)/,
  );
  assert.match(detailPanel, /String\(minutes\)\.padStart\(2, "0"\)/);
  assert.match(
    detailPanel,
    /setInterval\(\(\) => setNowTs\(Date\.now\(\)\), 1_000\)/,
  );
  // Expirada = estado, nao botao: responder depois do prazo e 409.
  assert.match(
    detailPanel,
    /const disputeExpired = disputeExpiresMs !== null && disputeExpiresMs <= nowTs;/,
  );
  assert.match(detailPanel, /if \(!dispute \|\| disputeExpired\) return;/);
  assert.match(detailPanel, /orders\.channelDispute\.expired/);
  // A-02: as acoes vem das ALTERNATIVAS que o HANDSHAKE_DISPUTE trouxe, nunca
  // de uma tabela por cenario. Aceitar/rejeitar existem sempre; um botao por
  // alternativa traduzivel (REFUND, ADDITIONAL_TIME); as outras viram aviso.
  assert.doesNotMatch(detailPanel, /dispute\?\.scenario === "DELAY"/);
  assert.doesNotMatch(detailPanel, /dispute\?\.scenario === "AFTER_DELIVERY"/);
  assert.match(detailPanel, /const disputeAlternatives = dispute\?\.alternatives \?\? \[\];/);
  assert.match(detailPanel, /const refundAlternative = disputeAlternativeOf\(/);
  assert.match(detailPanel, /const timeAlternative = disputeAlternativeOf\(/);
  assert.match(detailPanel, /\{refundAlternative && \(/);
  assert.match(detailPanel, /\{timeAlternative && \(/);
  assert.match(detailPanel, /orders\.channelDispute\.unsupportedAlternatives/);
  // Os LIMITES do parceiro valem no campo: teto no parser, lista literal.
  assert.match(detailPanel, /const refundMaxCents = refundAlternative\?\.maxAmountCents \?\? null;/);
  assert.match(detailPanel, /refundMaxCents \?\? MAX_MONEY_INPUT_CENTS,/);
  assert.match(detailPanel, /refundAllowedCents\.includes\(refundResult\.cents\)/);
  assert.match(detailPanel, /allowedMinutes === null \|\| allowedMinutes\.includes\(value\)/);
  assert.match(detailPanel, /orders\.channelDispute\.refundMax/);
  assert.match(detailPanel, /orders\.channelDispute\.minutesAllowed/);
  // Reembolso usa o parser canonico da filial; invalido/zero/excesso nunca
  // vira proposta nem e reinterpretado silenciosamente.
  assert.match(
    detailPanel,
    /const refundResult = useMemo\([\s\S]*parseMoneyInput\(refundInput, \{[\s\S]*minCents: 1,[\s\S]*maxCents:/,
  );
  // A-02: o valor so vira proposta se passar no parser E na lista de valores
  // permitidos pelo parceiro (quando ele publicou uma).
  assert.match(
    detailPanel,
    /const refundCents =\s*refundResult\.ok &&\s*\(refundAllowedCents === null \|\|\s*refundAllowedCents\.includes\(refundResult\.cents\)\)\s*\? refundResult\.cents\s*: null;/,
  );
  assert.match(detailPanel, /aria-invalid=\{!refundResult\.ok\}/);
  assert.match(detailPanel, /type: "REFUND", amountCents: refundCents/);
  assert.match(
    detailPanel,
    /type: "ADDITIONAL_TIME",\s*minutes: additionalMinutes,/,
  );
  // Sucesso amarrado a ESTA disputa — nunca herdado do pedido anterior.
  assert.match(
    detailPanel,
    /disputeRespond\.variables\?\.disputeId === dispute\?\.disputeId/,
  );
});

test("a SCHEDULED order never offers 'ready' (nor hides the warning) before preparation time", () => {
  // O gate: preparationStartAt no futuro = nada de empurrar producao.
  assert.match(
    detailPanel,
    /const preparationNotDue = Boolean\(\s*isScheduled &&\s*schedule\?\.preparationStartAt &&\s*Date\.parse\(schedule\.preparationStartAt\) > nowTs,\s*\);/,
  );
  // O botao de "pronto" respeita o gate no proprio predicado.
  const readyGate = detailPanel.slice(
    detailPanel.indexOf("const canNotifyReady ="),
    detailPanel.indexOf("async function confirmRejection"),
  );
  assert.match(readyGate, /!preparationNotDue/);
  /*
   * QUEM pode receber o aviso deixou de ser regex sobre este arquivo: a regra
   * mora em `channelReadySignalApplies` (kds-pass-release.ts) e e AVALIADA em
   * `channel-ready-signal-contract.test.mjs`, junto com o cartao do KDS e a
   * linha da Central. Aqui fica so o que e desta tela: o gate le a regra
   * compartilhada, e o agendado continua barrado pelo relogio.
   *
   * Um regex sobre `order.channel === "TAKEAWAY"` passava de novo no dia em
   * que alguem escrevesse a condicao a mao — que e exatamente o defeito que
   * este contrato existe para impedir.
   */
  assert.match(readyGate, /channelReadySignalApplies\(\{/);
  assert.match(
    detailPanel,
    /import\s*\{[^}]*\bchannelReadySignalApplies\b[^}]*\}\s*from\s*"[^"]*kds-pass-release"/,
  );
  assert.equal(
    channelReadySignalApplies({
      origin: "IFOOD",
      channel: "DELIVERY",
      status: "READY",
      deliveredBy: "MERCHANT",
    }),
    false,
    "entrega de frota propria: o comando certo e o despacho",
  );
  assert.equal(
    channelReadySignalApplies({
      origin: "IFOOD",
      channel: "TAKEAWAY",
      status: "READY",
    }),
    true,
  );
  // O aviso explicito aparece enquanto a hora nao chega.
  assert.match(detailPanel, /\{preparationNotDue && \(/);
  assert.match(detailPanel, /orders\.channelSchedule\.dontStartBefore/);
  // Avisar "pronto" duas vezes chamaria o cliente duas vezes: sucesso trava.
  assert.match(
    detailPanel,
    /disabled=\{readyNotify\.isPending \|\| readyNotify\.isSuccess\}/,
  );
});

test("the scheduled chip uses warning tokens and shows a human local time in queue and panel", () => {
  // Chip warning por TOKEN (flipa no dark) — nao e erro, e hora combinada.
  const chipBlock = ordersCss.slice(
    ordersCss.indexOf(".channel-schedule-chip"),
    ordersCss.indexOf(".channel-schedule-chip.is-inline"),
  );
  assert.match(chipBlock, /var\(--ros-warning-soft\)/);
  assert.match(chipBlock, /var\(--ros-warning-strong\)/);
  // Painel: entrega combinada + inicio de preparo em hora humana.
  assert.match(detailPanel, /formatScheduleWhen\(t, schedule\.scheduledTo\)/);
  assert.match(
    detailPanel,
    /formatScheduleWhen\(t, schedule\.preparationStartAt\)/,
  );
  // Fila: o card so mostra o chip quando o pedido ESTA agendado — ausencia de
  // dado nao vira chip fantasma.
  assert.match(orderCard, /\{scheduled !== undefined && \(/);
  assert.match(orderCard, /orders\.channelSchedule\.queueChip/);
});

test("mandatory payment display: brand, cash change, sponsored coupon and customer document", () => {
  assert.match(detailPanel, /method\.brand/);
  // Troco em centavos INTEIROS, formatado na moeda da casa — e null nunca
  // vira 0: o ramo so existe quando o numero existe.
  assert.match(
    detailPanel,
    /typeof method\.changeForCents === "number" && \(/,
  );
  assert.match(detailPanel, /orders\.channelPayment\.changeFor/);
  // Pre-pago e um TRI-estado: true (pago no app), false (cobrar na entrega),
  // null (o parceiro nao disse — nada e afirmado).
  assert.match(detailPanel, /method\.prepaid === true/);
  assert.match(detailPanel, /method\.prepaid === false/);
  // Cupom com patrocinador dito: quem paga o desconto muda a conciliacao.
  assert.match(detailPanel, /benefit\.sponsor === "IFOOD"/);
  assert.match(detailPanel, /benefit\.sponsor === "MERCHANT"/);
  assert.match(detailPanel, /orders\.channelPayment\.benefitIfood/);
  assert.match(detailPanel, /orders\.channelPayment\.benefitMerchant/);
  // CPF/CNPJ vai digitado no emissor: selecionavel em um clique.
  assert.match(
    detailPanel,
    /<code className="channel-payment-document">\s*\{customerDocument\}\s*<\/code>/,
  );
  const documentCss = ordersCss.slice(
    ordersCss.indexOf(".channel-payment-document"),
  );
  assert.match(documentCss, /user-select: all/);
});

test("the center shows the dispute badge and the realtime router invalidates the pinned keys", () => {
  assert.match(
    ordersCenter,
    /queryKey: \["channel-orders", "disputes"\]/,
  );
  assert.match(ordersCenter, /orders-dispute-badge/);
  assert.match(ordersCenter, /orders\.center\.disputes/);
  // Prefix invalidation reaches the dispute list without a duplicate fetch.
  assert.match(
    realtimeRouter,
    /event\.startsWith\("channel\.dispute"\)/,
  );
  const disputeBlock = realtimeRouter.slice(
    realtimeRouter.indexOf("if (channelDisputeEvent) {"),
    realtimeRouter.indexOf("if (customerEvent) {"),
  );
  assert.match(disputeBlock, /keys\.add\("channel-orders"\)/);
  const client = new QueryClient();
  try {
    client.setQueryData(["channel-orders", "disputes"], []);
    client.setQueryData(["channel-orders", "inbox"], []);
    const router = loadCjs("realtime/realtime-query-router.ts");
    router.invalidateOperationalQueries("channel.dispute.updated", client);
    assert.equal(client.getQueryState(["channel-orders", "disputes"]).isInvalidated, true);
    assert.equal(client.getQueryState(["channel-orders", "inbox"]).isInvalidated, true);
  } finally {
    client.clear();
  }
});

test("every homologation string exists in BOTH catalogues", () => {
  const blocks = {
    "channelSchedule: {": [
      "chip:",
      "title:",
      "deliveryAtLabel:",
      "prepareAtLabel:",
      "dontStartBefore:",
      "whenToday:",
      "whenTomorrow:",
      "whenDate:",
      "queueChip:",
    ],
    "channelDispute: {": [
      "afterDelivery:",
      "afterDeliveryPartially:",
      "preparationTime:",
      "delay:",
      "unknown:",
      "deadline:",
      "expired:",
      "accept:",
      "reject:",
      "proposeRefund:",
      "refundLabel:",
      "proposeTime:",
      "minutesLabel:",
      "sendProposal:",
      "responding:",
      "responded:",
      "respondError:",
    ],
    "channelPayment: {": [
      "credit:",
      "debit:",
      "cash:",
      "pix:",
      "mealVoucher:",
      "foodVoucher:",
      "brandFallback:",
      "prepaid:",
      "payOnDelivery:",
      "changeFor:",
      "benefitIfood:",
      "benefitMerchant:",
      "benefitOther:",
      "document:",
    ],
    "channelReady: {": ["button:", "sending:", "done:", "error:"],
  };
  for (const [name, catalogue] of [
    ["pt-BR", ptBR],
    ["en-US", enUS],
  ]) {
    for (const [marker, expectedKeys] of Object.entries(blocks)) {
      const start = catalogue.indexOf(marker);
      assert.ok(start > -1, `${name} sem o bloco ${marker}`);
      const block = catalogue.slice(start, start + 2200);
      for (const key of expectedKeys) {
        assert.ok(block.includes(key), `${name} sem a chave ${key} em ${marker}`);
      }
    }
    // Chaves da recusa dinamica e do badge da central.
    for (const key of [
      "reasonsLoading:",
      "reasonsError:",
      "reasonsRetry:",
      "reasonsEmpty:",
      "reasonPick:",
      "reasonDetailLabel:",
      "reasonDetailPlaceholder:",
      "disputes_one:",
      "disputes_other:",
      "disputeDeadline:",
    ]) {
      assert.ok(catalogue.includes(key), `${name} sem a chave ${key}`);
    }
  }
});

test("dispute REJECT collects a reason and ships it in the body — the partner 400s without {reason}", () => {
  // O tipo carrega o motivo: sem body o backend nem tem o que traduzir.
  assert.match(apiSource, /\{ kind: "REJECT"; body: \{ reason: string \} \}/);
  // O botao Rejeitar abre o formulario (nunca dispara uma resposta vazia)...
  assert.match(detailPanel, /onClick=\{\(\) => setDisputeMode\("REJECT"\)\}/);
  // ...e o envio leva o motivo coletado, com o MESMO minimo do backend (3).
  assert.match(
    detailPanel,
    /const disputeRejectValid = disputeRejectReason\.length >= 3;/,
  );
  assert.match(
    detailPanel,
    /kind: "REJECT",\s*body: \{ reason: disputeRejectReason\.slice\(0, 200\) \},/,
  );
  // Strings do formulario nos DOIS catalogos.
  for (const [name, catalogue] of [
    ["pt-BR", ptBR],
    ["en-US", enUS],
  ]) {
    for (const key of ["rejectReasonLabel:", "rejectSend:"]) {
      assert.ok(catalogue.includes(key), `${name} sem a chave ${key}`);
    }
  }
});

test("the ready route type mirrors the real wire ({ enqueued }, not { queued })", () => {
  assert.match(
    apiSource,
    /apiFetch<\{ enqueued: boolean \}>\(`\/channel-orders\/\$\{orderId\}\/ready`/,
  );
  assert.ok(
    !apiSource.includes("{ queued: boolean }"),
    "tipo { queued } mente sobre o fio: o backend devolve { enqueued }",
  );
});

test("a selecao nunca e roubada do operador — nem por guard, nem sozinha", () => {
  /*
   * ATE 11/09/2026 a Central selecionava `orders[0]` SOZINHA e, quando o pedido
   * selecionado saia da pagina corrente, devolvia a selecao para a primeira
   * linha. A disputa AFTER_DELIVERY mira um pedido JA ENTREGUE — fora da pagina
   * 1 por definicao — entao existia um guard (`disputeOrderIds`) so para
   * impedir que o card da disputa sumisse da tela com o prazo correndo.
   *
   * O guard remendava o sintoma. A causa era a selecao automatica, que tambem
   * trocava o pedido sob as maos de quem estava preenchendo um motivo de
   * recusa. Agora NADA e selecionado sozinho: a selecao e sempre um ato do
   * operador e sobrevive ao pedido sair da pagina, porque o detalhe carrega por
   * id. Sem selecao automatica, nao ha o que guardar.
   */
  assert.doesNotMatch(
    ordersCenter,
    /setSelectedOrderId\(orders\[0\]\.id\)/,
    "a selecao automatica voltou: ela troca o pedido sob as maos do operador",
  );
  // E o selo da disputa abre a do prazo que ELE EXIBE, nao a primeira da API.
  // A escolha saiu para uma funcao pura (Onda 3, A6), avaliada de verdade em
  // `orders-dispute-strip.behavior.test.mjs`; aqui fica a ligacao.
  assert.match(ordersCenter, /setSelectedOrderId\(target\)/);
  // Entre as disputas que o selo conta (as fora de vista, Onda 3).
  assert.match(ordersCenter, /const target = disputeToOpen\(unseenDisputes\);/);
  const queueSource = readFileSync(
    new URL("../components/orders/orders-queue.ts", import.meta.url),
    "utf8",
  );
  assert.match(queueSource, /dispute\.orderId && dispute\.expiresAt === nearest/);
});

/*
 * O passo "confirmar -> cancelar" da homologacao. Ate esta onda, o pedido do
 * iFood JA ACEITO so tinha o "Cancelar pedido" generico, que cancelava so
 * aqui e deixava o pedido vivo no marketplace. O que este contrato prende:
 * a rota nova letra por letra, o generico escondido para iFood, o MESMO
 * formulario de motivos dinamicos, sucesso dito como "solicitado" (nunca
 * "cancelado") e "Tentar de novo" tambem na lista vazia.
 */
test("an ACCEPTED iFood order is cancelled on the partner, never by the generic local cancel", () => {
  // A rota e o corpo: mesmo shape da recusa (motivo + codigo do catalogo).
  assert.match(
    apiSource,
    /cancelChannelOrder\(\s*token: string,\s*id: string,\s*body: \{ reason: string; cancellationCode\?: string \},\s*\)/,
  );
  assert.match(apiSource, /`\/channel-orders\/\$\{id\}\/cancel`/);

  // A central chama a rota do parceiro com o codigo, e diz "solicitado".
  assert.match(
    ordersCenter,
    /async function cancelChannelOrder\(reason: string, cancellationCode: string\)/,
  );
  assert.match(
    ordersCenter,
    /api\.cancelChannelOrder\(token, selectedOrderId, \{\s*reason,\s*cancellationCode,\s*\}\)/,
  );
  /*
   * "SOLICITADO" SAIU DO AVISO E VIROU ESTADO DO PEDIDO.
   *
   * Era um cartao flutuante de 6 s — e o desfecho no iFood e ASSINCRONO:
   * quando o parceiro respondesse, o aviso ja teria sumido havia muito. O dono
   * reprovou a pilha de cartoes ("nao pode poluir a tela assim"), e aqui a
   * remocao ate melhora a prova: o selo do cancelamento fica no CARTAO e no
   * PAINEL enquanto o estado durar, e muda quando o parceiro responde.
   */
  assert.match(ordersCenter, /onCancelChannel=\{cancelChannelOrder\}/);
  assert.match(
    detailPanel,
    /<ChannelCancellationChip/,
    "o painel do detalhe nao mostra o estado do cancelamento",
  );
  // A linha da fila diz o estado pela TABELA do proximo passo (Onda 2):
  // "Aguardando o iFood" enquanto o parceiro nao responde.
  assert.match(orderCard, /const next = orderNextAction\(nextInput\);/);
  assert.match(
    nextActionTable,
    /cancellation === "REQUESTED"[\s\S]{0,200}labelKey: "orders\.queueRow\.cancelPending"/,
    "o estado 'solicitado' saiu da linha da fila",
  );
  assert.match(
    cancellationChip,
    /REQUESTED:\s*\{\s*key:\s*"orders\.channelCancel\.chip\.requested"/,
    "o estado 'solicitado' saiu do selo: nada mais conta que o pedido foi feito",
  );

  // O painel: botao so para iFood em status aceito nao terminal...
  assert.match(detailPanel, /const canCancelOnPartner =/);
  assert.match(
    detailPanel,
    /CHANNEL_CANCELLABLE_STATUSES[\s\S]*?\["SENT", "IN_PREPARATION", "PARTIALLY_READY", "READY"\]/,
  );
  assert.match(detailPanel, /orders\.review\.cancelOnPartner"/);
  // ...o generico ESCONDIDO para iFood (o backend responde 409 de qualquer
  // jeito, mas oferecer o botao e convidar ao erro)...
  assert.match(
    detailPanel,
    // `isMarketplaceOrder` cobre o iFood (e, desde 13/11/2026, a 99Food): o
    // cancelamento generico continua proibido para os dois.
    /order\.status === "DRAFT" &&\s*!isMarketplaceOrder &&\s*canCancel &&/,
  );
  // ...o MESMO formulario de motivos dinamicos (um so bloco, usado duas
  // vezes), e o envio com o codigo exato do parceiro.
  assert.match(detailPanel, /const ifoodReasonPicker = \(/);
  // Uma definicao + dois usos (recusa e cancelamento) = tres ocorrencias.
  assert.equal(
    (detailPanel.match(/\bifoodReasonPicker\b/g) ?? []).length,
    3,
    "o seletor de motivos precisa ser usado na recusa E no cancelamento",
  );
  assert.match(detailPanel, /onCancelChannel\(reasonText, chosen\.code\)/);
  // Sem codigo escolhido o botao trava.
  assert.match(
    detailPanel,
    /disabled=\{\s*!canCancel \|\|\s*cancelling \|\|\s*rejectCode === null \|\|\s*\(partnerReasonNeedsDetail &&\s*rejectDetail\.trim\(\)\.length < 3\)\s*\}/,
  );
  // A lista e consultada a cada abertura: os motivos validos para o pedido
  // aceito nao sao os do rascunho.
  assert.match(detailPanel, /staleTime: 0,/);
  // "Tentar de novo" no vazio, nao so no erro.
  const emptyBlock = detailPanel.slice(
    detailPanel.indexOf("cancellationReasons.length === 0"),
    detailPanel.indexOf("cancellationReasons.length === 0") + 700,
  );
  assert.match(emptyBlock, /reasonsEmpty/);
  assert.match(emptyBlock, /reasonsQuery\.refetch\(\)/);
  assert.match(emptyBlock, /reasonsRetry/);

  // Strings nos DOIS catalogos — e a de sucesso diz "solicitado", nunca
  // "cancelado": o desfecho no parceiro e assincrono.
  for (const [name, catalogue] of [
    ["pt-BR", ptBR],
    ["en-US", enUS],
  ]) {
    for (const key of [
      "cancelOnPartner:",
      "cancelOnPartnerTitle:",
      "cancelOnPartnerSubtitle:",
      "cancelOnPartnerConfirm:",
      "cancelOnPartnerSending:",
    ]) {
      assert.ok(catalogue.includes(key), `${name} sem a chave ${key}`);
    }
    /*
     * E o ESTADO — que ficou no lugar do aviso de 6 s — nao pode afirmar
     * "cancelado" enquanto o parceiro nao responde: o pedido esta vivo la,
     * com o cliente esperando.
     */
    const chipRequested = catalogue.match(/\brequested:\s*"([^"]+)"/);
    assert.ok(chipRequested, `${name}: o selo 'solicitado' sem valor`);
    assert.doesNotMatch(
      chipRequested[1],
      /^(Pedido cancelado|Order cancelled)/,
      `${name}: o selo nao pode afirmar "cancelado" antes do parceiro responder`,
    );
    assert.match(
      chipRequested[1],
      /solicitad|requested/i,
      `${name}: o selo tem de dizer que o cancelamento foi PEDIDO`,
    );
  }
});

test("a denied cancellation (CANCELLATION_REQUEST_FAILED) is loud, labeled and bilingual", () => {
  // Rotulo na linha do tempo (a linha crua passava batida)...
  assert.match(
    detailPanel,
    /CANCELLATION_REQUEST_FAILED:\s*"orders\.channelLogistics\.events\.cancellationRequestFailed"/,
  );
  // ...e um alerta proativo: o pedido esta CANCELLED aqui e VIVO no iFood.
  assert.match(
    detailPanel,
    /const cancellationRefused = \(logistics\?\.timeline \?\? \[\]\)\.some\(/,
  );
  assert.match(
    detailPanel,
    /className="order-detail-section channel-cancel-refused"/,
  );
  assert.match(detailPanel, /orders\.channelCancel\.refusedTitle/);
  assert.match(detailPanel, /orders\.channelCancel\.refusedBody/);
  for (const [name, catalogue] of [
    ["pt-BR", ptBR],
    ["en-US", enUS],
  ]) {
    for (const key of [
      "cancellationRequestFailed:",
      "channelCancel: {",
      "refusedTitle:",
      "refusedBody:",
    ]) {
      assert.ok(catalogue.includes(key), `${name} sem ${key}`);
    }
  }
});

/* ======================================================================
 * EXIBICAO OBRIGATORIA (homologacao Order): observacoes da ENTREGA em
 * destaque ao receber e em secao propria; displayId + localizador; SLA de
 * aceite de 8 min regressivo; quebras de linha preservadas; bloco ENTREGA na
 * comanda impressa (HTML) com todos os campos.
 * ==================================================================== */

const storefrontAlert = read("../features/commerce/StorefrontAlert.tsx");
const storefrontAlertCss = read("../features/commerce/storefront-alert.css");
const ticketDocument = read("../components/documents/TicketDocument.tsx");
const printCss = read("../documents.print.css");
const globalCss = read("../styles.css");
const kdsCss = read("../kds/kds.css");
const ordersUtils = read("../components/orders/orders.utils.ts");

test("the awaiting queue exposes delivery observations, locator and pickup code (typed, nullable)", () => {
  const awaitingType = apiSource.slice(
    apiSource.indexOf("export type AwaitingChannelOrder = {"),
    apiSource.indexOf("export type ChannelOrderLogistics = {"),
  );
  for (const field of [
    "deliveryObservations?: string | null;",
    "pickupCode?: string | null;",
    "customerPhoneLocalizer?: string | null;",
    "customerDocument?: string | null;",
  ]) {
    assert.ok(awaitingType.includes(field), `AwaitingChannelOrder sem ${field}`);
  }
});

test("the incoming call shows delivery observations in their own highlighted block, with line breaks", () => {
  assert.match(
    storefrontAlert,
    /deliveryObservations: order\.deliveryObservations/,
  );
  assert.match(
    storefrontAlert,
    /<div className="sfr__delivery-obs" role="status">/,
  );
  assert.match(storefrontAlert, /\{current\.deliveryObservations\}/);
  const obsCss = storefrontAlertCss.slice(
    storefrontAlertCss.indexOf(".sfr__delivery-obs-text"),
  );
  assert.match(obsCss, /white-space: pre-line/);
  // displayId + localizador em <code> selecionavel.
  assert.match(storefrontAlert, /#\{current\.displayId\}/);
  assert.match(storefrontAlert, /\{current\.localizer\}/);
  const codeCss = storefrontAlertCss.slice(
    storefrontAlertCss.indexOf(".sfr__code"),
  );
  assert.match(codeCss, /user-select: all/);
});

test("the acceptance SLA is a LIVE countdown with 'expiring' (< 2 min) and 'overdue' states — call and card", () => {
  // Helper unico: prazo = chegada + SLA, para imediato E agendado (29/08/2026
  // — a homologacao cobra os 8 min "independente do orderTiming"; o prazo
  // contado de `preparationStartAt` deixava o agendado sem cronometro). SLA
  // vindo do summary do backend quando existe. O COMPORTAMENTO dos dois
  // relogios tem prova propria em `channel-acceptance-sla-clock.test.mjs`.
  assert.match(
    ordersUtils,
    /export const CHANNEL_ORDER_ACCEPTANCE_SLA_SECONDS = 8 \* 60;/,
  );
  assert.match(
    ordersUtils,
    /export const CHANNEL_ORDER_ACCEPTANCE_WARNING_MS = 2 \* 60_000;/,
  );
  assert.match(ordersUtils, /export function channelAcceptanceDeadlineMs\(/);
  assert.match(
    ordersUtils,
    /if \(delta <= 0\) return \{ state: "overdue", clock \};/,
  );
  assert.match(storefrontAlert, /channelData\?\.summary\.overdueAfterSeconds/);
  assert.match(
    storefrontAlert,
    /describeChannelAcceptanceSla\(current\.acceptanceDeadlineMs, now\)/,
  );
  assert.match(storefrontAlert, /className=\{`sfr__sla is-\$\{sla\.state\}`\}/);
  for (const state of [".sfr__sla.is-warning", ".sfr__sla.is-overdue"]) {
    assert.ok(
      storefrontAlertCss.includes(state),
      `storefront-alert.css sem ${state}`,
    );
  }
  // Card da lista: so iFood em DRAFT, com o mesmo relogio do card.
  assert.match(
    orderCard,
    /isMarketplaceOrigin\(order\.origin\) && order\.status === "DRAFT"/,
  );
  assert.match(
    orderCard,
    /describeChannelAcceptanceSla\(acceptanceDeadline, now\)/,
  );
  assert.match(orderCard, /orders\.channelSla\.overdue/);
  assert.match(orderCard, /orders\.channelSla\.warning/);
  assert.match(orderCard, /orders\.channelSla\.remaining/);
  assert.ok(globalCss.includes(".order-acceptance-sla.is-overdue"));
});

test("the detail panel has a dedicated delivery-observations section (role=status) above the items, and notes keep line breaks", () => {
  assert.match(
    detailPanel,
    /className="order-detail-section channel-delivery-observations"\s*role="status"/,
  );
  assert.match(detailPanel, /orders\.channelDelivery\.observationsTitle/);
  // A secao vem ANTES da lista de itens.
  assert.ok(
    detailPanel.indexOf("channel-delivery-observations") <
      detailPanel.indexOf("<OrderItemsList"),
    "observacoes da entrega precisam vir acima dos itens",
  );
  // O resto da nota segue no cartao (sem duplicar a observacao) em pre-line.
  assert.match(
    detailPanel,
    /const channelNote = readChannelFulfillmentNote\(order\?\.fulfillmentNote\);/,
  );
  assert.match(detailPanel, /className="order-fulfillment-note"/);
  const obsCss = ordersCss.slice(
    ordersCss.indexOf(".channel-delivery-observations-text"),
  );
  assert.match(obsCss, /white-space: pre-line/);
  assert.match(ordersCss, /\.order-fulfillment-note \{\s*white-space: pre-line;/);
  // Notas de item (detalhe, KDS e comanda HTML) preservam o \n.
  const itemNoteStart = globalCss.indexOf(".order-item-note,");
  assert.match(
    globalCss.slice(itemNoteStart, itemNoteStart + 400),
    /white-space: pre-line/,
  );
  const kdsNoteStart = kdsCss.indexOf(".kds-ticket-note {");
  assert.match(
    kdsCss.slice(kdsNoteStart, kdsNoteStart + 300),
    /white-space: pre-line/,
  );
  const docNoteStart = printCss.indexOf(".doc-ticket-note {");
  assert.match(
    printCss.slice(docNoteStart, docNoteStart + 300),
    /white-space: pre-line/,
  );
});

test("the printed ticket (HTML) renders the delivery block with every mandatory field and keeps the table ticket unchanged", () => {
  // Tipo espelhado do backend.
  assert.match(apiSource, /export type TicketChannelInfo = \{/);
  assert.match(apiSource, /channel\?: TicketChannelInfo;/);
  // Rotulo: "iFood #displayId" no lugar de "Mesa" so quando ha canal.
  assert.match(ticketDocument, /documents\.ticket\.channel\.provider/);
  assert.match(ticketDocument, /#\{channel\.displayId \?\? d\.table\}/);
  assert.match(ticketDocument, /: t\("documents\.ticket\.table"\)/);
  // Campos do bloco.
  for (const field of [
    "channel.customerName",
    "channel.customerPhone",
    "channel.localizer",
    "channel.pickupCode",
    "channel.deliveredBy",
    "channel.address.line",
    "channel.address.complement",
    "channel.address.neighborhood",
    "channel.address.reference",
    "schedule.scheduledTo",
    "schedule.scheduledToEnd",
    "schedule.preparationStartAt",
    "method.brand",
    "method.changeForCents",
    "benefit.sponsor",
    "channel.customerDocument",
    "channel.deliveryObservations",
  ]) {
    assert.ok(ticketDocument.includes(field), `TicketDocument sem ${field}`);
  }
  // Observacoes da entrega em secao propria, com pre-line na impressao.
  assert.match(ticketDocument, /className="doc-ticket-delivery-obs"/);
  const obsPrint = printCss.slice(
    printCss.indexOf(".doc-ticket-delivery-obs-text"),
  );
  assert.match(obsPrint, /white-space: pre-line/);
  // O hint do localizador explica que e o ENTREGADOR que digita no 0800.
  assert.match(ticketDocument, /documents\.ticket\.channel\.localizerHint/);
});

test("the locator hint says the COURIER dials it on the 0800 line — not that the customer presents it", () => {
  for (const [name, catalogue] of [
    ["pt-BR", ptBR],
    ["en-US", enUS],
  ]) {
    const hints = [...catalogue.matchAll(/localizerHint:\s*"([^"]+)"/g)].map(
      (match) => match[1],
    );
    assert.ok(hints.length >= 2, `${name}: localizerHint do painel e da comanda`);
    for (const hint of hints) {
      assert.match(hint, /0800/, `${name}: hint sem o 0800`);
      assert.doesNotMatch(
        hint,
        /cliente apresenta|customer presents/i,
        `${name}: hint ainda diz que o cliente apresenta o localizador`,
      );
    }
  }
});

test("every mandatory-display string exists in BOTH catalogues", () => {
  for (const [name, catalogue] of [
    ["pt-BR", ptBR],
    ["en-US", enUS],
  ]) {
    assert.ok(
      catalogue.includes("channelDelivery: {"),
      `${name} sem channelDelivery`,
    );
    assert.ok(
      catalogue.includes("observationsTitle:"),
      `${name} sem observationsTitle`,
    );
    const slaStart = catalogue.indexOf("channelSla: {");
    const sla = catalogue.slice(slaStart, slaStart + 300);
    for (const key of ["remaining:", "warning:", "overdue:"]) {
      assert.ok(sla.includes(key), `${name} sem channelSla.${key}`);
    }
    const anchor = catalogue.indexOf("deliveredByPartner:");
    const ticketChannel = catalogue.slice(anchor - 600, anchor + 1600);
    for (const key of [
      "provider:",
      "title:",
      "customer:",
      "phone:",
      "localizer:",
      "localizerHint:",
      "pickupCode:",
      "deliveredBy:",
      "deliveredByPartner:",
      "deliveredByMerchant:",
      "address:",
      "complement:",
      "neighborhood:",
      "reference:",
      "scheduled:",
      "scheduleWindow:",
      "prepareAt:",
      "prepaid:",
      "payOnDelivery:",
      "changeFor:",
      "benefitIfood:",
      "benefitMerchant:",
      "benefitOther:",
      "document:",
      "deliveryObservations:",
      "mealVoucher:",
      "foodVoucher:",
      "unknown:",
    ]) {
      assert.ok(
        ticketChannel.includes(key),
        `${name} sem documents.ticket.channel.${key}`,
      );
    }
  }
});
