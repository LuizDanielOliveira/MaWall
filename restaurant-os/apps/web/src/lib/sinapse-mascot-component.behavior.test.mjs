import assert from "node:assert/strict";
import test from "node:test";
import {
  act,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";

function setup() {
  const previousIntersection = globalThis.IntersectionObserver;
  const previousResize = globalThis.ResizeObserver;
  const intersections = [];
  const creations = [];
  let policy = {
    dpr: 1.75,
    prefersReducedMotion: false,
    isDocumentVisible: true,
  };
  let downloads = 0;
  globalThis.IntersectionObserver = class {
    constructor(callback) {
      this.callback = callback;
      intersections.push(this);
    }
    observe() {
      this.callback([{ isIntersecting: true }]);
    }
    disconnect() {}
  };
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
  };
  const { SinapseMascot } = loadComponent(
    "components/brain/SinapseMascot.tsx",
    {
      "../../design-system/v2/theme": {
        isLowPowerMode: () =>
          document.documentElement.getAttribute("data-ros-power") === "lite",
      },
      "../../lib/immersive-performance": {
        useImmersiveRenderPolicy: () => policy,
      },
      get "./sinapse-mascot-runtime"() {
        downloads++;
        return {
          async createSinapseMascot(options) {
            const calls = [];
            const controller = Object.fromEntries(
              [
                "setStatus",
                "setLook",
                "setHovered",
                "setPressed",
                "setIntensity",
                "fire",
                "setPaused",
                "setLowPowerMode",
                "resize",
                "destroy",
              ].map((method) => [
                method,
                (...args) => calls.push([method, ...args]),
              ]),
            );
            creations.push({ options, calls, controller });
            return controller;
          },
        };
      },
    },
  );
  return {
    SinapseMascot,
    creations,
    intersections,
    get downloads() {
      return downloads;
    },
    setPolicy(next) {
      policy = { ...policy, ...next };
    },
    restore() {
      globalThis.IntersectionObserver = previousIntersection;
      globalThis.ResizeObserver = previousResize;
      document.documentElement.removeAttribute("data-ros-power");
    },
  };
}

test("lite mounts the native animation and reacts to power changes without replacing it", async () => {
  const s = setup();
  document.documentElement.setAttribute("data-ros-power", "lite");
  let view;
  try {
    view = await mount(s.SinapseMascot, { variant: "hero" });
    await waitFor(() => view.element.querySelector("[data-ready]") !== null);
    assert.equal(s.downloads, 1);
    assert.equal(s.creations.length, 1);
    assert.equal(s.creations[0].options.lowPowerMode, true);
    assert.equal(s.creations[0].options.devicePixelRatio, 1);
    assert.equal(
      view.element.querySelector(".bchat-mascot").dataset.motionProfile,
      "lite",
    );
    await act(async () =>
      document.documentElement.setAttribute("data-ros-power", "full"),
    );
    await waitFor(
      () =>
        view.element.querySelector(".bchat-mascot").dataset.motionProfile ===
        "full",
    );
    assert.equal(
      s.creations.length,
      1,
      "live power changes reuse the current animation and pose",
    );
    assert(
      s.creations[0].calls.some(
        ([method, value]) => method === "setLowPowerMode" && value === false,
      ),
    );
    assert(
      s.creations[0].calls.some(
        ([method, value]) => method === "resize" && value === 1.75,
      ),
    );
    await act(async () =>
      document.documentElement.setAttribute("data-ros-power", "lite"),
    );
    await waitFor(
      () =>
        view.element.querySelector(".bchat-mascot").dataset.motionProfile ===
        "lite",
    );
    assert.equal(s.creations.length, 1);
    assert.equal(
      s.creations[0].calls.filter(([method]) => method === "resize").at(-1)[1],
      1,
    );
  } finally {
    await view?.unmount();
    s.restore();
  }
});

test("reduced motion, historical avatars and initial visibility or parent pause prevent runtime loading", async () => {
  for (const scenario of ["reduced", "historical", "hidden", "paused"]) {
    const s = setup();
    document.documentElement.setAttribute("data-ros-power", "lite");
    let view;
    try {
      s.setPolicy({
        prefersReducedMotion: scenario === "reduced",
        isDocumentVisible: scenario !== "hidden",
      });
      view = await mount(s.SinapseMascot, {
        variant: "hero",
        animated: scenario !== "historical",
        paused: scenario === "paused",
      });
      assert.equal(s.downloads, 0, scenario);
      assert.equal(s.creations.length, 0, scenario);
      assert.equal(view.element.querySelector("canvas"), null, scenario);
      assert(
        view.element.querySelector("img"),
        "the original still remains available",
      );
    } finally {
      await view?.unmount();
      s.restore();
    }
  }
});

test("a mounted lite mascot pauses offscreen and hidden, resumes, and releases its runtime for reduced motion", async () => {
  const s = setup();
  document.documentElement.setAttribute("data-ros-power", "lite");
  let view;
  try {
    view = await mount(s.SinapseMascot, {
      variant: "hero",
      status: "thinking",
    });
    await waitFor(() => view.element.querySelector("[data-ready]") !== null);
    const lastPause = () =>
      s.creations[0].calls
        .filter(([method]) => method === "setPaused")
        .at(-1)[1];
    await act(async () =>
      s.intersections[0].callback([{ isIntersecting: false }]),
    );
    assert.equal(lastPause(), true);
    await act(async () =>
      s.intersections[0].callback([{ isIntersecting: true }]),
    );
    assert.equal(lastPause(), false);
    s.setPolicy({ isDocumentVisible: false });
    await view.render({ variant: "hero", status: "thinking" });
    assert.equal(lastPause(), true);
    s.setPolicy({ isDocumentVisible: true });
    await view.render({ variant: "hero", status: "thinking" });
    assert.equal(lastPause(), false);
    assert.equal(s.creations.length, 1);
    s.setPolicy({ prefersReducedMotion: true });
    await view.render({ variant: "hero", status: "thinking" });
    assert.equal(view.element.querySelector("canvas"), null);
    assert.equal(
      view.element.querySelector(".bchat-mascot").dataset.motionProfile,
      "static",
    );
    assert(s.creations[0].calls.some(([method]) => method === "destroy"));
    assert.equal(s.creations[0].options.signal.aborted, true);
  } finally {
    await view?.unmount();
    s.restore();
  }
});
