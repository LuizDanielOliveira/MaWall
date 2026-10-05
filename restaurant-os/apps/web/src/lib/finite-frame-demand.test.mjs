import assert from 'node:assert/strict';
import test from 'node:test';
import { loadCompiledFixture } from './testing/compiled-fixture.mjs';

const { createFiniteFrameDemand } = await loadCompiledFixture(new URL('./finite-frame-demand.ts', import.meta.url));

test('one real event settles permanently; duplicate sequence/counter ticks cannot rearm it', () => {
  const demand = createFiniteFrameDemand(8);
  assert.equal(demand.news(8, 0), false);
  assert.equal(demand.frame(0).continue, false);
  assert.equal(demand.news(9, 100), true);
  demand.frame(100);
  assert.ok(demand.frame(116).delta > 0);
  assert.equal(demand.news(9, 3000), false);
  assert.equal(demand.frame(3100).continue, false);
  const settled = demand.frame(3100);
  for (const now of [6800, 13600, 60000]) {
    assert.equal(demand.news(9, now), false);
    assert.deepEqual(demand.frame(now), settled);
  }
  assert.equal(demand.news(10, 60001), true);
  assert.equal(demand.frame(60001).continue, true);
});

test('hidden or reduced-motion news updates are consumed without replay on return', () => {
  for (const reduced of [false, true]) {
    const demand = createFiniteFrameDemand();
    demand.news(1, 0); demand.frame(0); demand.frame(16);
    demand.setPolicy(reduced, reduced);
    assert.equal(demand.frame(32).animating, false);
    assert.equal(demand.news(2, 100), reduced);
    demand.setPolicy(true, false);
    assert.equal(demand.frame(200).continue, false);
    assert.equal(demand.news(2, 201), false);
    assert.equal(demand.news(3, 202), true);
    assert.equal(demand.frame(202).animating, true);
  }
});

test('held movement sustains frames without restarting decoration, and release/visibility stops them', () => {
  const demand = createFiniteFrameDemand();
  demand.setGesture(true);
  assert.equal(demand.frame(0).continue, true);
  const moving = demand.frame(16);
  assert.equal(moving.animating, false);
  assert.equal(moving.time, 0);
  assert.equal(moving.delta, 0);
  assert.equal(moving.gestureDelta, 0.016);
  demand.setGesture(false);
  assert.equal(demand.frame(32).continue, false);
  demand.setGesture(true);
  demand.setPolicy(false, false);
  demand.setPolicy(true, false);
  assert.equal(demand.frame(1000).continue, false);
});

test('demand time freezes while idle and delayed frames cannot make animation/camera jump', () => {
  const demand = createFiniteFrameDemand();
  demand.news(1, 0); demand.frame(0);
  assert.equal(demand.frame(1000).delta, 0.05);
  demand.frame(3100);
  const before = demand.frame(100000).time;
  demand.news(2, 100001);
  assert.equal(demand.frame(100001).delta, 0);
  assert.equal(demand.frame(100001).time, before);
  demand.setGesture(true);
  assert.equal(demand.frame(100002).gestureDelta, 0);
  assert.equal(demand.frame(101002).gestureDelta, 0.05);
});
