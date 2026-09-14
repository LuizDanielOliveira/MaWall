import assert from "node:assert/strict";
import test from "node:test";
import { React, act, loadComponent, mount } from "./test-support/component-harness.mjs";

function clockEnvironment(initialHidden = false) {
  const previous = {
    now: Date.now,
    setTimeout: window.setTimeout,
    clearTimeout: window.clearTimeout,
    visibility: Object.getOwnPropertyDescriptor(document, "visibilityState"),
  };
  let now = 1_000_000;
  let hidden = initialHidden;
  let nextId = 0;
  const timers = new Map();
  Date.now = () => now;
  window.setTimeout = (callback, delay) => {
    timers.set(++nextId, { callback, at: now + delay });
    return nextId;
  };
  window.clearTimeout = (id) => timers.delete(id);
  Object.defineProperty(document, "visibilityState", {
    configurable: true, get: () => hidden ? "hidden" : "visible",
  });
  return {
    timers,
    now: () => now,
    async advance(ms) {
      const end = now + ms;
      let next;
      while ((next = [...timers].sort((a, b) => a[1].at - b[1].at)[0]) && next[1].at <= end) {
        now = next[1].at;
        timers.delete(next[0]);
        await act(async () => next[1].callback());
      }
      now = end;
    },
    async visibility(value) {
      hidden = value;
      await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    },
    restore() {
      Date.now = previous.now;
      window.setTimeout = previous.setTimeout;
      window.clearTimeout = previous.clearTimeout;
      if (previous.visibility) Object.defineProperty(document, "visibilityState", previous.visibility);
      else delete document.visibilityState;
    },
  };
}

function boardClock() {
  const { useCoarseNow } = loadComponent("kds/use-coarse-now.ts");
  return function Clock({ deadlines, runWhenHidden = false }) {
    const now = useCoarseNow(deadlines, { runWhenHidden });
    return React.createElement("output", null, now);
  };
}

test("KDS without background deadline alerts pauses while hidden and resumes without accumulated ticks", async () => {
  const env = clockEnvironment();
  const view = await mount(boardClock(), { deadlines: [] });
  try {
    assert.equal(env.timers.size, 1);
    await env.advance(10_000);
    assert.equal(view.element.textContent, "1010000");
    await env.visibility(true);
    assert.equal(env.timers.size, 0);
    await env.advance(120_000);
    assert.equal(view.element.textContent, "1010000");
    await env.visibility(false);
    assert.equal(view.element.textContent, String(env.now()));
    assert.equal(env.timers.size, 1);
    await env.visibility(false);
    assert.equal(env.timers.size, 1, "repeated visibility events never duplicate timers");
    await env.advance(10_000);
    assert.equal(view.element.textContent, String(env.now()));
  } finally {
    await view.unmount();
    assert.equal(env.timers.size, 0);
    await env.visibility(false);
    assert.equal(env.timers.size, 0, "unmount removes the visibility listener");
    env.restore();
  }
});

test("KDS mounted hidden waits for visibility and keeps precise upcoming SLA boundaries", async () => {
  const env = clockEnvironment(true);
  const view = await mount(boardClock(), { deadlines: [1_002_000] });
  try {
    assert.equal(env.timers.size, 0);
    await env.advance(1_000);
    await env.visibility(false);
    assert.equal(view.element.textContent, "1001000");
    assert.equal([...env.timers.values()][0].at, 1_002_040);
    await env.advance(1_040);
    assert.equal(view.element.textContent, "1002040");
    await view.render({ deadlines: [1_002_100] });
    assert.equal([...env.timers.values()][0].at, 1_002_540, "minimum tick remains 500ms");
    assert.equal(env.timers.size, 1);
  } finally { await view.unmount(); env.restore(); }
});

test("KDS keeps deadline time advancing with background audio, and audio changes never duplicate timers", async () => {
  const env = clockEnvironment(true);
  const deadlines = [1_002_000];
  const view = await mount(boardClock(), { deadlines, runWhenHidden: true });
  try {
    assert.equal(env.timers.size, 1);
    assert.equal([...env.timers.values()][0].at, 1_002_040);
    await env.advance(2_040);
    assert.equal(view.element.textContent, "1002040", "the hidden board still receives the SLA crossing for its existing alert effect");
    await env.advance(10_000);
    assert.equal(view.element.textContent, "1012040");
    await view.render({ deadlines, runWhenHidden: false });
    assert.equal(env.timers.size, 0, "permanent mute cancels the hidden clock");
    await env.advance(120_000);
    assert.equal(view.element.textContent, "1012040");
    await view.render({ deadlines, runWhenHidden: true });
    assert.equal(env.timers.size, 1, "restoring audio restores its deadline clock");
    await env.advance(10_000);
    assert.equal(view.element.textContent, String(env.now()));
    await env.visibility(false);
    assert.equal(env.timers.size, 1);
    await view.render({ deadlines, runWhenHidden: false });
    assert.equal(env.timers.size, 1, "visible board still updates even without audio");
    await env.visibility(true);
    assert.equal(env.timers.size, 0);
  } finally { await view.unmount(); env.restore(); }
});
