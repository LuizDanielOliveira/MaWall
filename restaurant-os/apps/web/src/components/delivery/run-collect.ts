import type {
  DeliveryRunCollectSummary,
  DeliveryRunDto,
} from "../../lib/api";
import { ApiError } from "../../lib/api-error";

/*
 * O RECOLHIMENTO EM DOIS MODULOS (Entregas V3 4.8a, 28/09/2026). Aqui fica so
 * o que a ROTA usa antes de o cartao chegar: o estado de cada corrida, a
 * chave do gesto e a leitura das respostas do servidor. As decisoes do cartao
 * (o botao, a resolucao inline, a projecao do esperado, o corpo do POST, o
 * codigo e a fase da corrida, o rotulo da forma) moram em
 * `run-collect-view.ts`, que so o cartao e o inspetor importam — os dois ja
 * chegam por `import()`, e `/app/delivery` encosta no teto de 400 KiB.
 */

/**
 * O QUE O CARTAO SABE SOBRE O RECOLHIMENTO EM ANDAMENTO — so o que o servidor
 * disse. Mora aqui, e nao em `RunCard.tsx`, porque o cartao e carregado SOB
 * DEMANDA (a vista "Na rua"/"Recolher" e a primeira a pedi-lo) e a tela que o
 * hospeda precisa do estado e do valor inicial sem puxar o chunk do cartao para
 * a transferencia inicial da rota.
 */
export type RunCollectUiState =
  | { status: "idle" }
  | { status: "collecting" }
  /** A resposta nao chegou (rede/timeout): relendo a corrida antes de repetir. */
  | { status: "confirming" }
  /** Nem a releitura chegou: o operador pode conferir de novo. */
  | { status: "uncertain" }
  | { status: "conflict"; kind: "summaryChanged" | "versionConflict" }
  | { status: "stopsPending"; deliveryIds: string[] }
  | { status: "paymentUnknown"; deliveryIds: string[] }
  | { status: "alreadyCollected" }
  | { status: "differenceUnresolved" }
  /**
   * 200 com `settlement: PENDING`: retorno registrado, acerto adiado.
   * `receiptId` e `null` quando a releitura da corrida nao trouxe recibo
   * (`collectionReceiptId` nulo): sem id nao ha "Ver recibo" — um botao para
   * um recibo que nao existe seria a tela inventando um comprovante.
   */
  | { status: "pending"; reason: string | null; receiptId: string | null }
  | { status: "done"; receiptId: string | null }
  | { status: "failed"; message: string };

export const IDLE_COLLECT_STATE: RunCollectUiState = { status: "idle" };

/**
 * A CHAVE DE IDEMPOTENCIA DO RECOLHIMENTO, por corrida e por GESTO.
 *
 * `mint` existe para o teste: em producao e um nonce aleatorio, e o que o
 * teste precisa provar nao e o sorteio, e sim QUANDO ele acontece.
 */
export function createRunCollectAttempts(mint?: () => string) {
  const nonce = typeof mint === "function" ? mint : randomNonce;
  const open = new Map<string, string>();
  return {
    /** A chave do gesto ABERTO desta corrida, criando-a se nao houver. */
    key(runId: string): string {
      const slot = slotOf(runId);
      const current = open.get(slot);
      if (current !== undefined) return current;
      const minted = `delivery.run.collect.${slot}.${nonce()}`;
      open.set(slot, minted);
      return minted;
    },
    /** O gesto FECHOU (sucesso ou recusa nomeada): o proximo toque e outro. */
    settle(runId: string): void {
      open.delete(slotOf(runId));
    },
    /** Quantos gestos estao abertos — so o teste precisa disso. */
    get openCount(): number {
      return open.size;
    },
  };
}

/**
 * O id da corrida dentro do alfabeto do kernel (`^[A-Za-z0-9._:-]{8,200}$`).
 * O id legado carrega `@` e uma data ISO com `:`; trocar o que nao cabe por
 * `-` mantem a chave ESTAVEL para o mesmo id, que e a propriedade que importa.
 */
function slotOf(runId: string): string {
  const target = String(runId ?? "")
    .replace(/[^A-Za-z0-9._:-]/g, "-")
    .slice(0, 120);
  if (target === "") throw new TypeError("run_collect_attempt_without_run");
  return target;
}

