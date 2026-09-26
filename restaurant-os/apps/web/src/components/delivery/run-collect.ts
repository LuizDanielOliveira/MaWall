import type {
  DeliveryRunCollectBlocker,
  DeliveryRunCollectBody,
  DeliveryRunCollectSummary,
  DeliveryRunDto,
  DeliveryRunResolutionMethod,
  PaymentMethod,
} from "../../lib/api";
import { ApiError } from "../../lib/api-error";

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
 * O rotulo da forma de pagamento pelo catalogo NUCLEAR de entregas
 * (`delivery.payment.*`), e nao pelo de Caixa: a parte `cash` do catalogo so
 * chega com a secao do caixa, e um rotulo dela aqui viraria chave crua.
 */
const PAYMENT_KEY: Partial<Record<PaymentMethod, string>> = {
  CASH: "delivery.payment.cash",
  CREDIT_MACHINE: "delivery.payment.credit",
  DEBIT_MACHINE: "delivery.payment.debit",
  PIX_EXTERNAL: "delivery.payment.pix",
  PIX_ONLINE: "delivery.payment.pix",
  VOUCHER: "delivery.payment.voucher",
};

export function paymentMethodText(
  t: (key: string) => string,
  method: PaymentMethod | string,
): string {
  const key = PAYMENT_KEY[method as PaymentMethod];
  return key ? t(key) : method;
}

/**
 * RECOLHER A CORRIDA — as decisoes, sem React e sem rede (26/09/2026).
 *
 * A DECISAO DE PRODUTO: no caminho normal o operador da central DESPACHA a
 * corrida e RECOLHE o entregador quando ele volta — um clique cada. Nao
 * confirma cada entrega no cliente, nao da baixa por parada, nao redigita
 * valores que o servidor ja sabe. O motoboy informa a execucao no portal
 * ("Entreguei" grava DELIVERED + deliveredAt; nunca settledAt) e o sistema
 * propaga. As excecoes (metodo desconhecido, diferenca de dinheiro, caixa
 * fechado, parada pendente, conflito de versao) sao tratadas INLINE no mesmo
 * cartao — e e este modulo que diz, para cada resumo e para cada resposta do
 * servidor, o que o cartao pode oferecer e o que ele tem de dizer.
 *
 * Tres regras nao negociaveis moram aqui:
 *
 *  1. NENHUM DINHEIRO E SOMADO NA TELA. `expectedCashCents` e a composicao
 *     (vendas em dinheiro + fundo de troco) vem do servidor no `collect` da
 *     corrida. A unica aritmetica daqui e a PROJECAO do que o operador acabou
 *     de escolher ao resolver um metodo desconhecido — e ela viaja no corpo
 *     como o valor MOSTRADO, para o servidor recusar se discordar
 *     (`DELIVERY_RUN_SUMMARY_CHANGED`).
 *  2. NULO E NULO. Sem resumo (servidor anterior a esta frente, corrida
 *     legada sem `collect`) nao ha botao com valor: ha um cartao que diz que o
 *     resumo nao esta disponivel. Zero e "sem dinheiro em especie"; `null` e
 *     "nao sei", e os dois tem botoes diferentes.
 *  3. UM GESTO, UMA CHAVE. A chave de idempotencia e da TENTATIVA do operador
 *     (o mesmo molde de `courier-link-attempt.js`): o duplo clique e a
 *     retentativa depois de um timeout carregam a MESMA chave, e o servidor
 *     grava UM recolhimento. A chave so troca quando o gesto FECHA — sucesso ou
 *     recusa definitiva (409/400 nomeados). Timeout e rede nao fecham nada;
 *     mas a releitura que volta com OUTRA base (versao ou resumo diferentes
 *     do que o gesto mostrou) fecha — `collectBaseChanged` — porque a mesma
 *     chave sobre outra base e o que o kernel recusa como fingerprint.
 */

/** O que o botao principal do cartao pode oferecer AGORA. */
export type CollectCta =
  /** Especie esperada conhecida e positiva: "Recolher R$ 100,00". */
  | { kind: "amount"; cents: number }
  /** Especie esperada conhecida e ZERO: "Recolher · sem dinheiro em especie". */
  | { kind: "noCash" }
  /** Alguma parada com metodo DESCONHECIDO: "Resolver pagamento e recolher". */
  | { kind: "resolve"; deliveryIds: string[] }
  /** Bloqueada por fato do servidor (parada na rua, codigo pendente, ja recolhida). */
  | { kind: "blocked"; blockers: DeliveryRunCollectBlocker[] }
  /** Sem resumo: o servidor desta arvore ainda nao manda `collect`. */
  | { kind: "unavailable" };

/**
 * Bloqueios que a resolucao inline NAO resolve: so o fato do servidor mudar
 * (a parada ser entregue, o codigo ser conferido/liberado) destrava. O metodo
 * desconhecido fica de fora porque e exatamente o que o operador resolve no
 * cartao.
 */
const HARD_BLOCKERS = new Set<DeliveryRunCollectBlocker["code"]>([
  "STOP_PENDING",
  "CODE_PENDING",
  "ALREADY_COLLECTED",
]);

