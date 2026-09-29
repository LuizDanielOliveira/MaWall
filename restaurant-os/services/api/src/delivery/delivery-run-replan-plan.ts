import { createHash } from 'node:crypto';
import {
  planLegFromMeasurement,
  type MeasuredLeg,
  type PlanAnchor,
  type PlanLeg,
  type PlanLegTarget,
  type PlanReason,
  type PlanSequenceItem,
  type PlanStartPoint,
} from './delivery-run-plan';
import type { RunProgress } from './run-progress';

/**
 * O REPLANEJAMENTO DA CORRIDA — a parte PURA (Entregas V3 5.5).
 *
 * A previa mede e mostra; a aplicacao grava exatamente o que a previa mostrou,
 * se nada do que ela usou mudou. Este modulo nao le banco nem roteirizador:
 *
 *   - `canonicalBasis`/`basisHash`: o que a previa usou (paradas, corrida e o
 *     fato de partida), numa forma canonica e com hash. Uma amostra de GPS
 *     mais nova NAO entra: ela sozinha nao invalida a previa;
 *   - `basisChanges`: o que mudou entre a previa e a aplicacao, em frases que
 *     o operador le (a recusa 409 `DELIVERY_RUN_REPLAN_STALE`);
 *   - `chooseStartPoint`/`planStartState`: de onde o plano novo parte e se a
 *     pessoa ja ia para o mesmo lugar (`ON_PLAN`) ou nao (`UNCERTAIN`);
 *   - `replanEstimates`/`replanRouteSeq`: horarios contra a promessa (que
 *     nunca e reescrita) e a posicao de cada parada mantida na rua.
 *
 * COORDENADAS: pontos isolados sao `{lat, lng}` nomeados; geometria e
 * `[lng, lat]` (a do roteirizador), como em `delivery-run-plan.ts`.
 */

export type ReplanReason = Exclude<PlanReason, 'DISPATCH'>;

export const REPLAN_REASONS: readonly ReplanReason[] = [
  'STOP_CANCELLED',
  'ADDRESS_CORRECTED',
  'FAILED_ATTEMPT',
  'GOODS_RETURN',
  'ORDER_DIFFERS',
  'OPERATOR',
];

export type ReplanStartOption = 'AUTO' | 'LAST_FACT' | 'GPS';

export const REPLAN_START_OPTIONS: readonly ReplanStartOption[] = [
  'AUTO',
  'LAST_FACT',
  'GPS',
];

/** A previa vale 5 minutos (decisao D9). */
export const REPLAN_PREVIEW_TTL_MS = 5 * 60_000;

/** O roteirizador tem 8 s para todas as pernas juntas. */
export const REPLAN_ROUTING_BUDGET_MS = 8_000;

/** GPS so conta como ponto de partida ate 3 min (`COURIER_POSITION_FRESH_MS`). */
export const REPLAN_GPS_FRESH_MS = 3 * 60_000;

// ---------------------------------------------------------------------------
// A base conferida
// ---------------------------------------------------------------------------

type Stamp = Date | null;

export interface ReplanBasisStopInput {
  id: string;
  code: string;
  status: string;
  runId: string | null;
  courierId: string | null;
  attemptNo: number;
  latitude: number;
  longitude: number;
  routeSeq: number | null;
  arrivedAt: Stamp;
  deliveredAt: Stamp;
  courierReportedDeliveredAt: Stamp;
  cancelledAt: Stamp;
}

export interface ReplanBasisRunInput {
  id: string;
  planRevision: number;
  closedAt: Stamp;
  returnedAt: Stamp;
  courierReportedReturnAt: Stamp;
}

export interface ReplanBasisStop {
  id: string;
  code: string;
  status: string;
  runId: string | null;
  courierId: string | null;
  attemptNo: number;
  latitude: number;
  longitude: number;
  routeSeq: number | null;
  arrivedAt: string | null;
  deliveredAt: string | null;
  courierReportedDeliveredAt: string | null;
  cancelledAt: string | null;
}

export interface ReplanBasis {
  runId: string;
  planRevision: number;
  closedAt: string | null;
  returnedAt: string | null;
  courierReportedReturnAt: string | null;
  /** O fato de partida (a referencia R): `KIND:deliveryId:iso`. */
  startFact: string;
  /** Ordenadas por id: a mesma base da a mesma forma, e o mesmo hash. */
  stops: ReplanBasisStop[];
}

const iso = (value: Stamp) => (value ? value.toISOString() : null);

export function startFactOf(reference: RunProgress['reference']): string {
  return `${reference.kind}:${reference.deliveryId ?? ''}:${reference.at}`;
}

