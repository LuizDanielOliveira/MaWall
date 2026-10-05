import assert from "node:assert/strict";
import test from "node:test";
import { ordersReactivationFixture } from "./test-support/orders-reactivation-fixture.mjs";

for (const deadline of [false, true]) {
  test(`OrdersCenter real + Activity resynchronizes on reveal before any timer (${deadline ? "1s" : "30s"})`, async t => {
    const f = await ordersReactivationFixture(t, { deadline });
    const root = f.root();
    assert.equal(f.displayed(), f.now());
    const originalDelay = deadline ? 1_000 : 30_000;
    assert.deepEqual([...f.intervals.values()].map(timer => timer.delay), [originalDelay]);
    const initial = f.now();
    await f.render({ hidden: true });
    assert.equal(f.root(), root, "state/DOM was retained, not remounted to reset the clock");
    assert.equal(f.intervals.size, 0, "no hidden timer keeps the old section alive");
    f.setTime(initial + 17 * 60_000 + 421);
    await f.render({ hidden: false });
    // No tick or RAF has been fired. mount.render flushes React commits/layout
    // work; this is a DOM lifecycle assertion, not a claim of native paint proof.
    assert.equal(f.root(), root);
    assert.equal(f.displayed(), f.now(), "first settled visible DOM must not use the pre-hide timestamp");
    assert.equal(f.metrics(), f.now(), "metrics and list receive the same current clock");
    assert.deepEqual([...f.intervals.values()].map(timer => timer.delay), [originalDelay]);
    f.setTime(f.now() + originalDelay);
    await f.tick();
    assert.equal(f.displayed(), f.now(), "the original cadence remains live after recovery");
    await f.dispose();
    assert.equal(f.intervals.size, 0);
  });
}

test("repeated hide/reveal keeps one interval and also catches a backwards wall-clock correction", async t => {
  const f = await ordersReactivationFixture(t);
  const root = f.root();
  for (const delta of [86_400_000, -120_000, 3_600_000]) {
    await f.render({ hidden: true });
    assert.equal(f.intervals.size, 0);
    f.setTime(f.now() + delta);
    await f.render({ hidden: false });
    assert.equal(f.root(), root);
    assert.equal(f.displayed(), f.now());
    assert.equal(f.intervals.size, 1);
  }
});

test("a parent render while visible does not reset the clock before the next existing tick", async t => {
  const f = await ordersReactivationFixture(t);
  const shown = f.displayed();
  const ids = [...f.intervals.keys()];
  f.setTime(f.now() + 1_234);
  await f.render({});
  assert.equal(f.displayed(), shown);
  assert.deepEqual([...f.intervals.keys()], ids, "ordinary renders neither reset nor duplicate the interval");
  await f.tick();
  assert.equal(f.displayed(), f.now());
});

test("StrictMode and a real deadline change retain exactly one original interval", async t => {
  const f = await ordersReactivationFixture(t, { strict: true });
  assert.deepEqual([...f.intervals.values()].map(timer => timer.delay), [30_000]);
  const shown = f.displayed();
  f.setTime(f.now() + 321);
  await f.setDeadline(true);
  assert.deepEqual([...f.intervals.values()].map(timer => timer.delay), [1_000]);
  assert.equal(f.displayed(), shown, "changing cadence does not restart the separate activation clock effect");
  await f.render({ hidden: true });
  assert.equal(f.intervals.size, 0);
  f.setTime(f.now() + 5 * 60_000);
  await f.render({ hidden: false });
  assert.equal(f.displayed(), f.now());
  assert.deepEqual([...f.intervals.values()].map(timer => timer.delay), [1_000]);
  await f.setDeadline(false);
  assert.deepEqual([...f.intervals.values()].map(timer => timer.delay), [30_000]);
  await f.dispose();
  assert.equal(f.intervals.size, 0);
});
