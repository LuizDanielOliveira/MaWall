import assert from "node:assert/strict";
import test from "node:test";
import { React, act, loadComponent, mount, waitFor } from "./test-support/component-harness.mjs";

const originalMark = '<span class="ros-sinapse-mark" aria-hidden="true"></span>';

test("disabled Rive preserves the existing navigation mark and never loads the mascot chunk", async () => {
  let loads = 0;
  const { SinapseNavIcon } = loadComponent("components/brain/SinapseNavIcon.tsx", {
    "./sinapse-mascot-enabled": { SINAPSE_MASCOT_ENABLED: false },
    get "./SinapseNavMascot"() {
      loads += 1;
      throw new Error("disabled mascot must stay unloaded");
    },
  });
  const view = await mount(SinapseNavIcon);
  try {
    assert.equal(view.element.innerHTML, originalMark);
    assert.equal(loads, 0);
  } finally {
    await view.unmount();
  }
});

test("a failed optional Rive chunk leaves the same navigation mark without a shell error", async () => {
  let loads = 0;
  const { SinapseNavIcon } = loadComponent("components/brain/SinapseNavIcon.tsx", {
    "./sinapse-mascot-enabled": { SINAPSE_MASCOT_ENABLED: true },
    get "./SinapseNavMascot"() {
      loads += 1;
      throw new Error("fixture chunk unavailable");
    },
  });
  const view = await mount(SinapseNavIcon);
  try {
    await waitFor(() => loads === 1);
    assert.equal(view.element.innerHTML, originalMark);
    assert.equal(view.element.querySelector("canvas"), null);
  } finally {
    await view.unmount();
  }
});

test("the local preview override agrees with the hero and loads only when exactly enabled", async () => {
  for (const value of [null, "0", "true", "1"]) {
    if (value === null) window.localStorage.removeItem("ros:sinapse-mascot");
    else window.localStorage.setItem("ros:sinapse-mascot", value);
    let loads = 0;
    const { SINAPSE_MASCOT_ACTIVE } = loadComponent("components/brain/sinapse-mascot-contract.ts", {
      "./sinapse-mascot-enabled": { SINAPSE_MASCOT_ENABLED: false },
    });
    const { SinapseNavIcon } = loadComponent("components/brain/SinapseNavIcon.tsx", {
      "./sinapse-mascot-enabled": { SINAPSE_MASCOT_ENABLED: false },
      get "./SinapseNavMascot"() {
        loads += 1;
        return { SinapseNavMascot: () => React.createElement("span", { "data-preview": true }) };
      },
    });
    const view = await mount(SinapseNavIcon);
    try {
      assert.equal(SINAPSE_MASCOT_ACTIVE, value === "1");
      if (SINAPSE_MASCOT_ACTIVE) await waitFor(() => view.element.querySelector("[data-preview]"));
      else assert.equal(view.element.innerHTML, originalMark);
      assert.equal(loads, SINAPSE_MASCOT_ACTIVE ? 1 : 0);
    } finally {
      await view.unmount();
      window.localStorage.removeItem("ros:sinapse-mascot");
    }
  }
});

test("blocked storage preserves the navigation and hero defaults without loading decoration", async () => {
  const storage = Object.getOwnPropertyDescriptor(window, "localStorage");
  Object.defineProperty(window, "localStorage", {
    configurable: true,
    get() { throw new Error("fixture storage blocked"); },
  });
  let view;
  let loads = 0;
  try {
    const { SINAPSE_MASCOT_ACTIVE } = loadComponent("components/brain/sinapse-mascot-contract.ts", {
      "./sinapse-mascot-enabled": { SINAPSE_MASCOT_ENABLED: false },
    });
    const { SinapseNavIcon } = loadComponent("components/brain/SinapseNavIcon.tsx", {
      "./sinapse-mascot-enabled": { SINAPSE_MASCOT_ENABLED: false },
      get "./SinapseNavMascot"() {
        loads += 1;
        throw new Error("disabled decoration must stay unloaded");
      },
    });
    view = await mount(SinapseNavIcon);
    assert.equal(SINAPSE_MASCOT_ACTIVE, false);
    assert.equal(view.element.innerHTML, originalMark);
    assert.equal(loads, 0);
  } finally {
    await view?.unmount();
    Object.defineProperty(window, "localStorage", storage);
  }
});