export function canonicalBasis(input: {
  run: ReplanBasisRunInput;
  stops: readonly ReplanBasisStopInput[];
  reference: RunProgress['reference'];
}): ReplanBasis {
  return {
    runId: input.run.id,
    planRevision: input.run.planRevision,
    closedAt: iso(input.run.closedAt),
    returnedAt: iso(input.run.returnedAt),
    courierReportedReturnAt: iso(input.run.courierReportedReturnAt),
    startFact: startFactOf(input.reference),
    stops: [...input.stops]
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .map((stop) => ({
        id: stop.id,
        code: stop.code,
        status: stop.status,
        runId: stop.runId,
        courierId: stop.courierId,
        attemptNo: stop.attemptNo,
        latitude: stop.latitude,
        longitude: stop.longitude,
        routeSeq: stop.routeSeq,
        arrivedAt: iso(stop.arrivedAt),
        deliveredAt: iso(stop.deliveredAt),
        courierReportedDeliveredAt: iso(stop.courierReportedDeliveredAt),
        cancelledAt: iso(stop.cancelledAt),
      })),
  };
}

/** Serializacao com chaves em ordem: a mesma base, o mesmo texto. */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  }
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).sort(
      ([a], [b]) => (a < b ? -1 : a > b ? 1 : 0),
    );
    return `{${entries
      .map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`)
      .join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

export function basisHash(basis: ReplanBasis): string {
  return createHash('sha256').update(canonicalJson(basis)).digest('hex');
}

export interface ReplanChange {
  deliveryId?: string;
  field: string;
  before: string | number | null;
  after: string | number | null;
  /** A frase que o operador le. */
  label: string;
}

const STOP_FIELDS: ReadonlyArray<{
  field: keyof ReplanBasisStop;
  label: (code: string, after: ReplanBasisStop) => string;
}> = [
  {
    field: 'status',
    label: (code, after) =>
      after.status === 'DELIVERED'
        ? `${code} foi entregue.`
        : after.status === 'CANCELLED'
          ? `${code} foi cancelada.`
          : `${code} mudou de situação.`,
  },
  { field: 'runId', label: (code) => `${code} saiu desta corrida.` },
  { field: 'courierId', label: (code) => `${code} mudou de entregador.` },
  {
    field: 'attemptNo',
    label: (code) => `${code} ganhou uma nova tentativa.`,
  },
  { field: 'latitude', label: (code) => `O endereço de ${code} mudou.` },
  { field: 'longitude', label: (code) => `O endereço de ${code} mudou.` },
  { field: 'routeSeq', label: (code) => `${code} mudou de posição na rota.` },
  { field: 'arrivedAt', label: (code) => `O entregador chegou em ${code}.` },
  { field: 'deliveredAt', label: (code) => `${code} foi entregue.` },
  {
    field: 'courierReportedDeliveredAt',
    label: (code) => `${code} foi entregue.`,
  },
  { field: 'cancelledAt', label: (code) => `${code} foi cancelada.` },
];

/**
 * O que mudou entre a base da previa e a de agora, uma frase por parada e
 * assunto (a mesma frase nao se repete para a mesma parada).
 */
export function basisChanges(
  before: ReplanBasis,
  after: ReplanBasis,
): ReplanChange[] {
  const changes: ReplanChange[] = [];
  const seen = new Set<string>();
  const push = (change: ReplanChange) => {
    const key = `${change.deliveryId ?? ''}|${change.label}`;
    if (seen.has(key)) return;
    seen.add(key);
    changes.push(change);
  };
  if (before.planRevision !== after.planRevision) {
    push({
      field: 'planRevision',
      before: before.planRevision,
      after: after.planRevision,
      label: `A corrida já tem outro plano (revisão ${after.planRevision}).`,
    });
  }
  for (const field of [
    'closedAt',
    'returnedAt',
    'courierReportedReturnAt',
  ] as const) {
    if (before[field] !== after[field]) {
      push({
        field,
        before: before[field],
        after: after[field],
        label:
          field === 'closedAt'
            ? 'A corrida foi fechada.'
            : 'O entregador já voltou para a loja.',
      });
    }
  }
  const afterById = new Map(after.stops.map((stop) => [stop.id, stop]));
  const beforeIds = new Set(before.stops.map((stop) => stop.id));
  for (const old of before.stops) {
    const now = afterById.get(old.id);
    if (!now) {
      push({
        deliveryId: old.id,
        field: 'runId',
        before: old.runId,
        after: null,
        label: `${old.code} saiu desta corrida.`,
      });
      continue;
    }
    for (const { field, label } of STOP_FIELDS) {
      if (old[field] === now[field]) continue;
      push({
        deliveryId: old.id,
        field,
        before: old[field],
        after: now[field],
        label: label(old.code, now),
      });
    }
  }
  for (const stop of after.stops) {
    if (beforeIds.has(stop.id)) continue;
    push({
      deliveryId: stop.id,
      field: 'runId',
      before: null,
      after: stop.runId,
      label: `${stop.code} entrou nesta corrida.`,
    });
  }
  if (before.startFact !== after.startFact && changes.length === 0) {
    push({
      field: 'startFact',
      before: before.startFact,
      after: after.startFact,
      label: 'Um fato novo mudou de onde a corrida parte.',
    });
  }
  return changes;
}

