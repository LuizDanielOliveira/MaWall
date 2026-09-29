/**
 * O PONTO DE REFERENCIA OPERACIONAL DA CORRIDA (Entregas V3 5.3).
 *
 * PURO, E A UNICA IMPLEMENTACAO. O instantaneo do mapa, o portal do entregador,
 * a previsao de volta (`returnDueAt`) e a previa do replanejamento perguntam a
 * esta funcao "onde a corrida esta e para onde vai agora" — e nao a regras
 * proprias. Quatro camadas separadas (projeto do inc. 5, §2.1):
 *
 *   - PLANO: a ordem e as pernas da revisao em vigor, projetadas nas paradas
 *     (`routeSeq`, `leg*`, `returnGeometry`);
 *   - OBSERVACOES: saida, entrega (a mais cedo entre `deliveredAt` e o relato),
 *     chegada. CANCELAMENTO NAO E VISITA. GPS e observacao com idade, nunca fato;
 *   - REPLANEJAMENTO APLICADO: o ponto de partida gravado na revisao;
 *   - REFERENCIA: derivada aqui, na leitura; nunca gravada.
 *
 * A REGRA QUE SEGURA TUDO: o carimbo mais recente diz ONDE o entregador esta;
 * ele nunca aprova uma geometria que comeca em outro lugar. A perna so e
 * desenhada quando o plano tem uma perna que sai exatamente da ancora de R e
 * chega ao proximo destino; senao ela fica sem geometria (pendente).
 *
 * Nada aqui marca parada como chegada ou entregue por relogio: a referencia so
 * anda com fato.
 */

/** Uma parada da corrida como a referencia a le. Sem nome, telefone ou endereco. */
export interface ProgressStop {
  id: string;
  code?: string | null;
  status: string;
  routeSeq: number | null;
  attemptNo?: number | null;
  latitude: number;
  longitude: number;
  dispatchedAt: Date | null;
  arrivedAt: Date | null;
  deliveredAt: Date | null;
  courierReportedDeliveredAt: Date | null;
  cancelledAt: Date | null;
  /** Retorno legado por parada (a presenca antiga). */
  returnedAt: Date | null;
  /**
   * A TENTATIVA QUE A LOJA ENCERROU (Entregas V3 4.5, `RETURN_TO_STORE`): a
   * parada continua DISPATCHED, com a comida na moto, mas ninguem vai mais ao
   * cliente. Ausente ou nula: a tentativa segue.
   */
  attemptEndedAt?: Date | null;
  /** Proveniencia da perna que chega aqui (5.2). Nula: legado, inferida. */
  legFromKind: string | null;
  legFromDeliveryId: string | null;
  legTargetLatitude: number | null;
  legTargetLongitude: number | null;
  /** A perna gravada existe? (a geometria nao precisa descer para ca). */
  hasRouteGeometry: boolean;
  routeSource: string | null;
  routeDurationSec: number | null;
  /** A volta gravada nesta parada existe? */
  hasReturnGeometry: boolean;
  returnRouteSource: string | null;
  returnRouteDurationSec: number | null;
}

export interface ProgressRunHead {
  dispatchedAt: Date;
  planRevision: number;
  planAppliedAt: Date | null;
  planStartState: string | null;
  /** Presenca registrada (ou relatada) da corrida: a volta acabou. */
  returnedAt: Date | null;
  courierReportedReturnAt: Date | null;
  closedAt: Date | null;
}

/** O ponto de partida do replanejamento aplicado (revisao >= 2). */
export interface ProgressStartPoint {
  kind: 'STORE' | 'STOP' | 'POINT';
  deliveryId?: string;
  at: string;
}

export type ProgressAnchor =
  { kind: 'STORE' } | { kind: 'STOP'; deliveryId: string } | { kind: 'POINT' };

export type ProgressReferenceKind =
  'STORE_DEPARTURE' | 'STOP_COMPLETED' | 'REPLAN_START';

export type ProgressStartsAtBasis =
  | 'DEPARTURE'
  | 'STOP_COMPLETED'
  | 'REPLAN_APPLIED'
  | 'GPS_OBSERVED'
  /** O plano mudou depois do fato (parada cancelada no caminho). */
  | 'PLAN_CHANGED';

