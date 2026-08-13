import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { readCatalogSource } from "./locale-catalog.mjs";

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

const read = (relative) =>
  readFileSync(new URL(relative, import.meta.url), "utf8");

const apiSource = read("./api.ts");
const detailPanel = read("../components/orders/OrderDetailPanel.tsx");
const ordersCenter = read("../components/orders/OrdersCenter.tsx");
const orderCard = read("../components/orders/OrderCard.tsx");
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
  assert.match(
    apiSource,
    /export type ChannelCancellationReason = \{\s*code: string;\s*description: string;\s*\};/,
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
  assert.match(
    apiSource,
    /dispute: \{\s*disputeId: string;\s*action: string \| null;\s*scenario: string \| null;\s*expiresAt: string \| null;\s*\} \| null;/,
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

test("an iFood rejection requires a partner code; the public link keeps free text", () => {
  // O botao trava sem codigo escolhido (iFood) ou sem motivo >= 3 (link).
  assert.match(
    detailPanel,
    /\(isIfoodOrder\s*\?\s*rejectCode === null\s*:\s*rejectReason\.trim\(\)\.length < 3\)/,
  );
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
  // Cenarios com as acoes CERTAS: DELAY nao rejeita (aceita ou propoe tempo);
  // reembolso so nos cenarios pos-entrega.
  assert.match(
    detailPanel,
    /const canRejectDispute = dispute\?\.scenario !== "DELAY";/,
  );
  assert.match(
    detailPanel,
    /dispute\?\.scenario === "AFTER_DELIVERY" \|\|\s*dispute\?\.scenario === "AFTER_DELIVERY_PARTIALLY";/,
  );
  assert.match(detailPanel, /const canProposeTime = dispute\?\.scenario === "DELAY";/);
  // Reembolso usa o parser canonico da filial; invalido/zero/excesso nunca
  // vira proposta nem e reinterpretado silenciosamente.
  assert.match(
    detailPanel,
    /const refundResult = useMemo\([\s\S]*parseMoneyInput\(refundInput, \{[\s\S]*minCents: 1,[\s\S]*maxCents:/,
  );
  assert.match(
    detailPanel,
    /const refundCents = refundResult\.ok \? refundResult\.cents : null;/,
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
  assert.match(readyGate, /order\.origin === "IFOOD"/);
  assert.match(readyGate, /order\.status !== "DRAFT"/);
  assert.match(readyGate, /order\.status !== "CANCELLED"/);
  assert.match(
    readyGate,
    /order\.channel === "TAKEAWAY" \|\| order\.channel === "DELIVERY"/,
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
  // Roteador: 'channel.dispute' invalida a raiz E a chave composta.
  assert.match(
    realtimeRouter,
    /event\.startsWith\("channel\.dispute"\)/,
  );
  const disputeBlock = realtimeRouter.slice(
    realtimeRouter.indexOf("if (channelDisputeEvent) {"),
    realtimeRouter.indexOf("if (customerEvent) {"),
  );
  assert.match(disputeBlock, /keys\.add\("channel-orders"\)/);
  assert.match(
    disputeBlock,
    /queryKey: \["channel-orders", "disputes"\],/,
  );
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

test("the dispute badge selection survives the page guard — the target order may be off-page", () => {
  // Disputa AFTER_DELIVERY mira pedido ja entregue (fora da pagina 1 por
  // definicao): o guard de selecao nao pode devolver a selecao para orders[0]
  // com o contador da disputa correndo.
  assert.match(ordersCenter, /const disputeOrderIds = useMemo/);
  assert.match(ordersCenter, /!disputeOrderIds\.has\(selectedOrderId\)/);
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
