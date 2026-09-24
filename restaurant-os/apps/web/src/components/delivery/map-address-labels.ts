import type { MapboxMap } from "../../lib/mapbox-gl-loader";
import mapColorTokens from "../../design-system/v2/map-colors.json";

export const ADDRESS_NUMBER_SOURCE = "mawall-address-numbers";
const SOURCE = ADDRESS_NUMBER_SOURCE;
const LAYER = "mawall-address-numbers-label";

/** Real provider features only. Missing house numbers stay missing; the chosen
 * address is displayed separately, never stamped onto a neighbouring building.
 * https://docs.mapbox.com/data/tilesets/reference/mapbox-streets-v8/#housenum_label
 * Standard exposes no documented house-number configuration property. */
export function applyAddressNumberLabels(map: MapboxMap, dark: boolean): void {
  const style = map.getStyle() as { layers?: Array<{ id: string; "source-layer"?: string; layout?: Record<string, unknown> }> } | null;
  if (style?.layers?.some((layer) => layer.id !== LAYER && layer["source-layer"] === "housenum_label" && layer.layout?.visibility !== "none")) return;
  if (!map.getSource(SOURCE)) {
    map.addSource(SOURCE, { type: "vector", url: "mapbox://mapbox.mapbox-streets-v8" });
  }
  if (!map.getLayer(LAYER)) {
    map.addLayer({
      id: LAYER,
      type: "symbol",
      source: SOURCE,
      "source-layer": "housenum_label",
      slot: "top",
      minzoom: 17,
      layout: {
        "text-field": ["get", "house_num"],
        "text-font": ["DIN Pro Regular", "Arial Unicode MS Regular"],
        "text-size": ["interpolate", ["linear"], ["zoom"], 17, 11, 20, 14],
        "text-padding": 3,
        "text-allow-overlap": false,
        "text-ignore-placement": false,
      },
      paint: { "text-halo-width": 1.5, "text-halo-blur": 0.5 },
    });
  }
  // Mapbox receives concrete colour values, never unresolved CSS variables.
  const colors = mapColorTokens.houseNumber[dark ? "dark" : "light"];
  map.setPaintProperty(LAYER, "text-color", colors.ink);
  map.setPaintProperty(LAYER, "text-halo-color", colors.halo);
}