function randomNonce(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/**
 * A BASE QUE O GESTO MOSTROU: a versao da corrida (`If-Match`) e o resumo
 * (`summaryVersion` do corpo) no instante do toque. Depois de uma resposta
 * incerta a corrida e relida, e e contra esta base que a releitura e
 * comparada — a MESMA chave de idempotencia so vale para a MESMA base.
 */
export type CollectShownBase = {
  version: number;
  summaryVersion: string;
};

/**
 * A RELEITURA MUDOU A BASE? Depois de um timeout, a corrida relida sem
 * `collectedAt` pode ter outra versao ou outro resumo (alguem mexeu numa
 * parada, outro aparelho registrou algo). Repetir o toque com a MESMA chave
 * sobre uma base diferente faz o kernel recusar com
 * `IDEMPOTENCY_FINGERPRINT_MISMATCH` — uma recusa generica para o operador.
 * Base diferente e gesto novo: o cartao fecha a chave e pede outro toque,
 * como faz com o 409 nomeado. `null` = a mesma base, a chave continua.
 */
export function collectBaseChanged(
  shown: CollectShownBase | null | undefined,
  run: Pick<DeliveryRunDto, "version"> & {
    collect: Pick<DeliveryRunCollectSummary, "summaryVersion"> | null;
  },
): "versionConflict" | "summaryChanged" | null {
  if (!shown) return null;
  if (run.version !== shown.version) return "versionConflict";
  if ((run.collect?.summaryVersion ?? null) !== shown.summaryVersion)
    return "summaryChanged";
  return null;
}

/**
 * O QUE O SERVIDOR RESPONDEU AO RECOLHIMENTO, ja traduzido para o que o cartao
 * faz em seguida. `current` vem no corpo dos dois conflitos e e a corrida como
 * ela ESTA — o cartao redesenha com ela e pede outro gesto.
 */
export type CollectFailure =
  | { kind: "versionConflict"; current: DeliveryRunDto | null }
  | { kind: "summaryChanged"; current: DeliveryRunDto | null }
  | { kind: "stopsPending"; deliveryIds: string[] }
  | { kind: "alreadyCollected"; receiptId: string | null }
  | { kind: "paymentUnknown"; deliveryIds: string[] }
  | { kind: "differenceUnresolved" }
  /** Rede ou timeout: o servidor pode ter gravado. Releia antes de mexer. */
  | { kind: "uncertain" }
  /** Qualquer outra recusa: frase de operador pelo tradutor de sempre. */
  | { kind: "refused" };

/**
 * O QUE E INCERTEZA, alem de rede e timeout:
 *
 *  - 502/503/504 (e 408/425) SEM `code` estruturado: o proxy ou o gateway
 *    respondeu, nao o servidor — o comando pode ter entrado. O servidor real
 *    sempre manda `code`; uma resposta 5xx sem ele nao e uma recusa dele.
 *  - `IDEMPOTENCY_COMMAND_PENDING` (o comando com esta chave ainda esta
 *    rodando) e `IDEMPOTENCY_OUTCOME_UNKNOWN` (o efeito pode ter confirmado
 *    sem resposta finalizada): o proprio kernel diz "repita com a MESMA
 *    chave". Nenhum dos dois e final; rodar a chave aqui duplicaria o gesto.
 *
 * Em todos, o cartao rele a corrida antes de qualquer novo toque.
 */
const UNCERTAIN_CODES = new Set([
  "IDEMPOTENCY_COMMAND_PENDING",
  "IDEMPOTENCY_OUTCOME_UNKNOWN",
]);

export function collectFailure(error: unknown): CollectFailure {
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
  switch (code) {
    /*
     * A mesma chave com outro corpo/versao: o kernel nao sabe qual gesto e
     * este. Nao ha `current` no corpo — o cartao rele a corrida no refetch e
     * pede outro toque, como no conflito de versao nomeado.
     */
    case "IDEMPOTENCY_FINGERPRINT_MISMATCH":
      return { kind: "versionConflict", current: null };
    case "DELIVERY_RUN_VERSION_CONFLICT":
      return { kind: "versionConflict", current: runFrom(payload?.current) };
    case "DELIVERY_RUN_SUMMARY_CHANGED":
      return { kind: "summaryChanged", current: runFrom(payload?.current) };
    case "DELIVERY_RUN_STOPS_PENDING":
      return { kind: "stopsPending", deliveryIds: idsFrom(payload?.deliveryIds) };
    case "DELIVERY_RUN_ALREADY_COLLECTED":
      return {
        kind: "alreadyCollected",
        receiptId:
          typeof payload?.receiptId === "string" ? payload.receiptId : null,
      };
    case "DELIVERY_RUN_PAYMENT_UNKNOWN":
      return {
        kind: "paymentUnknown",
        deliveryIds: idsFrom(payload?.deliveryIds),
      };
    case "DELIVERY_RUN_DIFFERENCE_UNRESOLVED":
      return { kind: "differenceUnresolved" };
    default:
      return { kind: "refused" };
  }
}

/** So aceita um `current` com a cara de corrida: id, versao e paradas. */
function runFrom(value: unknown): DeliveryRunDto | null {
  if (value === null || typeof value !== "object") return null;
  const run = value as Partial<DeliveryRunDto>;
  if (
    typeof run.id !== "string" ||
    typeof run.version !== "number" ||
    !Array.isArray(run.stopIds)
  )
    return null;
  return run as DeliveryRunDto;
}

function idsFrom(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((id): id is string => typeof id === "string")
    : [];
}
