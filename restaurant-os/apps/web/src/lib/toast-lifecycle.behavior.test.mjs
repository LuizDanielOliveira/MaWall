import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  React,
  act,
  click,
  flush,
  loadComponent,
  mount,
} from "./test-support/component-harness.mjs";

function installBrowserClock(t, { hidden = false, reduced = false } = {}) {
  let now = 0;
  let nextId = 1;
  const timers = new Map();
  const animations = [];
  const mediaListeners = new Set();
  const preference = {
    matches: reduced,
    addEventListener: (_event, callback) => mediaListeners.add(callback),
    removeEventListener: (_event, callback) => mediaListeners.delete(callback),
  };
  t.mock.method(window, "setTimeout", (callback, delay = 0) => {
    const id = nextId++;
    timers.set(id, { callback, deadline: now + Number(delay) });
    return id;
  });
  t.mock.method(window, "clearTimeout", (id) => timers.delete(id));
  t.mock.method(window.performance, "now", () => now);
  const oldHidden = Object.getOwnPropertyDescriptor(document, "hidden");
  Object.defineProperty(document, "hidden", {
    configurable: true,
    get: () => hidden,
  });
  const oldMatch = window.matchMedia;
  window.matchMedia = () => preference;
  const oldAnimate = Object.getOwnPropertyDescriptor(
    HTMLElement.prototype,
    "animate",
  );
  Object.defineProperty(HTMLElement.prototype, "animate", {
    configurable: true,
    value(frames, options) {
      const animation = {
        target: this,
        frames,
        options,
        cancelled: false,
        onfinish: null,
        cancel() {
          this.cancelled = true;
        },
      };
      animations.push(animation);
      return animation;
    },
  });
  const originalRect = HTMLElement.prototype.getBoundingClientRect;
  t.mock.method(HTMLElement.prototype, "getBoundingClientRect", function () {
    if (!this.classList.contains("ros-toast-slot"))
      return originalRect.call(this);
    const siblings = [...this.parentElement.children];
    const top = 600 - (siblings.length - siblings.indexOf(this)) * 48;
    return {
      top,
      bottom: top + 40,
      left: 0,
      right: 420,
      width: 420,
      height: 40,
      x: 0,
      y: top,
      toJSON() {},
    };
  });
  const style = document.createElement("style");
  style.textContent = readFileSync(
    new URL("../ui/components/toast.css", import.meta.url),
    "utf8",
  );
  document.head.append(style);
  t.after(() => {
    style.remove();
    if (oldHidden) Object.defineProperty(document, "hidden", oldHidden);
    else delete document.hidden;
    if (oldMatch) window.matchMedia = oldMatch;
    else delete window.matchMedia;
    if (oldAnimate)
      Object.defineProperty(HTMLElement.prototype, "animate", oldAnimate);
    else delete HTMLElement.prototype.animate;
  });
  return {
    timers,
    animations,
    mediaListeners,
    async tick(elapsed) {
      await act(async () => {
        const end = now + elapsed;
        for (let count = 0; count < 1000; count += 1) {
          const pending = [...timers]
            .filter(([, value]) => value.deadline <= end)
            .sort((a, b) => a[1].deadline - b[1].deadline)[0];
          if (!pending) break;
          now = pending[1].deadline;
          timers.delete(pending[0]);
          pending[1].callback();
          assert.ok(count < 999, "timer loop terminates");
        }
        now = end;
      });
      await flush();
    },
    async visibility(value) {
      await act(async () => {
        hidden = value;
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await flush();
    },
    async reduce(value) {
      await act(async () => {
        preference.matches = value;
        for (const callback of mediaListeners) callback();
      });
      await flush();
    },
  };
}

async function setup(t, options = {}) {
  const clock = installBrowserClock(t, options);
  const context = React.createContext(null);
  let api;
  const { ToastProvider } = loadComponent("ui/components/Toast.tsx", {
    "./toast-context": { ToastContext: context },
    "react-i18next": { useTranslation: () => ({ t: (key) => key }) },
  });
  function Probe() {
    const current = React.useContext(context);
    React.useEffect(() => {
      api = current;
      if (options.showOnMount)
        current.show("effect message", "info", { duration: 1000 });
    }, [current]);
    return null;
  }
  function Fixture() {
    return React.createElement(ToastProvider, null, React.createElement(Probe));
  }
  const mounted = await mount(
    Fixture,
    {},
    options.strict
      ? (child) => React.createElement(React.StrictMode, null, child)
      : undefined,
  );
  let unmounted = false;
  async function unmount() {
    if (unmounted) return;
    unmounted = true;
    await mounted.unmount();
  }
  t.after(unmount);
  return {
    ...clock,
    api,
    unmount,
    toast: (message) =>
      [...document.querySelectorAll(".ros-toast")].find(
        (element) =>
          element.querySelector(".ros-toast-message").textContent === message,
      ),
    async show(message, duration = 1000, severity = "info") {
      await act(async () => {
        api.show(message, severity, { duration });
      });
      await flush();
    },
  };
}

async function hover(element, inside) {
  await act(async () => {
    element.dispatchEvent(
      new MouseEvent(inside ? "mouseover" : "mouseout", {
        bubbles: true,
        relatedTarget: inside ? null : document.body,
      }),
    );
  });
  await flush();
}

const isLeaving = (element) => element.classList.contains("ros-toast--leaving");

test("default severity lifetimes and live regions survive a finite transform/opacity exit", async (t) => {
  const ui = await setup(t);
  await act(async () => {
    ui.api.success("saved");
    ui.api.info("info");
    ui.api.warning("warning");
    ui.api.danger("danger");
  });
  await flush();
  assert.equal(ui.toast("saved").getAttribute("role"), "status");
  assert.equal(ui.toast("warning").getAttribute("role"), "alert");
  assert.equal(ui.toast("danger").getAttribute("role"), "alert");
  await ui.tick(3199);
  assert.equal(isLeaving(ui.toast("saved")), false);
  await ui.tick(1);
  assert.equal(isLeaving(ui.toast("saved")), true);
  assert.equal(isLeaving(ui.toast("info")), true);
  assert.equal(isLeaving(ui.toast("warning")), false);
  const exit = window.getComputedStyle(ui.toast("saved"));
  assert.equal(exit.opacity, "0");
  assert.equal(exit.transform, "translateY(6px)");
  assert.equal(exit.pointerEvents, "none");
  await ui.tick(159);
  assert.ok(ui.toast("saved"));
  await ui.tick(1);
  assert.equal(ui.toast("saved"), undefined);
  await ui.tick(1640);
  assert.equal(isLeaving(ui.toast("warning")), true);
  assert.equal(isLeaving(ui.toast("danger")), false);
  await ui.tick(1000);
  assert.equal(ui.toast("warning"), undefined);
  assert.equal(isLeaving(ui.toast("danger")), true);
});

test("dedupe resets the lifetime without replacing its node or replaying entry", async (t) => {
  const ui = await setup(t);
  await ui.show("same");
  const node = ui.toast("same");
  const slot = node.parentElement;
  const classes = node.className;
  await ui.tick(600);
  await ui.show("same");
  assert.equal(ui.toast("same"), node);
  assert.equal(node.parentElement, slot);
  assert.equal(node.className, classes);
  assert.equal(document.querySelectorAll(".ros-toast").length, 1);
  assert.equal(ui.timers.size, 1);
  assert.equal(ui.animations.length, 0);
  await ui.tick(999);
  assert.equal(isLeaving(node), false);
  await ui.tick(1);
  assert.equal(isLeaving(node), true);
});

test("hover, focus and hidden-tab pauses overlap and retain only the remaining lifetime", async (t) => {
  const ui = await setup(t);
  await ui.show("read me");
  const node = ui.toast("read me");
  const close = node.querySelector("button");
  await ui.tick(250);
  await hover(node, true);
  await act(async () => {
    close.focus();
  });
  assert.equal(ui.timers.size, 0);
  await ui.tick(5000);
  await hover(node, false);
  assert.equal(ui.timers.size, 0, "focus still pauses after hover ends");
  await ui.visibility(true);
  await act(async () => {
    close.blur();
  });
  assert.equal(ui.timers.size, 0, "hidden tab still pauses after focus ends");
  await ui.tick(5000);
  assert.equal(isLeaving(node), false);
  await ui.visibility(false);
  assert.equal(ui.timers.size, 1);
  await ui.tick(749);
  assert.equal(isLeaving(node), false);
  await ui.tick(1);
  assert.equal(isLeaving(node), true);
});

test("dedupe during hover grants a fresh duration only after reading resumes", async (t) => {
  const ui = await setup(t);
  await ui.show("repeat");
  await ui.tick(400);
  await hover(ui.toast("repeat"), true);
  await ui.show("repeat", 2000);
  assert.equal(ui.timers.size, 0);
  await ui.tick(9000);
  await hover(ui.toast("repeat"), false);
  await ui.tick(1999);
  assert.equal(isLeaving(ui.toast("repeat")), false);
  await ui.tick(1);
  assert.equal(isLeaving(ui.toast("repeat")), true);
});

test("a hidden initial tab schedules no lifetime; manual dismissal still completes while focused", async (t) => {
  const ui = await setup(t, { hidden: true });
  await ui.show("hidden");
  assert.equal(ui.timers.size, 0);
  await ui.tick(10000);
  assert.ok(ui.toast("hidden"));
  await ui.visibility(false);
  await ui.tick(200);
  const node = ui.toast("hidden");
  await hover(node, true);
  await act(async () => {
    node.querySelector("button").focus();
  });
  await click(node.querySelector("button"));
  assert.equal(isLeaving(node), true);
  await ui.tick(160);
  assert.equal(ui.toast("hidden"), undefined);
  assert.equal(ui.timers.size, 0);
});

test("a repeat during exit revives the same node without replaying entry or an old removal", async (t) => {
  const ui = await setup(t);
  await ui.show("revive", 100);
  const node = ui.toast("revive");
  await ui.tick(100);
  assert.equal(isLeaving(node), true);
  await ui.tick(50);
  await ui.show("revive");
  assert.equal(ui.toast("revive"), node);
  assert.equal(isLeaving(node), false);
  assert.equal(node.classList.contains("ros-toast--entering"), false);
  assert.equal(ui.timers.size, 1);
  await ui.tick(110);
  assert.equal(
    ui.toast("revive"),
    node,
    "the cancelled exit timer cannot remove the revived toast",
  );
  await ui.tick(890);
  assert.equal(isLeaving(node), true);
});

test("leaving hover and focus during exit cannot leave a revived toast paused", async (t) => {
  const ui = await setup(t);
  await ui.show("read again");
  const node = ui.toast("read again");
  const close = node.querySelector("button");
  await hover(node, true);
  await act(async () => {
    close.focus();
  });
  await click(close);
  assert.equal(isLeaving(node), true);
  await hover(node, false);
  await act(async () => {
    close.blur();
  });
  assert.equal(
    ui.timers.size,
    1,
    "releasing pauses must not change the exit timer",
  );
  await ui.show("read again");
  assert.equal(ui.toast("read again"), node);
  assert.equal(
    ui.timers.size,
    1,
    "the revived message has an unpaused lifetime",
  );
  await ui.tick(999);
  assert.equal(isLeaving(node), false);
  await ui.tick(1);
  assert.equal(isLeaving(node), true);
  await ui.tick(160);
  assert.equal(ui.toast("read again"), undefined);
});

test("a synchronous burst retains four keyed messages and clears evicted/unmounted clocks", async (t) => {
  const ui = await setup(t);
  await act(async () => {
    for (const message of ["one", "two", "three", "four", "five"])
      ui.api.show(message);
  });
  await flush();
  assert.deepEqual(
    [...document.querySelectorAll(".ros-toast-message")].map(
      (node) => node.textContent,
    ),
    ["two", "three", "four", "five"],
  );
  assert.equal(ui.toast("one"), undefined);
  assert.equal(ui.timers.size, 4);
  const retained = ui.toast("four");
  await click(ui.toast("three").querySelector("button"));
  await ui.tick(160);
  assert.equal(ui.toast("four"), retained);
  assert.equal(ui.timers.size, 3);
  await ui.unmount();
  assert.equal(ui.timers.size, 0);
  assert.equal(ui.mediaListeners.size, 0);
  await act(async () => {
    ui.api.info("stale caller");
  });
  await ui.tick(10000);
  assert.equal(document.querySelector(".ros-toast-viewport"), null);
  assert.equal(ui.timers.size, 0);
});

test("StrictMode effect replay preserves one message and one live clock, then cleans up", async (t) => {
  const ui = await setup(t, { strict: true, showOnMount: true });
  assert.equal(document.querySelectorAll(".ros-toast").length, 1);
  assert.equal(ui.timers.size, 1);
  await ui.tick(999);
  assert.equal(isLeaving(ui.toast("effect message")), false);
  await ui.tick(1);
  assert.equal(isLeaving(ui.toast("effect message")), true);
  await ui.unmount();
  assert.equal(ui.timers.size, 0);
  assert.equal(ui.mediaListeners.size, 0);
});

test("retained slots reflow using transform-only FLIP; hiding and unmount cancel motion", async (t) => {
  const ui = await setup(t);
  await ui.show("first");
  const first = ui.toast("first");
  const slot = first.parentElement;
  await ui.show("second");
  assert.equal(ui.toast("first"), first);
  assert.equal(ui.animations.length, 1);
  assert.equal(ui.animations[0].target, slot);
  assert.deepEqual(ui.animations[0].frames, [
    { transform: "translateY(48px)" },
    { transform: "translateY(0)" },
  ]);
  assert.equal(ui.animations[0].options.fill, "none");
  await ui.visibility(true);
  assert.equal(ui.animations[0].cancelled, true);
  await ui.visibility(false);
  assert.equal(
    ui.animations.length,
    1,
    "visibility resumes clocks without replaying motion",
  );
  await click(ui.toast("second").querySelector("button"));
  await ui.tick(160);
  const removal = ui.animations.at(-1);
  assert.deepEqual(removal.frames, [
    { transform: "translateY(-48px)" },
    { transform: "translateY(0)" },
  ]);
  assert.equal(removal.target, slot);
  await ui.unmount();
  assert.equal(removal.cancelled, true);
});

test("reduced motion skips reflow and exit delay, and switching it on cancels running reflow", async (t) => {
  const ui = await setup(t);
  await ui.show("first");
  await ui.show("second");
  assert.equal(ui.animations.length, 1);
  await ui.reduce(true);
  assert.equal(ui.animations[0].cancelled, true);
  await ui.show("third");
  assert.equal(ui.animations.length, 1);
  await click(ui.toast("second").querySelector("button"));
  assert.equal(ui.toast("second"), undefined);
  assert.equal(ui.timers.size, 2);
  assert.equal(ui.animations.length, 1);
});
