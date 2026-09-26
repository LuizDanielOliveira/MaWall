import type {
  SinapseDeparturesDto,
  SinapseStopQuality,
  SinapseSuggestionKind,
} from "../../lib/api";

/**
 * A SUGESTAO DE SAIDA DA SINAPSE, PROJETADA PARA A DOCA (26/09/2026).
 *
 * Modulo PURO, sem React: recebe o DTO do servidor, o instantaneo que a doca
 * ja tem (nomes e codigos vem dele, nunca do DTO) e o relogio, e devolve o que
 * o cartao desenha — ou `null`, quando NAO ha o que desenhar.
 *
 * AS REGRAS DE HONESTIDADE moram aqui, para o cartao nao ter opiniao:
 *
 *  - OBSERVE, sem sugestao, ou plano EXPIRADO -> `null`. Uma sugestao com
 *    `expiresAt` no passado nao e "a sugestao atual": e uma sugestao velha, e
 *    a tela diz "plano expirado, atualizando" em vez de mostra-la
 *    (`departureState` distingue os dois casos para a frase certa);
 *  - `missing` e `dataQuality` NUNCA sao filtrados: o que faltou e de onde
 *    veio a matriz saem sempre, e o cartao os mostra sempre;
 *  - qualidade `UNKNOWN` e "sem dado" (`qualityKey`), nunca "ok";
 *  - entregador sem nome no instantaneo vira `courierName: null`, e a tela
 *    escreve "entregador" — nao inventa um nome nem esconde a sugestao;
 *  - parada que nao esta no instantaneo continua na lista com `code: null`:
 *    o servidor a sugeriu, e omiti-la mudaria a contagem que o titulo diz.
 */

export type DepartureState = "hidden" | "expired" | "current";

export type DepartureCardStop = {
  id: string;
  /** Codigo do pedido no instantaneo; `null` quando a parada nao esta nele. */
  code: string | null;
  customerName: string | null;
  /** Chegada prevista pelo plano; `null` quando o plano nao a trouxe. */
  arriveAt: string | null;
  /** Atraso previsto em segundos; `null` quando o plano nao o trouxe. */
  lateSec: number | null;
  quality: SinapseStopQuality;
};

export type DepartureWaitingStop = {
  id: string;
  code: string | null;
  readyAt: string | null;
  readyBasis: "observed" | "forecast" | "unknown";
};

export type DepartureDataQuality = {
  matrixSource: "provider" | "estimate" | "mixed";
  missingArcs: number;
  stopsWithoutReadyAt: number;
  stopsWithoutPromise: number;
};

export type DepartureCard = {
  kind: SinapseSuggestionKind;
  decisionId: string | null;
  courierId: string | null;
  /** Do instantaneo; `null` = sem nome (a tela diz "entregador"). */
  courierName: string | null;
  stopCount: number;
  stops: DepartureCardStop[];
  departAt: string | null;
  waitingFor: DepartureWaitingStop[];
  reasons: string[];
  planStatus: "FEASIBLE" | "PARTIAL" | "INFEASIBLE" | null;
  /** `null` so quando o servidor nao mandou plano nenhum. */
  dataQuality: DepartureDataQuality | null;
  missing: string[];
  basedOnNow: string;
  expiresAt: string;
};

/** O recorte do instantaneo do mapa que a projecao le. */
export type DepartureSnapshot = {
  deliveries: ReadonlyArray<{
    id: string;
    code: string;
    customerName: string | null;
  }>;
  couriers: ReadonlyArray<{ id: string; name: string | null }>;
};

/**
 * Em qual estado a resposta do servidor deixa o cartao. Um `expiresAt`
 * ilegivel conta como VENCIDO (a mesma regra do KDS): sem prazo nao ha
 * "sugestao atual" — mostra-la para sempre seria uma sugestao sem validade
 * com cara de fato.
 */
export function departureState(
  dto: SinapseDeparturesDto | null | undefined,
  nowMs: number,
): DepartureState {
  if (!dto || dto.mode !== "ASSIST" || !dto.suggestion) return "hidden";
  const expiresMs = Date.parse(dto.expiresAt);
  if (!Number.isFinite(expiresMs) || expiresMs <= nowMs) return "expired";
  return "current";
}

/**
 * A projecao. `null` quando nao ha cartao a desenhar (OBSERVE, sem sugestao,
 * plano expirado): quem chama consulta `departureState` para saber se o
 * silencio e "nada a dizer" ou "plano expirado, atualizando".
 */
