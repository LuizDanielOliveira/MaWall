import assert from "node:assert/strict";
import test from "node:test";
import { React, loadComponent, mount } from "./test-support/component-harness.mjs";

// Real React commits; only geometry and WAAPI are simulated. The fake rects
// can include a transform in flight, unlike jsdom's default all-zero boxes.
function environment() {
  const animations = [];
  const offsets = new WeakMap();
  const originalAnimate = HTMLElement.prototype.animate;
  const originalRect = HTMLElement.prototype.getBoundingClientRect;
  const originalMedia = window.matchMedia;
  const originalHidden = Object.getOwnPropertyDescriptor(document, "hidden");
  let hidden = false;
  Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
  const media = new window.EventTarget();
  media.matches = false;
  window.matchMedia = () => media;
  HTMLElement.prototype.getBoundingClientRect = function rect() {
    const top = Number(this.getAttribute("data-position") ?? 0) + (offsets.get(this) ?? 0);
    return { x: 0, y: top, top, left: 0, right: 300, bottom: top + 100, width: 300, height: 100 };
  };
  HTMLElement.prototype.animate = function animate(frames, options) {
    const listeners = new Map();
    const animation = {
      element: this, frames, options, cancelled: false, finished: false,
      addEventListener(type, listener) {
        listeners.set(type, [...(listeners.get(type) ?? []), listener]);
      },
      removeEventListener(type, listener) {
        listeners.set(type, (listeners.get(type) ?? []).filter((current) => current !== listener));
      },
      cancel() {
        this.cancelled = true;
        offsets.delete(this.element);
        for (const listener of listeners.get("cancel") ?? []) listener();
      },
      finish() {
        this.finished = true;
        offsets.delete(this.element);
        for (const listener of listeners.get("finish") ?? []) listener();
      },
    };
    animations.push(animation);
    return animation;
  };
  return {
    animations,
    setOffset: (element, offset) => offsets.set(element, offset),
    hide() {
      hidden = true;
      document.dispatchEvent(new Event("visibilitychange"));
    },
    reduce() {
      media.matches = true;
      media.dispatchEvent(new Event("change"));
    },
    restore() {
      HTMLElement.prototype.animate = originalAnimate;
      HTMLElement.prototype.getBoundingClientRect = originalRect;
      window.matchMedia = originalMedia;
      if (originalHidden) Object.defineProperty(document, "hidden", originalHidden);
      else delete document.hidden;
    },
  };
}

function surface() {
  const flip = loadComponent("ui/flip.ts");
  const stubs = { "./flip": flip, "../ui/flip": flip };
  const { useKdsMotion } = loadComponent("kds/use-kds-motion.ts", stubs);
  const { ExitPresence } = loadComponent("ui/exit-presence.tsx", stubs);
  return function Surface({ rows, layoutKey = "flow", settled = true, rootKey = "root" }) {
    const rootRef = React.useRef(null);
    useKdsMotion(rootRef, {
      tickets: rows.map(({ id }) => ({ id, status: "IN_PREPARATION", orderId: `order-${id}` })),
      pending: new Map(), busyTicketId: null, layoutKey, settled,
    });
    return React.createElement(ExitPresence, {
      rootRef, attributes: ["data-kds-flip"],
      entities: new Map(rows.map(({ id }) => [`t:${id}`, { revision: "IN_PREPARATION" }])),
      layoutKey, settled,
    }, React.createElement("div", { ref: rootRef, key: rootKey },
      ...rows.map(({ id, top }) => React.createElement("div", {
        key: id, "data-kds-flip": `t:${id}`, "data-kds-ticket-id": id,
        "data-position": top,
      }, React.createElement("button", { id: `button-${id}` }, id)))));
  };
}

const initial = [{ id: "a", top: 0 }, { id: "b", top: 120 }];
const replacement = [{ id: "b", top: 0 }, { id: "c", top: 120 }];

for (const stop of ["unmount", "hidden", "reduced", "pending-layout"]) {
  test(`KDS: ${stop} cancela FLIP, chegada e copia de saida no mesmo instante`, async () => {
    const env = environment();
    const view = await mount(surface(), { rows: initial });
    let mounted = true;
    try {
      await view.render({ rows: replacement });
      const ghost = view.element.querySelector(".operation-exit-copy");
      assert.ok(ghost, "a saida precisa existir para testar seu cancelamento");
      assert.equal(ghost.getAttribute("aria-hidden"), "true");
      assert.ok(ghost.hasAttribute("inert"));
      assert.equal(ghost.querySelectorAll("[id], [data-kds-ticket-id], [data-kds-flip]").length, 0);
      assert.ok(env.animations.some((animation) => animation.element.classList.contains("operation-exit-copy")));
      assert.ok(env.animations.some((animation) => animation.frames[0].opacity === 0));
      assert.ok(env.animations.some((animation) => "transformOrigin" in animation.frames[0]));
      if (stop === "unmount") {
        await view.unmount();
        mounted = false;
      } else if (stop === "hidden") env.hide();
      else if (stop === "reduced") env.reduce();
      else await view.render({ rows: replacement, layoutKey: "another-station", settled: false });
      assert.ok(env.animations.every((animation) => animation.cancelled));
      assert.equal(ghost.isConnected, false);
    } finally {
      if (mounted) await view.unmount();
      env.restore();
    }
  });
}

test("KDS: commit sem evento durante o voo nao contamina a geometria da proxima saida", async () => {
  const env = environment();
  const view = await mount(surface(), { rows: initial });
  try {
    const reordered = [{ id: "b", top: 0 }, { id: "a", top: 120 }];
    await view.render({ rows: reordered });
    const a = view.element.querySelector('[data-kds-flip="t:a"]');
    env.setOffset(a, 33);
    // Same queue, new objects: clock/refetch/selection while the FLIP is playing.
    await view.render({ rows: reordered.map((row) => ({ ...row })) });
    await view.render({ rows: [{ id: "b", top: 0 }] });
    const ghost = view.element.querySelector(".operation-exit-copy");
    assert.ok(ghost);
    assert.equal(ghost.style.top, "120px", "a copia nasceu na posicao transformada do voo anterior");
  } finally {
    await view.unmount();
    env.restore();
  }
});

test("KDS: substituir a raiz nao produz saidas ou chegadas da superficie anterior", async () => {
  const env = environment();
  const view = await mount(surface(), { rows: initial });
  try {
    await view.render({ rows: replacement, rootKey: "replacement" });
    assert.equal(env.animations.length, 0);
    assert.equal(view.element.querySelector(".operation-exit-copy"), null);
  } finally {
    await view.unmount();
    env.restore();
  }
});