test("the compact mascot preserves its decorative DOM, state and still image without loading animation", async () => {
  let loads = 0;
  const { SinapseMascot } = loadComponent("components/brain/SinapseMascot.tsx", {
    "../../lib/immersive-performance": {
      useImmersiveRenderPolicy: () => ({ dpr: 1, isDocumentVisible: true, prefersReducedMotion: true }),
    },
    get "./sinapse-mascot-runtime"() {
      loads += 1;
      throw new Error("reduced motion must not load animation");
    },
  });
  const { SinapseNavMascot } = loadComponent("components/brain/SinapseNavMascot.tsx", {
    "./SinapseMascot": { SinapseMascot },
    "./sinapse-mascot-status": { useSinapseMascotStatus: () => "focused" },
  });
  const view = await mount(SinapseNavMascot);
  try {
    const mascot = view.element.querySelector(".bchat-mascot.is-sidebar");
    assert.ok(mascot);
    assert.equal(mascot.getAttribute("aria-hidden"), "true");
    assert.equal(mascot.getAttribute("data-status"), "focused");
    const still = mascot.querySelector("img.bchat-mascot-still");
    assert.equal(still.getAttribute("alt"), "");
    assert.equal(still.getAttribute("src"), "/assets/sinapse/sinapse-mascot-still.webp?v=3");
    assert.equal(still.getAttribute("decoding"), "async");
    assert.equal(still.draggable, false);
    assert.equal(mascot.querySelector("canvas"), null);
    assert.equal(loads, 0);
  } finally {
    await view.unmount();
  }
});

test("the mascot hero keeps its forwarded reference and additional class", async () => {
  const ref = React.createRef();
  const { SinapseMascot } = loadComponent("components/brain/SinapseMascot.tsx", {
    "../../lib/immersive-performance": {
      useImmersiveRenderPolicy: () => ({ dpr: 1, isDocumentVisible: true, prefersReducedMotion: true }),
    },
  });
  const view = await mount(() => React.createElement(SinapseMascot, {
    ref, variant: "hero", status: "thinking", className: "fixture-hero",
  }));
  try {
    assert.equal(ref.current, view.element.querySelector(".bchat-mascot.is-hero.fixture-hero"));
    assert.equal(ref.current.getAttribute("data-status"), "thinking");
    assert.equal(ref.current.getAttribute("aria-hidden"), "true");
  } finally {
    await view.unmount();
  }
  assert.equal(ref.current, null);
});

test("changing low power mode at DPR 1 stops and restarts the mounted mascot", async () => {
  const root = document.documentElement;
  const previousPower = root.getAttribute("data-ros-power");
  root.removeAttribute("data-ros-power");
  const controllers = [];
  const { SinapseMascot } = loadComponent("components/brain/SinapseMascot.tsx", {
    "../../lib/immersive-performance": {
      // DPR stays at 1 in both power modes; no parent/policy rerender can help.
      useImmersiveRenderPolicy: () => ({ dpr: 1, isDocumentVisible: true, prefersReducedMotion: false }),
    },
    "./sinapse-mascot-runtime": {
      async createSinapseMascot(options) {
        const controller = {
          options, destroyed: 0,
          setStatus() {}, setLook() {}, setHovered() {}, setPressed() {},
          setIntensity() {}, fire() {}, setPaused() {}, resize() {},
          destroy() { this.destroyed += 1; },
        };
        controllers.push(controller);
        return controller;
      },
    },
  });
  const view = await mount(SinapseMascot, { variant: "hero" });
  try {
    await waitFor(() => view.element.querySelector("[data-ready]"));
    assert.equal(controllers.length, 1);
    assert.equal(controllers[0].options.devicePixelRatio, 1);
    await act(async () => root.setAttribute("data-ros-power", "lite"));
    await waitFor(() => view.element.querySelector("canvas") === null);
    assert.equal(controllers[0].destroyed, 1);
    assert.equal(controllers[0].options.signal.aborted, true);
    assert.ok(view.element.querySelector("img.bchat-mascot-still"));
    assert.equal(view.element.querySelector("[data-ready]"), null);

    await act(async () => root.removeAttribute("data-ros-power"));
    await waitFor(() => view.element.querySelector("[data-ready]"));
    assert.equal(controllers.length, 2);
    assert.equal(controllers[1].options.devicePixelRatio, 1);
    assert.equal(controllers[1].destroyed, 0);
  } finally {
    await view.unmount();
    if (previousPower === null) root.removeAttribute("data-ros-power");
    else root.setAttribute("data-ros-power", previousPower);
  }
  assert.equal(controllers[1].destroyed, 1);
});

