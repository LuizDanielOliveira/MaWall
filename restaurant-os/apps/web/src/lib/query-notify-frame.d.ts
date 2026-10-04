export declare function createFrameNotifyScheduler(options?: {
  win?: {
    document?: { visibilityState?: string };
    requestAnimationFrame?: (callback: () => void) => number;
    cancelAnimationFrame?: (handle: number) => void;
    setTimeout: (callback: () => void, ms?: number) => unknown;
    clearTimeout: (handle: unknown) => void;
  };
  maxWaitMs?: number;
}): (callback: () => void) => void;
