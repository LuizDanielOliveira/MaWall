export const TRACKING_CONSENT_VERSION = "2026-09-22";
export type CourierTracking = {
  enabled: boolean;
  consentVersion: string;
  acceptedAt: string | null;
  retentionDays: number;
};
export type JourneyPoint = { lat: number; lng: number };
export type JourneyLeg = {
  segments: [number, number][][];
  meters: number;
  samples: number;
  gaps: number;
  limited: boolean;
  firstAt: string | null;
  lastAt: string | null;
};
export type CourierJourney = {
  deliveryId: string;
  code: string;
  neighborhood: string | null;
  origin: JourneyPoint | null;
  destination: JourneyPoint | null;
  planned: {
    outbound: [number, number][];
    returning: [number, number][];
    outboundMeters: number | null;
    returnMeters: number | null;
    source: string | null;
  };
  observed: {
    outbound: JourneyLeg;
    returning: JourneyLeg;
    totalMeters: number;
    expiresAt: string | null;
    completeness: "partial" | "none";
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
function record(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    throw new TypeError("journey: object");
  return raw as Record<string, unknown>;
}
function text(raw: unknown): string {
  if (typeof raw !== "string") throw new TypeError("journey: text");
  return raw;
}
function nullableText(raw: unknown): string | null {
  return raw == null ? null : text(raw);
}
function timestamp(raw: unknown): string | null {
  if (raw == null) return null;
  const value = text(raw);
  if (!Number.isFinite(Date.parse(value)))
    throw new TypeError("journey: timestamp");
  return value;
}
function flag(raw: unknown): boolean {
  if (typeof raw !== "boolean") throw new TypeError("journey: boolean");
  return raw;
}
function number(raw: unknown): number {
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw < 0)
    throw new TypeError("journey: number");
  return raw;
}
function point(raw: unknown): JourneyPoint | null {
  if (raw == null) return null;
  const p = record(raw);
  if (
    typeof p.lat !== "number" ||
    typeof p.lng !== "number" ||
    !Number.isFinite(p.lat) ||
    !Number.isFinite(p.lng) ||
    Math.abs(p.lat) > 90 ||
    Math.abs(p.lng) > 180
  )
    throw new TypeError("journey: coordinate");
  return { lat: p.lat, lng: p.lng };
}
function path(raw: unknown): [number, number][] {
  if (!Array.isArray(raw) || raw.length > 2400)
    throw new TypeError("journey: path");
  return raw.map((pair) => {
    if (!Array.isArray(pair) || pair.length !== 2)
      throw new TypeError("journey: pair");
    const p = point({ lat: pair[1], lng: pair[0] })!;
    return [p.lng, p.lat];
  });
}
function leg(raw: unknown): JourneyLeg {
  const v = record(raw);
  if (!Array.isArray(v.segments) || v.segments.length > 1200)
    throw new TypeError("journey: segments");
  const segments = v.segments.map(path);
  if (segments.reduce((sum, p) => sum + p.length, 0) > 1200)
    throw new TypeError("journey: sample limit");
  return {
    segments,
    meters: number(v.meters),
    samples: number(v.samples),
    gaps: number(v.gaps),
    limited: flag(v.limited),
    firstAt: timestamp(v.firstAt),
    lastAt: timestamp(v.lastAt),
  };
}
export function parseTracking(raw: unknown): CourierTracking {
  const v = record(raw);
  return {
    enabled: flag(v.enabled),
    consentVersion: text(v.consentVersion),
    acceptedAt: timestamp(v.acceptedAt),
    retentionDays: number(v.retentionDays),
  };
}
export function parseJourney(raw: unknown): CourierJourney {
  const v = record(raw),
    planned = record(v.planned),
    observed = record(v.observed),
    timeline = record(v.timeline);
  if (
    observed.affectsPay !== false ||
    (observed.completeness !== "none" && observed.completeness !== "partial")
  )
    throw new TypeError("journey: observed policy");
  return {
    deliveryId: text(v.deliveryId),
    code: text(v.code),
    neighborhood: nullableText(v.neighborhood),
    origin: point(v.origin),
    destination: point(v.destination),
    planned: {
      outbound: path(planned.outbound),
      returning: path(planned.returning),
      outboundMeters:
        planned.outboundMeters == null ? null : number(planned.outboundMeters),
      returnMeters:
        planned.returnMeters == null ? null : number(planned.returnMeters),
      source: nullableText(planned.source),
    },
    observed: {
      outbound: leg(observed.outbound),
      returning: leg(observed.returning),
      totalMeters: number(observed.totalMeters),
      expiresAt: timestamp(observed.expiresAt),
      completeness: observed.completeness,
      affectsPay: false,
    },
    timeline: {
      dispatchedAt: timestamp(timeline.dispatchedAt),
      arrivedAt: timestamp(timeline.arrivedAt),
      deliveredAt: timestamp(timeline.deliveredAt),
      reportedReturnAt: timestamp(timeline.reportedReturnAt),
      returnedAt: timestamp(timeline.returnedAt),
    },
  };
}
