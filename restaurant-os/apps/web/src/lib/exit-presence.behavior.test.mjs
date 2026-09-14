import assert from "node:assert/strict";
import test from "node:test";
import {
  React,
  loadComponent,
  mount,
} from "./test-support/component-harness.mjs";

const flip = loadComponent("ui/flip.ts");
const { ExitPresence, EXIT_PRESENCE_DURATION } = loadComponent(
  "ui/exit-presence.tsx",
  { "./flip": flip },
);
const { useFlip } = loadComponent("ui/use-flip.ts", { "./flip": flip });

function environment() {
  const original = {
    animate: HTMLElement.prototype.animate,
    rect: HTMLElement.prototype.getBoundingClientRect,
    media: window.matchMedia,
    hidden: Object.getOwnPropertyDescriptor(document, "hidden"),
  };
  const animations = [],
    media = new window.EventTarget();
  let hidden = false;
  media.matches = false;
  window.matchMedia = () => media;
  Object.defineProperty(document, "hidden", {
    configurable: true,
    get: () => hidden,
  });
  HTMLElement.prototype.getBoundingClientRect = function () {
    const row = this.closest("[data-row-position]"),
      top = Number(row?.getAttribute("data-row-position") ?? 0),
      height = row ? 64 : 700;
    return {
      left: 0,
      top,
      right: 300,
      bottom: top + height,
      x: 0,
      y: top,
      width: 300,
      height,
    };
  };
  HTMLElement.prototype.animate = function (frames, options) {
    const listeners = new Map();
    const animation = {
      element: this,
      frames,
      options,
      cancelled: false,
      addEventListener(type, f) {
        listeners.set(type, [...(listeners.get(type) ?? []), f]);
      },
      removeEventListener(type, f) {
        listeners.set(
          type,
          (listeners.get(type) ?? []).filter((x) => x !== f),
        );
      },
      cancel() {
        this.cancelled = true;
        this.oncancel?.();
        for (const f of listeners.get("cancel") ?? []) f();
      },
      finish() {
        this.onfinish?.();
        for (const f of listeners.get("finish") ?? []) f();
      },
    };
    animations.push(animation);
    return animation;
  };
  return {
    animations,
    hide(value = true) {
      hidden = value;
      document.dispatchEvent(new window.Event("visibilitychange"));
    },
    reduce(value = true) {
      media.matches = value;
      media.dispatchEvent(new window.Event("change"));
    },
    restore() {
      HTMLElement.prototype.animate = original.animate;
      HTMLElement.prototype.getBoundingClientRect = original.rect;
      window.matchMedia = original.media;
      if (original.hidden)
        Object.defineProperty(document, "hidden", original.hidden);
      else delete document.hidden;
    },
  };
}

function Surface({
  rows,
  layoutKey = "same",
  settled = true,
  onClick = () => {},
  keepRoot = false,
}) {
  const root = React.useRef(null);
  useFlip(root, {
    attribute: "data-flip-id",
    eventKey: rows.map((r) => `${r.id}:${r.revision}`).join("|"),
    layoutKey,
    settled,
    timing: { duration: 220, easing: "ease-out" },
  });
  return React.createElement(
    "section",
    { className: "persistent-host" },
    React.createElement(
      ExitPresence,
      {
        rootRef: root,
        attributes: ["data-flip-id"],
        entities: new Map(
          rows.map((r) => [
            r.id,
            { revision: r.revision ?? "OPEN", completed: r.completed },
          ]),
        ),
        layoutKey,
        settled,
      },
      rows.length || keepRoot
        ? React.createElement(
            "div",
            { ref: root },
            rows.map((r, i) =>
              React.createElement(
                "article",
                {
                  key: r.id,
                  "data-flip-id": r.id,
                  "data-kds-ticket-id": r.id,
                  "data-row-position": 30 + i * 70,
                  style: {
                    color: "rgb(200, 20, 10)",
                    backgroundColor: "rgb(23, 23, 25)",
                  },
                },
                React.createElement(
                  "button",
                  { id: "command-" + r.id, onClick, "data-order-id": r.id },
                  "Concluir " + r.id,
                ),
              ),
            ),
          )
        : React.createElement("p", { className: "empty" }, "Fila concluída"),
    ),
  );
}

const first = [{ id: "one", revision: "OPEN" }];

test("last row leaves as a faithful inert copy after its list root unmounts; mutation is already reflected", async () => {
  const env = environment();
  let calls = 0;
  const app = await mount(Surface, { rows: first, onClick: () => calls++ });
  try {
    await app.render({ rows: [], onClick: () => calls++ });
    assert.ok(app.element.querySelector(".empty"));
    assert.equal(app.element.querySelector("[data-flip-id]"), null);
    const ghost = app.element.querySelector(".operation-exit-copy");
    assert.ok(ghost);
    assert.equal(ghost.getAttribute("aria-hidden"), "true");
    assert.ok(ghost.hasAttribute("inert"));
    assert.equal(
      ghost.querySelectorAll(
        "[id],[data-order-id],[data-kds-ticket-id],[data-flip-id]",
      ).length,
      0,
    );
    assert.equal(ghost.style.color, "rgb(200, 20, 10)");
    assert.equal(ghost.style.backgroundColor, "rgb(23, 23, 25)");
    ghost.querySelector("button").click();
    assert.equal(calls, 0);
    assert.equal(ghost.querySelector("button").disabled, true);
    const animation = env.animations.find((a) => a.element === ghost);
    assert.equal(animation.options.duration, EXIT_PRESENCE_DURATION);
    assert.equal(animation.frames[0].opacity, 1);
    assert.equal(animation.frames.at(-1).opacity, 0);
    animation.finish();
    assert.equal(app.element.querySelector("[data-operation-exit]"), null);
  } finally {
    await app.unmount();
    env.restore();
  }
});

