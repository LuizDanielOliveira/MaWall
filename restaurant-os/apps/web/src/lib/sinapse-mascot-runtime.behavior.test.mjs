import assert from "node:assert/strict";
import test from "node:test";
import { loadComponent } from "./test-support/component-harness.mjs";

function runtime({ autoLoad = true, missingContext = false, size = 160 } = {}) {
  const originals = {
    Image: globalThis.Image,
    raf: globalThis.requestAnimationFrame,
    cancel: globalThis.cancelAnimationFrame,
  };
  const images = [],
    pending = new Map(),
    drawings = [];
  let id = 0,
    failNext = false;
  globalThis.Image = class {
    constructor() {
      this.naturalWidth = 100;
      this.naturalHeight = 100;
      images.push(this);
    }
    set src(url) {
      this.url = url;
      if (autoLoad)
        queueMicrotask(() => {
          if (failNext) {
            failNext = false;
            this.onerror?.();
          } else this.onload?.();
        });
    }
  };
  globalThis.requestAnimationFrame = (fn) => {
    const next = ++id;
    pending.set(next, fn);
    return next;
  };
  globalThis.cancelAnimationFrame = (next) => pending.delete(next);
  const { createSinapseMascot } = loadComponent(
    "components/brain/sinapse-mascot-runtime.ts",
    {
      "./sinapse-mascot-native-renderer": {
        renderNativeMascot(ctx, _images, pose, compact, lowDetail) {
          drawings.push({
            canvas: ctx.canvas,
            pose: { ...pose },
            compact,
            lowDetail,
          });
        },
      },
    },
  );
  const controllers = [];
  const create = async (overrides = {}) => {
    const canvas = {
      width: 0,
      height: 0,
      getBoundingClientRect: () => ({ width: size, height: size }),
    };
    canvas.getContext = () =>
      missingContext ? null : { canvas, setTransform() {}, clearRect() {} };
    const controller = await createSinapseMascot({
      canvas,
      variant: "hero",
      status: "idle",
      intensity: 1,
      devicePixelRatio: 1,
      signal: new AbortController().signal,
      ...overrides,
    });
    controllers.push(controller);
    return { controller, canvas };
  };
  return {
    create,
    drawings,
    images,
    pending,
    fail() {
      failNext = true;
    },
    tick(now) {
      const frames = [...pending.values()];
      pending.clear();
      for (const frame of frames) frame(now);
    },
    restore() {
      controllers.forEach((controller) => controller.destroy());
      Object.assign(globalThis, {
        Image: originals.Image,
        requestAnimationFrame: originals.raf,
        cancelAnimationFrame: originals.cancel,
      });
    },
  };
}

test("five original images are decoded once and shared across independent hero/sidebar clocks", async () => {
  const r = runtime();
  try {
    const [hero, sidebar] = await Promise.all([
      r.create(),
      r.create({ variant: "sidebar" }),
    ]);
    assert.equal(r.images.length, 5);
    assert(
      r.images.every(
        (image) =>
          image.url.startsWith("/assets/sinapse/native/") &&
          image.decoding === "async",
      ),
    );
    r.tick(0);
    r.tick(17);
    assert.equal(
      r.drawings.filter((draw) => draw.canvas === sidebar.canvas).length,
      1,
    );
    r.tick(34);
    assert.equal(
      r.drawings.filter((draw) => draw.canvas === sidebar.canvas).length,
      2,
    );
    assert.equal(
      r.drawings.filter((draw) => draw.canvas === hero.canvas).length,
      4,
    );
  } finally {
    r.restore();
  }
});

test("pause cancels drawing and resume does not jump ahead after a hidden tab", async () => {
  const r = runtime();
  try {
    const { controller } = await r.create({ status: "thinking" });
    r.tick(0);
    r.tick(17);
    r.tick(34);
    const before = r.drawings.at(-1).pose;
    controller.setPaused(true);
    assert.equal(r.pending.size, 0);
    const count = r.drawings.length;
    r.tick(99_000);
    assert.equal(r.drawings.length, count);
    controller.setPaused(false);
    r.tick(100_000);
    assert.deepEqual(r.drawings.at(-1).pose, before);
    r.tick(100_017);
    assert.notDeepEqual(r.drawings.at(-1).pose, before);
  } finally {
    r.restore();
  }
});