export function departureCard(
  dto: SinapseDeparturesDto | null | undefined,
  snapshot: DepartureSnapshot | null | undefined,
  nowMs: number,
): DepartureCard | null {
  if (!dto || departureState(dto, nowMs) !== "current") return null;
  const suggestion = dto.suggestion;
  if (!suggestion) return null;

  const deliveriesById = new Map<
    string,
    { code: string; customerName: string | null }
  >();
  for (const delivery of snapshot?.deliveries ?? []) {
    deliveriesById.set(delivery.id, {
      code: delivery.code,
      customerName: delivery.customerName,
    });
  }
  const qualityById = new Map<string, SinapseStopQuality>();
  for (const stop of dto.stops) qualityById.set(stop.id, stop.quality);
  const readyById = new Map<string, SinapseDeparturesDto["stops"][number]>();
  for (const stop of dto.stops) readyById.set(stop.id, stop);

  // A corrida do plano para o entregador sugerido: e dela que saem chegada e
  // atraso por parada. Sem corrida (NO_COURIER, plano nulo) nao ha previsao.
  const planRun =
    suggestion.courierId && dto.plan
      ? (dto.plan.runs.find((run) => run.courierId === suggestion.courierId) ??
        null)
      : null;
  const planStopById = new Map<string, { arriveAt: string; lateSec: number }>();
  for (const stop of planRun?.stops ?? []) {
    planStopById.set(stop.id, {
      arriveAt: stop.arriveAt,
      lateSec: stop.lateSec,
    });
  }

  const stops: DepartureCardStop[] = suggestion.stopIds.map((id) => {
    const delivery = deliveriesById.get(id) ?? null;
    const planned = planStopById.get(id) ?? null;
    return {
      id,
      code: delivery?.code ?? null,
      customerName: delivery?.customerName ?? null,
      arriveAt: planned?.arriveAt ?? null,
      lateSec: planned?.lateSec ?? null,
      quality: qualityById.get(id) ?? "UNKNOWN",
    };
  });
  // A ordem do plano manda quando existe; o resto segue a ordem da sugestao.
  stops.sort((a, b) => {
    const ia = planRun?.stops.findIndex((stop) => stop.id === a.id) ?? -1;
    const ib = planRun?.stops.findIndex((stop) => stop.id === b.id) ?? -1;
    if (ia === -1 && ib === -1) return 0;
    if (ia === -1) return 1;
    if (ib === -1) return -1;
    return ia - ib;
  });

  const waitingFor: DepartureWaitingStop[] = suggestion.waitingForStopIds.map(
    (id) => {
      const ready = readyById.get(id) ?? null;
      return {
        id,
        code: deliveriesById.get(id)?.code ?? null,
        readyAt: ready?.readyAt ?? null,
        readyBasis: ready?.readyBasis ?? "unknown",
      };
    },
  );

  const courier =
    suggestion.courierId === null
      ? null
      : (snapshot?.couriers.find(
          (entry) => entry.id === suggestion.courierId,
        ) ?? null);
  const courierName = courier?.name?.trim() ? courier.name.trim() : null;

  return {
    kind: suggestion.kind,
    decisionId: dto.decisionId,
    courierId: suggestion.courierId,
    courierName,
    stopCount: suggestion.stopIds.length,
    stops,
    departAt: suggestion.departAt,
    waitingFor,
    reasons: [...suggestion.reasons],
    planStatus: dto.plan?.status ?? null,
    dataQuality: dto.plan ? { ...dto.plan.dataQuality } : null,
    missing: [...dto.missing],
    basedOnNow: dto.basedOnNow,
    expiresAt: dto.expiresAt,
  };
}

/** A chave i18n da qualidade da previsao; `UNKNOWN` e "sem dado", nunca "ok". */
export function qualityKey(quality: SinapseStopQuality): string {
  switch (quality) {
    case "LOW":
      return "delivery.sinapse.quality.low";
    case "ATTENTION":
      return "delivery.sinapse.quality.attention";
    case "HIGH":
      return "delivery.sinapse.quality.high";
    default:
      return "delivery.sinapse.quality.unknown";
  }
}

/** A chave i18n da fonte da matriz — a verdade sobre de onde veio a conta. */
export function matrixSourceKey(
  source: DepartureDataQuality["matrixSource"],
): string {
  switch (source) {
    case "provider":
      return "delivery.sinapse.matrix.provider";
    case "mixed":
      return "delivery.sinapse.matrix.mixed";
    default:
      return "delivery.sinapse.matrix.estimate";
  }
}

/** Minutos INTEIROS de atraso previsto, arredondados para cima; 0 sem atraso. */
export function lateMinutes(lateSec: number | null): number {
  if (lateSec === null || !Number.isFinite(lateSec) || lateSec <= 0) return 0;
  return Math.ceil(lateSec / 60);
}

/**
 * OS MOTIVOS DE "AGORA NAO", como o servidor os recebe em `overrideReason`.
 * Codigos estaveis; a frase e do catalogo (`delivery.sinapse.reason.<code>`).
 */
export const OVERRIDE_REASONS = [
  "KITCHEN_LATE",
  "COURIER_BUSY",
  "CUSTOMER_TIME",
  "OTHER",
] as const;

export type OverrideReason = (typeof OVERRIDE_REASONS)[number];

export function overrideReasonKey(reason: OverrideReason): string {
  return `delivery.sinapse.reason.${reason}`;
}
