export interface ViewportBounds {
  west: number;
  east: number;
  south: number;
  north: number;
}

export function withinViewport(
  lng: number,
  lat: number,
  bounds: ViewportBounds | null,
): boolean {
  if (!bounds) return true;
  const center = (bounds.west + bounds.east) / 2;
  const wrappedLng = lng + 360 * Math.round((center - lng) / 360);
  return (
    wrappedLng >= bounds.west &&
    wrappedLng <= bounds.east &&
    lat >= bounds.south &&
    lat <= bounds.north
  );
}

/** Calculated only for changed geometry, including routes across the date line. */
export function routeBounds(points: [number, number][]): ViewportBounds {
  const bounds = {
    west: Infinity,
    east: -Infinity,
    south: Infinity,
    north: -Infinity,
  };
  let previousLng = points[0]?.[0] ?? 0;
  for (const [lng, lat] of points) {
    const unwrappedLng = lng + 360 * Math.round((previousLng - lng) / 360);
    previousLng = unwrappedLng;
    bounds.west = Math.min(bounds.west, unwrappedLng);
    bounds.east = Math.max(bounds.east, unwrappedLng);
    bounds.south = Math.min(bounds.south, lat);
    bounds.north = Math.max(bounds.north, lat);
  }
  return bounds;
}

/** A conservative test: a partially visible route keeps its progress animated. */
export function routeIntersectsViewport(
  route: ViewportBounds,
  viewport: ViewportBounds | null,
): boolean {
  if (!viewport) return true;
  if (route.north < viewport.south || route.south > viewport.north)
    return false;
  const shift =
    360 *
    Math.round(
      ((viewport.west + viewport.east) / 2 - (route.west + route.east) / 2) /
        360,
    );
  return (
    route.west + shift <= viewport.east && route.east + shift >= viewport.west
  );
}
