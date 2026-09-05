import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

const source = await readFile(
  new URL("./map-animation.ts", import.meta.url),
  "utf8",
);
const { outputText } = ts.transpileModule(source, {
  compilerOptions: {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ES2022,
  },
});
const { createMapAnimationLoop } = await import(
  `data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`
);

function fakeScheduler() {
  let nextId = 0;
  const frames = new Map();
  const timers = new Map();
  return {
    frames,
    timers,
    requestFrame(callback) {
      const id = nextId++;
      frames.set(id, callback);
      return id;
    },
    cancelFrame(id) {
      frames.delete(id);
    },
    setTimer(callback, delayMs) {
      const id = nextId++;
      timers.set(id, { callback, delayMs });
      return id;
    },
    clearTimer(id) {
      timers.delete(id);
    },
    frame() {
      for (const [id, callback] of [...frames]) {
        frames.delete(id);
        callback();
      }
    },
    timer() {
      for (const [id, { callback }] of [...timers]) {
        timers.delete(id);
        callback();
      }
    },
  };
}

test("an idle or arrived fleet leaves no frame or timer running", () => {
  const scheduler = fakeScheduler();
  let calls = 0;
  let moving = false;
  const loop = createMapAnimationLoop({
    ...scheduler,
    reducedMotion: false,
    render: () => {
      calls += 1;
      return moving;
    },
  });

  assert.equal(calls, 0, "constructing the loop does no work");
  loop.wake();
  assert.equal(calls, 1);
  assert.equal(scheduler.frames.size, 0);
  assert.equal(scheduler.timers.size, 0);

  moving = true;
  loop.wake();
  scheduler.frame();
  assert.equal(calls, 3);
  assert.equal(scheduler.frames.size, 1);

  moving = false;
  scheduler.frame();
  assert.equal(calls, 4, "the final position is rendered");
  for (let i = 0; i < 600; i += 1) scheduler.frame();
  assert.equal(calls, 4, "ten idle seconds at 60 Hz cause no work");
  assert.equal(scheduler.frames.size, 0);
  assert.equal(scheduler.timers.size, 0);
});

test("wake uses fresh state and never creates duplicate animation chains", () => {
  const scheduler = fakeScheduler();
  let position = 1;
  const rendered = [];
  const loop = createMapAnimationLoop({
    ...scheduler,
    reducedMotion: false,
    render: () => {
      rendered.push(position);
      return true;
    },
  });

  loop.wake();
  position = 2;
  loop.wake();
  loop.wake();
  assert.deepEqual(rendered, [1, 2, 2]);
  assert.equal(scheduler.frames.size, 1);
  scheduler.frame();
  assert.deepEqual(rendered, [1, 2, 2, 2]);
  assert.equal(scheduler.frames.size, 1);
  loop.dispose();
  assert.equal(scheduler.frames.size, 0);
});

test("suspension stops work and visibility restoration catches up immediately", () => {
  const scheduler = fakeScheduler();
  let now = 0;
  const rendered = [];
  const loop = createMapAnimationLoop({
    ...scheduler,
    reducedMotion: false,
    render: () => {
      rendered.push(now);
      return now < 10_000;
    },
  });

  loop.wake();
  loop.suspend();
  assert.equal(scheduler.frames.size, 0, "frame ID zero is canceled too");
  now = 15_000;
  scheduler.frame();
  assert.deepEqual(rendered, [0]);
  loop.wake();
  assert.deepEqual(rendered, [0, 15_000]);
  assert.equal(
    scheduler.frames.size,
    0,
    "a delivery that arrived while hidden stays idle",
  );
});

test("reduced motion refreshes real positions each second and stops at arrival", () => {
  const scheduler = fakeScheduler();
  let now = 0;
  const rendered = [];
  const loop = createMapAnimationLoop({
    ...scheduler,
    reducedMotion: true,
    render: () => {
      rendered.push(now);
      return now < 3_000;
    },
  });

  loop.wake();
  assert.equal(scheduler.frames.size, 0);
  assert.equal([...scheduler.timers.values()][0].delayMs, 1_000);
  now = 1_000;
  scheduler.timer();
  now = 3_000;
  scheduler.timer();
  assert.deepEqual(rendered, [0, 1_000, 3_000]);
  assert.equal(scheduler.timers.size, 0);
  assert.equal(scheduler.frames.size, 0);

  now = 0;
  loop.wake();
  assert.equal(scheduler.timers.size, 1, "new movement restarts the timer");
  loop.suspend();
  assert.equal(scheduler.timers.size, 0);
  loop.wake();
  loop.dispose();
  assert.equal(scheduler.timers.size, 0);
});

