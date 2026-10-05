import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import {
  React, act, click, deferred, flush, loadComponent, mount,
} from "./test-support/component-harness.mjs";

// Real AppShell and modal lifecycle; only unrelated operational dependencies
// and DOM schedulers are controlled. This is ownership/access/focus proof,
// not proof of browser paint order, completed imports or native latency.
async function fixture(t, initial = {}, { suspended = false } = {}) {
  const dom = new JSDOM('<html><head></head><body></body></html>', {
    url: "https://mawall.test/app", pretendToBeVisual: true,
  });
  const env = dom.window;
  env.document.documentElement.style.scrollbarGutter = "stable";
  env.matchMedia = () => ({
    matches: false, addEventListener() {}, removeEventListener() {},
  });
  let visibility = "visible", nextFrame = 0, nextTimer = 0;
  const frames = new Map(), timers = new Map(), intents = [], selections = [];
  const queries = [], operational = { mounts: 0, cleanups: 0, renders: 0 };
  Object.defineProperty(env.document, "visibilityState", { get: () => visibility });
  env.requestAnimationFrame = callback => {
    frames.set(++nextFrame, callback);
    return nextFrame;
  };
  env.cancelAnimationFrame = id => frames.delete(id);
  env.setTimeout = (callback, delay) => {
    timers.set(++nextTimer, { callback, delay });
    return nextTimer;
  };
  env.clearTimeout = id => timers.delete(id);
  const globals = {
    window: env, document: env.document, navigator: env.navigator, Node: env.Node,
    HTMLElement: env.HTMLElement, HTMLInputElement: env.HTMLInputElement,
    HTMLTextAreaElement: env.HTMLTextAreaElement,
    requestAnimationFrame: env.requestAnimationFrame,
    cancelAnimationFrame: env.cancelAnimationFrame,
    getComputedStyle: element => {
      const style = env.getComputedStyle(element);
      // jsdom versions without this CSS property still exercise the real lock.
      if (typeof style.scrollbarGutter !== "string")
        Object.defineProperty(style, "scrollbarGutter", { value: "" });
      return style;
    },
    ResizeObserver: class { observe() {} disconnect() {} },
  };
  const saved = new Map(Object.keys(globals).map(key => [
    key, Object.getOwnPropertyDescriptor(globalThis, key),
  ]));
  for (const [key, value] of Object.entries(globals))
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });

  const tLabel = (key, fallback) =>
    typeof fallback === "string" ? fallback : fallback?.defaultValue ?? key;
  const theme = { preference: "system", resolved: "light" };
  const { AppShell } = loadComponent("components/layout/AppShell.tsx", {
    "../../design-system/v2/theme": {
      resolveTheme: () => "light", setThemePreferenceAnimated: () => {},
    },
    "./ThemeControlsScope": { ThemeControlsScope: ({ children }) => children(theme) },
    "react-i18next": { useTranslation: () => ({ t: tLabel }) },
    "../../auth/use-auth": { useAuth: () => ({ user: { id: "nav-intent" }, token: null }) },
    "../../lib/use-idle-logout": { useIdleLogout: () => {} },
    "../../lib/api": { api: new Proxy({}, {
      get() { throw new Error("opening modules must not request operational data"); },
    }) },
    "@tanstack/react-query": {
      useQuery: options => {
        queries.push(options);
        return { data: undefined, isFetching: false, isError: false };
      },
    },
    "../alerts/AlertsBell": { AlertsBell: () => null },
    "./LiveShiftChip": { LiveShiftChip: () => null },
    "../help/HelpButton": { HelpButton: () => null },
    "./ShellSignalStrip": { ShellSignalStrip: () => null },
  });
  const destination = deferred();
  let destinationReady = false, mounted;
  function Operation({ section }) {
    if (suspended && section === "orders" && !destinationReady)
      throw destination.promise;
    operational.renders += 1;
    const [draft] = React.useState("retained operational draft");
    React.useEffect(() => {
      operational.mounts += 1;
      return () => { operational.cleanups += 1; };
    }, []);
    return React.createElement("input", {
      "data-operational-probe": true, defaultValue: draft,
    });
  }
  function Host(props) {
    const [active, changeActive] = React.useState(props.activeSection);
    const activeSection = suspended ? active : props.activeSection;
    return React.createElement(AppShell, {
      ...props, activeSection,
      onSectionChange: section => {
        selections.push(section);
        props.onSectionChange?.(section);
        if (suspended) React.startTransition(() => changeActive(section));
      },
    }, React.createElement(React.Suspense, {
      fallback: React.createElement("p", { "data-destination-fallback": true }, "loading"),
    }, React.createElement(Operation, { section: activeSection })));
  }
  let props = {
    activeSection: "overview", availableSections: ["overview", "orders", "tables", "cash"],
    onSectionIntent: section => intents.push(section),
    userName: "Navigation test", userEmail: "nav@test", ...initial,
  };
  let unmounted = false;
  async function unmount() {
    if (unmounted) return;
    unmounted = true;
    await mounted.unmount();
  }
  t.after(async () => {
    try {
      destinationReady = true;
      destination.resolve();
      await unmount();
    } finally {
      dom.window.close();
      for (const [key, descriptor] of saved) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else delete globalThis[key];
      }
    }
  });
  mounted = await mount(Host, props);
  async function fireCallbacks(callbacks) {
    await act(async () => {
      for (const callback of callbacks) callback(env.performance.now());
    });
    await flush();
  }
  async function fireFrames() {
    const pending = [...frames.values()];
    frames.clear();
    await fireCallbacks(pending);
  }
  async function fireTimers() {
    const pending = [...timers.entries()].filter(([, entry]) => entry.delay === 0);
    for (const [id] of pending) timers.delete(id);
    await fireCallbacks(pending.map(([, entry]) => entry.callback));
  }
  return {
    env, frames, timers, intents, selections, queries, operational, mounted,
    fireFrames, fireTimers, fireCallbacks, unmount,
    opener: () => mounted.element.querySelector(".ros-rail-modules"),
    close: () => mounted.element.querySelector(".ros-modules-close"),
    modal: () => mounted.element.querySelector(".ros-modules"),
    operation: () => mounted.element.querySelector("[data-operational-probe]"),
    pendingTimers: () => [...timers.values()].filter(entry => entry.delay === 0),
    setVisibility(value) { visibility = value; },
    async render(delta) {
      props = { ...props, ...delta };
      await mounted.render(props);
    },
    async resolveDestination() {
      destinationReady = true;
      await act(async () => destination.resolve());
      await flush();
    },
  };
}

