export interface DeliveryClock {
  getSnapshot: () => number;
  setOffset: (offsetMs: number) => void;
  subscribe: (listener: () => void) => () => void;
}
interface DeliveryClockRuntime {
  now: () => number;
  setInterval: (callback: () => void, delay: number) => number;
  clearInterval: (timer: number) => void;
  isHidden: () => boolean;
  subscribeVisibility: (callback: () => void) => () => void;
}
export function createDeliveryClock(
  runtime?: DeliveryClockRuntime,
): DeliveryClock;