// ---------------------------------------------------------------------------
// O ponto de partida
// ---------------------------------------------------------------------------

export interface ReplanPoint {
  lat: number;
  lng: number;
}

export interface ChosenStart {
  startPoint: PlanStartPoint & { label: string };
  /** De onde a primeira perna sai, no vocabulario das pernas. */
  anchor: PlanAnchor;
  /** A coordenada de partida; nula quando nao se sabe (loja sem ponto). */
  coords: ReplanPoint | null;
  fromGps: boolean;
  limitations: string[];
}

/**
 * GPS quando fresco (ate 3 min) e mais novo que o ultimo fato; senao o ultimo
 * fato (a ancora da referencia). `LAST_FACT` ignora o GPS; `GPS` sem GPS
 * valido cai no ultimo fato e diz por que.
 */
export function chooseStartPoint(input: {
  option: ReplanStartOption;
  reference: RunProgress['reference'];
  store: ReplanPoint | null;
  stops: ReadonlyMap<string, ReplanPoint & { code: string }>;
  appliedStart: PlanStartPoint | null;
  gps: (ReplanPoint & { at: Date }) | null;
  now: Date;
}): ChosenStart {
  const { reference, now } = input;
  const limitations: string[] = [];
  const referenceMs = Date.parse(reference.at);
  const gps = input.gps;
  const gpsUsable =
    gps !== null &&
    now.getTime() - gps.at.getTime() <= REPLAN_GPS_FRESH_MS &&
    now.getTime() >= gps.at.getTime() &&
    gps.at.getTime() > referenceMs;
  if (input.option !== 'LAST_FACT' && gpsUsable && gps) {
    const ageSec = Math.max(
      0,
      Math.round((now.getTime() - gps.at.getTime()) / 1_000),
    );
    return {
      startPoint: {
        kind: 'POINT',
        at: gps.at.toISOString(),
        ageSec,
        accuracyMeters: null,
        lat: gps.lat,
        lng: gps.lng,
        label: 'Posição atual do entregador (GPS)',
      },
      anchor: { kind: 'POINT' },
      coords: { lat: gps.lat, lng: gps.lng },
      fromGps: true,
      limitations,
    };
  }
  if (input.option === 'GPS') limitations.push('GPS_UNAVAILABLE');
  const ageSec = Math.max(0, Math.round((now.getTime() - referenceMs) / 1_000));
  if (reference.kind === 'STOP_COMPLETED' && reference.deliveryId) {
    const stop = input.stops.get(reference.deliveryId);
    return {
      startPoint: {
        kind: 'STOP',
        deliveryId: reference.deliveryId,
        at: reference.at,
        ageSec,
        accuracyMeters: null,
        label: `Última parada concluída (${stop?.code ?? 'parada'})`,
      },
      anchor: { kind: 'STOP', deliveryId: reference.deliveryId },
      coords: stop ? { lat: stop.lat, lng: stop.lng } : null,
      fromGps: false,
      limitations,
    };
  }
  if (reference.kind === 'REPLAN_START' && input.appliedStart) {
    const applied = input.appliedStart;
    if (applied.kind === 'POINT') {
      const coords =
        typeof applied.lat === 'number' && typeof applied.lng === 'number'
          ? { lat: applied.lat, lng: applied.lng }
          : null;
      return {
        startPoint: {
          kind: 'POINT',
          at: reference.at,
          ageSec,
          accuracyMeters: null,
          ...(coords ? coords : {}),
          label: 'Ponto de partida do plano anterior',
        },
        anchor: { kind: 'POINT' },
        coords,
        fromGps: false,
        limitations,
      };
    }
    if (applied.kind === 'STOP' && applied.deliveryId) {
      const stop = input.stops.get(applied.deliveryId);
      return {
        startPoint: {
          kind: 'STOP',
          deliveryId: applied.deliveryId,
          at: reference.at,
          ageSec,
          accuracyMeters: null,
          label: `Última parada concluída (${stop?.code ?? 'parada'})`,
        },
        anchor: { kind: 'STOP', deliveryId: applied.deliveryId },
        coords: stop ? { lat: stop.lat, lng: stop.lng } : null,
        fromGps: false,
        limitations,
      };
    }
  }
  if (!input.store) limitations.push('STORE_LOCATION_MISSING');
  return {
    startPoint: {
      kind: 'STORE',
      at: reference.at,
      ageSec,
      accuracyMeters: null,
      label: 'Loja',
    },
    anchor: { kind: 'STORE' },
    coords: input.store,
    fromGps: false,
    limitations,
  };
}

