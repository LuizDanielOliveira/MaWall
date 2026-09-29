import type {
  SinapseDeparturesDto,
  SinapseReasonCodeDto,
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
 *  - qualidade `UNKNOWN` e "sem dado" (`qualityKey`), nunca "ok". O nivel e
 *    RISCO na chegada (8.5), nao confianca: "risco na chegada: baixo";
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
  /** O nivel de RISCO na chegada (8.5), nao de confianca. */
  quality: SinapseStopQuality;
  /**
   * O limite que a loja declarou (min depois de pronto) e quantos minutos
   * depois de pronto a parada chegaria (8.5); `null` sem regra ou em servidor
   * anterior — a tela nao inventa numero.
   */
  qualityLimitMinutes: number | null;
  minutesAfterReady: number | null;
};

export type DepartureWaitingStop = {
  id: string;
  code: string | null;
  readyAt: string | null;
  readyBasis: "observed" | "forecast" | "unknown";
  /**
   * Previsao vencida com o pedido ainda em preparo (8.2): a tela escreve
   * "previsao vencida, ainda em preparo", nunca "pronto ~HH:MM" — a hora que
   * o servidor manda e so a previsao presa em "agora".
   */
  forecastExpired: boolean;
};

/** A frase de uma parada esperada: previsao vencida, com hora, ou sem hora. */
export function waitingItemKey(stop: DepartureWaitingStop): string {
  if (stop.forecastExpired) return "delivery.sinapse.waitingItemExpired";
  return stop.readyAt
    ? "delivery.sinapse.waitingItem"
    : "delivery.sinapse.waitingItemNoTime";
}

export type DepartureDataQuality = {
  matrixSource: "provider" | "estimate" | "mixed";
  missingArcs: number;
  stopsWithoutReadyAt: number;
  stopsWithoutPromise: number;
  /**
   * Trechos que o roteirizador mediu (8.6): so com eles a tela diz "perfil
   * carro; para a moto e estimativa". `null` em servidor anterior.
   */
  providerArcs: number | null;
  /** O roteirizador ainda buscando os tempos (PARTIAL) — a matriz e estimada por ora. */
  providerPending: boolean;
};

/**
 * OS CODIGOS QUE ESTA TELA SABE DIZER (R2-B6, 27/09/2026) e o que a frase de
 * cada um precisa: a parada (`stopId`), o entregador (`courierId`), a hora
 * (o nome do parametro ISO) e a contagem. Um codigo fora desta tabela e de um
 * servidor mais novo que a tela: ela nao inventa frase para ele e cai no
 * texto de `reasons` (ver `departureReasons`).
 */
type ReasonNeeds = {
  stop?: true;
  courier?: true;
  at?: string;
  count?: true;
  /** ARC_MISSING: de onde sai o arco (`origin` = a loja). */
  from?: true;
  /** STOP_UNPLACED: a restricao nomeada, uma frase por valor. */
  violation?: true;
  /** QUALITY_LIMIT_WARN: minutos depois de pronto e o limite da loja. */
  qualityLimit?: true;
  /** LOAD_INCOMPATIBLE_WARN: a outra parada e as marcas que colidem. */
  other?: true;
  tags?: true;
};

const REASON_NEEDS = {
  WAIT_READY: { stop: true, at: "readyAt" },
  WAIT_COURIER: { courier: true, at: "availableAt" },
  COURIER_RETURN_OVERDUE: { courier: true, at: "returnDueAt" },
  COURIER_AVAILABILITY_UNKNOWN: { courier: true },
  READY_UNKNOWN: { stop: true },
  ARC_ESTIMATED: { count: true },
  ARC_MISSING: { stop: true, from: true },
  PREFIX_LOCKED: { count: true },
  TIME_BUDGET: {},
  NO_COURIER: {},
  DEPART_NOW: { courier: true, count: true },
  // Sem `stopId` a frase nao tem de quem falar: cai para `reasons`.
  STOP_UNPLACED: { stop: true, violation: true },
  // 8.5: os avisos de qualidade (politica WARN) — regra da loja, nao medida.
  QUALITY_LIMIT_WARN: { stop: true, qualityLimit: true },
  LOAD_INCOMPATIBLE_WARN: { stop: true, other: true, tags: true },
  // 8.7: parada atribuida a ele que ficou fora da corrida (PD2).
  QUEUE_OUTSIDE_RUN: { stop: true, courier: true },
} satisfies Record<string, ReasonNeeds>;

