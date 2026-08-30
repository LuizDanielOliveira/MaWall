export declare const WARM_GESTURES: readonly ["pointerdown", "input"];

export declare function warmOnFirstGesture(
  target: EventTarget,
  warm: () => void,
): () => void;