test("opening Todos defers only visible inactive orders/tables and retains the existing modal/content", async t => {
  const f = await fixture(t), operation = f.operation(), opener = f.opener();
  operation.value = "operator's unsaved draft";
  opener.focus();
  await f.fireFrames();
  await f.fireTimers();
  assert.deepEqual(f.intents, [], "closed shell does not speculate on render or idle");
  await click(opener);
  assert.ok(f.modal());
  assert.equal(f.modal().getAttribute("aria-modal"), "true");
  assert.equal(opener.getAttribute("aria-expanded"), "true");
  assert.equal(f.operation(), operation);
  assert.equal(operation.value, "operator's unsaved draft");
  assert.deepEqual(f.intents, [], "handler and layout commit do not import");
  await f.fireFrames();
  assert.equal(f.env.document.activeElement, f.close(), "existing close-button focus remains");
  assert.deepEqual(f.intents, [], "RAF itself does not import");
  assert.equal(f.pendingTimers().length, 1);
  await f.fireTimers();
  assert.deepEqual(f.intents, ["orders", "tables"]);
  assert.equal(f.operation(), operation);
  assert.equal(f.operational.mounts, 1);
  assert.equal(f.operational.cleanups, 0);
  assert.ok(f.queries.every(options => options.enabled === false), "no operational query enabled");
  await click(f.close());
  await f.fireFrames();
  assert.equal(f.env.document.activeElement, opener, "normal close restores its opener");
  assert.equal(f.env.document.documentElement.dataset.overlayOpen, undefined);
  assert.equal(f.env.document.body.style.overflow, "");
});

