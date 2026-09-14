import type { PublicStoreStatus } from '../api';

export type StoreAvailability = 'unknown' | 'open' | 'closed' | 'stale';

export type StoreAvailabilityObservation = {
  state: StoreAvailability;
  /** `performance.now()` correspondente ao staleAfter do servidor. */
  staleAt: number | null;
  serverNow: string | null;
  reason: string | null;
  nextOpenAt: string | null;
};

export const UNKNOWN_AVAILABILITY: StoreAvailabilityObservation = {
  state: 'unknown',
  staleAt: null,
  serverNow: null,
  reason: null,
  nextOpenAt: null,
};

/** A published next opening is the evidence that a closed store accepts scheduling. */
export function canScheduleFromClosedStore(observation: StoreAvailabilityObservation): boolean {
  if (observation.state !== 'closed' || observation.reason !== 'CLOSED_BY_SCHEDULE') return false;
  const now = Date.parse(observation.serverNow ?? '');
  const next = Date.parse(observation.nextOpenAt ?? '');
  return Number.isFinite(now) && Number.isFinite(next) && next >= now &&
    next - now <= 7 * 24 * 60 * 60 * 1000;
}

/**
 * Converte o relogio do servidor em DURACAO e usa apenas o relogio monotonic do
 * navegador dali em diante. Um celular duas horas adiantado ou atrasado chega
 * exatamente ao mesmo resultado.
 */
export function observeAvailability(
  response: PublicStoreStatus,
  receivedAt: number,
): StoreAvailabilityObservation {
  if (!response.open) {
    return {
      state: 'closed',
      staleAt: null,
      serverNow: response.serverNow,
      reason: response.reason,
      nextOpenAt: response.nextOpenAt,
    };
  }
  const serverNow = Date.parse(response.serverNow);
  const staleAfter = Date.parse(response.staleAfter);
  if (!Number.isFinite(serverNow) || !Number.isFinite(staleAfter)) {
    return UNKNOWN_AVAILABILITY;
  }
  const freshnessMs = staleAfter - serverNow;
  if (freshnessMs <= 0) {
    return {
      state: 'stale',
      staleAt: receivedAt,
      serverNow: response.serverNow,
      reason: response.reason,
      nextOpenAt: response.nextOpenAt,
    };
  }
  return {
    state: 'open',
    staleAt: receivedAt + freshnessMs,
    serverNow: response.serverNow,
    reason: response.reason,
    nextOpenAt: response.nextOpenAt,
  };
}

export function availabilityAt(
  observation: StoreAvailabilityObservation,
  monotonicNow: number,
): StoreAvailability {
  if (
    observation.state === 'open' &&
    observation.staleAt !== null &&
    monotonicNow >= observation.staleAt
  ) {
    return 'stale';
  }
  return observation.state;
}

export function staleAvailability(
  observation: StoreAvailabilityObservation,
): StoreAvailabilityObservation {
  return observation.state === 'unknown'
    ? observation
    : { ...observation, state: 'stale', staleAt: null };
}
