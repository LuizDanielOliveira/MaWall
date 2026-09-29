import { apiFetch } from "../../../lib/api";

/**
 * O RECIBO CANONICO DA CORRIDA NO PAINEL (Entregas V3 6.3/6.4) — as leituras.
 *
 * Estas funcoes NAO moram no objeto `api` de `lib/api.ts` de proposito: aquele
 * modulo esta no fecho estatico de TODA rota do painel, e a rota de entregas
 * encosta no teto de 400 KiB de script (check-web-bundle-budget.mjs). Aqui
 * elas viajam so com o chunk que as usa (o inspetor, o historico, o caixa),
 * pelo mesmo `apiFetch` do resto do app — sessao, CSRF, renovacao do token e
 * tempo limite sao os de sempre.
 *
 * DUAS ROTAS, UM RECIBO. A doca le por `delivery.view`
 * (`/delivery/runs/...`); o caixa, por `cash_register.view`
 * (`/delivery/finance/runs/...`). O servidor monta o MESMO objeto nas duas
 * (6.2, `DeliveryRunReceiptService`), e a tela desenha o mesmo componente.
 */
export type RunReceiptSource = "delivery" | "finance";

export type RunFinancialState =
  | "NOT_COLLECTED"
  | "PENDING_REGISTER_CLOSED"
  | "PENDING_NOT_RECEIVED"
  | "PENDING_OTHER"
  | "SETTLED"
  | "SETTLED_NOTHING_TO_RECEIVE"
  | "CLOSED_BY_STOP_SETTLEMENT";

export type ReceiptCountKind =
  | "CONFIRMED_EXPECTED"
  | "COUNTED"
  | "NOT_APPLICABLE"
  | "CARRIED"
  | "CORRECTED"
  | "NONE";

export type ReceiptRevisionKind =
  | "COLLECT"
  | "SETTLEMENT"
  | "STOP_SETTLEMENT"
  | "STOP_CLOSURE"
  | "COUNT_CORRECTION";

export type ReceiptActor = {
  kind: "USER" | "COURIER" | "SYSTEM";
  id: string;
  /** Nulo quando o servidor nao sabe o nome: a tela NUNCA pinta o id no lugar. */
  name: string | null;
};

export type ReceiptCountView = {
  kind: ReceiptCountKind;
  countedCashCents: number | null;
  differenceCents: number | null;
  reason: string | null;
  hasReason: boolean;
  fromSeq: number | null;
  fromReceiptId: string | null;
};

export type ReceiptCustody = {
  expectedCashCents: number | null;
  cashSalesCents: number | null;
  changeFundCents: number | null;
  changeFundReturnedCents: number | null;
  count: ReceiptCountView | null;
};

export type ReceiptPart = {
  method: string;
  amountCents: number;
  tenderedCents: number;
  changeCents: number;
};

export type ReceiptStopKind =
  | "SETTLED"
  | "CANCELLED"
  | "PREPAID"
  | "CASH"
  | "ELECTRONIC"
  | "UNKNOWN"
  | "NOT_RECEIVED";

export type ReceiptElectronicSource =
  | "COURIER_DECLARED"
  | "OPERATOR_RESOLVED"
  | "ORDER_INTENT"
  | "ORDER_METHOD";

export type ReceiptPrepaidProof =
  | "BILL_ZERO_BALANCE"
  | "PARTNER_APP"
  | "PAYMENT_STATUS";

export type ReceiptStopView = {
  deliveryId: string;
  code: string;
  kind: ReceiptStopKind;
  remainingCents: number;
  parts: ReceiptPart[];
  declared: boolean;
  declaredTenderedCents: number | null;
  settled: boolean;
  paymentStatus: string;
  receivedCents: number | null;
  changeCents: number;
  paymentIds: string[];
  cashRegisterId: string | null;
  /**
   * A revisao da declaracao da porta que valia no fato (identidade interna,
   * so equipe). Opcional: o servidor anterior ao 6.5 nao a manda.
   */
  declaration?: { id: string; revision: number } | null;
};