test("disposal is idempotent and prevents later wake calls from scheduling work", () => {
  for (const reducedMotion of [false, true]) {
    const scheduler = fakeScheduler();
    let calls = 0;
    const loop = createMapAnimationLoop({
      ...scheduler,
      reducedMotion,
      render: () => {
        calls += 1;
        return true;
      },
    });
    loop.wake();
    loop.dispose();
    loop.dispose();
    loop.suspend();
    loop.wake();
    scheduler.frame();
    scheduler.timer();
    assert.equal(calls, 1);
    assert.equal(scheduler.frames.size, 0);
    assert.equal(scheduler.timers.size, 0);
  }
});

test("suspension or disposal requested while rendering cannot reschedule work", () => {
  for (const action of ["suspend", "dispose"]) {
    const scheduler = fakeScheduler();
    const loop = createMapAnimationLoop({
      ...scheduler,
      reducedMotion: false,
      render: () => {
        loop[action]();
        return true;
      },
    });
    loop.wake();
    assert.equal(scheduler.frames.size, 0);
    assert.equal(scheduler.timers.size, 0);
  }
});

test("offscreen movement uses timers and viewport reentry resumes frames immediately", () => {
  const scheduler = fakeScheduler();
  let offscreen = true;
  let moving = true;
  let now = 0;
  const rendered = [];
  const loop = createMapAnimationLoop({
    ...scheduler,
    reducedMotion: false,
    getDelayMs: () => (offscreen ? 1_000 : 0),
    render: () => {
      rendered.push(now);
      return moving;
    },
  });

  loop.wake();
  assert.equal(scheduler.frames.size, 0);
  assert.equal([...scheduler.timers.values()][0].delayMs, 1_000);
  now = 1_000;
  scheduler.timer();
  assert.deepEqual(rendered, [0, 1_000]);
  assert.equal(scheduler.frames.size, 0);
  assert.equal(scheduler.timers.size, 1);

  now = 1_100;
  offscreen = false;
  loop.wake();
  assert.deepEqual(rendered, [0, 1_000, 1_100]);
  assert.equal(
    scheduler.timers.size,
    0,
    "viewport reentry cancels the old timer",
  );
  assert.equal(scheduler.frames.size, 1);
  loop.wake();
  scheduler.timer();
  assert.equal(scheduler.frames.size, 1, "repeated wake keeps one frame chain");
  assert.deepEqual(rendered, [0, 1_000, 1_100, 1_100]);

  offscreen = true;
  scheduler.frame();
  assert.equal(scheduler.frames.size, 0);
  assert.equal(
    scheduler.timers.size,
    1,
    "delay is reevaluated after each render",
  );
  moving = false;
  now = 2_100;
  scheduler.timer();
  assert.equal(rendered.at(-1), 2_100, "arrival is rendered while offscreen");
  assert.equal(scheduler.frames.size, 0);
  assert.equal(scheduler.timers.size, 0, "arrival leaves no pending timer");
});

test("only positive finite delays replace animation frames", () => {
  for (const delayMs of [0, -1, NaN, Infinity, -Infinity, 250]) {
    const scheduler = fakeScheduler();
    const loop = createMapAnimationLoop({
      ...scheduler,
      reducedMotion: false,
      getDelayMs: () => delayMs,
      render: () => true,
    });
    loop.wake();
    if (delayMs === 250) {
      assert.equal(scheduler.frames.size, 0);
      assert.equal([...scheduler.timers.values()][0].delayMs, 250);
    } else {
      assert.equal(scheduler.frames.size, 1);
      assert.equal(scheduler.timers.size, 0);
    }
    loop.dispose();
    assert.equal(scheduler.frames.size + scheduler.timers.size, 0);
  }
});

test("reduced motion keeps its refresh cadence regardless of viewport delay", () => {
  for (const delayMs of [0, 10_000]) {
    const scheduler = fakeScheduler();
    const loop = createMapAnimationLoop({
      ...scheduler,
      reducedMotion: true,
      getDelayMs: () => delayMs,
      render: () => true,
    });
    loop.wake();
    assert.equal(scheduler.frames.size, 0);
    assert.equal([...scheduler.timers.values()][0].delayMs, 1_000);
    loop.dispose();
    assert.equal(scheduler.timers.size, 0);
  }
});