/** As restricoes de STOP_UNPLACED que o catalogo sabe dizer. */
const UNPLACED_VIOLATIONS = [
  "CAPACITY",
  "MAX_STOPS",
  "NOT_READY",
  "MISSING_ARC",
  // 8.5: so com as politicas ENFORCE / SEPARATE da filial.
  "QUALITY_LIMIT",
  "LOAD_INCOMPATIBLE",
];

export type KnownReasonCode = keyof typeof REASON_NEEDS;

/**
 * Um motivo pronto para o catalogo (`delivery.sinapse.reasonCode.<code>`):
 * ids ja trocados pelo codigo do pedido e pelo nome do instantaneo (`null` =
 * fora dele; a tela escreve o substituto do catalogo), hora ISO crua (a tela
 * formata no fuso da filial) e a contagem para o plural.
 */
export type DepartureReason = {
  code: KnownReasonCode;
  stopCode: string | null;
  courierName: string | null;
  at: string | null;
  count: number | null;
  /** ARC_MISSING: `"origin"` (a loja) ou o codigo da parada de partida. */
  from: "origin" | { stopCode: string | null } | null;
  /** STOP_UNPLACED: CAPACITY, MAX_STOPS, NOT_READY ou MISSING_ARC. */
  violation: string | null;
  /**
   * STOP_UNPLACED CAPACITY com os numeros (8.4): quantos itens (aprox.) a
   * parada ocupa e o maior limite da frota; MAX_STOPS com o maior limite de
   * paradas. `null` em servidor anterior: a frase sem numero.
   */
  units: number | null;
  limit: number | null;
  maxStops: number | null;
  /**
   * QUALIDADE (8.5): QUALITY_LIMIT_WARN leva os minutos depois de pronto e o
   * limite da loja; STOP_UNPLACED QUALITY_LIMIT leva so o limite.
   * LOAD_INCOMPATIBLE_WARN leva a outra parada e as marcas (texto da loja,
   * separado por virgula).
   */
  minutesAfterReady: number | null;
  limitMinutes: number | null;
  otherStopCode: string | null;
  tags: string | null;
};

/** A carga da corrida sugerida contra o limite do entregador (8.4). */
export type DepartureCapacity = {
  load: number;
  limit: number;
  stops: number;
  maxStops: number;
  limitSource: "COURIER" | "BRANCH" | "SYSTEM";
};

