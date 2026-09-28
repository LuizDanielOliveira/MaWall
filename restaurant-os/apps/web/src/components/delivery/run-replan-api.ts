import { apiFetch } from "../../lib/api";

/**
 * O REPLANEJAMENTO DA CORRIDA NO PAINEL (Entregas V3 5.6) — a previa e a
 * aplicacao.
 *
 * Estas chamadas NAO moram no objeto `api` de `lib/api.ts` pelo mesmo motivo
 * do recibo (`run-receipt/run-receipt-api.ts`): aquele modulo viaja no fecho
 * estatico de toda rota do painel, e `/app/delivery` encosta no teto de
 * script. Aqui elas chegam so com o painel que as usa, pelo mesmo `apiFetch`.
 *
 * AS DUAS TRAVAS SAO DE QUEM CHAMA:
 *  - a PREVIA leva a revisao em vigor (`baseRevision`); outro plano publicado
 *    no meio devolve 409 com a revisao atual;
 *  - a APLICACAO leva `If-Match: "<baseRevision>"` e uma chave DO GESTO: o
 *    duplo clique e a retentativa depois de um timeout carregam a mesma, e o
 *    servidor aplica UMA revisao (`apiFetch` sortearia uma por chamada).
 */

export type ReplanReason =
  | "STOP_CANCELLED"
  | "ADDRESS_CORRECTED"
  | "FAILED_ATTEMPT"
  | "GOODS_RETURN"
  | "ORDER_DIFFERS"
  | "OPERATOR";

export type ReplanAnchor =
  | { kind: "STORE" }
  | { kind: "STOP"; deliveryId: string }
  | { kind: "POINT" };

export type ReplanLeg = {
  from: ReplanAnchor;
  to: { kind: "STOP"; deliveryId: string } | { kind: "STORE" };
  geometrySource: "mapbox" | "osrm" | "straight" | "unavailable";
  durationSec: number | null;
  distanceMeters: number | null;
  estimateBasis: "ROUTER" | "STRAIGHT_LINE_ESTIMATE" | "NONE";
};

export type ReplanPreview = {
  previewId: string;
  runId: string;
  baseRevision: number;
  validUntil: string;
  reason: ReplanReason;
  startPoint: { kind: "STORE" | "STOP" | "POINT"; deliveryId?: string; at: string };
  planStartState: "ON_PLAN" | "UNCERTAIN";
  keep: Array<{ deliveryId: string; code: string; sequence: number }>;
  remove: Array<{
    deliveryId: string;
    code: string | null;
    reason: "CANCELLED" | "UNASSIGNED";
    disposition: "RETURN_GOODS" | "NONE";
  }>;
  legs: ReplanLeg[];
  estimates: Array<{
    deliveryId: string;
    etaAt: string | null;
    promisedAt: string | null;
    lateSec: number | null;
  }>;
  returnEtaAt: string | null;
  money: { priceChanged: false; remunerationChanged: false };
  routerAvailable: boolean;
  limitations: string[];
  basisHash: string;
};

export type ReplanApplied = {
  ok: true;
  runId: string;
  previewId: string;
  revision: number;
  appliedAt: string;
  planStartState: "ON_PLAN" | "UNCERTAIN";
  keep: string[];
  remove: string[];
};

export function requestReplanPreview(
  token: string,
  runId: string,
  body: { baseRevision: number; reason: ReplanReason },
  options: { idempotencyKey: string; signal?: AbortSignal },
) {
  return apiFetch<ReplanPreview>(
    `/delivery/runs/${encodeURIComponent(runId)}/replan/preview`,
    {
      token,
      method: "POST",
      body,
      idempotencyKey: options.idempotencyKey,
      signal: options.signal,
    },
  );
}

export function applyReplan(
  token: string,
  preview: Pick<ReplanPreview, "runId" | "previewId" | "basisHash" | "baseRevision">,
  options: { idempotencyKey: string; signal?: AbortSignal },
) {
  return apiFetch<ReplanApplied>(
    `/delivery/runs/${encodeURIComponent(preview.runId)}/replan/apply`,
    {
      token,
      method: "POST",
      body: { previewId: preview.previewId, basisHash: preview.basisHash },
      idempotencyKey: options.idempotencyKey,
      headers: { "If-Match": `"${preview.baseRevision}"` },
      signal: options.signal,
    },
  );
}
