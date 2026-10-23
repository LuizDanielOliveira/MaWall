import {
  COURIER_POSITION_MAX_ACCURACY_METERS,
  COURIER_POSITION_MAX_CLOCK_SKEW_MS,
  COURIER_POSITION_MAX_SAMPLE_AGE_MS,
} from './courier-run';

/** GPS samples describe observed segments, never chargeable or payable distance. */
export const COURIER_TRACKING_CONSENT_VERSION = '2026-09-22';
export const COURIER_TRACE_RETENTION_DAYS = 30;
export const COURIER_TRACE_MAX_POINTS = 1_200;
export const COURIER_TRACE_MAX_GAP_MS = 90_000;

export type JourneyCoordinate = { lat: number; lng: number };
export type CourierTrackingView = {
  enabled: boolean;
  consentVersion: string;
  acceptedAt: string | null;
  retentionDays: number;
};
export type TracePoint = JourneyCoordinate & {
  at: string;
  accuracyMeters: number;
  segment: number;
  consentAt: string;
};
export type TraceLeg = {
  points: TracePoint[];
  meters: number;
  gaps: number;
  limited: boolean;
};
export type TraceLegView = {
  segments: Array<Array<[number, number]>>;
  meters: number;
  samples: number;
  gaps: number;
  limited: boolean;
  firstAt: string | null;
  lastAt: string | null;
};
export type CourierJourneyView = {
  deliveryId: string;
  code: string;
  neighborhood: string | null;
  origin: JourneyCoordinate | null;
  destination: JourneyCoordinate | null;
  planned: {
    outbound: Array<[number, number]>;
    returning: Array<[number, number]>;
    outboundMeters: number | null;
    returnMeters: number | null;
    source: string | null;
  };
  observed: {
    outbound: TraceLegView;
    returning: TraceLegView;
    totalMeters: number;
    expiresAt: string | null;
    /** Sampling can pause or miss streets. This is never an odometer. */
    completeness: 'partial' | 'none';
    affectsPay: false;
  };
  timeline: {
    dispatchedAt: string | null;
    arrivedAt: string | null;
    deliveredAt: string | null;
    reportedReturnAt: string | null;
    returnedAt: string | null;
  };
};

export function journeyCoordinate(
  lat: unknown,
  lng: unknown,
): JourneyCoordinate | null {
  return typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    Math.abs(lat) <= 90 &&
    Math.abs(lng) <= 180 &&
    (lat !== 0 || lng !== 0)
    ? { lat, lng }
    : null;
}

export function distanceBetween(
  a: JourneyCoordinate,
  b: JourneyCoordinate,
): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return (
    6_371_000 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h)))
  );
}

export function readTraceLeg(raw: unknown): TraceLeg {
  if (!raw || typeof raw !== 'object') return emptyTraceLeg();
  const value = raw as Partial<TraceLeg>;
  if (!Array.isArray(value.points)) return emptyTraceLeg();
  const points = value.points
    .slice(0, COURIER_TRACE_MAX_POINTS)
    .filter((point): point is TracePoint =>
      Boolean(
        point &&
        journeyCoordinate(point.lat, point.lng) &&
        Number.isFinite(Date.parse(point.at)) &&
        Number.isFinite(Date.parse(point.consentAt)) &&
        Number.isInteger(point.segment) &&
        point.segment >= 0 &&
        Number.isFinite(point.accuracyMeters) &&
        point.accuracyMeters > 0 &&
        point.accuracyMeters <= 100,
      ),
    );
  return {
    points,
    meters:
      typeof value.meters === 'number' &&
      Number.isFinite(value.meters) &&
      value.meters >= 0
        ? value.meters
        : 0,
    gaps:
      typeof value.gaps === 'number' &&
      Number.isSafeInteger(value.gaps) &&
      value.gaps >= 0
        ? value.gaps
        : 0,
    limited: value.limited === true,
  };
}