/**
 * O PLANO NOVO COMECA NO PLANO? GPS observado: sim, a partir da observacao.
 * Do ultimo fato: so quando, depois dele, o plano em vigor ja mandava a
 * pessoa para o MESMO primeiro destino (e a perna de agora esta no plano).
 * Senao `UNCERTAIN`: nao se sabe onde ela esta, o relogio conta da aplicacao.
 */
export function planStartState(input: {
  fromGps: boolean;
  /** O id da primeira parada mantida, ou `RETURN` quando so resta a volta. */
  firstTarget: string;
  progress: Pick<RunProgress, 'next' | 'activeLeg'>;
}): 'ON_PLAN' | 'UNCERTAIN' {
  if (input.fromGps) return 'ON_PLAN';
  const next = input.progress.next;
  const current =
    next?.kind === 'STOP'
      ? next.deliveryId
      : next?.kind === 'RETURN'
        ? 'RETURN'
        : null;
  return current !== null &&
    current === input.firstTarget &&
    input.progress.activeLeg?.positionState === 'ON_PLAN'
    ? 'ON_PLAN'
    : 'UNCERTAIN';
}

// ---------------------------------------------------------------------------
// Pernas, horarios e posicao na rua
// ---------------------------------------------------------------------------

export interface KeptStop extends ReplanPoint {
  id: string;
  code: string;
  attemptNo: number;
  promisedDeadlineAt: Date | null;
}

/** As pernas na ordem: partida -> 1a mantida -> ... -> ultima -> loja. */
export function replanLegTargets(
  anchor: PlanAnchor,
  keep: readonly KeptStop[],
): Array<{ from: PlanAnchor; to: PlanLegTarget }> {
  const targets: Array<{ from: PlanAnchor; to: PlanLegTarget }> = [];
  let from = anchor;
  for (const stop of keep) {
    targets.push({ from, to: { kind: 'STOP', deliveryId: stop.id } });
    from = { kind: 'STOP', deliveryId: stop.id };
  }
  targets.push({ from, to: { kind: 'STORE' } });
  return targets;
}

export function replanLegs(
  targets: ReadonlyArray<{ from: PlanAnchor; to: PlanLegTarget }>,
  measured: ReadonlyArray<MeasuredLeg | null>,
): PlanLeg[] {
  return targets.map((target, i) =>
    planLegFromMeasurement(target.from, target.to, measured[i] ?? null),
  );
}

export function replanSequence(keep: readonly KeptStop[]): PlanSequenceItem[] {
  return keep.map((stop, i) => ({
    deliveryId: stop.id,
    code: stop.code,
    attemptNo: stop.attemptNo,
    sequence: i + 1,
  }));
}

export interface ReplanEstimate {
  deliveryId: string;
  etaAt: string | null;
  promisedAt: string | null;
  lateSec: number | null;
}

/**
 * O horario de cada parada mantida, somando as pernas a partir do relogio do
 * plano novo. Uma perna sem duracao para a soma: dali em diante, sem horario.
 * A promessa e so lida (`promisedDeadlineAt`), nunca reescrita.
 */
export function replanEstimates(
  legs: readonly PlanLeg[],
  keep: readonly KeptStop[],
  clock: Date,
): { stops: ReplanEstimate[]; returnEtaAt: string | null } {
  let at: number | null = clock.getTime();
  const stops: ReplanEstimate[] = keep.map((stop, i) => {
    const duration = legs[i]?.durationSec ?? null;
    at = at === null || duration === null ? null : at + duration * 1_000;
    const promised = stop.promisedDeadlineAt;
    return {
      deliveryId: stop.id,
      etaAt: at === null ? null : new Date(at).toISOString(),
      promisedAt: promised ? promised.toISOString() : null,
      lateSec:
        at === null || !promised
          ? null
          : Math.max(0, Math.round((at - promised.getTime()) / 1_000)),
    };
  });
  const back = legs[keep.length]?.durationSec ?? null;
  const returnEtaAt =
    at === null || back === null
      ? null
      : new Date(at + back * 1_000).toISOString();
  return { stops, returnEtaAt };
}

/**
 * A POSICAO NA RUA das mantidas: depois de todas as paradas que nao ficam (as
 * concluidas e as tiradas guardam a delas), na ordem do plano novo. Assim a
 * leitura por `routeSeq` continua contando a historia na ordem certa.
 */
export function replanRouteSeq(
  keepIds: readonly string[],
  others: ReadonlyArray<{ routeSeq: number | null }>,
): Map<string, number> {
  const base = others.reduce(
    (max, stop) => Math.max(max, stop.routeSeq ?? 0),
    0,
  );
  return new Map(keepIds.map((id, i) => [id, base + i + 1]));
}
