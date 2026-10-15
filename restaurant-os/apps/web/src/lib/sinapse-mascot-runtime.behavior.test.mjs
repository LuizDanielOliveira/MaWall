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
        renderNativeMascot(ctx, _images, pose, compact) {
          drawings.push({ canvas: ctx.canvas, pose: { ...pose }, compact });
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