export type DepartureCard = {
  kind: SinapseSuggestionKind;
  decisionId: string | null;
  /**
   * A SUGESTAO PODE SER APLICADA (8.7, PD1): o servidor disse `applicable`,
   * e ela e uma saida agora com entregador e plano. So entao o cartao oferece
   * "Despachar esta corrida"; senao, "Ver na fila" (so leva o foco).
   */
  applicable: boolean;
  /** O plano da decisao, que o pedido de aplicacao repete. */
  planId: string | null;
  /** As paradas na ORDEM do plano (o que "Despachar esta corrida" aprova). */
  approvedStopIds: string[];
  courierId: string | null;
  /** Do instantaneo; `null` = sem nome (a tela diz "entregador"). */
  courierName: string | null;
  stopCount: number;
  stops: DepartureCardStop[];
  departAt: string | null;
  waitingFor: DepartureWaitingStop[];
  /** As frases do servidor: o que a tela mostra quando `reasonCodes` e nulo. */
  reasons: string[];
  /**
   * Os motivos TRADUZIVEIS; `null` quando o servidor nao mandou codigo (antigo)
   * ou mandou um que esta tela nao conhece — ai vale `reasons`, inteiro.
   */
  reasonCodes: DepartureReason[] | null;
  planStatus: "FEASIBLE" | "PARTIAL" | "INFEASIBLE" | null;
  /** A carga da corrida sugerida; `null` sem corrida ou em servidor anterior. */
  capacity: DepartureCapacity | null;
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
  const qualityDetailById = new Map(
    dto.stops.map((stop) => [stop.id, stop.qualityDetail ?? null] as const),
  );
  const readyById = new Map<string, SinapseDeparturesDto["stops"][number]>();
  for (const stop of dto.stops) readyById.set(stop.id, stop);

  // A corrida do plano para o entregador sugerido: e dela que saem chegada e
  // atraso por parada. Sem corrida (NO_COURIER, plano nulo) nao ha previsao.
  const planRun =
    suggestion.courierId && dto.plan
      ? (dto.plan.runs.find((run) => run.courierId === suggestion.courierId) ??
        null)
      : null;
  const planStopById = new Map<
    string,
    { arriveAt: string | null; lateSec: number | null }
  >();
  for (const stop of planRun?.stops ?? []) {
    planStopById.set(stop.id, {
      arriveAt: stop.arriveAt,
      lateSec: stop.lateSec,
    });
  }

  const stops: DepartureCardStop[] = suggestion.stopIds.map((id) => {
    const delivery = deliveriesById.get(id) ?? null;
    const planned = planStopById.get(id) ?? null;
    const detail = qualityDetailById.get(id) ?? null;
    return {
      id,
      code: delivery?.code ?? null,
      customerName: delivery?.customerName ?? null,
      arriveAt: planned?.arriveAt ?? null,
      lateSec: planned?.lateSec ?? null,
      quality: qualityById.get(id) ?? "UNKNOWN",
      qualityLimitMinutes: countParam(detail?.limitMinutes),
      minutesAfterReady:
        typeof detail?.minutesAfterReady === "number" &&
        Number.isFinite(detail.minutesAfterReady)
          ? Math.ceil(detail.minutesAfterReady)
          : null,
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
        forecastExpired:
          ready?.forecastExpired === true && ready.readyBasis !== "observed",
      };
    },
  );

  const courierNames = new Map<string, string>();
  for (const entry of snapshot?.couriers ?? []) {
    const name = entry.name?.trim();
    if (name) courierNames.set(entry.id, name);
  }
  const courierName =
    suggestion.courierId === null
      ? null
      : (courierNames.get(suggestion.courierId) ?? null);

  const approvedStopIds = planRun?.stops.map((stop) => stop.id) ?? [];
  return {
    kind: suggestion.kind,
    decisionId: dto.decisionId,
    // Tudo precisa bater: o servidor diz aplicavel, e uma saida agora, ha
    // decisao, plano e a corrida do plano e a da sugestao (mesmas paradas).
    applicable:
      suggestion.applicable === true &&
      suggestion.kind === "DEPART_NOW" &&
      dto.decisionId !== null &&
      dto.plan !== null &&
      suggestion.courierId !== null &&
      approvedStopIds.length > 0 &&
      approvedStopIds.length === suggestion.stopIds.length &&
      approvedStopIds.every((id) => suggestion.stopIds.includes(id)),
    planId: dto.plan?.id ?? null,
    approvedStopIds,
    courierId: suggestion.courierId,
    courierName,
    stopCount: suggestion.stopIds.length,
    stops,
    departAt: suggestion.departAt,
    waitingFor,
    reasons: [...suggestion.reasons],
    reasonCodes: departureReasons(
      suggestion.reasonCodes,
      (id) => deliveriesById.get(id)?.code ?? null,
      (id) => courierNames.get(id) ?? null,
    ),
    planStatus: dto.plan?.status ?? null,
    capacity: planRun?.capacity
      ? {
          load: planRun.capacity.load,
          limit: planRun.capacity.limit,
          stops: planRun.capacity.stops,
          maxStops: planRun.capacity.maxStops,
          limitSource: planRun.capacity.limitSource,
        }
      : null,
    dataQuality: dto.plan
      ? {
          matrixSource: dto.plan.dataQuality.matrixSource,
          missingArcs: dto.plan.dataQuality.missingArcs,
          stopsWithoutReadyAt: dto.plan.dataQuality.stopsWithoutReadyAt,
          stopsWithoutPromise: dto.plan.dataQuality.stopsWithoutPromise,
          providerArcs: countParam(dto.plan.dataQuality.providerArcs),
          providerPending:
            dto.plan.dataQuality.matrixProvider?.status === "PARTIAL",
        }
      : null,
    missing: [...dto.missing],
    basedOnNow: dto.basedOnNow,
    expiresAt: dto.expiresAt,
  };
}

