/**
 * O RECIBO CANONICO DA CORRIDA COMO O SERVIDOR O MANDA (Entregas V3 6.2) —
 * fixtures dos testes de tela do 6.3/6.4.
 *
 * A forma e a de `delivery-run-receipt-projection.ts` (`StaffRunReceipt`: a
 * projecao schema 2 mais os campos v1 por uma versao) e a de `RunHistoryItem`
 * / `RunHistoryPage`. Os codigos curtos sao os do servidor (`shortCodeOf`: os
 * 6 ultimos alfanumericos em maiusculas). Nenhum numero aqui e derivado de
 * outro pela tela — o teste afirma o que o servidor mandou.
 */
export const shortCodeOf = (id) =>
  id
    .replace(/[^A-Za-z0-9]/g, "")
    .slice(-6)
    .toUpperCase();

export const OPERATOR_ID = "5b7d2c1e-9a4f-4e3b-8c6d-1f2e3a4b5c6d";
export const OPERATOR_NAME = "Marina Caixa";

export function operator(over = {}) {
  return { kind: "USER", id: OPERATOR_ID, name: OPERATOR_NAME, ...over };
}

export function custody(over = {}) {
  return {
    expectedCashCents: 10000,
    cashSalesCents: 8000,
    changeFundCents: 2000,
    changeFundReturnedCents: 2000,
    count: {
      kind: "CONFIRMED_EXPECTED",
      countedCashCents: 10000,
      differenceCents: 0,
      reason: null,
      hasReason: false,
      fromSeq: 1,
      fromReceiptId: null,
    },
    ...over,
  };
}

export function revision(receiptId, seq, over = {}) {
  return {
    receiptId,
    receiptCode: shortCodeOf(receiptId),
    seq,
    kind: "COLLECT",
    at: over.at ?? new Date().toISOString(),
    actor: operator(),
    supersedes: null,
    settlement: "PENDING",
    pendingReason: "CASH_REGISTER_CLOSED",
    custody: custody(),
    stopsChanged: [],
    partial: false,
    legacy: false,
    ...over,
  };
}

/**
 * `GET /delivery/runs/:runId/receipt` (e a rota do caixa, identica). `over`
 * troca blocos inteiros do topo (`state`, `times`, `current`, `revisions`...).
 */
export function staffReceipt({
  runId,
  receiptId,
  courier = { id: "courier-a", name: "Ana" },
  settled = false,
  at = new Date().toISOString(),
  ...over
}) {
  const revisions = over.revisions ?? [
    revision(receiptId, 1, {
      at,
      settlement: settled ? "SETTLED" : "PENDING",
      pendingReason: settled ? null : "CASH_REGISTER_CLOSED",
    }),
  ];
  const head = revisions.at(-1);
  const base = {
    schema: 2,
    scope: "STAFF",
    legacy: false,
    run: {
      id: runId,
      code: shortCodeOf(runId),
      courier,
      dispatchedAt: at,
      dispatchedBy: operator(),
      phase: settled ? "CLOSED" : "AT_STORE",
      stopCount: 2,
      version: 4,
    },
    times: {
      courierReportedReturnAt: at,
      returnedAt: at,
      returnSource: "COLLECT",
      returnedBy: operator(),
      collectedAt: at,
      collectedBy: operator(),
      settledAt: settled ? at : null,
      closedAt: settled ? at : null,
    },
    state: {
      financial: settled ? "SETTLED" : "PENDING_REGISTER_CLOSED",
      settlement: settled ? "SETTLED" : "PENDING",
      pendingReason: settled ? null : "CASH_REGISTER_CLOSED",
    },
    current: {
      source: "REVISION",
      receiptId: head.receiptId,
      receiptCode: head.receiptCode,
      seq: head.seq,
      partial: false,
      custody: head.custody,
      electronic: [
        {
          deliveryId: "s2",
          stopCode: "1002",
          method: "PIX_EXTERNAL",
          cents: 3500,
          source: "COURIER_DECLARED",
          settled,
          paymentIds: settled ? ["pay_00000000PIX2"] : [],
        },
      ],
      prepaid: [],
      notReceived: [],
      unknown: [],
      stops: [
        {
          deliveryId: "s1",
          code: "1001",
          kind: "CASH",
          remainingCents: 8000,
          parts: [],
          declared: true,
          declaredTenderedCents: 10000,
          settled,
          paymentStatus: settled ? "PAID_AT_DOOR" : "PENDING",
          receivedCents: settled ? 8000 : null,
          changeCents: 0,
          paymentIds: settled ? ["pay_00000000CSH1"] : [],
          cashRegisterId: settled ? "reg_0000000REG01" : null,
        },
        {
          deliveryId: "s2",
          code: "1002",
          kind: "ELECTRONIC",
          remainingCents: 3500,
          parts: [],
          declared: true,
          declaredTenderedCents: null,
          settled,
          paymentStatus: settled ? "PAID_AT_DOOR" : "PENDING",
          receivedCents: null,
          changeCents: 0,
          paymentIds: settled ? ["pay_00000000PIX2"] : [],
          cashRegisterId: settled ? "reg_0000000REG01" : null,
        },
      ],
      ledgerRefs: {
        paymentIds: settled ? ["pay_00000000CSH1", "pay_00000000PIX2"] : [],
        cashRegisterIds: settled ? ["reg_0000000REG01"] : [],
        commandId: head.receiptId,
      },
    },
    revisions,
    remuneration: {
      state: "CALCULATED",
      cents: 1200,
      calculatedCents: 1200,
      model: "FIXED",
      perStop: [
        { deliveryId: "s1", stopCode: "1001", cents: 600, reasonCode: null },
        { deliveryId: "s2", stopCode: "1002", cents: 600, reasonCode: null },
      ],
      reasons: [],
      paid: "NOT_TRACKED",
    },
    // Campos v1 (por uma versao): a tela nova nao os le.
    receiptId: head.receiptId,
    runId,
    collectedAt: at,
    collectedBy: OPERATOR_ID,
    closedAt: settled ? at : null,
    settlementPendingReason: settled ? null : "CASH_REGISTER_CLOSED",
    summary: null,
  };
  const rest = { ...over };
  delete rest.revisions;
  return { ...base, ...rest };
}