export function collectCta(
  summary: DeliveryRunCollectSummary | null | undefined,
): CollectCta {
  if (!summary) return { kind: "unavailable" };
  const hard = summary.blockers.filter((blocker) =>
    HARD_BLOCKERS.has(blocker.code),
  );
  if (hard.length > 0) return { kind: "blocked", blockers: hard };
  if (summary.expectedCashCents === null || summary.unknown.length > 0) {
    const ids = summary.unknown.map((entry) => entry.deliveryId);
    for (const blocker of summary.blockers) {
      if (
        blocker.code === "PAYMENT_UNKNOWN" &&
        blocker.deliveryId &&
        !ids.includes(blocker.deliveryId)
      )
        ids.push(blocker.deliveryId);
    }
    return { kind: "resolve", deliveryIds: ids };
  }
  if (summary.expectedCashCents > 0)
    return { kind: "amount", cents: summary.expectedCashCents };
  return { kind: "noCash" };
}

/** O que o operador escolheu para UMA parada de metodo desconhecido. */
export type StopResolution = {
  paymentMethod?: DeliveryRunResolutionMethod;
  /** So em dinheiro: quanto o cliente entregou (centavos). */
  tenderedCents?: number;
};

/**
 * Toda parada desconhecida tem forma escolhida? Em dinheiro, o valor entregue
 * precisa cobrir o restante — o mesmo piso do acerto por parada
 * (`DeliverySettlementModal`): mandar menos so empurraria a recusa para
 * depois do toque.
 */
export function resolutionsReady(
  summary: DeliveryRunCollectSummary,
  resolutions: Readonly<Record<string, StopResolution | undefined>>,
): boolean {
  return summary.unknown.every((entry) => {
    const chosen = resolutions[entry.deliveryId];
    if (!chosen?.paymentMethod) return false;
    if (chosen.paymentMethod !== "CASH") return true;
    return (
      typeof chosen.tenderedCents === "number" &&
      Number.isFinite(chosen.tenderedCents) &&
      chosen.tenderedCents >= entry.remainingCents
    );
  });
}

/**
 * A ESPECIE ESPERADA DEPOIS DAS RESOLUCOES: a soma que o servidor ja mandou
 * (vendas em dinheiro + fundo de troco) mais o RESTANTE de cada parada que o
 * operador resolveu como dinheiro. `null` enquanto faltar resolver alguma —
 * um numero aqui seria um palpite com cara de fato.
 *
 * Nao e a tela inventando dinheiro: e o mesmo numero que o servidor vai
 * calcular ao aplicar as mesmas resolucoes, mandado de volta no corpo como o
 * valor MOSTRADO, para ele recusar se discordar.
 */
export function projectedExpectedCashCents(
  summary: DeliveryRunCollectSummary,
  resolutions: Readonly<Record<string, StopResolution | undefined>>,
): number | null {
  if (summary.unknown.length === 0) return summary.expectedCashCents;
  if (!resolutionsReady(summary, resolutions)) return null;
  let cents = summary.cashSalesCents + summary.changeFundCents;
  for (const entry of summary.unknown) {
    if (resolutions[entry.deliveryId]?.paymentMethod === "CASH")
      cents += entry.remainingCents;
  }
  return cents;
}

/** O corpo do POST, montado do resumo MOSTRADO e do que o operador escolheu. */
export function buildCollectBody(input: {
  summary: DeliveryRunCollectSummary;
  resolutions: Readonly<Record<string, StopResolution | undefined>>;
  /** "Registrar diferenca": o valor contado e o motivo (obrigatorio). */
  difference: { receivedCashCents: number; note: string } | null;
}): DeliveryRunCollectBody {
  const { summary, resolutions, difference } = input;
  const body: DeliveryRunCollectBody = {
    summaryVersion: summary.summaryVersion,
    expectedCashCents: projectedExpectedCashCents(summary, resolutions),
  };
  const entries = summary.unknown
    .map((entry) => {
      const chosen = resolutions[entry.deliveryId];
      if (!chosen?.paymentMethod) return null;
      return chosen.paymentMethod === "CASH"
        ? {
            deliveryId: entry.deliveryId,
            paymentMethod: chosen.paymentMethod,
            tenderedCents: chosen.tenderedCents,
          }
        : { deliveryId: entry.deliveryId, paymentMethod: chosen.paymentMethod };
    })
    .filter((entry) => entry !== null);
  if (entries.length > 0) body.resolutions = entries;
  if (difference) {
    body.receivedCashCents = difference.receivedCashCents;
    body.note = difference.note;
  }
  return body;
}

/**
 * O CODIGO CURTO DA CORRIDA para o cabecalho: os seis ultimos caracteres do
 * id persistido. A corrida legada nao tem codigo — ela e nomeada pelo par
 * entregador/saida, e o cartao diz "legado" em vez de fabricar um numero.
 */
export function runCodeOf(run: Pick<DeliveryRunDto, "id" | "legacy">): string | null {
  if (run.legacy) return null;
  const compact = run.id.replace(/[^A-Za-z0-9]/g, "");
  if (compact.length === 0) return null;
  return compact.slice(-6).toUpperCase();
}

/** A fase que o cartao mostra: a do servidor, com o acerto pendente por cima. */
export type RunPhaseLabel =
  | "onRoute"
  | "returning"
  | "atStore"
  | "pendingSettlement"
  | "closed";

export function runPhaseLabel(
  run: Pick<DeliveryRunDto, "phase" | "settlementPendingReason">,
): RunPhaseLabel {
  if (run.settlementPendingReason) return "pendingSettlement";
  if (run.phase === "CLOSED") return "closed";
  if (run.phase === "AT_STORE") return "atStore";
  if (run.phase === "RETURNING") return "returning";
  return "onRoute";
}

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
