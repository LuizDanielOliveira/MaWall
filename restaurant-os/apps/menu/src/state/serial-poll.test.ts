import assert from 'node:assert/strict';
import test from 'node:test';

import { startSerialPolling, type PollScheduler } from './serial-poll.ts';

test('poll de 25s só agenda depois do settle e nunca permite resposta fora de ordem', async () => {
  const timers: Array<{ callback: () => void; delayMs: number }> = [];
  const scheduler: PollScheduler = {
    set(callback, delayMs) {
      timers.push({ callback, delayMs });
      return callback;
    },
    clear(timer) {
      const index = timers.findIndex((entry) => entry.callback === timer);
      if (index >= 0) timers.splice(index, 1);
    },
  };
  const gates: Array<() => void> = [];
  let inFlight = 0;
  let maxInFlight = 0;
  let started = 0;
  const stop = startSerialPolling(
    async () => {
      started += 1;
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise<void>((resolve) => gates.push(resolve));
      inFlight -= 1;
    },
    25_000,
    scheduler,
  );

  await Promise.resolve();
  assert.equal(started, 1);
  assert.equal(timers.length, 0, 'não agenda enquanto a resposta está pendente');
  gates.shift()?.();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(timers[0]?.delayMs, 25_000);

  timers.shift()?.callback();
  await Promise.resolve();
  assert.equal(started, 2);
  assert.equal(maxInFlight, 1);
  stop();
  gates.shift()?.();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(timers.length, 0, 'unmount não deixa timer órfão');
});

test('intervalo dinamico aplica backoff somente depois do settle', async () => {
  const timers: Array<{ callback: () => void; delayMs: number }> = [];
  const scheduler: PollScheduler = {
    set(callback, delayMs) {
      timers.push({ callback, delayMs });
      return callback;
    },
    clear() {},
  };
  let delay = 25_000;
  const stop = startSerialPolling(async () => undefined, () => delay, scheduler);
  await Promise.resolve();
  await Promise.resolve();
  const first = timers.shift();
  assert.equal(first?.delayMs, 25_000);
  delay = 100_000;
  first?.callback();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(timers.at(-1)?.delayMs, 100_000);
  stop();
});
