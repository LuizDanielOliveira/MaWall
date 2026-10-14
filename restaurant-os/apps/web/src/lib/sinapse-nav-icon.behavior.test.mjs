import assert from "node:assert/strict";
import test from "node:test";
import { React, loadComponent, mount, waitFor } from "./test-support/component-harness.mjs";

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
    const { SINAPSE_MASCOT_ACTIVE } = loadComponent("components/brain/sinapse-mascot-contract.ts");
    const { SinapseNavIcon } = loadComponent("components/brain/SinapseNavIcon.tsx", {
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
    const { SINAPSE_MASCOT_ACTIVE } = loadComponent("components/brain/sinapse-mascot-contract.ts");
    const { SinapseNavIcon } = loadComponent("components/brain/SinapseNavIcon.tsx", {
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
