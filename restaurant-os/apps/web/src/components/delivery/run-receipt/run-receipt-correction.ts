import { ApiError } from "../../../lib/api-error";
import type { RunReceiptProjection } from "./run-receipt-api";

/**
 * A CORRECAO DA CONTAGEM NO PAINEL (Entregas V3 6.5, FIN03) — o que nao
 * precisa de DOM: quem ve o formulario, a chave de cada gesto e o que cada
 * recusa do servidor quer dizer para o formulario. Sem aritmetica de
 * dinheiro: o valor digitado vai como esta, e a diferenca e do servidor.
 */

/** As duas autoridades que o servidor exige (P5): as mesmas, aqui. */
export const COUNT_CORRECTION_PERMISSIONS = [
  "delivery.deliver",
  "cash_register.adjust",
] as const;

/**
 * O formulario aparece so para quem tem as DUAS permissoes e so num recibo
 * gravado cuja revisao atual tem uma contagem (contado nao nulo): sem
 * contagem — nada em especie, fechada pelas baixas, resumo ao vivo — nao ha
 * o que corrigir, e o servidor recusaria.
 */
export function canCorrectCount(
  permissions: readonly string[] | null | undefined,
  projection: Pick<RunReceiptProjection, "current">,
): boolean {
  if (!permissions) return false;
  if (!COUNT_CORRECTION_PERMISSIONS.every((key) => permissions.includes(key))) {
    return false;
  }
  const { current } = projection;
  return (
    current.source === "REVISION" &&
    current.receiptId !== null &&
    current.custody.count !== null &&
    current.custody.count.countedCashCents !== null
  );
}

/**
 * A CHAVE DE IDEMPOTENCIA DA CORRECAO, por corrida e por GESTO — o molde de
 * `createRunCollectAttempts` (o recolhimento). A chave fica ABERTA enquanto o
 * gesto nao fecha: a resposta incerta reenvia a MESMA ("Conferir envio"); o
 * sucesso e a recusa nomeada fecham, e o proximo toque e outro gesto.
 * `mint` existe para o teste provar QUANDO a chave nasce.
 */
export function createCorrectionAttempts(mint?: () => string) {
  const nonce = typeof mint === "function" ? mint : randomNonce;
  const open = new Map<string, string>();
  return {
    key(runId: string): string {
      const slot = slotOf(runId);
      const current = open.get(slot);
      if (current !== undefined) return current;
      const minted = `delivery.run.receipt.correct.${slot}.${nonce()}`;
      open.set(slot, minted);
      return minted;
    },
    settle(runId: string): void {
      open.delete(slotOf(runId));
    },
  };
}

/** O id no alfabeto do kernel (`^[A-Za-z0-9._:-]{8,200}$`), estavel por id. */
function slotOf(runId: string): string {
  const target = String(runId ?? "")
    .replace(/[^A-Za-z0-9._:-]/g, "-")
    .slice(0, 120);
  if (target === "") throw new TypeError("run_correction_attempt_without_run");
  return target;
}

function randomNonce(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/**
 * O QUE O SERVIDOR RESPONDEU, para o formulario:
 *
 * - `uncertain`: rede, tempo esgotado, gateway sem `code`, ou o kernel dizendo
 *   "comando em andamento/resultado desconhecido". A correcao PODE ter sido
 *   gravada: o recibo e relido e "Conferir envio" repete a MESMA chave.
 * - `stale`: a versao da corrida ou a revisao vista mudaram (outro acerto,
 *   fechamento ou correcao no meio). O recibo e relido e o proximo toque e
 *   outro gesto, sobre os numeros novos.
 * - `noChange`, `notCollected`, `forbidden`, `invalid`: recusas nomeadas.
 * - `refused`: qualquer outra, com a frase do servidor quando houver.
 */
export type CorrectionFailure =
  | { kind: "uncertain" }
  | { kind: "stale" }
  | { kind: "noChange" }
  | { kind: "notCollected" }
  | { kind: "forbidden" }
  | { kind: "invalid" }
  | { kind: "refused"; message: string | null };

const UNCERTAIN_CODES = new Set([
  "IDEMPOTENCY_COMMAND_PENDING",
  "IDEMPOTENCY_OUTCOME_UNKNOWN",
]);

export function correctionFailure(error: unknown): CorrectionFailure {
  if (!(error instanceof ApiError)) return { kind: "refused", message: null };
  if (error.kind === "network" || error.kind === "timeout") {
    return { kind: "uncertain" };
  }
  const payload =
    error.payload !== null &&
    typeof error.payload === "object" &&
    !Array.isArray(error.payload)
      ? (error.payload as Record<string, unknown>)
      : null;
  const code = typeof payload?.code === "string" ? payload.code : null;
  if (code === null && error.kind === "unavailable") return { kind: "uncertain" };
  if (code !== null && UNCERTAIN_CODES.has(code)) return { kind: "uncertain" };
  switch (code) {
    // O recibo mudou (versao ou revisao) — ou a mesma chave chegou com outro
    // corpo e o kernel nao sabe qual gesto e este: os tres pedem outro toque.
    case "DELIVERY_RUN_VERSION_CONFLICT":
    case "DELIVERY_RUN_RECEIPT_REVISION_CONFLICT":
    case "IDEMPOTENCY_FINGERPRINT_MISMATCH":
      return { kind: "stale" };
    case "DELIVERY_RUN_COUNT_NO_CHANGE":
      return { kind: "noChange" };
    case "DELIVERY_RUN_NOT_COLLECTED":
      return { kind: "notCollected" };
    case "DELIVERY_RUN_CORRECTION_REASON_REQUIRED":
      return { kind: "invalid" };
  }
  if (error.status === 403) return { kind: "forbidden" };
  if (error.status === 400) return { kind: "invalid" };
  const message = typeof payload?.message === "string" ? payload.message : null;
  return { kind: "refused", message };
}
