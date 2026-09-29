/**
 * O DOCUMENTO DO PLANO DA CORRIDA (Entregas V3 5.2).
 *
 * Uma revisao do plano (`DeliveryRunPlanRevision`) guarda o que foi publicado
 * ao entregador: a sequencia, as pernas com a geometria e o ponto de partida.
 * Este modulo e PURO: monta o documento, sem banco. A revisao 1 nasce no
 * despacho; as seguintes (5.5) usam os mesmos tipos.
 *
 * CONVENCAO DE COORDENADAS: toda geometria aqui e `[lng, lat]` (a do
 * roteirizador e das colunas `routeGeometry`/`returnGeometry`). Ponto isolado
 * (`startPoint`) e `{lat, lng}` nomeado, nunca par posicional.
 */

/** Par `[lng, lat]` — a ordem do GeoJSON e do roteirizador. */
export type LngLatPair = readonly [lng: number, lat: number] & {
  readonly __order?: 'lng,lat';
};

export type PlanReason =
  | 'DISPATCH'
  | 'STOP_CANCELLED'
  | 'ADDRESS_CORRECTED'
  | 'FAILED_ATTEMPT'
  | 'GOODS_RETURN'
  | 'ORDER_DIFFERS'
  | 'OPERATOR';

export type PlanAnchor =
  { kind: 'STORE' } | { kind: 'STOP'; deliveryId: string } | { kind: 'POINT' };

export type PlanLegTarget =
  | { kind: 'STOP'; deliveryId: string }
  | {
      kind: 'STORE';
    };

export type PlanGeometrySource = 'mapbox' | 'osrm' | 'straight' | 'unavailable';

export type PlanEstimateBasis = 'ROUTER' | 'STRAIGHT_LINE_ESTIMATE' | 'NONE';

export interface PlanStartPoint {
  kind: 'STORE' | 'STOP' | 'POINT';
  deliveryId?: string;
  /** Hora do fato (ou da observacao GPS) em que o plano parte. ISO. */
  at: string;
  ageSec?: number;
  accuracyMeters?: number | null;
  /** So em POINT: a posicao observada, nomeada (nunca par posicional). */
  lat?: number;
  lng?: number;
}

export interface PlanSequenceItem {
  deliveryId: string;
  code: string;
  attemptNo: number;
  /** 1..n na ordem do plano. */
  sequence: number;
}

export interface PlanLeg {
  from: PlanAnchor;
  to: PlanLegTarget;
  geometry: LngLatPair[] | null;
  geometrySource: PlanGeometrySource;
  durationSec: number | null;
  distanceMeters: number | null;
  estimateBasis: PlanEstimateBasis;
}

/** A perna como o roteirizador a devolveu (ou nada). */
export interface MeasuredLeg {
  geometry: ReadonlyArray<readonly [number, number]> | null;
  source: string;
  durationSec: number;
  distanceMeters: number;
}

/**
 * `straight` e a queda do roteirizador (dois pontos, haversine): NAO e rua, e
 * a estimativa dela e de linha reta. Fonte desconhecida vira `unavailable`.
 */
export function planLegFromMeasurement(
  from: PlanAnchor,
  to: PlanLegTarget,
  measured: MeasuredLeg | null,
): PlanLeg {
  if (!measured) {
    return {
      from,
      to,
      geometry: null,
      geometrySource: 'unavailable',
      durationSec: null,
      distanceMeters: null,
      estimateBasis: 'NONE',
    };
  }
  const source: PlanGeometrySource =
    measured.source === 'mapbox' ||
    measured.source === 'osrm' ||
    measured.source === 'straight'
      ? measured.source
      : 'unavailable';
  const routed = source === 'mapbox' || source === 'osrm';
  return {
    from,
    to,
    geometry:
      routed && measured.geometry
        ? measured.geometry.map(
            (ponto) => [ponto[0], ponto[1]] as unknown as LngLatPair,
          )
        : null,
    geometrySource: source,
    durationSec: measured.durationSec,
    distanceMeters: measured.distanceMeters,
    estimateBasis: routed
      ? 'ROUTER'
      : source === 'straight'
        ? 'STRAIGHT_LINE_ESTIMATE'
        : 'NONE',
  };
}

export interface DispatchPlanStop {
  id: string;
  code: string;
  /** A tentativa DESTA saida (a anterior + 1). */
  attemptNo: number;
  leg: MeasuredLeg;
}

export interface DispatchPlanDocument {
  revision: 1;
  baseRevision: 0;
  state: 'APPLIED';
  reason: 'DISPATCH';
  startPoint: PlanStartPoint;
  sequence: PlanSequenceItem[];
  legs: PlanLeg[];
}

/**
 * A REVISAO 1: o plano que o despacho mediu. Sai da loja na hora da saida,
 * passa pelas paradas na ordem da corrida e volta da ultima. A geometria so
 * entra quando e rua: a linha reta do roteirizador fica com `geometry: null` e
 * `estimateBasis: STRAIGHT_LINE_ESTIMATE` — as colunas da parada continuam com
 * os dois pontos, como sempre, e a leitura sabe que nao e rua pela fonte.
 */
export function buildDispatchPlanDocument(input: {
  departedAt: Date;
  stops: readonly DispatchPlanStop[];
  returnLeg: MeasuredLeg | null;
}): DispatchPlanDocument {
  const legs: PlanLeg[] = input.stops.map((stop, index) =>
    planLegFromMeasurement(
      index === 0
        ? { kind: 'STORE' }
        : { kind: 'STOP', deliveryId: input.stops[index - 1].id },
      { kind: 'STOP', deliveryId: stop.id },
      stop.leg,
    ),
  );
  const last = input.stops[input.stops.length - 1];
  if (last) {
    legs.push(
      planLegFromMeasurement(
        { kind: 'STOP', deliveryId: last.id },
        { kind: 'STORE' },
        input.returnLeg,
      ),
    );
  }
  return {
    revision: 1,
    baseRevision: 0,
    state: 'APPLIED',
    reason: 'DISPATCH',
    startPoint: { kind: 'STORE', at: input.departedAt.toISOString() },
    sequence: input.stops.map((stop, index) => ({
      deliveryId: stop.id,
      code: stop.code,
      attemptNo: stop.attemptNo,
      sequence: index + 1,
    })),
    legs,
  };
}
