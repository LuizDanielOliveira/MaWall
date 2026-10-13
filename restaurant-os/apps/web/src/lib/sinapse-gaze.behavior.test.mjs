import assert from "node:assert/strict";
import test from "node:test";
import {
  React,
  act,
  loadComponent,
  mount,
} from "./test-support/component-harness.mjs";

const { useSinapseGaze } = loadComponent(
  "components/brain/use-sinapse-gaze.ts",
);
const h = React.createElement;
const box = (left, top, width, height) => ({
  left,
  top,
  width,
  height,
  right: left + width,
  bottom: top + height,
});

async function open() {
  let renders = 0;
  const frames = new Map();
  let nextFrame = 0;
  const originalRaf = window.requestAnimationFrame;
  const originalCancel = window.cancelAnimationFrame;
  const originalMedia = window.matchMedia;
  const hiddenDescriptor = Object.getOwnPropertyDescriptor(document, "hidden");
  let hidden = false;
  Object.defineProperty(document, "hidden", {
    configurable: true,
    get: () => hidden,
  });
  const media = new window.EventTarget();
  media.matches = false;
  window.matchMedia = () => media;
  window.requestAnimationFrame = (callback) => {
    frames.set(++nextFrame, callback);
    return nextFrame;
  };
  window.cancelAnimationFrame = (id) => frames.delete(id);
  function Fixture({ still = false, turn }) {
    renders += 1;
    const rootRef = React.useRef(null);
    useSinapseGaze(rootRef, still, turn);
    return h(
      "div",
      { ref: rootRef, className: "brain-chat" },
      h(
        "div",
        { className: "bchat-scroll" },
        h("span", {
          key: turn ?? "home",
          className: `bchat-orb is-${turn ? "row" : "hero"}`,
        }),
      ),
    );
  }
  const view = await mount(Fixture);
  const root = view.element.firstChild;
  const scroller = root.firstChild;
  root.getBoundingClientRect = () => box(0, 0, 900, 700);
  scroller.getBoundingClientRect = () => box(0, 50, 900, 550);
  const orb = () => root.querySelector(".bchat-orb");
  const measure = () => {
    orb().getBoundingClientRect = () => box(400, 200, 100, 100);
  };
  measure();
  const move = (x = 900, y = 700, pointerType = "mouse") => {
    const event = new window.MouseEvent("pointermove", {
      bubbles: true,
      clientX: x,
      clientY: y,
    });
    Object.defineProperty(event, "pointerType", { value: pointerType });
    root.dispatchEvent(event);
  };
  const flushFrame = () => {
    const pending = [...frames.values()];
    frames.clear();
    pending.forEach((callback) => callback(0));
  };
  return {
    root,
    scroller,
    orb,
    view,
    move,
    flushFrame,
    frames,
    media,
    renders: () => renders,
    measure,
    setHidden: (value) => {
      hidden = value;
      document.dispatchEvent(new window.Event("visibilitychange"));
    },
    async close() {
      await view.unmount();
      window.requestAnimationFrame = originalRaf;
      window.cancelAnimationFrame = originalCancel;
      window.matchMedia = originalMedia;
      document.documentElement.removeAttribute("data-ros-power");
      if (hiddenDescriptor)
        Object.defineProperty(document, "hidden", hiddenDescriptor);
      else delete document.hidden;
    },
  };
}

const assertCentered = (orb) => {
  assert.equal(orb.style.getPropertyValue("--bchat-look-x"), "");
  assert.equal(orb.style.getPropertyValue("--bchat-look-y"), "");
  assert.equal(orb.hasAttribute("data-gaze"), false);
};

test("gaze uses the latest mouse position in one frame, clamps travel, and never rerenders React", async () => {
  const env = await open();
  try {
    const renders = env.renders();
    env.move(0, 0);
    env.move(5000, -5000);
    assert.equal(env.frames.size, 1);
    assertCentered(env.orb());
    env.flushFrame();
    assert.equal(env.orb().style.getPropertyValue("--bchat-look-x"), "1.000");
    assert.equal(env.orb().style.getPropertyValue("--bchat-look-y"), "-1.000");
    assert.equal(env.orb().dataset.gaze, "pointer");
    assert.equal(env.renders(), renders);
    assert.equal(env.frames.size, 0, "no perpetual animation loop");
    env.move();
    env.root.dispatchEvent(new window.Event("pointerleave"));
    assertCentered(env.orb());
    assert.equal(
      env.frames.size,
      0,
      "leaving cancels even an outstanding frame",
    );
  } finally {
    await env.close();
  }
});

test("touch stays still; gaze transfers from home to the current reply and stops when clipped or unmounted", async () => {
  const env = await open();
  try {
    env.move(900, 700, "touch");
    env.move(900, 700, "pen");
    assert.equal(env.frames.size, 0);
    env.move();
    env.flushFrame();
    const hero = env.orb();
    await env.view.render({ turn: "a-1" });
    env.measure();
    assertCentered(hero);
    env.move(0, 0);
    env.flushFrame();
    assert.equal(
      env.orb().dataset.gaze,
      "pointer",
      "the reply mascot follows the mouse too",
    );
    assert.equal(env.orb().style.getPropertyValue("--bchat-look-x"), "-1.000");
    const oldReply = env.orb();
    await env.view.render({ turn: "a-2" });
    env.measure();
    assertCentered(oldReply);
    env.orb().getBoundingClientRect = () => box(400, -200, 100, 100);
    env.move();
    env.flushFrame();
    assertCentered(env.orb());
    env.measure();
    env.move();
    env.flushFrame();
    const current = env.orb();
    env.move();
    await env.view.unmount();
    assertCentered(current);
    assert.equal(env.frames.size, 0);
    env.move();
    assert.equal(env.frames.size, 0, "detached root has no mouse listener");
  } finally {
    await env.close();
  }
});

test("gaze resets and stays paused for reduced motion, hidden tabs, lite mode and idle state", async () => {
  const env = await open();
  try {
    const track = () => {
      env.move();
      env.flushFrame();
    };
    track();
    env.media.matches = true;
    env.media.dispatchEvent(new window.Event("change"));
    assertCentered(env.orb());
    track();
    assertCentered(env.orb());
    env.media.matches = false;
    env.media.dispatchEvent(new window.Event("change"));
    track();
    assert.equal(env.orb().dataset.gaze, "pointer");
    env.setHidden(true);
    assertCentered(env.orb());
    track();
    assertCentered(env.orb());
    env.setHidden(false);
    track();
    await act(async () => {
      document.documentElement.dataset.rosPower = "lite";
    });
    assertCentered(env.orb());
    track();
    assertCentered(env.orb());
    await act(async () => {
      document.documentElement.removeAttribute("data-ros-power");
    });
    track();
    await env.view.render({ still: true });
    assertCentered(env.orb());
    track();
    assertCentered(env.orb());
    await env.view.render({ still: false });
    track();
    assert.equal(env.orb().dataset.gaze, "pointer");
    window.dispatchEvent(new window.Event("blur"));
    assertCentered(env.orb());
    track();
    env.scroller.dispatchEvent(new window.Event("scroll"));
    assertCentered(env.orb());
  } finally {
    await env.close();
  }
});