const textParam = (value: unknown): string | null =>
  typeof value === "string" && value.length > 0 ? value : null;
const countParam = (value: unknown): number | null =>
  typeof value === "number" && Number.isInteger(value) && value >= 0
    ? value
    : null;

/**
 * A chave do catalogo de um motivo (8.4): STOP_UNPLACED com os numeros da
 * carga ganha a frase que os diz; sem eles, a frase de sempre.
 */
export function reasonCatalogKey(reason: DepartureReason): string {
  const base = `delivery.sinapse.reasonCode.${reason.code}`;
  if (!reason.violation) return base;
  if (
    reason.violation === "CAPACITY" &&
    reason.units !== null &&
    reason.limit !== null
  )
    return `${base}.CAPACITY_ITEMS`;
  if (reason.violation === "MAX_STOPS" && reason.maxStops !== null)
    return `${base}.MAX_STOPS_LIMIT`;
  if (reason.violation === "QUALITY_LIMIT" && reason.limitMinutes !== null)
    return `${base}.QUALITY_LIMIT_MINUTES`;
  return `${base}.${reason.violation}`;
}

/**
 * OS MOTIVOS COMO A TELA OS DIZ (R2-B6, 27/09/2026) — ou `null`, e ai o
 * cartao mostra `reasons` como sempre.
 *
 * TUDO OU NADA, de proposito: os codigos da sugestao NAO sao paralelos as
 * frases (o servidor tira repetidos), entao nao ha como trocar so o codigo
 * desconhecido pela frase dele. Um codigo que a tela nao conhece — ou um
 * parametro de que a frase precisa e nao veio legivel (hora ilegivel, id
 * ausente) — derruba a lista inteira para o texto do servidor: melhor
 * portugues em en-US do que um motivo sumido ou uma hora inventada.
 */
export function departureReasons(
  codes: readonly SinapseReasonCodeDto[] | null | undefined,
  stopCodeOf: (id: string) => string | null,
  courierNameOf: (id: string) => string | null,
): DepartureReason[] | null {
  if (!Array.isArray(codes) || codes.length === 0) return null;
  const reasons: DepartureReason[] = [];
  for (const entry of codes) {
    const code = entry?.code;
    if (typeof code !== "string" || !Object.hasOwn(REASON_NEEDS, code))
      return null;
    const needs: ReasonNeeds = REASON_NEEDS[code as KnownReasonCode];
    const params: Record<string, unknown> =
      entry.params && typeof entry.params === "object" ? entry.params : {};
    const stopId = textParam(params.stopId);
    const courierId = textParam(params.courierId);
    const at = needs.at ? textParam(params[needs.at]) : null;
    const count = params.count;
    const fromId = textParam(params.fromStopId);
    const violation = textParam(params.violation);
    const otherId = textParam(params.otherStopId);
    const tags = textParam(params.tags);
    const minutesAfterReady = countParam(params.minutesAfterReady);
    const limitMinutes = countParam(params.limitMinutes);
    if (
      (needs.stop && stopId === null) ||
      (needs.courier && courierId === null) ||
      (needs.at && (at === null || !Number.isFinite(Date.parse(at)))) ||
      (needs.count &&
        !(
          typeof count === "number" &&
          Number.isInteger(count) &&
          count >= 0
        )) ||
      (needs.from && fromId === null) ||
      (needs.violation &&
        (violation === null || !UNPLACED_VIOLATIONS.includes(violation))) ||
      (needs.qualityLimit &&
        (minutesAfterReady === null || limitMinutes === null)) ||
      (needs.other && otherId === null) ||
      (needs.tags && tags === null)
    )
      return null;
    reasons.push({
      code: code as KnownReasonCode,
      stopCode: stopId === null ? null : stopCodeOf(stopId),
      courierName: courierId === null ? null : courierNameOf(courierId),
      at,
      count: needs.count ? (count as number) : null,
      from:
        fromId === null
          ? null
          : fromId === "origin"
            ? "origin"
            : { stopCode: stopCodeOf(fromId) },
      violation: needs.violation ? violation : null,
      units: countParam(params.units),
      limit: countParam(params.limit),
      maxStops: countParam(params.maxStops),
      minutesAfterReady,
      limitMinutes,
      otherStopCode: otherId === null ? null : stopCodeOf(otherId),
      tags: tags === null ? null : tags.split(",").join(", "),
    });
  }
  return reasons;
}