export type ProgressDivergence =
  | 'ORDER_DIFFERS'
  | 'STOP_REMOVED'
  | 'ADDRESS_CHANGED'
  | 'LEG_ORIGIN_UNKNOWN'
  | 'RETURN_ORIGIN_CHANGED';

export interface RunProgress {
  planRevision: number;
  reference: {
    kind: ProgressReferenceKind;
    deliveryId?: string;
    at: string;
  };
  next: { kind: 'STOP'; deliveryId: string } | { kind: 'RETURN' } | null;
  activeLeg: null | {
    kind: 'TO_STOP' | 'RETURN';
    toDeliveryId: string | null;
    from: { kind: 'STORE' | 'STOP' | 'POINT'; deliveryId?: string };
    startsAt: string | null;
    startsAtBasis: ProgressStartsAtBasis | null;
    /** Qual coluna de qual parada desenha a perna; nula = pendente. */
    geometry: { deliveryId: string; column: 'route' | 'return' } | null;
    geometryQuality: 'ROUTED' | 'STRAIGHT' | 'NONE';
    durationSec: number | null;
    positionState: 'ON_PLAN' | 'UNCERTAIN';
  };
  removed: Array<{
    deliveryId: string;
    reason: 'CANCELLED' | 'UNASSIGNED';
    visited: boolean;
    goodsOnBoard: boolean;
  }>;
  divergence: ProgressDivergence[];
  needsReview: boolean;
  returnEstimate: {
    fromDeliveryId: string | null;
    dueAt: string | null;
    basis: 'ROUTER' | 'PENDING' | 'UNKNOWN_ORIGIN';
  } | null;
}

/** Endereco corrigido: a perna medida chega a mais de 50 m da casa de agora. */
export const ADDRESS_CHANGED_METERS = 50;

const ROUTED = new Set(['mapbox', 'osrm']);

/** A conclusao fisica: a mais cedo entre a baixa e o relato. Nunca `settledAt`. */
export function completionOf(stop: ProgressStop): Date | null {
  if (stop.status !== 'DELIVERED') return null;
  const stamps = [stop.deliveredAt, stop.courierReportedDeliveredAt].filter(
    (value): value is Date => value instanceof Date,
  );
  if (stamps.length === 0) return null;
  return stamps.reduce((a, b) => (a.getTime() <= b.getTime() ? a : b));
}

/**
 * Aberta = ainda na rua PARA SER ENTREGUE, sem relato. A tentativa encerrada
 * pela loja (4.5, `attemptEndedAt`) nao e aberta: a comida volta na moto, a
 * parada nao e a proxima, nao segura a volta da corrida nem entra num
 * replanejamento. Se o cliente aparecer, o "Entreguei" vence e limpa a marca
 * (D9) — ai ela ja e fato, nao destino. (Juncao do 4.5 com o 5.3: antes dela o
 * "sobrou alguem na rua?" do 4.5 e a referencia do 5.3 davam respostas
 * diferentes para a mesma corrida.)
 */
function isOpen(stop: ProgressStop): boolean {
  return (
    stop.status === 'DISPATCHED' &&
    stop.courierReportedDeliveredAt === null &&
    (stop.attemptEndedAt ?? null) === null
  );
}

/** Quando a parada deixou de ser destino sem visita: cancelada ou encerrada. */
function leftPlanAt(stop: ProgressStop): Date | null {
  if (stop.status === 'CANCELLED' && stop.cancelledAt) return stop.cancelledAt;
  return stop.attemptEndedAt ?? null;
}

/** Saiu da corrida depois da saida da loja (cancelada na rua). */
function removedAfterDeparture(stop: ProgressStop): boolean {
  return stop.status === 'CANCELLED' && stop.dispatchedAt !== null;
}

function byPlan(a: ProgressStop, b: ProgressStop): number {
  return (
    (a.routeSeq ?? Number.MAX_SAFE_INTEGER) -
      (b.routeSeq ?? Number.MAX_SAFE_INTEGER) || a.id.localeCompare(b.id)
  );
}