export function historyItem({
  runId,
  receiptId,
  courier = { id: "courier-a", name: "Ana" },
  at = new Date().toISOString(),
  ...over
}) {
  return {
    runId,
    code: shortCodeOf(runId),
    courier,
    dispatchedAt: at,
    returnedAt: at,
    collectedAt: at,
    closedAt: null,
    stopCount: 2,
    financialState: "PENDING_REGISTER_CLOSED",
    pendingReason: "CASH_REGISTER_CLOSED",
    expectedCashCents: 10000,
    countedCashCents: 9000,
    differenceCents: -1000,
    revisionCount: 1,
    latestReceiptId: receiptId,
    legacy: false,
    ...over,
  };
}

export function historyPage(items, over = {}) {
  return {
    items,
    nextCursor: null,
    hasMore: false,
    asOf: new Date().toISOString(),
    pendingCount: items.filter((item) =>
      item.financialState.startsWith("PENDING"),
    ).length,
    ...over,
  };
}

/**
 * O duble de `apiFetch` (`lib/api.ts`) nos testes montados: as leituras do
 * recibo e do historico viram chamadas NOMEADAS no mesmo registro das outras
 * (`deliveryRunReceipt`, `deliveryRunHistory`, `financeRunReceipt`,
 * `financeRunHistory`), com `[token, runId|query, options]`. A correcao da
 * contagem (6.5) vira `deliveryRunCorrection`, com `options` inteiro (metodo,
 * corpo, `If-Match` e a chave do gesto).
 */
export const API_FETCH_STUB = `export const apiFetch = (path, options = {}) => {
  const correction = /^\\/delivery\\/runs\\/([^/]+)\\/receipt\\/corrections$/.exec(path);
  if (correction) return globalThis.__deliveryApi("deliveryRunCorrection", [options.token, decodeURIComponent(correction[1]), options]);
  const receipt = /^\\/delivery\\/(finance\\/)?runs\\/([^/]+)\\/receipt$/.exec(path);
  if (receipt) return globalThis.__deliveryApi(receipt[1] ? "financeRunReceipt" : "deliveryRunReceipt", [options.token, decodeURIComponent(receipt[2]), options]);
  const history = /^\\/delivery\\/(finance\\/)?runs$/.exec(path);
  if (history) return globalThis.__deliveryApi(history[1] ? "financeRunHistory" : "deliveryRunHistory", [options.token, options.query ?? {}, options]);
  return Promise.reject(new Error("apiFetch inesperado no teste: " + path));
};`;