test("departure wins one of eight slots before eight neighbours can consume them", async () => {
  const env = environment();
  const rows = Array.from({ length: 9 }, (_, n) => ({
    id: String(n),
    revision: "OPEN",
  }));
  const app = await mount(Surface, { rows });
  try {
    await app.render({ rows: rows.slice(1) });
    assert.equal(
      env.animations.filter((a) =>
        a.element.classList.contains("operation-exit-copy"),
      ).length,
      1,
    );
    assert.equal(
      env.animations.filter((a) => "transformOrigin" in a.frames[0]).length,
      7,
    );
    assert.equal(env.animations.length, 8);
  } finally {
    await app.unmount();
    env.restore();
  }
});

for (const reason of [
  "filter",
  "loading",
  "hidden",
  "reduced",
  "scroll",
  "resize",
  "pointerdown",
  "keydown",
  "unmount",
])
  test(`exit cancels immediately on ${reason}`, async () => {
    const env = environment();
    const app = await mount(Surface, { rows: first });
    let mounted = true;
    try {
      await app.render({ rows: [] });
      const ghost = app.element.querySelector(".operation-exit-copy");
      assert.ok(ghost);
      if (reason === "filter")
        await app.render({ rows: [], layoutKey: "other" });
      else if (reason === "loading")
        await app.render({ rows: [], settled: false });
      else if (reason === "hidden") env.hide();
      else if (reason === "reduced") env.reduce();
      else if (reason === "unmount") {
        await app.unmount();
        mounted = false;
      } else window.dispatchEvent(new window.Event(reason));
      assert.equal(ghost.isConnected, false);
      assert.ok(env.animations.every((a) => a.cancelled));
    } finally {
      if (mounted) await app.unmount();
      env.restore();
    }
  });

test("an authoritative reappearance clears the departing copy immediately", async () => {
  const env = environment();
  const app = await mount(Surface, { rows: first });
  try {
    await app.render({ rows: [] });
    const ghost = app.element.querySelector(".operation-exit-copy");
    assert.ok(ghost);
    await app.render({ rows: first });
    assert.equal(ghost.isConnected, false);
    assert.ok(app.element.querySelector('[data-flip-id="one"]'));
  } finally {
    await app.unmount();
    env.restore();
  }
});

test("a browser without WAAPI gets the final state immediately, with no orphan overlay", async () => {
  const env = environment();
  const app = await mount(Surface, { rows: first });
  try {
    HTMLElement.prototype.animate = undefined;
    await app.render({ rows: [] });
    assert.equal(app.element.querySelector("[data-operation-exit]"), null);
    assert.ok(app.element.querySelector(".empty"));
  } finally {
    await app.unmount();
    env.restore();
  }
});

test("initial load, identical refetch and filtering do not invent exits; hidden events do not replay", async () => {
  const env = environment();
  const app = await mount(Surface, { rows: first });
  try {
    await app.render({ rows: first.map((r) => ({ ...r })) });
    assert.equal(env.animations.length, 0);
    await app.render({ rows: [], layoutKey: "filter" });
    assert.equal(env.animations.length, 0);
    await app.render({ rows: first, layoutKey: "all" });
    env.hide();
    await app.render({ rows: [], layoutKey: "all" });
    env.hide(false);
    await app.render({ rows: [], layoutKey: "all" });
    assert.equal(env.animations.length, 0);
  } finally {
    await app.unmount();
    env.restore();
  }
});

test("pending ready gives finite completion feedback, undo retains the real row and refetch does not replay", async () => {
  const env = environment();
  const app = await mount(Surface, { rows: first });
  try {
    const pending = [{ id: "one", revision: "OPEN:ready", completed: true }];
    await app.render({ rows: pending });
    assert.equal(app.element.querySelector(".operation-exit-copy"), null);
    assert.ok(app.element.querySelector('[data-flip-id="one"]'));
    assert.equal(
      env.animations.filter((a) => a.options.duration === 240).length,
      1,
    );
    await app.render({ rows: pending.map((r) => ({ ...r })) });
    assert.equal(env.animations.length, 1);
    await app.render({ rows: first });
    assert.equal(env.animations.length, 1);
    assert.ok(app.element.querySelector('[data-flip-id="one"]'));
    await app.render({ rows: [] });
    assert.ok(app.element.querySelector(".operation-exit-copy"));
  } finally {
    await app.unmount();
    env.restore();
  }
});

test("finite completion releases its owner listeners while the screen stays idle", async () => {
  const env = environment();
  const originalAdd = window.addEventListener, originalRemove = window.removeEventListener;
  const tracked = new Map(["scroll", "resize", "pointerdown", "keydown"].map(type => [type, new Set()]));
  window.addEventListener = function(type, callback, options) {
    tracked.get(type)?.add(callback);return originalAdd.call(this, type, callback, options);
  };
  window.removeEventListener = function(type, callback, options) {
    tracked.get(type)?.delete(callback);return originalRemove.call(this, type, callback, options);
  };
  const app = await mount(Surface, { rows: first });
  try {
    await app.render({ rows: [{ id: "one", revision: "OPEN:ready", completed: true }] });
    assert.ok([...tracked.values()].every(callbacks => callbacks.size === 1));
    env.animations.find(animation => animation.options.duration === 240).finish();
    assert.ok([...tracked.values()].every(callbacks => callbacks.size === 0));
    assert.equal(app.element.querySelector("[data-operational-change]"), null);
  } finally {
    await app.unmount();window.addEventListener = originalAdd;window.removeEventListener = originalRemove;env.restore();
  }
});