function sameAnchor(a: ProgressAnchor, b: ProgressAnchor): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === 'STOP' && b.kind === 'STOP') {
    return a.deliveryId === b.deliveryId;
  }
  // Dois pontos observados nunca sao "o mesmo" por tipo: so a perna gravada
  // pelo replanejamento que partiu DAQUELE ponto sai dele (ver `legFrom`).
  return a.kind === 'STORE';
}

function metersBetween(
  aLat: number,
  aLng: number,
  bLat: number,
  bLng: number,
): number {
  const rad = Math.PI / 180;
  const dLat = (bLat - aLat) * rad;
  const dLng = (bLng - aLng) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(aLat * rad) * Math.cos(bLat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

function quality(source: string | null): 'ROUTED' | 'STRAIGHT' | 'NONE' {
  if (source && ROUTED.has(source)) return 'ROUTED';
  if (source === 'straight') return 'STRAIGHT';
  return 'NONE';
}

/**
 * A origem da volta de uma parada. Linha anterior ao 5.2 nao tem
 * `returnRouteSource`: herda a fonte da propria perna (o mesmo roteirizador
 * mediu as duas no despacho).
 */
function returnSourceOf(stop: ProgressStop): string | null {
  return stop.returnRouteSource ?? stop.routeSource;
}

export function computeRunProgress(input: {
  run: ProgressRunHead;
  stops: readonly ProgressStop[];
  /** O ponto de partida do replanejamento em vigor (revisao >= 2). */
  startPoint?: ProgressStartPoint | null;
  /** As paradas da revisao em vigor: quem sumiu da corrida aparece aqui. */
  planStopIds?: readonly string[] | null;
}): RunProgress {
  const { run } = input;
  const chain = [...input.stops].sort(byPlan);
  const byId = new Map(chain.map((stop) => [stop.id, stop]));

  // ------------------------------------------------------------------
  // A cadeia do plano: de onde sai a perna de cada parada. Explicita (5.2)
  // ou inferida pela ordem, com as canceladas mantidas no lugar.
  // ------------------------------------------------------------------
  const legFrom = new Map<string, ProgressAnchor>();
  chain.forEach((stop, index) => {
    if (stop.legFromKind === 'STORE') {
      legFrom.set(stop.id, { kind: 'STORE' });
    } else if (stop.legFromKind === 'STOP' && stop.legFromDeliveryId) {
      legFrom.set(stop.id, {
        kind: 'STOP',
        deliveryId: stop.legFromDeliveryId,
      });
    } else if (stop.legFromKind === 'POINT') {
      legFrom.set(stop.id, { kind: 'POINT' });
    } else {
      const previous = chain[index - 1];
      legFrom.set(
        stop.id,
        previous
          ? { kind: 'STOP', deliveryId: previous.id }
          : { kind: 'STORE' },
      );
    }
  });

  // ------------------------------------------------------------------
  // 1. A REFERENCIA: o fato mais recente. Empate: replanejamento, depois
  //    entrega, depois saida.
  // ------------------------------------------------------------------
  type Ref = {
    kind: ProgressReferenceKind;
    at: Date;
    anchor: ProgressAnchor;
    deliveryId?: string;
    rank: number;
  };
  const candidates: Ref[] = [
    {
      kind: 'STORE_DEPARTURE',
      at: run.dispatchedAt,
      anchor: { kind: 'STORE' },
      rank: 0,
    },
  ];
  for (const stop of chain) {
    const done = completionOf(stop);
    if (done) {
      candidates.push({
        kind: 'STOP_COMPLETED',
        at: done,
        anchor: { kind: 'STOP', deliveryId: stop.id },
        deliveryId: stop.id,
        rank: 1,
      });
    }
  }
  const replanStart =
    run.planRevision > 1 && input.startPoint
      ? new Date(input.startPoint.at)
      : null;
  if (
    input.startPoint &&
    replanStart &&
    Number.isFinite(replanStart.getTime())
  ) {
    const sp = input.startPoint;
    candidates.push({
      kind: 'REPLAN_START',
      at: replanStart,
      anchor:
        sp.kind === 'STOP' && sp.deliveryId
          ? { kind: 'STOP', deliveryId: sp.deliveryId }
          : sp.kind === 'POINT'
            ? { kind: 'POINT' }
            : { kind: 'STORE' },
      ...(sp.kind === 'STOP' && sp.deliveryId
        ? { deliveryId: sp.deliveryId }
        : {}),
      rank: 2,
    });
  }
  // CONCLUIR PROVA TER SAIDO: com alguma parada concluida, a saida da loja
  // deixa de concorrer — um carimbo de saida posterior a uma entrega (relogio
  // de outra fonte, linha antiga) nao pode desfazer o fato de que a moto ja
  // esteve na casa.
  const anyCompleted = candidates.some(
    (item) => item.kind === 'STOP_COMPLETED',
  );
  const reference = candidates
    .filter((item) => !(anyCompleted && item.kind === 'STORE_DEPARTURE'))
    // Empate de hora: replanejamento vence entrega, que vence saida; entre
    // duas entregas no mesmo instante, a mais adiante no plano (os candidatos
    // entram na ordem da cadeia).
    .reduce((best, item) =>
      item.at.getTime() > best.at.getTime() ||
      (item.at.getTime() === best.at.getTime() && item.rank >= best.rank)
        ? item
        : best,
    );

  // ------------------------------------------------------------------
  // Removidas: canceladas depois da saida (mantem `runId`) e as que o plano
  // tinha e sairam da corrida (desatribuidas).
  // ------------------------------------------------------------------
  const presence =
    run.returnedAt ?? run.courierReportedReturnAt ?? run.closedAt;
  const removed: RunProgress['removed'] = chain
    .filter(removedAfterDeparture)
    .map((stop) => ({
      deliveryId: stop.id,
      reason: 'CANCELLED' as const,
      visited: stop.arrivedAt !== null,
      goodsOnBoard: stop.returnedAt === null && presence === null,
    }));
  for (const id of input.planStopIds ?? []) {
    if (!byId.has(id)) {
      removed.push({
        deliveryId: id,
        reason: 'UNASSIGNED',
        visited: false,
        goodsOnBoard: false,
      });
    }
  }

  // ------------------------------------------------------------------
  // 2. O PROXIMO: a primeira aberta na ordem do plano; sem aberta, a volta;
  //    com a presenca registrada, nada.
  // ------------------------------------------------------------------
  const open = chain.filter(isOpen);
  const next: RunProgress['next'] =
    presence !== null
      ? null
      : open.length > 0
        ? { kind: 'STOP', deliveryId: open[0].id }
        : { kind: 'RETURN' };

  // ------------------------------------------------------------------
  // Para onde o plano mandava a pessoa logo depois de R: a primeira parada
  // da cadeia depois da ancora que ainda estava aberta no instante de R.
  // ------------------------------------------------------------------
  const openAt = (stop: ProgressStop, at: Date) => {
    const done = completionOf(stop);
    if (done && done.getTime() <= at.getTime()) return false;
    // Cancelada, ou com a tentativa encerrada pela loja (4.5), antes de R: ja
    // nao era destino no instante de R.
    const left = leftPlanAt(stop);
    if (left && left.getTime() <= at.getTime()) return false;
    return stop.dispatchedAt !== null;
  };
  const headingAfter = (
    anchor: ProgressAnchor,
    at: Date,
  ): ProgressStop | 'RETURN' | 'UNKNOWN' => {
    let startIndex: number;
    if (anchor.kind === 'STORE') startIndex = 0;
    else if (anchor.kind === 'STOP') {
      const index = chain.findIndex((stop) => stop.id === anchor.deliveryId);
      if (index < 0) return 'UNKNOWN';
      startIndex = index + 1;
    } else return 'UNKNOWN';
    for (const stop of chain.slice(startIndex)) {
      if (openAt(stop, at)) return stop;
    }
    return 'RETURN';
  };

  // ------------------------------------------------------------------
  // 3 e 4. A PERNA ATIVA, a geometria aceita e o relogio dela.
  // ------------------------------------------------------------------
  let activeLeg: RunProgress['activeLeg'] = null;
  const anchor = reference.anchor;
  const fromDto: {
    kind: 'STORE' | 'STOP' | 'POINT';
    deliveryId?: string;
  } =
    anchor.kind === 'STOP'
      ? { kind: 'STOP', deliveryId: anchor.deliveryId }
      : { kind: anchor.kind };

  const clock = (target: ProgressStop | 'RETURN') => {
    if (reference.kind === 'REPLAN_START') {
      const onPlan = run.planStartState === 'ON_PLAN';
      const startedAt = onPlan
        ? reference.at
        : (run.planAppliedAt ?? reference.at);
      return {
        positionState: onPlan ? ('ON_PLAN' as const) : ('UNCERTAIN' as const),
        startsAt: startedAt,
        basis: onPlan
          ? anchor.kind === 'POINT'
            ? ('GPS_OBSERVED' as const)
            : reference.at.getTime() === run.dispatchedAt.getTime() &&
                anchor.kind === 'STORE'
              ? ('DEPARTURE' as const)
              : ('STOP_COMPLETED' as const)
          : ('REPLAN_APPLIED' as const),
      };
    }
    const heading = headingAfter(anchor, reference.at);
    const same =
      (target === 'RETURN' && heading === 'RETURN') ||
      (target !== 'RETURN' &&
        heading !== 'RETURN' &&
        heading !== 'UNKNOWN' &&
        heading.id === target.id);
    if (same) {
      return {
        positionState: 'ON_PLAN' as const,
        startsAt: reference.at,
        basis:
          reference.kind === 'STORE_DEPARTURE'
            ? ('DEPARTURE' as const)
            : ('STOP_COMPLETED' as const),
      };
    }
    // O plano mudou depois de R: o relogio conta de quando mudou (a parada
    // para onde ia foi cancelada, ou a loja encerrou a tentativa nela — 4.5),
    // nunca antes de R.
    const changedAt =
      heading !== 'RETURN' && heading !== 'UNKNOWN'
        ? (leftPlanAt(heading) ?? reference.at)
        : reference.at;
    return {
      positionState: 'UNCERTAIN' as const,
      startsAt:
        changedAt.getTime() > reference.at.getTime() ? changedAt : reference.at,
      basis:
        changedAt.getTime() > reference.at.getTime()
          ? ('PLAN_CHANGED' as const)
          : reference.kind === 'STORE_DEPARTURE'
            ? ('DEPARTURE' as const)
            : ('STOP_COMPLETED' as const),
    };
  };

  const divergence = new Set<ProgressDivergence>();
  let returnEstimate: RunProgress['returnEstimate'] = null;

  if (next?.kind === 'STOP') {
    const target = byId.get(next.deliveryId) as ProgressStop;
    const plannedFrom = legFrom.get(target.id) ?? { kind: 'STORE' as const };
    const addressMoved =
      target.legTargetLatitude !== null &&
      target.legTargetLongitude !== null &&
      metersBetween(
        target.legTargetLatitude,
        target.legTargetLongitude,
        target.latitude,
        target.longitude,
      ) > ADDRESS_CHANGED_METERS;
    const pointLeg =
      anchor.kind === 'POINT' &&
      plannedFrom.kind === 'POINT' &&
      reference.kind === 'REPLAN_START';
    const accepted =
      target.hasRouteGeometry &&
      !addressMoved &&
      (sameAnchor(plannedFrom, anchor) || pointLeg);
    const time = clock(target);
    activeLeg = {
      kind: 'TO_STOP',
      toDeliveryId: target.id,
      from: fromDto,
      startsAt: time.startsAt.toISOString(),
      startsAtBasis: time.basis,
      geometry: accepted ? { deliveryId: target.id, column: 'route' } : null,
      geometryQuality: accepted ? quality(target.routeSource) : 'NONE',
      durationSec: accepted ? target.routeDurationSec : null,
      positionState: time.positionState,
    };
  } else if (next?.kind === 'RETURN') {
    const end =
      anchor.kind === 'STOP' ? byId.get(anchor.deliveryId) : undefined;
    const accepted = Boolean(end?.hasReturnGeometry);
    const time = clock('RETURN');
    const source = end ? returnSourceOf(end) : null;
    // Linha anterior ao 5.2 com a volta gravada e sem fonte nenhuma: vale o
    // que o V2 sempre supos, volta medida pelo roteirizador do despacho.
    const q = accepted
      ? source === null
        ? 'ROUTED'
        : quality(source)
      : 'NONE';
    activeLeg = {
      kind: 'RETURN',
      toDeliveryId: null,
      from: fromDto,
      startsAt: time.startsAt.toISOString(),
      startsAtBasis: time.basis,
      geometry:
        accepted && end ? { deliveryId: end.id, column: 'return' } : null,
      geometryQuality: q,
      durationSec: accepted && end ? end.returnRouteDurationSec : null,
      positionState: time.positionState,
    };
    if (!end) {
      returnEstimate = {
        fromDeliveryId: null,
        dueAt: null,
        basis: 'UNKNOWN_ORIGIN',
      };
    } else if (q === 'ROUTED' && end.returnRouteDurationSec !== null) {
      returnEstimate = {
        fromDeliveryId: end.id,
        dueAt: new Date(
          time.startsAt.getTime() + end.returnRouteDurationSec * 1_000,
        ).toISOString(),
        basis: 'ROUTER',
      };
    } else {
      returnEstimate = {
        fromDeliveryId: end.id,
        dueAt: null,
        basis: 'PENDING',
      };
    }
    // A volta planejada saia da ULTIMA parada do plano. Terminar em outra
    // casa muda a origem — e a volta da ultima nunca e usada.
    const plannedLast = chain[chain.length - 1];
    if (end && plannedLast && plannedLast.id !== end.id) {
      divergence.add('RETURN_ORIGIN_CHANGED');
    }
  }

  // ------------------------------------------------------------------
  // 5. DIVERGENCIAS.
  // ------------------------------------------------------------------
  const position = new Map(chain.map((stop, index) => [stop.id, index]));
  const firstOpen = open[0];
  if (
    firstOpen &&
    chain.some(
      (stop) =>
        completionOf(stop) !== null &&
        (position.get(stop.id) ?? 0) > (position.get(firstOpen.id) ?? 0),
    )
  ) {
    divergence.add('ORDER_DIFFERS');
  }
  // PARADA TIRADA QUE O PLANO EM VIGOR AINDA ESPERAVA. Depois de um
  // replanejamento que ja a deixou de fora, ela continua em `removed` (a
  // mercadoria, o portal), mas deixa de ser divergencia: a revisao nova ja
  // decidiu sobre ela. Sem a lista do plano (linha antiga), qualquer tirada.
  const planIds = input.planStopIds ? new Set(input.planStopIds) : null;
  if (removed.some((item) => !planIds || planIds.has(item.deliveryId))) {
    divergence.add('STOP_REMOVED');
  }
  for (const stop of open) {
    if (
      stop.legTargetLatitude !== null &&
      stop.legTargetLongitude !== null &&
      metersBetween(
        stop.legTargetLatitude,
        stop.legTargetLongitude,
        stop.latitude,
        stop.longitude,
      ) > ADDRESS_CHANGED_METERS
    ) {
      divergence.add('ADDRESS_CHANGED');
    }
    const from = legFrom.get(stop.id);
    if (from?.kind === 'STOP' && !byId.has(from.deliveryId)) {
      divergence.add('LEG_ORIGIN_UNKNOWN');
    }
  }

  const divergenceList = [...divergence];
  return {
    planRevision: run.planRevision,
    reference: {
      kind: reference.kind,
      ...(reference.deliveryId ? { deliveryId: reference.deliveryId } : {}),
      at: reference.at.toISOString(),
    },
    next,
    activeLeg,
    removed,
    divergence: divergenceList,
    needsReview: next !== null && divergenceList.length > 0,
    returnEstimate,
  };
}