export type ReceiptRevisionView = {
  receiptId: string;
  receiptCode: string;
  seq: number | null;
  kind: ReceiptRevisionKind;
  at: string | null;
  actor: ReceiptActor | null;
  supersedes: string | null;
  settlement: "SETTLED" | "PENDING";
  pendingReason: string | null;
  custody: ReceiptCustody;
  stopsChanged: Array<{ deliveryId: string; stopCode: string }>;
  partial: boolean;
  legacy: boolean;
};

export type RemunerationState =
  | "ESTIMATED"
  | "CALCULATED"
  | "PARTIAL"
  | "UNAVAILABLE"
  | "NOT_APPLICABLE";

export type RunRemuneration = {
  state: RemunerationState;
  cents: number | null;
  calculatedCents: number | null;
  model: string;
  perStop: Array<{
    deliveryId: string;
    stopCode: string;
    cents: number | null;
    reasonCode: string | null;
  }>;
  reasons: Array<{ code: string; zone: number | null }>;
  paid: "NOT_TRACKED";
};

/**
 * `GET /delivery/runs/:runId/receipt` e `GET /delivery/finance/runs/:runId/
 * receipt` (schema 2, escopo STAFF). Os campos v1 (`receiptId`, `summary`...)
 * ainda chegam por uma versao; a tela nova nao os le.
 */
export type RunReceiptProjection = {
  schema: 2;
  scope: "STAFF";
  legacy: boolean;
  run: {
    id: string;
    code: string;
    courier: { id: string; name: string };
    dispatchedAt: string;
    dispatchedBy: ReceiptActor | null;
    phase: string;
    stopCount: number;
    version: number;
  };
  times: {
    courierReportedReturnAt: string | null;
    returnedAt: string | null;
    returnSource: string | null;
    returnedBy: ReceiptActor | null;
    collectedAt: string | null;
    collectedBy: ReceiptActor | null;
    settledAt: string | null;
    closedAt: string | null;
  };
  state: {
    financial: RunFinancialState;
    settlement: "SETTLED" | "PENDING" | null;
    pendingReason: string | null;
  };
  current: {
    source: "REVISION" | "LIVE";
    receiptId: string | null;
    receiptCode: string | null;
    seq: number | null;
    partial: boolean;
    custody: ReceiptCustody;
    electronic: Array<{
      deliveryId: string;
      stopCode: string;
      method: string;
      cents: number;
      source: ReceiptElectronicSource;
      settled: boolean;
      paymentIds: string[];
    }>;
    prepaid: Array<{
      deliveryId: string;
      stopCode: string;
      cents: number | null;
      proof: ReceiptPrepaidProof;
    }>;
    notReceived: Array<{
      deliveryId: string;
      stopCode: string;
      remainingCents: number;
    }>;
    unknown: Array<{
      deliveryId: string;
      stopCode: string;
      remainingCents: number;
      reason: string;
      declaredTenderedCents: number | null;
    }>;
    stops: ReceiptStopView[];
    ledgerRefs: {
      paymentIds: string[];
      cashRegisterIds: string[];
      commandId: string | null;
    };
  };
  revisions: ReceiptRevisionView[];
  remuneration: RunRemuneration;
};

/** Uma linha do historico: sem paradas e sem dado pessoal de cliente. */
export type RunHistoryItem = {
  runId: string;
  code: string;
  courier: { id: string; name: string };
  dispatchedAt: string;
  returnedAt: string | null;
  collectedAt: string | null;
  closedAt: string | null;
  stopCount: number;
  financialState: RunFinancialState;
  pendingReason: string | null;
  expectedCashCents: number | null;
  countedCashCents: number | null;
  differenceCents: number | null;
  revisionCount: number;
  latestReceiptId: string | null;
  legacy: boolean;
};

export type RunHistoryPage = {
  items: RunHistoryItem[];
  nextCursor: string | null;
  hasMore: boolean;
  asOf: string;
  /** Recolhidas e nao fechadas, de qualquer dia, com os mesmos filtros. */
  pendingCount: number;
};

