import type { MapboxMap } from "../../lib/mapbox-gl-loader";

/** Theme changes are paint updates, never a new GeoJSON payload. */
export function mapColorExpression(
  property: string,
  entries: readonly (readonly [string | number, string])[],
  fallback: string,
): string | unknown[] {
  return entries.length
    ? [
        "match",
        ["get", property],
        ...entries.flatMap(([key, color]) => [key, color]),
        fallback,
      ]
    : fallback;
}

/** Only successful writes to an existing layer are remembered. The owner clears
 * this after style.load/context restoration, because SDK layers then change. */
export function createMapPaintWriter() {
  let owner: MapboxMap | null = null;
  const written = new Map<string, string>();
  return {
    clear() {
      owner = null;
      written.clear();
    },
    set(map: MapboxMap, layer: string, property: string, value: unknown) {
      if (owner !== map) {
        owner = map;
        written.clear();
      }
      if (!map.getLayer(layer)) return;
      const key = `${layer}:${property}`;
      const signature = JSON.stringify(value);
      if (written.get(key) === signature) return;
      map.setPaintProperty(layer, property, value);
      written.set(key, signature);
    },
  };
}
