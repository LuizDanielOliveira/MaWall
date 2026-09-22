/** Structural subset of the journey DTO; the browser never imports API code. */
export type JourneyMapGeometry = {
  origin: { lat: number; lng: number } | null;
  destination: { lat: number; lng: number } | null;
  planned: {
    outbound: ReadonlyArray<readonly [number, number]>;
    returning: ReadonlyArray<readonly [number, number]>;
  };
  observed: {
    outbound: {
      segments: ReadonlyArray<ReadonlyArray<readonly [number, number]>>;
    };
    returning: {
      segments: ReadonlyArray<ReadonlyArray<readonly [number, number]>>;
    };
  };
};

export type JourneyMapOptions = {
  leg: "all" | "outbound" | "returning";
  source: "planned" | "observed";
  token: string | null;
  dark?: boolean;
};

type Coordinate = readonly [number, number];
type Segment = { points: Coordinate[]; returning: boolean };
const MAX_URL_LENGTH = 8_192;
const MAX_SEGMENTS = 128;
const MAX_INPUT_POINTS = 20_000;
const MAX_DISPLAY_POINTS = 400;
const MERCATOR_LATITUDE = 85.0511;

function validCoordinate(point: unknown): point is Coordinate {
  return (
    Array.isArray(point) &&
    point.length === 2 &&
    typeof point[0] === "number" &&
    typeof point[1] === "number" &&
    Number.isFinite(point[0]) &&
    Number.isFinite(point[1]) &&
    Math.abs(point[0]) <= 180 &&
    Math.abs(point[1]) <= MERCATOR_LATITUDE
  );
}

/** Sampling is for an image only: it neither joins gaps nor measures distance. */
function sample(
  points: readonly Coordinate[],
  limit: number,
): readonly Coordinate[] {
  if (points.length <= limit) return points;
  return Array.from(
    { length: limit },
    (_, index) =>
      points[Math.round((index * (points.length - 1)) / (limit - 1))],
  );
}

function encodeDelta(delta: number): string {
  let value = delta < 0 ? ~(delta << 1) : delta << 1;
  let encoded = "";
  while (value >= 0x20) {
    encoded += String.fromCharCode(((value & 0x1f) | 0x20) + 63);
    value >>>= 5;
  }
  return encoded + String.fromCharCode(value + 63);
}

/** Mapbox paths use Google's encoded polyline format, latitude first, precision 5. */
function encodePolyline(points: readonly Coordinate[]): string {
  let lat = 0;
  let lng = 0;
  let encoded = "";
  for (const point of points) {
    const nextLat = Math.round(point[1] * 100_000);
    const nextLng = Math.round(point[0] * 100_000);
    encoded += encodeDelta(nextLat - lat) + encodeDelta(nextLng - lng);
    lat = nextLat;
    lng = nextLng;
  }
  return encodeURIComponent(encoded);
}

function pin(
  point: JourneyMapGeometry["origin"],
  label: "a" | "b",
): string | null {
  if (!point || !validCoordinate([point.lng, point.lat])) return null;
  return `pin-s-${label}+${label === "a" ? "059669" : "e11d48"}(${point.lng.toFixed(5)},${point.lat.toFixed(5)})`;
}

/**
 * Pure URL builder. Render with referrerPolicy="origin" so the private portal
 * path is never sent to Mapbox, while URL-restricted public tokens still work.
 * https://docs.mapbox.com/api/maps/static-images/
 */
export function buildJourneyMapUrl(
  journey: JourneyMapGeometry,
  options: JourneyMapOptions,
): string | null {
  const { token } = options;
  if (
    typeof token !== "string" ||
    token.length > 1_024 ||
    !/^pk\.[A-Za-z0-9._-]+$/.test(token)
  )
    return null;
  if (options.source !== "planned" && options.source !== "observed")
    return null;
  if (!["all", "outbound", "returning"].includes(options.leg)) return null;

  const segments: Segment[] = [];
  let inputPoints = 0;
  for (const leg of ["outbound", "returning"] as const) {
    if (options.leg !== "all" && options.leg !== leg) continue;
    const rawSegments =
      options.source === "observed"
        ? journey.observed?.[leg]?.segments
        : [journey.planned?.[leg]];
    if (!Array.isArray(rawSegments) || rawSegments.length > MAX_SEGMENTS)
      return null;
    for (const raw of rawSegments) {
      if (!Array.isArray(raw)) continue;
      inputPoints += raw.length;
      if (inputPoints > MAX_INPUT_POINTS) return null;
      let current: Coordinate[] | null = null;
      for (const point of raw) {
        if (!validCoordinate(point)) {
          current = null;
          continue;
        }
        if (!current) {
          current = [];
          segments.push({ points: current, returning: leg === "returning" });
          if (segments.length > MAX_SEGMENTS) return null;
        }
        current.push(point);
      }
    }
  }
  // No observed sample means no observed map, even when planned geometry exists.
  if (segments.length === 0) return null;

  const pins = [pin(journey.origin, "a"), pin(journey.destination, "b")].filter(
    (value): value is string => Boolean(value),
  );
  const style = options.dark ? "dark-v11" : "streets-v12";
  const base = `https://api.mapbox.com/styles/v1/mapbox/${style}/static/`;
  const query = new URLSearchParams({ access_token: token, padding: "42" });
  let limit = Math.max(2, Math.floor(MAX_DISPLAY_POINTS / segments.length));
  while (true) {
    const overlays = segments.map(({ points, returning }) => {
      const color = returning
        ? options.dark
          ? "c4b5fd"
          : "7c3aed"
        : options.dark
          ? "60a5fa"
          : "2563eb";
      if (points.length === 1) {
        return `pin-s+${color}(${points[0][0].toFixed(5)},${points[0][1].toFixed(5)})`;
      }
      const opacity = options.source === "observed" ? "0.95" : "0.65";
      return `path-4+${color}-${opacity}(${encodePolyline(sample(points, limit))})`;
    });
    const url = `${base}${[...overlays, ...pins].join(",")}/auto/640x360@2x?${query.toString()}`;
    if (url.length <= MAX_URL_LENGTH) return url;
    // Preserve every segment and its endpoints; fail rather than bridge/drop gaps.
    if (limit === 2) return null;
    limit = Math.max(2, Math.floor(limit / 2));
  }
}