export function emptyTraceLeg(): TraceLeg {
  return { points: [], meters: 0, gaps: 0, limited: false };
}

/** The device clock is evidence, not authority: only fresh bounded samples count. */
export function usableTraceSample(
  input: {
    lat: unknown;
    lng: unknown;
    accuracyMeters?: unknown;
    recordedAt?: unknown;
  },
  now: Date,
): (JourneyCoordinate & { at: string; accuracyMeters: number }) | null {
  const point = journeyCoordinate(input.lat, input.lng);
  const at =
    typeof input.recordedAt === 'string'
      ? Date.parse(input.recordedAt)
      : Number.NaN;
  const accuracy = input.accuracyMeters;
  if (
    !point ||
    !Number.isFinite(at) ||
    now.getTime() - at > COURIER_POSITION_MAX_SAMPLE_AGE_MS ||
    at - now.getTime() > COURIER_POSITION_MAX_CLOCK_SKEW_MS ||
    typeof accuracy !== 'number' ||
    !Number.isFinite(accuracy) ||
    accuracy <= 0 ||
    accuracy > COURIER_POSITION_MAX_ACCURACY_METERS
  )
    return null;
  return { ...point, at: new Date(at).toISOString(), accuracyMeters: accuracy };
}

/** Gaps, renewed consent and implausible jumps break the line; none adds km. */
export function appendTracePoint(
  leg: TraceLeg,
  sample: NonNullable<ReturnType<typeof usableTraceSample>>,
  consentAt: string,
): TraceLeg {
  if (leg.points.length >= COURIER_TRACE_MAX_POINTS)
    return { ...leg, limited: true };
  const previous = leg.points.at(-1);
  const elapsed = previous
    ? Date.parse(sample.at) - Date.parse(previous.at)
    : 0;
  if (previous && elapsed < 5_000) return leg;
  const meters = previous ? distanceBetween(previous, sample) : 0;
  const broken = Boolean(
    previous &&
    (previous.consentAt !== consentAt ||
      elapsed > COURIER_TRACE_MAX_GAP_MS ||
      meters / (elapsed / 1_000) > 45),
  );
  // Suppress stationary GPS drift without claiming unobserved distance.
  if (
    previous &&
    !broken &&
    meters <
      Math.max(8, Math.min(previous.accuracyMeters, sample.accuracyMeters))
  )
    return leg;
  const point: TracePoint = {
    ...sample,
    consentAt,
    segment: previous ? previous.segment + (broken ? 1 : 0) : 0,
  };
  return {
    points: [...leg.points, point],
    meters: leg.meters + (previous && !broken ? meters : 0),
    gaps: leg.gaps + (broken ? 1 : 0),
    limited: false,
  };
}

export function traceLegView(leg: TraceLeg): TraceLegView {
  const segments: Array<Array<[number, number]>> = [];
  let lastSegment = -1;
  for (const point of leg.points) {
    if (lastSegment !== point.segment) {
      segments.push([]);
      lastSegment = point.segment;
    }
    segments[segments.length - 1].push([point.lng, point.lat]);
  }
  return {
    segments,
    meters: Math.round(leg.meters),
    samples: leg.points.length,
    gaps: leg.gaps,
    limited: leg.limited,
    firstAt: leg.points[0]?.at ?? null,
    lastAt: leg.points.at(-1)?.at ?? null,
  };
}

export function journeyGeometry(raw: unknown): Array<[number, number]> {
  if (!Array.isArray(raw)) return [];
  const points = raw.filter(
    (p): p is [number, number] =>
      Array.isArray(p) &&
      p.length >= 2 &&
      Boolean(journeyCoordinate(p[1], p[0])),
  );
  if (points.length <= 500) return points.map((p) => [p[0], p[1]]);
  return Array.from({ length: 500 }, (_, i) => {
    const p = points[Math.round((i * (points.length - 1)) / 499)];
    return [p[0], p[1]];
  });
}
