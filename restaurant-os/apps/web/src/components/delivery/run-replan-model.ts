import { ApiError } from "../../lib/api-error";
import type { DeliveryRunProgressDto } from "../../lib/api";
import type { ReplanReason } from "./run-replan-api";

/**
 * O QUE O PAINEL DO REPLANEJAMENTO DECIDE SEM REDE (Entregas V3 5.6), puro e
 * testado sozinho (`lib/replanejar-a-corrida.test.mjs`).
 */

/**
 * O MOTIVO DA REVISAO, pelo que a referencia do servidor acusou. Parada
 * cancelada vence (e a que o motoboy precisa saber para nao ir ate la);
 * depois endereco corrigido e ordem da rua. Sem nada disso, a MERCADORIA
 * VOLTANDO (tentativa encerrada, Entregas V3 4.8), que por decisao do 4.8 nao
 * acusa "Rota a revisar" mas e motivo quando a loja revisa mesmo assim; e,
 * por ultimo, o operador.
 */
export function replanReasonOf(
  progress: Pick<DeliveryRunProgressDto, "divergence" | "removed"> | null | undefined,
  run: { goodsReturning?: boolean } = {},
): ReplanReason {
  const divergence = new Set(progress?.divergence ?? []);
  if (
    divergence.has("STOP_REMOVED") &&
    (progress?.removed ?? []).some((item) => item.reason === "CANCELLED")
  )
    return "STOP_CANCELLED";
  if (divergence.has("ADDRESS_CHANGED")) return "ADDRESS_CORRECTED";
  if (divergence.has("ORDER_DIFFERS")) return "ORDER_DIFFERS";
  if (run.goodsReturning) return "GOODS_RETURN";
  return "OPERATOR";
}

/**
 * A CORRIDA PODE SER REVISADA DAQUI: persistida (nao legada), com plano, na
 * rua (indo ou voltando) e com o que fazer (`next`: uma parada ou a volta).
 * O servidor confere tudo de novo; isto so decide se o botao nasce.
 */
export function replanOffered(run: {
  legacy: boolean;
  plan?: unknown;
  progress?: Pick<DeliveryRunProgressDto, "next"> | null;
  phase: string;
}): boolean {
  return (
    !run.legacy &&
    Boolean(run.plan) &&
    (run.phase === "ON_ROUTE" || run.phase === "RETURNING") &&
    Boolean(run.progress?.next)
  );
}

/**
 * AS RECUSAS QUE O PAINEL SABE CONTAR.
 *
 *  - `stale`: a corrida mudou desde a previa. As frases do servidor viajam
 *    para a tela, e o painel pede OUTRA previa sozinho, mas nunca aplica
 *    sozinho: publicar e sempre um toque.
 *  - `conflict`: outro plano foi publicado (ou esta previa ja foi). A revisao
 *    atual, quando veio, e a base da proxima previa.
 *  - `expired`: a previa passou dos 5 min: outra previa.
 *  - `notActive` / `legacy`: nada a fazer daqui.
 *  - `uncertain`: rede ou timeout na APLICACAO — o servidor pode ter gravado.
 *    Repetir com a MESMA chave devolve o resultado gravado, sem aplicar duas
 *    vezes.
 *  - `refused`: qualquer outra recusa, com a frase de operador de sempre.
 */
export type ReplanFailure =
  | { kind: "stale"; changes: string[]; revision: number | null }
  | { kind: "conflict"; revision: number | null }
  | { kind: "expired" }
  | { kind: "notActive" }
  | { kind: "legacy" }
  | { kind: "uncertain" }
  | { kind: "refused" };

const UNCERTAIN_CODES = new Set([
  "IDEMPOTENCY_COMMAND_PENDING",
  "IDEMPOTENCY_OUTCOME_UNKNOWN",
]);

export function replanFailureOf(error: unknown): ReplanFailure {
  if (!(error instanceof ApiError)) return { kind: "refused" };
  if (error.kind === "network" || error.kind === "timeout")
    return { kind: "uncertain" };
  const payload =
    error.payload !== null &&
    typeof error.payload === "object" &&
    !Array.isArray(error.payload)
      ? (error.payload as Record<string, unknown>)
      : null;
  const code = typeof payload?.code === "string" ? payload.code : null;
  if (code === null && error.kind === "unavailable") return { kind: "uncertain" };
  if (code !== null && UNCERTAIN_CODES.has(code)) return { kind: "uncertain" };
  const current = payload?.current;
  const revision =
    current !== null &&
    typeof current === "object" &&
    typeof (current as { planRevision?: unknown }).planRevision === "number"
      ? (current as { planRevision: number }).planRevision
      : null;
  switch (code) {
    case "DELIVERY_RUN_REPLAN_STALE": {
      const changes = Array.isArray(payload?.changes)
        ? payload.changes
            .map((change: unknown) =>
              change !== null &&
              typeof change === "object" &&
              typeof (change as { label?: unknown }).label === "string"
                ? (change as { label: string }).label
                : null,
            )
            .filter((label): label is string => label !== null)
        : [];
      return { kind: "stale", changes: [...new Set(changes)], revision };
    }
    // A mesma chave com outro corpo: o kernel nao sabe qual gesto e este.
    case "IDEMPOTENCY_FINGERPRINT_MISMATCH":
    case "DELIVERY_RUN_PLAN_REVISION_CONFLICT":
      return { kind: "conflict", revision };
    case "DELIVERY_RUN_REPLAN_EXPIRED":
      return { kind: "expired" };
    case "DELIVERY_RUN_NOT_ACTIVE":
      return { kind: "notActive" };
    case "DELIVERY_RUN_LEGACY":
      return { kind: "legacy" };
    default:
      return { kind: "refused" };
  }
}

/**
 * A CHAVE DA APLICACAO E DA PREVIA, nunca do clique: o duplo clique, a
 * retentativa depois de um timeout e a confirmacao depois de "nao sei se
 * publicou" repetem a mesma, e o servidor aplica uma revisao so.
 */
export function replanApplyKey(previewId: string): string {
  return `replan.apply.${previewId}`;
}