test("lite keeps both variants animated with bounded DPR and 30/20 fps without slowing choreography", async () => {
  const r = runtime();
  try {
    const { NativeMascotModel } = loadComponent(
      "components/brain/sinapse-mascot-native-model.ts",
    );
    for (const refreshRate of [60, 120])
      for (const variant of ["hero", "sidebar"]) {
        const { controller, canvas } = await r.create({
          variant,
          status: "thinking",
          lowPowerMode: true,
          devicePixelRatio: 2,
        });
        assert.equal(canvas.width, 160);
        assert.equal(canvas.height, 160);
        const expected = new NativeMascotModel("thinking", variant, 1);
        const frameMs = variant === "hero" ? 1000 / 30 : 50;
        const initialCount = r.drawings.length;
        r.tick(0);
        for (let index = 1; index <= refreshRate; index++)
          r.tick(index * (1000 / refreshRate));
        const draws = r.drawings
          .slice(initialCount)
          .filter((draw) => draw.canvas === canvas);
        assert.equal(draws.length, variant === "hero" ? 30 : 20);
        let expectedPose;
        for (let index = 0; index < draws.length; index++)
          expectedPose = expected.advance(frameMs / 1000);
        for (const [name, value] of Object.entries(expectedPose)) {
          assert(
            Math.abs(draws.at(-1).pose[name] - value) < 1e-8,
            `${variant} ${name} keeps authored timing`,
          );
        }
        assert(draws.every((draw) => draw.lowDetail));
        assert.equal(
          draws.at(-1).compact,
          variant === "sidebar",
          "lite hero retains its props",
        );
        controller.destroy();
      }
  } finally {
    r.restore();
  }
});

test("lite hero reduces mesh drawing cost while retaining all visible prop artwork", () => {
  const { renderNativeMascot } = loadComponent(
    "components/brain/sinapse-mascot-native-renderer.ts",
  );
  const { sampleMascotClip } = loadComponent(
    "components/brain/sinapse-mascot-native-model.ts",
  );
  const images = Object.fromEntries(
    ["body", "lobe-big", "lobe-small", "eye-left", "eye-right"].map((name) => [
      name,
      { naturalWidth: 100, naturalHeight: 100 },
    ]),
  );
  const draw = (pose, compact, lowDetail) => {
    const calls = [];
    const ctx = new Proxy(
      { canvas: { width: 320, height: 320 } },
      {
        get(target, key) {
          if (key in target) return target[key];
          return (...args) => calls.push([key, ...args]);
        },
      },
    );
    renderNativeMascot(ctx, images, pose, compact, lowDetail);
    return calls;
  };
  for (const [clip, frame] of [
    ["searching", 60],
    ["responding", 60],
    ["celebrate", 40],
  ]) {
    const pose = sampleMascotClip(clip, frame);
    const full = draw(pose, false, false);
    const lite = draw(pose, false, true);
    assert(
      lite.filter(([call]) => call === "drawImage").length <
        full.filter(([call]) => call === "drawImage").length,
    );
    const props = (calls) =>
      calls.filter(([call]) =>
        [
          "ellipse",
          "stroke",
          "arcTo",
          "bezierCurveTo",
          "quadraticCurveTo",
        ].includes(call),
      );
    assert(props(full).length > 0, `${clip} fixture contains props`);
    assert.deepEqual(
      props(lite),
      props(full),
      `${clip} keeps the same prop geometry`,
    );
    assert.equal(
      props(draw(pose, true, true)).length,
      0,
      "compact remains independently controlled",
    );
  }
});

test("lite idle stops scheduling and interactions wake it without jumping through sleeping time", async () => {
  const r = runtime();
  try {
    const { controller } = await r.create({
      variant: "sidebar",
      lowPowerMode: true,
    });
    let now = 0;
    const settle = () => {
      for (let index = 0; index < 180; index++) {
        r.tick(now);
        now += 50;
      }
      assert.equal(r.pending.size, 0, "idle lite leaves no RAF scheduled");
    };
    settle();
    const count = r.drawings.length;
    now += 99_000;
    r.tick(now);
    assert.equal(r.drawings.length, count);
    for (const wake of [
      () => controller.setHovered(true),
      () => controller.setHovered(false),
      () => controller.setPressed(true),
      () => controller.setPressed(false),
      () => controller.fire("tap"),
      () => controller.setLook(0.5, 0.2),
      () => controller.setStatus("focused"),
    ]) {
      wake();
      assert.equal(r.pending.size, 1);
      const before = r.drawings.length;
      r.tick(now);
      assert.equal(r.drawings.length, before, "waking starts a fresh clock");
      now += 50;
      r.tick(now);
      assert.equal(r.drawings.length, before + 1);
      settle();
    }
  } finally {
    r.restore();
  }
});

