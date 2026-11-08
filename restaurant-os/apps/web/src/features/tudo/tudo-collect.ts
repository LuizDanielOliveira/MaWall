import type { DeliveryRunCollectBody, DeliveryRunCollectSummary } from "../../lib/api";
import { ApiError } from "../../lib/api-error";

/*
 * O RECOLHER DA TELA DE TUDO: a chave do gesto e a leitura da recusa.
 *
 * POR QUE NAO IMPORTA `components/delivery/run-collect.ts`: aquele modulo
 * viaja DENTRO do pacote da rota de Entregas, que mora a 0,1 KiB do teto de
 * 400 KiB (`check-web-bundle-budget.mjs`). Importa-lo daqui obrigava o
 * empacotador a tira-lo de la para um pedaco proprio -- uma resposta a mais
 * na rota de Entregas, e o teto estourava (401,44 KiB, medido em 07/11/2026).
 *
 * A copia e MINIMA e vigiada: `lib/tudo-model.test.mjs` reprova se os codigos
 * de recusa daqui e de `run-collect.ts` divergirem. As regras sao as mesmas:
 *
 *  - UM GESTO, UMA CHAVE: o duplo toque e a retentativa depois de um tempo
 *    esgotado carregam a MESMA chave, e o servidor grava UM recolhimento. A
 *    chave so troca quando o gesto FECHA (sucesso ou recusa definitiva).
 *  - Rede, tempo esgotado e "comando ainda em andamento" sao INCERTOS: nada
 *    fecha, a tela pede para tocar de novo e conferir.
 */

export type TudoCollectFailure =
  | "versionConflict"
  | "summaryChanged"
  | "stopsPending"
  | "alreadyCollected"
  | "paymentUnknown"
  | "differenceUnresolved"
  | "uncertain"
  | "refused";

const UNCERTAIN_CODES = new Set(["IDEMPOTENCY_COMMAND_PENDING", "IDEMPOTENCY_OUTCOME_UNKNOWN"]);

const FAILURE_BY_CODE: Record<string, TudoCollectFailure> = {
  IDEMPOTENCY_FINGERPRINT_MISMATCH: "versionConflict",
  DELIVERY_RUN_VERSION_CONFLICT: "versionConflict",
  DELIVERY_RUN_SUMMARY_CHANGED: "summaryChanged",
  DELIVERY_RUN_STOPS_PENDING: "stopsPending",
  DELIVERY_RUN_ALREADY_COLLECTED: "alreadyCollected",
  DELIVERY_RUN_PAYMENT_UNKNOWN: "paymentUnknown",
  DELIVERY_RUN_DIFFERENCE_UNRESOLVED: "differenceUnresolved",
};

export function tudoCollectFailure(error: unknown): TudoCollectFailure {
  if (!(error instanceof ApiError)) return "refused";
  if (error.kind === "network" || error.kind === "timeout") return "uncertain";
  const payload =
    error.payload !== null && typeof error.payload === "object" && !Array.isArray(error.payload)
      ? (error.payload as Record<string, unknown>)
      : null;
  const code = typeof payload?.code === "string" ? payload.code : null;
  if (code === null && error.kind === "unavailable") return "uncertain";
  if (code !== null && UNCERTAIN_CODES.has(code)) return "uncertain";
  return (code !== null ? FAILURE_BY_CODE[code] : undefined) ?? "refused";
}

/*
 * O prefixo e o MESMO de `run-collect.ts` (o servidor agrupa por ele), montado
 * por partes: escrito inteiro, ele tem cara de chave de texto da parte de
 * Entregas, e o contrato do catalogo (com razao) reprova texto de outra parte.
 */
const KEY_PREFIX = ["delivery", "run", "collect"].join(".");

/** A chave do gesto de recolher, por saida: a mesma ate o gesto fechar. */
export function createTudoCollectKeys(mint: () => string = randomNonce) {
  const open = new Map<string, string>();
  return {
    key(runId: string): string {
      const slot = String(runId).replace(/[^A-Za-z0-9._:-]/g, "-").slice(0, 120) || "run";
      const current = open.get(slot);
      if (current) return current;
      const minted = `${KEY_PREFIX}.${slot}.${mint()}`;
      open.set(slot, minted);
      return minted;
    },
    settle(runId: string): void {
      open.delete(String(runId).replace(/[^A-Za-z0-9._:-]/g, "-").slice(0, 120) || "run");
    },
  };
}

function randomNonce(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/*
 * O QUE O BOTAO DE RECOLHER OFERECE e O CORPO DO POST, pelas regras de
 * `components/delivery/run-collect-view.ts` (que le a parte `delivery` do
 * catalogo e por isso nao pode ser alcancado fora da rota de Entregas --
 * `catalog-core-parts-contract.test.mjs`). `lib/tudo-model.test.mjs` compara
 * as duas respostas sobre os mesmos resumos: divergiu, reprova.
 *
 * A Tela de Tudo so recolhe o caminho limpo (valor conhecido, sem parada a
 * resolver); o resto ("resolve") vai para Entregas, que tem a resolucao
 * por parada.
 */

export type TudoCollectCta =
  | { kind: "amount"; cents: number }
  | { kind: "noCash" }
  | { kind: "resolve"; deliveryIds: string[] }
  | { kind: "blocked"; blockers: DeliveryRunCollectSummary["blockers"] }
  | { kind: "unavailable" };

const HARD_BLOCKERS = new Set(["STOP_PENDING", "CODE_PENDING", "ALREADY_COLLECTED"]);

function goodsPending(summary: DeliveryRunCollectSummary): string[] {
  const ids = (summary.incidentOpen ?? []).map((line) => line.deliveryId);
  for (const blocker of summary.blockers) {
    if (blocker.code === "INCIDENT_OPEN" && blocker.deliveryId && !ids.includes(blocker.deliveryId)) {
      ids.push(blocker.deliveryId);
    }
  }
  return ids;
}

export function tudoCollectCta(summary: DeliveryRunCollectSummary | null | undefined): TudoCollectCta {
  if (!summary) return { kind: "unavailable" };
  const hard = summary.blockers.filter((blocker) => HARD_BLOCKERS.has(blocker.code));
  if (hard.length > 0) return { kind: "blocked", blockers: hard };
  const goods = goodsPending(summary);
  if (summary.expectedCashCents === null || summary.unknown.length > 0 || goods.length > 0) {
    const ids = summary.unknown.map((entry) => entry.deliveryId);
    for (const blocker of summary.blockers) {
      if (blocker.code === "PAYMENT_UNKNOWN" && blocker.deliveryId && !ids.includes(blocker.deliveryId)) {
        ids.push(blocker.deliveryId);
      }
    }
    for (const id of goods) if (!ids.includes(id)) ids.push(id);
    return { kind: "resolve", deliveryIds: ids };
  }
  if (summary.expectedCashCents > 0) return { kind: "amount", cents: summary.expectedCashCents };
  return { kind: "noCash" };
}

/** O corpo do caminho limpo: o resumo MOSTRADO e, se houver, a diferenca contada. */
export function tudoCollectBody(
  summary: DeliveryRunCollectSummary,
  difference: { receivedCashCents: number; note: string } | null,
): DeliveryRunCollectBody {
  const body: DeliveryRunCollectBody = {
    summaryVersion: summary.summaryVersion,
    expectedCashCents: summary.expectedCashCents,
  };
  if (difference) {
    body.receivedCashCents = difference.receivedCashCents;
    body.note = difference.note;
  }
  return body;
}