export type RunHistoryState = "ALL" | "PENDING" | "CLOSED";

export type RunHistoryQuery = {
  state?: RunHistoryState;
  courierId?: string;
  from?: string;
  to?: string;
  q?: string;
  cursor?: string;
  limit?: number;
  /** So na rota do caixa. */
  cashRegisterId?: string;
};

/** O que a API aceita na busca (`^[#A-Za-z0-9 -]+$`, ate 40): o resto sai. */
export function sanitizeRunSearch(raw: string): string {
  return raw
    .replace(/[^#A-Za-z0-9 -]/g, "")
    .trim()
    .slice(0, 40);
}

const base = (source: RunReceiptSource) =>
  source === "finance" ? "/delivery/finance/runs" : "/delivery/runs";

export function fetchRunReceipt(
  token: string,
  source: RunReceiptSource,
  runId: string,
  signal?: AbortSignal,
): Promise<RunReceiptProjection> {
  return apiFetch<RunReceiptProjection>(
    `${base(source)}/${encodeURIComponent(runId)}/receipt`,
    { token, signal },
  );
}

export function fetchRunHistory(
  token: string,
  source: RunReceiptSource,
  query: RunHistoryQuery,
  signal?: AbortSignal,
): Promise<RunHistoryPage> {
  return apiFetch<RunHistoryPage>(base(source), {
    token,
    signal,
    query: { ...query },
  });
}

/**
 * A CORRECAO DA CONTAGEM (Entregas V3 6.5, FIN03) —
 * `POST /delivery/runs/:runId/receipt/corrections`, a mesma rota para a doca e
 * para o caixa (a permissao e `delivery.deliver` + `cash_register.adjust`, nao
 * a tela). O corpo so diz o valor, o motivo e a revisao que o operador viu: a
 * DIFERENCA e medida no servidor, contra o esperado da revisao cabeca. A
 * versao da corrida vai no `If-Match` e a chave e a do GESTO (quem chama a
 * guarda para o "Conferir envio" depois de uma resposta incerta).
 */
export type RunCountCorrectionBody = {
  countedCashCents: number;
  reason: string;
  baseReceiptId: string;
};

export type RunCountCorrectionResult = {
  ok: true;
  runId: string;
  receiptId: string;
  seq: number;
  supersedesId: string | null;
  expectedCashCents: number;
  countedCashCents: number;
  differenceCents: number;
};

export function correctRunCount(
  token: string,
  runId: string,
  body: RunCountCorrectionBody,
  options: { version: number; idempotencyKey: string },
): Promise<RunCountCorrectionResult> {
  return apiFetch<RunCountCorrectionResult>(
    `/delivery/runs/${encodeURIComponent(runId)}/receipt/corrections`,
    {
      token,
      method: "POST",
      body,
      idempotencyKey: options.idempotencyKey,
      headers: { "If-Match": `"${options.version}"` },
    },
  );
}

/**
 * AS CHAVES DE CACHE. A do CAIXA mora sob `"cash-registers"`: o roteador do
 * tempo real ja invalida esse prefixo em todo `cash_register.*`
 * (`realtime-query-router.ts`), inclusive `cash_register.delivery_run.updated`
 * — nenhum byte novo no roteador, que viaja em toda rota. A da DOCA fica fora
 * da familia `["delivery", ...]`: aquela e refeita a cada evento de entrega, e
 * o recibo se atualiza sozinho so pelo evento da PROPRIA corrida
 * (`RunReceiptView`).
 */
export function runReceiptQueryKey(source: RunReceiptSource, runId: string) {
  return source === "finance"
    ? (["cash-registers", "delivery-run-receipt", runId] as const)
    : (["delivery-run-receipt", runId] as const);
}

/** Frescor finito: o recibo pode ganhar revisao (acerto, fechamento, correcao). */
export const RUN_RECEIPT_STALE_MS = 30_000;