test("lite work statuses continue until completion and remain externally pausable", async () => {
  const r = runtime();
  try {
    const { controller } = await r.create({
      variant: "sidebar",
      lowPowerMode: true,
    });
    let now = 0;
    for (const status of ["thinking", "searching", "responding"]) {
      controller.setStatus(status);
      for (let index = 0; index < 240; index++) {
        r.tick(now);
        now += 50;
      }
      assert.equal(
        r.pending.size,
        1,
        `${status} must continue beyond the idle window`,
      );
      controller.setPaused(true);
      assert.equal(r.pending.size, 0);
      const count = r.drawings.length;
      now += 50_000;
      r.tick(now);
      controller.setHovered(true);
      controller.fire("tap");
      assert.equal(
        r.pending.size,
        0,
        "interactions cannot override visibility or parent pause",
      );
      controller.setPaused(false);
      r.tick(now);
      assert.equal(r.drawings.length, count);
      now += 50;
    }
    controller.setStatus("success");
    for (let index = 0; index < 180; index++) {
      r.tick(now);
      now += 50;
    }
    assert.equal(r.pending.size, 0);
  } finally {
    r.restore();
  }
});

test("live power changes update resolution and scheduling without restarting the model", async () => {
  const r = runtime();
  try {
    const { controller, canvas } = await r.create({
      devicePixelRatio: 2,
      status: "thinking",
    });
    r.tick(0);
    r.tick(50);
    const pose = r.drawings.at(-1).pose;
    controller.setLowPowerMode(true);
    assert.equal(canvas.width, 160);
    assert.deepEqual(r.drawings.at(-1).pose, pose);
    assert.equal(r.pending.size, 1);
    controller.resize(2);
    assert.equal(canvas.width, 160);
    controller.setPaused(true);
    controller.setLowPowerMode(false);
    assert.equal(canvas.width, 320);
    assert.equal(r.pending.size, 0, "profile change must not override pause");
    assert.deepEqual(r.drawings.at(-1).pose, pose);
    controller.setPaused(false);
    r.tick(20_000);
    assert.deepEqual(r.drawings.at(-1).pose, pose);
    r.tick(20_017);
    assert.notDeepEqual(r.drawings.at(-1).pose, pose);
  } finally {
    r.restore();
  }
});

test("abort during shared image loading rejects promptly without breaking the other avatar", async () => {
  const r = runtime({ autoLoad: false });
  try {
    const abort = new AbortController();
    const first = r.create({ signal: abort.signal });
    const second = r.create({ variant: "sidebar" });
    abort.abort();
    await assert.rejects(first, { name: "AbortError" });
    assert.equal(r.pending.size, 0);
    for (const image of r.images) image.onload();
    await second;
    assert.equal(r.pending.size, 1);
    assert.equal(r.images.length, 5);
  } finally {
    r.restore();
  }
});

test("failed images are retryable and unavailable Canvas2D rejects before a clock is started", async () => {
  const failed = runtime();
  try {
    failed.fail();
    await assert.rejects(failed.create(), /illustration layer unavailable/);
    assert.equal(failed.pending.size, 0);
    await failed.create();
    assert.equal(failed.images.length, 10);
  } finally {
    failed.restore();
  }
  const unavailable = runtime({ missingContext: true });
  try {
    await assert.rejects(unavailable.create(), /Canvas2D unavailable/);
    assert.equal(unavailable.pending.size, 0);
  } finally {
    unavailable.restore();
  }
});

test("DPR and surface allocation are bounded; destruction and late calls are idempotent", async () => {
  const r = runtime({ size: 10_000 });
  try {
    const abort = new AbortController();
    const { controller, canvas } = await r.create({
      devicePixelRatio: 100,
      signal: abort.signal,
    });
    assert.equal(canvas.width, 1024);
    assert.equal(canvas.height, 1024);
    abort.abort();
    assert.equal(r.pending.size, 0);
    assert.equal(canvas.width, 0);
    assert.equal(canvas.height, 0);
    const count = r.drawings.length;
    controller.destroy();
    controller.setStatus("success");
    controller.setLowPowerMode(true);
    controller.setLook(1, 1);
    controller.setHovered(true);
    controller.setPressed(true);
    controller.setIntensity(1);
    controller.fire("celebrate");
    controller.setPaused(false);
    controller.resize(2);
    r.tick(100);
    assert.equal(r.drawings.length, count);
    assert.equal(r.pending.size, 0);
  } finally {
    r.restore();
  }
});