test("low power mode arriving between render and subscription prevents runtime loading", async () => {
  const root = document.documentElement;
  const previousPower = root.getAttribute("data-ros-power");
  root.removeAttribute("data-ros-power");
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "MutationObserver");
  const NativeObserver = globalThis.MutationObserver;
  let changed = false;
  let loads = 0;
  Object.defineProperty(globalThis, "MutationObserver", {
    configurable: true,
    value: class extends NativeObserver {
      observe(...args) {
        if (!changed) {
          changed = true;
          root.setAttribute("data-ros-power", "lite");
        }
        super.observe(...args);
      }
    },
  });
  let view;
  try {
    const { SinapseMascot } = loadComponent("components/brain/SinapseMascot.tsx", {
      "../../lib/immersive-performance": {
        useImmersiveRenderPolicy: () => ({ dpr: 1, isDocumentVisible: true, prefersReducedMotion: false }),
      },
      get "./sinapse-mascot-runtime"() {
        loads += 1;
        throw new Error("low power mode must not load animation");
      },
    });
    view = await mount(SinapseMascot, { variant: "hero" });
    assert.equal(changed, true);
    assert.equal(view.element.querySelector("canvas"), null);
    assert.equal(loads, 0);
  } finally {
    await view?.unmount();
    Object.defineProperty(globalThis, "MutationObserver", descriptor);
    if (previousPower === null) root.removeAttribute("data-ros-power");
    else root.setAttribute("data-ros-power", previousPower);
  }
});

test("returning to the visible hero does not replay its greeting and dragging away releases the press", async () => {
  const previousNow = Date.now;
  let now = 10_000;
  Date.now = () => now;
  const triggers = [];
  const presses = [];
  const controller = {
    setStatus() {}, setLook() {}, setHovered() {}, setIntensity() {}, setPaused() {}, resize() {}, destroy() {},
    fire(trigger) { triggers.push(trigger); },
    setPressed(pressed) { presses.push(pressed); },
  };
  const { SinapseMascot } = loadComponent("components/brain/SinapseMascot.tsx", {
    "../../lib/immersive-performance": {
      useImmersiveRenderPolicy: () => ({ dpr: 1, isDocumentVisible: true, prefersReducedMotion: false }),
    },
    "./sinapse-mascot-runtime": { async createSinapseMascot() { return controller; } },
  });
  let view;
  try {
    view = await mount(SinapseMascot, { variant: "hero", greet: true });
    await waitFor(() => triggers.length === 1);
    assert.deepEqual(triggers, ["greet"]);
    await view.render({ variant: "hero", greet: true, paused: true });
    now += 10_000;
    await view.render({ variant: "hero", greet: true, paused: false });
    assert.deepEqual(triggers, ["greet"]);
    const mascot = view.element.querySelector(".bchat-mascot");
    mascot.dispatchEvent(new window.Event("pointerdown"));
    mascot.dispatchEvent(new window.Event("pointerleave"));
    assert.deepEqual(presses.slice(-2), [true, false]);
  } finally {
    await view?.unmount();
    Date.now = previousNow;
  }
});