/**
 * A SUGESTAO NAO ANDA PARA TRAS (P16, 27/09/2026) — a mesma ideia do
 * instantaneo monotono (`snapshot-monotonic.ts`), pela versao que esta
 * resposta tem: `computedAt`, a hora em que o servidor calculou o plano.
 *
 * Uma resposta calculada ANTES da que ja esta na tela (servidor que devolveu
 * um registro velho, replica atrasada, consulta que saiu antes e voltou
 * depois) nao substitui a mais nova: o cartao nao volta a uma sugestao que o
 * servidor ja tinha trocado. Empate, carimbo ausente ou ilegivel: vale o que
 * chegou — "nao sei qual e mais novo" nunca segura dado velho.
 */
export function newerDepartures(
  cached: SinapseDeparturesDto | null | undefined,
  arrived: SinapseDeparturesDto,
): SinapseDeparturesDto {
  if (!cached || cached === arrived) return arrived;
  const kept = Date.parse(cached.computedAt);
  const incoming = Date.parse(arrived.computedAt);
  return Number.isFinite(kept) && Number.isFinite(incoming) && kept > incoming
    ? cached
    : arrived;
}

const MISSING_STOPS = /^stops:(truncated|scheduled|partner-logistics):(\d+)$/;
const MISSING_MATRIX =
  /^matrix:provider:(unavailable|quota_exhausted|circuit_open)$/;
const MISSING_QUALITY_TARGET = /^quality:rule:[^:]+:target-missing$/;

/**
 * O QUE FALTOU E TEM FRASE, SEM CONTAGEM (8.5/8.6): o roteirizador fora, sem
 * cota ou com o circuito aberto (a matriz saiu estimada, e o motivo e dito) e
 * a regra de qualidade cujo alvo sumiu. `null` = a entrada segue como veio.
 */
export function missingReasonKey(entry: string): string | null {
  const matrix = MISSING_MATRIX.exec(entry);
  if (matrix) return `delivery.sinapse.missingMatrix.${matrix[1]}`;
  if (MISSING_QUALITY_TARGET.test(entry))
    return "delivery.sinapse.missingQualityTarget";
  return null;
}

/**
 * AS PARADAS QUE FICARAM FORA DA CONTA, CONTADAS (27/09/2026). O servidor
 * poe em `missing` `stops:truncated:<n>` (acima do teto do calculo),
 * `stops:scheduled:<n>` (agendadas antes do preparo) e
 * `stops:partner-logistics:<n>` (levadas pelo entregador do parceiro): a tela
 * diz a frase do catalogo com o plural. Qualquer outra entrada nao casa e
 * continua como veio — `missing` nunca e filtrado.
 */
export function missingStopsKey(
  entry: string,
): { key: string; count: number } | null {
  const match = MISSING_STOPS.exec(entry);
  if (!match) return null;
  const kind = match[1] === "partner-logistics" ? "partnerLogistics" : match[1];
  return {
    key: `delivery.sinapse.missingStops.${kind}`,
    count: Number(match[2]),
  };
}

/**
 * A chave i18n do RISCO na chegada (8.5: o nivel e risco, nao confianca da
 * previsao); `UNKNOWN` e "sem dado", nunca "ok".
 */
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
