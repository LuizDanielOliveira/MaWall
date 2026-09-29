import { ApiError } from "../../lib/api-error";
import { serverErrorCode } from "../../lib/operator-error";

/**
 * "DESPACHAR ESTA CORRIDA", A PARTE PURA (Entregas V3 8.7, V3-AI07/AI08).
 *
 * Sem React: o corpo do pedido (exatamente o que a decisao aprovou), o fundo
 * de troco digitado, a fonte de cada perna medida e a recusa do servidor dita
 * por parada. Mora no chunk do painel de confirmacao, que so e buscado no
 * clique; o cartao nao carrega nada disto.
 *
 * O QUE NAO EXISTE AQUI, de proposito: nenhuma queda para atribuir parada a
 * parada. Uma recusa e dita e a sugestao e relida — o servidor aplica a
 * corrida inteira ou nada (PD3), e o navegador nunca monta meia corrida.
 */

/** O que o painel precisa da sugestao (o recorte de `DepartureCard`). */
export type ApprovedDispatch = {
  decisionId: string | null;
  planId: string | null;
  courierId: string | null;
  approvedStopIds: readonly string[];
};

export type PlanDispatchBody = {
  planId: string;
  courierId: string;
  stopIds: string[];
  changeFundCents?: number;
};

/** A resposta de `POST /delivery/sinapse/decisions/:id/dispatch`. */
export type PlanDispatchResult = {
  runId: string;
  decisionId: string;
  courierId: string;
  planDigest: string;
  appliedAt: string;
  stops: Array<{ id: string; sequence: number; legSource: string }>;
};

/** O corpo: o plano, o entregador e as paradas NA ORDEM aprovada. */
export function planDispatchBody(
  approved: ApprovedDispatch,
  changeFundCents: number | null,
): PlanDispatchBody | null {
  if (
    !approved.decisionId ||
    !approved.planId ||
    !approved.courierId ||
    approved.approvedStopIds.length === 0
  ) {
    return null;
  }
  return {
    planId: approved.planId,
    courierId: approved.courierId,
    stopIds: [...approved.approvedStopIds],
    // Ausente e "a loja nao registrou fundo" — nunca zero inventado.
    ...(changeFundCents === null ? {} : { changeFundCents }),
  };
}

/**
 * Teto do fundo de troco: o mesmo de qualquer valor digitado em dinheiro no
 * servidor (`MAX_MONEY_INPUT_CENTS`).
 */
export const MAX_CHANGE_FUND_CENTS = 100_000_000;

/**
 * O fundo de troco digitado ("50", "50,00", "R$ 12,50"). Vazio e `null` (sem
 * fundo registrado). Qualquer outra coisa que nao seja um valor em reais com
 * ate dois decimais e invalido — a tela diz, e nao manda.
 */
export function parseChangeFund(
  raw: string,
): { ok: true; cents: number | null } | { ok: false } {
  const text = raw.replace(/R\$/i, "").replace(/\s+/g, "").trim();
  if (text === "") return { ok: true, cents: null };
  const match = /^(\d{1,6})(?:[.,](\d{1,2}))?$/.exec(text);
  if (!match) return { ok: false };
  const cents =
    Number(match[1]) * 100 + Number((match[2] ?? "0").padEnd(2, "0"));
  if (!Number.isSafeInteger(cents) || cents > MAX_CHANGE_FUND_CENTS) {
    return { ok: false };
  }
  return { ok: true, cents };
}

/**
 * A fonte da perna medida na aplicacao: rua (roteirizador) ou linha reta
 * (estimativa, quando o roteirizador nao respondeu) — dito depois da resposta.
 */
export function legSourceKey(source: string): string {
  return source === "straight"
    ? "delivery.sinapseDispatch.leg.straight"
    : "delivery.sinapseDispatch.leg.street";
}

/** Uma linha da recusa: a chave do catalogo e os parametros ja traduzidos. */
export type RefusalLine = {
  key: string;
  params: Record<string, string | number>;
};

export type DispatchRefusal =
  | { kind: "conflicts"; lines: RefusalLine[] }
  | { kind: "named"; key: string }
  | { kind: "generic" };

/** Os conflitos que o painel sabe dizer (`SINAPSE_APPLY_CONFLICT`). */
const CONFLICT_CODES = new Set([
  "STOP_TAKEN",
  "STOP_VERSION_CHANGED",
  "STOP_CANCELLED",
  "ORDER_NOT_READY",
  "SCHEDULED_NOT_DUE",
  "PARTNER_LOGISTICS",
  "PARTNER_DRIVER_LIVE",
  "CAPACITY",
  "MAX_STOPS",
  "COURIER_NOT_PRESENT",
  "COURIER_INACTIVE",
  "COMPOSITION_CHANGED",
]);

/** As recusas com nome e sem lista: cada uma tem a frase dela. */
const NAMED_REFUSALS = new Set([
  "SINAPSE_PLAN_EXPIRED",
  "SINAPSE_MODE_NOT_ASSIST",
  "SINAPSE_PLAN_MISMATCH",
  "SINAPSE_NOT_APPLICABLE",
  "SINAPSE_ALREADY_APPLIED",
  "SINAPSE_DECISION_NOT_SHOWN",
]);

const numberParam = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

/**
 * A RECUSA DITA PARADA A PARADA. `stopCode` troca o id pelo codigo do pedido
 * do instantaneo (`null` = fora dele; a tela escreve o substituto). Um codigo
 * de conflito que esta tela nao conhece vira a linha generica — nunca some.
 */
export function dispatchRefusal(
  error: unknown,
  stopCode: (id: string) => string,
): DispatchRefusal {
  const code = serverErrorCode(error);
  if (code && NAMED_REFUSALS.has(code)) {
    return { kind: "named", key: `delivery.sinapseDispatch.refusal.${code}` };
  }
  if (code !== "SINAPSE_APPLY_CONFLICT" || !(error instanceof ApiError)) {
    return { kind: "generic" };
  }
  const payload =
    error.payload !== null && typeof error.payload === "object"
      ? (error.payload as { conflicts?: unknown })
      : {};
  const list = Array.isArray(payload.conflicts) ? payload.conflicts : [];
  const lines: RefusalLine[] = [];
  for (const entry of list) {
    if (!entry || typeof entry !== "object") continue;
    const conflict = entry as {
      code?: unknown;
      stopId?: unknown;
      current?: Record<string, unknown>;
    };
    const name =
      typeof conflict.code === "string" && CONFLICT_CODES.has(conflict.code)
        ? conflict.code
        : "OTHER";
    const current = conflict.current ?? {};
    const params: Record<string, string | number> = {};
    if (typeof conflict.stopId === "string") {
      params.code = stopCode(conflict.stopId);
    }
    if (name === "CAPACITY") {
      params.load = numberParam(current.load) ?? 0;
      params.limit = numberParam(current.limit) ?? 0;
    }
    if (name === "MAX_STOPS") {
      params.stops = numberParam(current.stops) ?? 0;
      params.maxStops = numberParam(current.maxStops) ?? 0;
    }
    if (name === "COMPOSITION_CHANGED") {
      const extra = Array.isArray(current.extraStopIds)
        ? current.extraStopIds.filter(
            (id): id is string => typeof id === "string",
          )
        : [];
      params.codes = extra.map(stopCode).join(", ");
      params.count = extra.length;
    }
    lines.push({ key: `delivery.sinapseDispatch.conflict.${name}`, params });
  }
  return lines.length > 0 ? { kind: "conflicts", lines } : { kind: "generic" };
}
