import type { MapboxMap } from "../../lib/mapbox-gl-loader";

export const DELIVERY_PREVIEW_TRANSITION_MS = 420;

type PreviewMap = Pick<
  MapboxMap,
  "getLayer" | "setPaintProperty" | "on" | "off"
>;

/** Emphasize the complete planned route; never animate geographic progress. */
export function createDeliveryPreviewHighlight(map: PreviewMap, layer: string) {
  let signature = "";
  let pending: (() => void) | null = null;
  let transitioning = false;
  let disposed = false;

  function cancelPending() {
    if (pending) map.off("render", pending);
    pending = null;
  }

  function paint(duration: number, opacity: number, width: number) {
    if (disposed || !map.getLayer(layer)) return;
    map.setPaintProperty(layer, "line-opacity-transition", {
      duration,
      delay: 0,
    });
    map.setPaintProperty(layer, "line-width-transition", {
      duration,
      delay: 0,
    });
    map.setPaintProperty(layer, "line-opacity", opacity);
    map.setPaintProperty(layer, "line-width", width);
  }

  function settle() {
    if (!pending && !transitioning) return;
    cancelPending();
    transitioning = false;
    paint(0, 0.82, 2);
  }

  return {
    show(
      nextSignature: string,
      { reduceMotion, visible }: { reduceMotion: boolean; visible: boolean },
    ) {
      if (disposed || !map.getLayer(layer)) return;
      if (signature === nextSignature) {
        if (reduceMotion || !visible) settle();
        return;
      }
      cancelPending();
      signature = nextSignature;
      transitioning = false;
      if (reduceMotion || !visible) {
        paint(0, 0.82, 2);
        return;
      }

      paint(0, 0, 1);
      // One rendered frame establishes the start; GL owns the finite transition.
      const reveal = () => {
        if (disposed || pending !== reveal) return;
        cancelPending();
        transitioning = true;
        paint(DELIVERY_PREVIEW_TRANSITION_MS, 0.82, 2);
      };
      pending = reveal;
      map.on("render", reveal);
    },
    clear() {
      settle();
      signature = "";
    },
    dispose() {
      cancelPending();
      disposed = true;
    },
  };
}