for (const phase of ["before RAF", "after RAF"]) {
  test(`close ${phase} revokes captured callbacks and leaves no speculative timer`, async t => {
    const f = await fixture(t);
    await click(f.opener());
    const obsoleteFrames = [...f.frames.values()];
    if (phase === "after RAF") await f.fireFrames();
    const obsoleteTimers = f.pendingTimers().map(entry => entry.callback);
    await click(f.close());
    assert.equal(f.pendingTimers().length, 0);
    // Cancellation must survive a task already copied out of a scheduler queue.
    await f.fireCallbacks([...obsoleteFrames, ...obsoleteTimers]);
    assert.equal(f.pendingTimers().length, 0, "obsolete RAF cannot create a new timer");
    assert.deepEqual(f.intents, []);
    await f.fireFrames();
    assert.equal(f.modal(), null);
  });
}

test("unmount invalidates both a queued task and an already captured RAF callback", async t => {
  const f = await fixture(t);
  await click(f.opener());
  const obsoleteFrames = [...f.frames.values()];
  await f.fireFrames();
  const obsoleteTimers = f.pendingTimers().map(entry => entry.callback);
  await f.unmount();
  assert.equal(f.frames.size, 0);
  assert.equal(f.timers.size, 0);
  await f.fireCallbacks([...obsoleteFrames, ...obsoleteTimers]);
  assert.equal(f.frames.size, 0);
  assert.equal(f.timers.size, 0);
  assert.deepEqual(f.intents, []);
  assert.equal(f.env.document.documentElement.dataset.overlayOpen, undefined);
});

test("module selection cancels warming while the destination is genuinely suspended", async t => {
  const f = await fixture(t, {}, { suspended: true });
  await click(f.opener());
  await f.fireFrames();
  const obsoleteTimers = f.pendingTimers().map(entry => entry.callback);
  const orders = f.modal().querySelector('a[href="/app/orders"]');
  await click(orders);
  assert.deepEqual(f.selections, ["orders"]);
  const backdrop = f.mounted.element.querySelector(".ros-modules-backdrop");
  assert.ok(backdrop, "the real suspended transition keeps the central mounted");
  assert.equal(backdrop.dataset.leaving, "true");
  assert.equal(f.pendingTimers().length, 0, "hidden/leaving central no longer owns speculative work");
  await f.fireCallbacks(obsoleteTimers);
  assert.deepEqual(f.intents, []);
  assert.equal(f.mounted.element.querySelector("[data-destination-fallback]"), null);
  await f.resolveDestination();
  assert.equal(f.modal(), null);
  assert.equal(f.env.document.documentElement.dataset.overlayOpen, undefined);
});

test("permission removal at commit cancels the old task and revalidates only remaining visible candidates", async t => {
  const f = await fixture(t);
  await click(f.opener());
  await f.fireFrames();
  const obsoleteTimers = f.pendingTimers().map(entry => entry.callback);
  await f.render({ availableSections: ["overview", "tables", "cash"] });
  await f.fireCallbacks(obsoleteTimers);
  assert.deepEqual(f.intents, []);
  assert.equal(f.pendingTimers().length, 0);
  await f.fireFrames();
  await f.fireTimers();
  assert.deepEqual(f.intents, ["tables"]);
  assert.equal(f.modal().querySelector('a[href="/app/orders"]'), null);
});

