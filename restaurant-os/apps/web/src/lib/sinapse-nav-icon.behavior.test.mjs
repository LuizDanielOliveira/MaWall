import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { React, act, loadComponent, mount, waitFor } from "./test-support/component-harness.mjs";

const staticMark = '<span class="ros-sinapse-mark" aria-hidden="true"></span>';

test("the unloaded shell and command palette use the same blue resting artwork", () => {
  const markCss = readFileSync(new URL("../components/brain/sinapse-mark.css", import.meta.url), "utf8");
  assert.match(markCss, /sinapse-mascot-still\.webp\?v=3/);
  assert.doesNotMatch(markCss, /data:image\/svg|ros-sinapse-whip/);
  assert.match(markCss, /overflow: hidden/);
});

test("disabled animation preserves the blue navigation mark and never loads the mascot chunk", async () => {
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
    assert.equal(view.element.innerHTML, staticMark);
    assert.equal(loads, 0);
  } finally {
    await view.unmount();
  }
});

test("a failed optional animation chunk leaves the same blue navigation mark without a shell error", async () => {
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
    assert.equal(view.element.innerHTML, staticMark);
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
      else assert.equal(view.element.innerHTML, staticMark);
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
    assert.equal(view.element.innerHTML, staticMark);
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

test("disabling motion keeps the home and legacy callers on the same blue identity", async () => {
  const stubs = {
    "react-i18next": { useTranslation: () => ({ t: (key) => key }) },
    "./sinapse-mascot-contract": {
      SINAPSE_MASCOT_ACTIVE: false,
      SINAPSE_MASCOT_STILL_URL: "/assets/sinapse/sinapse-mascot-still.webp?v=3",
    },
    "../../lib/immersive-performance": {
      useImmersiveRenderPolicy: () => ({ dpr: 1, isDocumentVisible: true, prefersReducedMotion: false }),
    },
    get "./sinapse-mascot-runtime"() { throw new Error("disabled motion must not load the renderer"); },
  };
  const { SinapseHero } = loadComponent("components/brain/SinapseHome.tsx", stubs);
  const view = await mount(SinapseHero, { home: null, name: null, orbState: "idle" });
  try {
    assert.match(view.element.querySelector("img").getAttribute("src"), /sinapse-mascot-still\.webp/);
    assert.equal(view.element.querySelector(".bchat-char"), null);
    assert.equal(view.element.querySelector("canvas"), null);
  } finally {
    await view.unmount();
  }
  const { SinapseOrb } = loadComponent("components/brain/SinapseOrb.tsx", stubs);
  for (const size of ["hero", "row", "mini"]) {
    const legacy = await mount(SinapseOrb, { size, state: "thinking" });
    try {
      assert.equal(legacy.element.querySelector(".bchat-mascot").dataset.status, "thinking");
      assert.match(legacy.element.querySelector("img").getAttribute("src"), /sinapse-mascot-still\.webp/);
      assert.equal(legacy.element.querySelector("svg, canvas"), null);
    } finally {
      await legacy.unmount();
    }
  }
});

test("historical response avatars and a hidden first render never load animation", async () => {
  for (const mode of ["historical", "hidden"]) {
    let loads = 0;
    const { SinapseMascot } = loadComponent("components/brain/SinapseMascot.tsx", {
      "../../lib/immersive-performance": {
        useImmersiveRenderPolicy: () => ({ dpr: 1, isDocumentVisible: mode !== "hidden", prefersReducedMotion: false }),
      },
      get "./sinapse-mascot-runtime"() {
        loads += 1;
        throw new Error("a paused or hidden avatar must remain static");
      },
    });
    const view = await mount(SinapseMascot, {
      variant: "sidebar", paused: mode === "historical", interactive: false,
    });
    try {
      assert.equal(view.element.querySelector("canvas"), null, mode);
      assert.equal(loads, 0, mode);
      assert.match(view.element.querySelector("img").getAttribute("src"), /sinapse-mascot-still\.webp/);
    } finally {
      await view.unmount();
    }
  }
});

test("a paused avatar starts once on activation, then pauses without recreating its renderer", async () => {
  let loads = 0;
  let destroys = 0;
  const pauses = [];
  const { SinapseMascot } = loadComponent("components/brain/SinapseMascot.tsx", {
    "../../lib/immersive-performance": {
      useImmersiveRenderPolicy: () => ({ dpr: 1, isDocumentVisible: true, prefersReducedMotion: false }),
    },
    "./sinapse-mascot-runtime": {
      async createSinapseMascot() {
        loads += 1;
        return {
          setStatus() {}, setLook() {}, setHovered() {}, setPressed() {},
          setIntensity() {}, setLowPowerMode() {}, fire() {}, resize() {},
          setPaused(value) { pauses.push(value); },
          destroy() { destroys += 1; },
        };
      },
    },
  });
  const props = { variant: "hero", interactive: false };
  const view = await mount(SinapseMascot, { ...props, paused: true });
  try {
    assert.equal(loads, 0);
    assert.equal(view.element.querySelector("canvas"), null);
    await view.render({ ...props, paused: false });
    await waitFor(() => view.element.querySelector("[data-ready]"));
    const canvas = view.element.querySelector("canvas");
    assert.equal(loads, 1);
    assert.equal(pauses.at(-1), false);
    await view.render({ ...props, paused: true });
    assert.equal(pauses.at(-1), true);
    assert.equal(view.element.querySelector("canvas"), canvas);
    assert.equal(destroys, 0);
    await view.render({ ...props, paused: false });
    assert.equal(pauses.at(-1), false);
    assert.equal(loads, 1);
    await view.render({ ...props, animated: false });
    assert.equal(destroys, 1, "a historical avatar releases its renderer");
    assert.equal(view.element.querySelector("canvas"), null);
    assert.ok(view.element.querySelector("img.bchat-mascot-still"));
    await view.render({ ...props, animated: true, paused: false });
    await waitFor(() => loads === 2);
    assert.equal(destroys, 1, "retrying an old turn creates only its renderer");
  } finally {
    await view.unmount();
  }
  assert.equal(destroys, 2);
});

test("changing low power mode at DPR 1 reconfigures the mounted mascot without restarting it", async () => {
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
          options, destroyed: 0, powerModes: [],
          setStatus() {}, setLook() {}, setHovered() {}, setPressed() {},
          setIntensity() {}, fire() {}, setPaused() {}, resize() {},
          setLowPowerMode(value) { this.powerModes.push(value); },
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
    assert.equal(controllers[0].options.lowPowerMode, false);
    assert.deepEqual(controllers[0].powerModes, [false]);
    const canvas = view.element.querySelector("canvas");
    assert.ok(canvas);
    await act(async () => root.setAttribute("data-ros-power", "lite"));
    await waitFor(() => controllers[0].powerModes.at(-1) === true);
    assert.equal(view.element.querySelector(".bchat-mascot").dataset.motionProfile, "lite");
    assert.equal(controllers.length, 1);
    assert.equal(controllers[0].destroyed, 0);
    assert.equal(controllers[0].options.signal.aborted, false);
    assert.equal(view.element.querySelector("canvas"), canvas);
    assert.ok(view.element.querySelector("img.bchat-mascot-still"));
    assert.ok(view.element.querySelector("[data-ready]"));

    await act(async () => root.removeAttribute("data-ros-power"));
    await waitFor(() => controllers[0].powerModes.at(-1) === false);
    assert.equal(view.element.querySelector(".bchat-mascot").dataset.motionProfile, "full");
    assert.deepEqual(controllers[0].powerModes, [false, true, false]);
    assert.equal(controllers.length, 1);
    assert.equal(controllers[0].destroyed, 0);
    assert.equal(view.element.querySelector("canvas"), canvas);
    assert.ok(view.element.querySelector("[data-ready]"));
  } finally {
    await view.unmount();
    if (previousPower === null) root.removeAttribute("data-ros-power");
    else root.setAttribute("data-ros-power", previousPower);
  }
  assert.equal(controllers[0].destroyed, 1);
  assert.equal(controllers[0].options.signal.aborted, true);
});

test("low power mode arriving between render and subscription loads one runtime with the current profile", async () => {
  const root = document.documentElement;
  const previousPower = root.getAttribute("data-ros-power");
  root.removeAttribute("data-ros-power");
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "MutationObserver");
  const NativeObserver = globalThis.MutationObserver;
  let changed = false;
  let observations = 0;
  let loads = 0;
  const creations = [];
  const powerModes = [];
  let destroys = 0;
  Object.defineProperty(globalThis, "MutationObserver", {
    configurable: true,
    value: class extends NativeObserver {
      observe(...args) {
        observations += 1;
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
        return {
          async createSinapseMascot(options) {
            creations.push(options);
            return {
              setStatus() {}, setLook() {}, setHovered() {}, setPressed() {},
              setIntensity() {}, fire() {}, setPaused() {}, resize() {},
              setLowPowerMode(value) { powerModes.push(value); },
              destroy() { destroys += 1; },
            };
          },
        };
      },
    });
    view = await mount(SinapseMascot, { variant: "hero" });
    await waitFor(() => view.element.querySelector("[data-ready]"));
    assert.equal(changed, true);
    assert.equal(observations, 1, "the subscription race does not cause a render/subscription loop");
    assert.equal(loads, 1);
    assert.equal(creations.length, 1);
    assert.equal(creations[0].lowPowerMode, true, "the runtime must receive the latest power setting");
    assert.equal(creations[0].devicePixelRatio, 1);
    assert.deepEqual(powerModes, [true]);
    assert.equal(view.element.querySelector(".bchat-mascot").dataset.motionProfile, "lite");
    assert.ok(view.element.querySelector("canvas"));
    assert.equal(destroys, 0);
  } finally {
    await view?.unmount();
    Object.defineProperty(globalThis, "MutationObserver", descriptor);
    if (previousPower === null) root.removeAttribute("data-ros-power");
    else root.setAttribute("data-ros-power", previousPower);
  }
  assert.equal(destroys, 1);
  assert.equal(creations[0].signal.aborted, true);
});

test("returning to the visible hero does not replay its greeting and dragging away releases the press", async () => {
  const previousNow = Date.now;
  let now = 10_000;
  Date.now = () => now;
  const triggers = [];
  const presses = [];
  const controller = {
    setStatus() {}, setLook() {}, setHovered() {}, setIntensity() {}, setPaused() {}, setLowPowerMode() {}, resize() {}, destroy() {},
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
