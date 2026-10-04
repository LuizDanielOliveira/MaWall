import assert from 'node:assert/strict';
import test from 'node:test';
import { loadCompiledFixture } from './testing/compiled-fixture.mjs';

const { createStudioStaffBurst } = await loadCompiledFixture(new URL('../components/floor-map/studio-staff-motion.ts', import.meta.url));
const { subscribeStudioMotion } = await loadCompiledFixture(new URL('../components/floor-map/studio-motion-clock.ts', import.meta.url));

function clockFixture() {
  let now = 0, id = 0, draws = 0, observer;
  const timers = new Map(), docListeners = new Map(), mediaListeners = new Map(), controlsListeners = new Map();
  const media = { matches: false, addEventListener: (name, fn) => mediaListeners.set(name, fn), removeEventListener: name => mediaListeners.delete(name) };
  const view = {
    performance: { now: () => now }, matchMedia: () => media,
    setTimeout: (fn, delay) => { timers.set(++id, { fn, at: now + delay }); return id; }, clearTimeout: key => timers.delete(key),
    IntersectionObserver: class { constructor(fn) { observer = fn; } observe() {} disconnect() {} },
  };
  const doc = { defaultView: view, visibilityState: 'visible', addEventListener: (name, fn) => docListeners.set(name, fn), removeEventListener: name => docListeners.delete(name) };
  const canvas = { ownerDocument: doc };
  const controls = { addEventListener: (name, fn) => controlsListeners.set(name, fn), removeEventListener: name => controlsListeners.delete(name) };
  const advance = end => {
    let iterations = 0;
    while (timers.size) {
      const [key, timer] = [...timers].sort((a, b) => a[1].at - b[1].at)[0];
      if (timer.at > end) break;
      assert.ok(++iterations < 1000, 'finite burst must not leave an unbounded timer loop');
      now = timer.at; timers.delete(key); timer.fn();
    }
    now = end;
  };
  return { context: { canvas, controls, invalidate: () => draws++ }, advance, timers, media, doc,
    enter: () => observer([{ target: canvas, isIntersecting: true }]),
    changeCamera: () => controlsListeners.get('change')?.(),
    changeMotion: () => mediaListeners.get('change')?.(), changeVisibility: () => docListeners.get('visibilitychange')?.(),
    draws: () => draws, controlsListeners, docListeners, mediaListeners };
}

test('the actual shared staff clock stays dormant past two old cycles and camera events cannot restart work', () => {
  const fixture = clockFixture(), sample = createStudioStaffBurst(0, 5500, 1000 / 12);
  let moved = false, samples = 0;
  const rest = () => { const changed = moved; moved = false; return changed; };
  const unsubscribe = subscribeStudioMotion(fixture.context, {
    pause: rest,
    update(now) {
      samples++;
      const frame = sample(now);
      if (frame.progress > 0) { moved = true; return { next: frame.next, changed: true }; }
      return { next: frame.next, changed: rest() };
    },
  });
  fixture.enter(); fixture.advance(5500);
  assert.ok(samples > 20 && samples <= 68);
  assert.equal(moved, false);
  assert.equal(fixture.timers.size, 0);
  const settledDraws = fixture.draws(), settledSamples = samples;
  fixture.advance(13600);
  assert.equal(samples, settledSamples);
  assert.equal(fixture.draws(), settledDraws);
  fixture.changeCamera(); fixture.advance(13700);
  assert.equal(samples, settledSamples + 1);
  assert.equal(fixture.draws(), settledDraws);
  assert.equal(fixture.timers.size, 0);
  unsubscribe();
  assert.equal(fixture.controlsListeners.size + fixture.docListeners.size + fixture.mediaListeners.size, 0);
});

test('pausing staff discards decorative wakeups and a late visible frame settles without replay', () => {
  const fixture = clockFixture(), sample = createStudioStaffBurst(700, 5500, 1000 / 12);
  let moved = false;
  const rest = () => { const changed = moved; moved = false; return changed; };
  const unsubscribe = subscribeStudioMotion(fixture.context, {
    pause: rest,
    update(now) {
      const frame = sample(now);
      if (frame.progress > 0) { moved = true; return { next: frame.next, changed: true }; }
      return { next: frame.next, changed: rest() };
    },
  });
  fixture.enter(); fixture.advance(1400);
  fixture.doc.visibilityState = 'hidden'; fixture.changeVisibility();
  assert.equal(moved, false); assert.equal(fixture.timers.size, 0);
  fixture.advance(20000);
  fixture.doc.visibilityState = 'visible'; fixture.changeVisibility(); fixture.advance(20001);
  assert.equal(moved, false); assert.equal(fixture.timers.size, 0);
  fixture.media.matches = true; fixture.changeMotion();
  assert.equal(fixture.timers.size, 0);
  unsubscribe();
});
