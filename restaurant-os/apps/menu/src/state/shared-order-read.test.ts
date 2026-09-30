import assert from 'node:assert/strict';
import test from 'node:test';
import { sharedOrderRead } from './shared-order-read.ts';

test('an immediate manual refresh shares the scheduled query until settlement', async () => {
  let calls = 0;
  let finish!: () => void;
  const query = sharedOrderRead(async () => { calls++; await new Promise<void>((resolve) => { finish = resolve; }); });
  const polling = query(); const gesture = query();
  assert.equal(polling, gesture); await Promise.resolve(); assert.equal(calls, 1);
  finish(); await polling;
  const next = query(); await Promise.resolve(); assert.equal(calls, 2); finish(); await next;
});
test('a failed query releases the slot and preserves the same error for both callers', async () => {
  const original = new Error('network interrupted'); let calls = 0;
  const query = sharedOrderRead(async () => { calls++; throw original; });
  const polling = query(), gesture = query();
  await assert.rejects(polling, (error) => error === original);
  await assert.rejects(gesture, (error) => error === original);
  await assert.rejects(query(), (error) => error === original); assert.equal(calls, 2);
});

test('a later successful read cannot replace the error of an earlier manual gesture', async () => {
  const original = new Error('first read failed'); let calls = 0;
  const query = sharedOrderRead(async () => { if (++calls === 1) throw original; });
  const gesture = query();
  const polling = gesture.catch(() => undefined);
  await polling;
  await query();
  await assert.rejects(gesture, (error) => error === original);
  assert.equal(calls, 2);
});
