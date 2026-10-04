export interface LiveClock {
  getSnapshot: () => number;
  setOffset: (offsetMs: number) => void;
  subscribe: (listener: () => void) => () => void;
}
interface LiveClockRuntime {
  now: () => number;
  setInterval: (callback: () => void, delay: number) => number;
  clearInterval: (timer: number) => void;
  isHidden: () => boolean;
  subscribeVisibility: (callback: () => void) => () => void;
}
export function createLiveClock(
  runtime?: LiveClockRuntime,
): LiveClock;
export function projectLiveClock<Key>(
  clock: Pick<LiveClock, "getSnapshot" | "subscribe">,
  keyOf: (nowMs: number) => Key,
): Pick<LiveClock, "getSnapshot" | "subscribe">;
