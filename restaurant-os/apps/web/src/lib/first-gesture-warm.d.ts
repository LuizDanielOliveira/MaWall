export declare const WARM_GESTURES: readonly ["pointerdown", "input"];

export declare function deferPastGesture(work: () => void): void;

export declare function warmOnFirstGesture(
  target: EventTarget,
  warm: () => void,
  schedule?: (work: () => void) => void,
  acceptGesture?: (event: Event) => boolean,
): () => void;
