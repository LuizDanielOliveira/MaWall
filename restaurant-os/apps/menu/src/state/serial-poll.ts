export type PollScheduler = {
  set(callback: () => void, delayMs: number): unknown;
  clear(timer: unknown): void;
};

const defaultScheduler: PollScheduler = {
  set: (callback, delayMs) => globalThis.setTimeout(callback, delayMs),
  clear: (timer) =>
    globalThis.clearTimeout(timer as ReturnType<typeof setTimeout>),
};

/**
 * Agenda a próxima leitura somente depois de a atual assentar.
 *
 * `setInterval` pode iniciar uma segunda resposta enquanto a primeira ainda
 * viaja e deixar a mais velha sobrescrever a nova. Aqui nunca há duas tasks
 * simultâneas; `stop` também impede reagendamento depois do unmount.
 */
export function startSerialPolling(
  task: () => Promise<void>,
  intervalMs: number | (() => number),
  scheduler: PollScheduler = defaultScheduler,
): () => void {
  if (typeof intervalMs === 'number' && (!Number.isSafeInteger(intervalMs) || intervalMs <= 0)) {
    throw new TypeError('poll interval must be a positive integer');
  }
  let stopped = false;
  let timer: unknown = null;
  const run = async () => {
    try {
      await task();
    } finally {
      if (!stopped) {
        const delay =
          typeof intervalMs === 'function' ? intervalMs() : intervalMs;
        if (!Number.isSafeInteger(delay) || delay <= 0) {
          stopped = true;
          throw new TypeError('poll interval must be a positive integer');
        }
        timer = scheduler.set(() => void run(), delay);
      }
    }
  };
  void run();
  return () => {
    stopped = true;
    if (timer !== null) scheduler.clear(timer);
  };
}
