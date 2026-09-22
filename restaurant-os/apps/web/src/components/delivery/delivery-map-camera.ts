import type { CameraOptions } from "../../lib/mapbox-gl-loader";

export type DeliveryMapPerspective = "flat" | "tilted";

/** A camera settles gently at both ends; no overshoot or perpetual motion. */
export function deliveryCameraEasing(progress: number): number {
  const time = Math.max(0, Math.min(1, progress));
  return time < 0.5 ? 4 * time ** 3 : 1 - (-2 * time + 2) ** 3 / 2;
}

export function deliveryCameraTransition(reduceMotion: boolean): CameraOptions {
  return {
    duration: reduceMotion ? 0 : 760,
    animate: !reduceMotion,
    easing: deliveryCameraEasing,
    essential: false,
    // Dock padding belongs to this intention, never to future user gestures.
    retainPadding: false,
  };
}

export function deliveryPerspectiveCamera(
  perspective: DeliveryMapPerspective,
  reduceMotion: boolean,
  zoom: number,
  explicitTilt: boolean,
): CameraOptions {
  return {
    ...deliveryCameraTransition(reduceMotion),
    pitch: perspective === "tilted" ? 48 : 0,
    // Only the operator switching on 3D can move closer. Theme/style/polling
    // must never pull the operator back after they explore another area.
    ...(perspective === "tilted" && explicitTilt && zoom < 14.5
      ? { zoom: 14.5 }
      : {}),
  };
}
