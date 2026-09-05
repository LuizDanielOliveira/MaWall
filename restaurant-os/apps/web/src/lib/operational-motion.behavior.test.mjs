import assert from "node:assert/strict";
import test from "node:test";
import {
  React,
  loadComponent,
  mount,
} from "./test-support/component-harness.mjs";

function motionEnvironment() {
  const animations = [];
  const originalAnimate = HTMLElement.prototype.animate;
  const originalRect = HTMLElement.prototype.getBoundingClientRect;
  const originalMedia = window.matchMedia;
  const hidden = Object.getOwnPropertyDescriptor(document, "hidden");
  const media = new window.EventTarget();
  media.matches = false;
  window.matchMedia = () => media;
  Object.defineProperty(document, "hidden", {
    configurable: true,
    value: false,
  });
  HTMLElement.prototype.getBoundingClientRect = () => ({
    x: 20,
    y: 20,
    top: 20,
    left: 20,
    bottom: 44,
    right: 100,
    width: 80,
    height: 24,
  });
  HTMLElement.prototype.animate = function (frames, options) {
    const animation = {
      element: this,
      frames,
      options,
      cancelled: false,
      onfinish: null,
      oncancel: null,
      cancel() {
        this.cancelled = true;
        this.oncancel?.();
      },
    };
    animations.push(animation);
    return animation;
  };
  return {
    animations,
    media,
    setHidden(value) {
      Object.defineProperty(document, "hidden", { configurable: true, value });
      document.dispatchEvent(new window.Event("visibilitychange"));
    },
    setReduced(value) {
      media.matches = value;
      media.dispatchEvent(new window.Event("change"));
    },
    restore() {
      HTMLElement.prototype.animate = originalAnimate;
      HTMLElement.prototype.getBoundingClientRect = originalRect;
      window.matchMedia = originalMedia;
      if (hidden) Object.defineProperty(document, "hidden", hidden);
      else delete document.hidden;
    },
  };
}

test("operational feedback is finite and affects only compositor properties", () => {
  const env = motionEnvironment();
  const { playOperationalChange } = loadComponent("ui/operational-motion.ts");
  const element = document.createElement("span");
  const stop = playOperationalChange(element);
  try {
    assert.equal(env.animations.length, 1);
    const animation = env.animations[0];
    assert.ok(
      animation.options.duration > 0 && animation.options.duration <= 320,
    );
    assert.notEqual(animation.options.iterations, Infinity);
    assert.equal(animation.options.fill, "none");
    assert.ok(
      animation.frames.every((frame) =>
        Object.keys(frame).every((key) =>
          ["opacity", "transform"].includes(key),
        ),
      ),
    );
    animation.onfinish();
    env.setHidden(true);
    assert.equal(
      animation.cancelled,
      false,
      "completed animation releases listeners",
    );
  } finally {
    stop();
    env.restore();
  }
});

test("hidden, reduced-motion and offscreen changes do not queue an animation", () => {
  const env = motionEnvironment();
  const { playOperationalChange } = loadComponent("ui/operational-motion.ts");
  const element = document.createElement("span");
  try {
    env.setHidden(true);
    playOperationalChange(element);
    env.setHidden(false);
    env.setReduced(true);
    playOperationalChange(element);
    env.setReduced(false);
    element.getBoundingClientRect = () => ({
      width: 80,
      height: 24,
      top: 9000,
      bottom: 9024,
      left: 20,
      right: 100,
    });
    playOperationalChange(element);
    assert.equal(env.animations.length, 0);
    env.setHidden(true);
    env.setHidden(false);
    assert.equal(
      env.animations.length,
      0,
      "returning to a tab does not replay stale work",
    );
  } finally {
    env.restore();
  }
});

test("visibility and preference changes cancel in-flight feedback", () => {
  const env = motionEnvironment();
  const { playOperationalChange } = loadComponent("ui/operational-motion.ts");
  const element = document.createElement("span");
  try {
    playOperationalChange(element);
    env.setHidden(true);
    assert.equal(env.animations[0].cancelled, true);
    env.setHidden(false);
    assert.equal(env.animations.length, 1);
    playOperationalChange(element);
    env.setReduced(true);
    assert.equal(env.animations[1].cancelled, true);
    assert.equal(env.animations[1].onfinish, null);
  } finally {
    env.restore();
  }
});

test("a new state supersedes the previous animation without retaining effects", () => {
  const env = motionEnvironment();
  const { playOperationalChange } = loadComponent("ui/operational-motion.ts");
  const element = document.createElement("span");
  let stop;
  try {
    playOperationalChange(element);
    stop = playOperationalChange(element);
    assert.equal(env.animations.length, 2);
    assert.equal(env.animations[0].cancelled, true);
    assert.equal(env.animations[0].onfinish, null);
    assert.equal(env.animations[1].cancelled, false);
  } finally {
    stop?.();
    env.restore();
  }
});

test("unsupported or failed animation APIs leave the interface usable", () => {
  const env = motionEnvironment();
  const { playOperationalChange } = loadComponent("ui/operational-motion.ts");
  const element = document.createElement("span");
  try {
    element.animate = undefined;
    assert.doesNotThrow(() => playOperationalChange(element)());
    element.animate = () => {
      throw new Error("animation unavailable");
    };
    assert.doesNotThrow(() => playOperationalChange(element)());
  } finally {
    env.restore();
  }
});

test("real React state changes animate once; refetch, clocks and identity switches do not", async () => {
  const env = motionEnvironment();
  const { useOperationalChangeMotion } = loadComponent(
    "ui/use-operational-change-motion.ts",
  );
  function Probe({ id, status, clock }) {
    const ref = useOperationalChangeMotion(id, status, ".status");
    return React.createElement(
      "button",
      { ref },
      React.createElement("span", { className: "status" }, status),
      React.createElement("span", null, clock),
    );
  }
  const view = await mount(
    Probe,
    { id: "A", status: "OPEN", clock: 1 },
    (child) => React.createElement(React.StrictMode, null, child),
  );
  try {
    assert.equal(env.animations.length, 0);
    await view.render({ id: "A", status: "OPEN", clock: 2 });
    assert.equal(env.animations.length, 0);
    await view.render({ id: "A", status: "READY", clock: 3 });
    assert.equal(env.animations.length, 1);
    assert.equal(env.animations[0].element.className, "status");
    await view.render({ id: "A", status: "READY", clock: 4 });
    assert.equal(env.animations.length, 1);
    await view.render({ id: "B", status: "DELIVERED", clock: 5 });
    assert.equal(env.animations.length, 1);
    assert.equal(env.animations[0].cancelled, true);
    await view.render({ id: "B", status: "CANCELLED", clock: 6 });
    assert.equal(env.animations.length, 2);
  } finally {
    await view.unmount();
    assert.equal(env.animations.at(-1).cancelled, true);
    env.restore();
  }
});