test("replaced authority callback never receives an obsolete task even when eligibility is unchanged", async t => {
  const f = await fixture(t), currentIntents = [];
  await click(f.opener());
  await f.fireFrames();
  const obsoleteTimers = f.pendingTimers().map(entry => entry.callback);
  await f.render({ onSectionIntent: section => currentIntents.push(section) });
  await f.fireCallbacks(obsoleteTimers);
  assert.deepEqual(f.intents, []);
  assert.deepEqual(currentIntents, []);
  await f.fireFrames();
  await f.fireTimers();
  assert.deepEqual(currentIntents, ["orders", "tables"]);
  assert.deepEqual(f.intents, []);
});

test("dropping both candidates cancels queued work without rearming an empty batch", async t => {
  const f = await fixture(t);
  await click(f.opener());
  await f.fireFrames();
  const obsoleteTimers = f.pendingTimers().map(entry => entry.callback);
  await f.render({ availableSections: ["overview", "cash"] });
  await f.fireCallbacks(obsoleteTimers);
  await f.fireFrames();
  await f.fireTimers();
  assert.deepEqual(f.intents, []);
  assert.equal(f.pendingTimers().length, 0);
  assert.ok(f.modal(), "permission changes do not break the remaining menu");
});

for (const [activeSection, availableSections, expected] of [
  ["orders", ["orders", "tables", "cash"], ["tables"]],
  ["tables", ["overview", "tables", "cash"], []],
  ["overview", ["overview", "orders", "cash"], ["orders"]],
]) {
  test(`opening central for ${activeSection}/${availableSections.join(",")} requests only eligible modules`, async t => {
    const f = await fixture(t, { activeSection, availableSections });
    await click(f.opener());
    await f.fireFrames();
    await f.fireTimers();
    assert.deepEqual(f.intents, expected);
  });
}

test("without an intent callback the central and keyboard close still work without a speculative task", async t => {
  const f = await fixture(t, { onSectionIntent: undefined }), opener = f.opener();
  opener.focus();
  await click(opener);
  await f.fireFrames();
  assert.ok(f.modal());
  assert.equal(f.pendingTimers().length, 0);
  await act(async () => f.env.document.dispatchEvent(
    new f.env.KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
  ));
  await f.fireFrames();
  assert.equal(f.modal(), null);
  assert.equal(f.env.document.activeElement, opener);
  assert.deepEqual(f.intents, []);
});

test("a semantically unchanged section list does not rearm a pending or completed batch", async t => {
  const f = await fixture(t);
  await click(f.opener());
  await f.fireFrames();
  const pending = [...f.timers.keys()];
  await f.render({ availableSections: ["overview", "orders", "tables", "cash"] });
  assert.deepEqual([...f.timers.keys()], pending);
  assert.equal(f.frames.size, 0);
  await f.fireTimers();
  await f.render({ availableSections: ["overview", "orders", "tables", "cash"], realtimeLastEventAt: "now" });
  await f.fireFrames();
  await f.fireTimers();
  assert.deepEqual(f.intents, ["orders", "tables"], "unrelated realtime render cannot schedule another batch");
});

test("a background page skips the batch; reopening visibly creates a fresh valid intention", async t => {
  const f = await fixture(t);
  await click(f.opener());
  await f.fireFrames();
  f.setVisibility("hidden");
  await f.fireTimers();
  assert.deepEqual(f.intents, []);
  await click(f.close());
  f.setVisibility("visible");
  await click(f.opener());
  await f.fireFrames();
  await f.fireTimers();
  assert.deepEqual(f.intents, ["orders", "tables"]);
});

test("visibility revoked by the first callback prevents the remaining candidate", async t => {
  let f;
  const intents = [];
  f = await fixture(t, {
    onSectionIntent: section => { intents.push(section); f.setVisibility("hidden"); },
  });
  await click(f.opener());
  await f.fireFrames();
  await f.fireTimers();
  assert.deepEqual(intents, ["orders"]);
});
