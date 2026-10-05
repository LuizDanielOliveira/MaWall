import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { JSDOM } from "jsdom";
import {
  React, act, click, deferred, flush, loadComponent, mount,
} from "./test-support/component-harness.mjs";

// AppShell, ThemeControlsScope and the theme hook are the real source. Only
// operational dependencies and missing DOM APIs are controlled. This proves
// state/render/focus behavior; jsdom does not prove native snapshots or latency.
async function fixture(t, { blockedStorage = false, themeDependencies = {} } = {}) {
  const dom = new JSDOM('<html><head><meta name="theme-color"></head><body></body></html>', {
    url: "https://mawall.test/app", pretendToBeVisual: true,
  });
  const env = dom.window;
  const media = { dark: false, reduced: false };
  const mediaListeners = new Map();
  env.matchMedia = query => {
    let listeners = mediaListeners.get(query);
    if (!listeners) mediaListeners.set(query, listeners = new Set());
    return {
      get matches() {
        if (query.includes("prefers-color-scheme")) return media.dark;
        if (query.includes("reduced-motion")) return media.reduced;
        return false;
      },
      addEventListener(type, listener) { if (type === "change") listeners.add(listener); },
      removeEventListener(type, listener) { if (type === "change") listeners.delete(listener); },
    };
  };
  if (blockedStorage) Object.defineProperty(env, "localStorage", {
    configurable: true,
    get() { throw new env.DOMException("blocked", "SecurityError"); },
  });
  const frames = new Map();
  const timers = new Map();
  let nextFrame = 0, nextTimer = 0;
  env.requestAnimationFrame = callback => { frames.set(++nextFrame, callback); return nextFrame; };
  env.cancelAnimationFrame = id => frames.delete(id);
  env.setTimeout = (callback, delay) => { timers.set(++nextTimer, { callback, delay }); return nextTimer; };
  env.clearTimeout = id => timers.delete(id);
  const globals = {
    window: env, document: env.document, navigator: env.navigator,
    HTMLElement: env.HTMLElement, HTMLInputElement: env.HTMLInputElement,
    HTMLTextAreaElement: env.HTMLTextAreaElement, CustomEvent: env.CustomEvent,
    requestAnimationFrame: env.requestAnimationFrame,
    cancelAnimationFrame: env.cancelAnimationFrame,
    ResizeObserver: class { observe() {} disconnect() {} },
  };
  const saved = new Map(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(globals))
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });

  const theme = loadComponent("design-system/v2/theme.ts", themeDependencies);
  const { ThemeControlsScope } = loadComponent("components/layout/ThemeControlsScope.tsx", {
    "../../design-system/v2/theme": theme,
  });
  const renders = { shell: 0, operational: 0 };
  const tLabel = (key, fallback) => typeof fallback === "string" ? fallback : fallback?.defaultValue ?? key;
  const { AppShell } = loadComponent("components/layout/AppShell.tsx", {
    "../../design-system/v2/theme": theme,
    "./ThemeControlsScope": { ThemeControlsScope },
    "react-i18next": { useTranslation: () => ({ t: tLabel }) },
    "../../auth/use-auth": { useAuth: () => ({ user: { id: "theme-scope" }, token: null }) },
    "../../lib/use-idle-logout": { useIdleLogout: () => { renders.shell += 1; } },
    "../../lib/api": { api: () => { throw new Error("unexpected operational request"); } },
    "@tanstack/react-query": { useQuery: () => ({ data: undefined, isFetching: false, isError: false }) },
    "../alerts/AlertsBell": { AlertsBell: () => null },
    "./LiveShiftChip": { LiveShiftChip: () => null },
    "../help/HelpButton": { HelpButton: () => null },
    "./ShellSignalStrip": { ShellSignalStrip: () => null },
  });
  const transitions = [];
  env.document.startViewTransition = update => {
    const ready = deferred(), finished = deferred();
    const entry = { update, ready, finished, skipped: 0 };
    transitions.push(entry);
    return {
      ready: ready.promise, finished: finished.promise,
      skipTransition() { entry.skipped += 1; finished.resolve(); },
    };
  };
  const circles = [];
  env.document.documentElement.animate = (keyframes, options) => {
    const finished = deferred();
    const animation = {
      effect: { pseudoElement: options.pseudoElement }, finished: finished.promise,
      cancel() { finished.reject(new Error("cancelled")); },
    };
    circles.push({ keyframes, options, animation });
    return animation;
  };
  env.document.documentElement.getAnimations = () => [];
  theme.initTheme();

  function OperationalProbe() {
    renders.operational += 1;
    const [value, setValue] = React.useState("retained operation");
    return React.createElement("input", {
      "data-operational-probe": true, value,
      onChange: event => setValue(event.currentTarget.value),
    });
  }
  let mounted;
  t.after(async () => {
    try { await mounted?.unmount(); }
    finally {
      dom.window.close();
      for (const [key, descriptor] of saved) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else delete globalThis[key];
      }
    }
  });
  mounted = await mount(AppShell, {
    activeSection: "overview", availableSections: ["overview"],
    onSectionChange: () => {}, userName: "Theme test", userEmail: "theme@test",
    children: React.createElement(OperationalProbe),
  });
  async function flushFrames() {
    await act(async () => {
      const pending = [...frames.values()];
      frames.clear();
      for (const callback of pending) callback(env.performance.now());
    });
    await flush();
  }
  await flushFrames();
  return {
    env, theme, media, renders, mounted, transitions, circles, flushFrames,
    toggle: () => mounted.element.querySelector(".ros-theme-toggle"),
    avatar: () => mounted.element.querySelector(".ros-rail-avatar"),
    operation: () => mounted.element.querySelector("[data-operational-probe]"),
    async changeSystem(dark) {
      await act(async () => {
        media.dark = dark;
        for (const listener of mediaListeners.get("(prefers-color-scheme: dark)") ?? [])
          listener({ matches: dark });
      });
      await flush();
    },
    async fireHold() {
      const hold = [...timers.entries()].find(([, timer]) => timer.delay === 550);
      assert.ok(hold, "the existing 550ms hold was scheduled");
      timers.delete(hold[0]);
      await act(async () => hold[1].callback());
      await flush();
    },
  };
}

test("theme notification updates controls without rendering the real shell or its stable operational child", async t => {
  const f = await fixture(t);
  const before = { ...f.renders }, toggle = f.toggle(), operation = f.operation();
  toggle.focus();
  await act(async () => f.theme.setThemePreference("dark"));
  await flush();
  assert.deepEqual(f.renders, before, "only ThemeControlsScope owns the theme update");
  assert.equal(f.toggle(), toggle);
  assert.equal(f.operation(), operation);
  assert.equal(operation.value, "retained operation");
  assert.equal(f.env.document.activeElement, toggle);
  assert.equal(toggle.getAttribute("aria-label"), "Mudar para tema claro");
  assert.ok(toggle.querySelector(".ros-theme-glyph.is-dark"));
  assert.equal(f.env.document.querySelector('meta[name="theme-color"]').content, "#171719");
});

test("finish opt-in commits the real ThemeControlsScope glyph before the second enumeration", async t => {
  const f = await fixture(t), toggle = f.toggle(), operation = f.operation();
  const root = f.env.document.documentElement;
  root.setAttribute("data-ros-theme-freeze-experiment", "finish");
  const style = f.env.document.createElement("style");
  // The typed selector is unavailable in jsdom; the exact opt-in glyph rule is
  // exercised against the real AppShell SVG. Native animation timing is separate.
  const themeCss = readFileSync(new URL("../design-system/v2/theme-transition.css", import.meta.url), "utf8");
  style.textContent = '.ros-theme-core { transition: transform 480ms linear; }\n' + themeCss.replace(
    /html:active-view-transition-type\(ros-theme\)\s+\*\s*\{[^}]*\}/g, "",
  );
  f.env.document.head.append(style);
  class PaintTransition {
    transitionProperty = "background-color";
    finishes = 0;
    finish() { this.finishes += 1; }
  }
  Object.defineProperty(f.env, "CSSTransition", { configurable: true, value: PaintTransition });
  const paint = new PaintTransition(), reads = [];
  f.env.document.getAnimations = () => {
    reads.push({
      theme: root.dataset.theme,
      darkGlyph: Boolean(toggle.querySelector(".ros-theme-glyph.is-dark")),
      label: toggle.getAttribute("aria-label"),
      coreTransition: f.env.getComputedStyle(toggle.querySelector(".ros-theme-core")).transition,
    });
    return root.dataset.theme === "dark" ? [paint] : [];
  };
  toggle.focus();
  await click(toggle);
  assert.deepEqual(reads, [], "old capture preparation does not enumerate styles");
  const beforeUpdate = { ...f.renders };
  await act(async () => f.transitions[0].update());
  assert.deepEqual(reads, [
    { theme: "light", darkGlyph: false, label: "Mudar para tema escuro", coreTransition: "transform 480ms linear" },
    { theme: "dark", darkGlyph: true, label: "Mudar para tema claro", coreTransition: "none" },
  ]);
  assert.equal(paint.finishes, 1);
  assert.deepEqual(f.renders, beforeUpdate);
  assert.equal(f.toggle(), toggle);
  assert.equal(f.operation(), operation);
  assert.equal(operation.value, "retained operation");
  assert.equal(f.env.document.activeElement, toggle);
  assert.ok(!root.classList.contains("ros-theme-freeze"));
  await act(async () => f.transitions[0].ready.resolve());
  assert.equal(f.circles[0].options.duration, 520);
  await act(async () => f.transitions[0].finished.resolve());
  assert.ok(!root.classList.contains("ros-theme-transition"));
  assert.equal(f.env.getComputedStyle(toggle.querySelector(".ros-theme-core")).transition, "transform 480ms linear");
});

test("none opt-in keeps the real ThemeControlsScope asynchronous and preserves focus, state and 520ms circle", async t => {
  let flushes = 0, enumerations = 0;
  const f = await fixture(t, {
    themeDependencies: {
      "react-dom": { flushSync() { flushes += 1; throw new Error("unexpected forced React commit"); } },
    },
  });
  const toggle = f.toggle(), operation = f.operation(), root = f.env.document.documentElement;
  root.setAttribute("data-ros-theme-freeze-experiment", "none");
  f.env.document.getAnimations = () => { enumerations += 1; throw new Error("unexpected global enumeration"); };
  toggle.focus();
  await click(toggle);
  assert.equal(root.dataset.theme, "light");
  assert.equal(toggle.getAttribute("aria-label"), "Mudar para tema escuro");
  const beforeUpdate = { ...f.renders };
  await act(async () => {
    f.transitions[0].update();
    assert.equal(root.dataset.theme, "dark", "root stamp remains in the native callback");
    assert.equal(toggle.getAttribute("aria-label"), "Mudar para tema escuro", "the hook is not forcibly flushed inside the native update");
  });
  await flush();
  assert.equal(toggle.getAttribute("aria-label"), "Mudar para tema claro");
  assert.ok(toggle.querySelector(".ros-theme-glyph.is-dark"));
  assert.deepEqual(f.renders, beforeUpdate);
  assert.equal(f.toggle(), toggle);
  assert.equal(f.operation(), operation);
  assert.equal(operation.value, "retained operation");
  assert.equal(f.env.document.activeElement, toggle);
  assert.ok(!root.classList.contains("ros-theme-freeze"));
  await act(async () => f.transitions[0].ready.resolve());
  assert.equal(f.circles[0].options.duration, 520);
  assert.equal(f.circles[0].options.pseudoElement, "::view-transition-new(root)");
  await act(async () => f.transitions[0].finished.resolve());
  assert.ok(!root.classList.contains("ros-theme-transition"));
  assert.equal(enumerations, 0);
  assert.equal(flushes, 0);
});

test("toggle keeps the applied theme until old capture, then delegates the same origin and 520ms circle", async t => {
  const f = await fixture(t), toggle = f.toggle();
  toggle.getBoundingClientRect = () => ({ left: 410, top: 22, width: 20, height: 20 });
  await click(toggle);
  assert.equal(f.transitions.length, 1);
  assert.equal(f.theme.resolveTheme(), "dark", "rapid clicks see the remembered choice");
  assert.equal(f.env.document.documentElement.dataset.theme, "light");
  assert.equal(toggle.getAttribute("aria-label"), "Mudar para tema escuro");
  const beforeUpdate = { ...f.renders };
  await act(async () => { f.transitions[0].update(); f.transitions[0].ready.resolve(); });
  await flush();
  assert.deepEqual(f.renders, beforeUpdate, "the native update does not notify the parent shell");
  assert.equal(toggle.getAttribute("aria-label"), "Mudar para tema claro");
  assert.equal(f.circles.length, 1);
  assert.equal(f.circles[0].keyframes[0].clipPath, "circle(12px at 420px 32px)");
  assert.equal(f.circles[0].options.duration, 520);
  assert.equal(f.circles[0].options.pseudoElement, "::view-transition-new(root)");
  await act(async () => f.transitions[0].finished.resolve());
  assert.ok(!f.env.document.documentElement.classList.contains("ros-theme-transition"));
});

test("rapid toggle before capture chooses the latest preference and an obsolete callback cannot stamp dark", async t => {
  const f = await fixture(t), toggle = f.toggle();
  await click(toggle);
  await click(toggle);
  assert.equal(f.transitions[0].skipped, 1);
  assert.equal(f.theme.resolveTheme(), "light");
  await act(async () => { f.transitions[0].update(); f.transitions[0].ready.resolve(); });
  await flush();
  assert.equal(f.env.document.documentElement.dataset.theme, "light");
  assert.equal(toggle.getAttribute("aria-label"), "Mudar para tema escuro");
  assert.equal(f.circles.length, 0, "obsolete ready never installs a circle");
});

test("both controls follow system changes with blocked storage while shell and operational identity stay stable", async t => {
  const f = await fixture(t, { blockedStorage: true });
  await click(f.avatar());
  await f.flushFrames();
  const group = f.mounted.element.querySelector(".ros-usermenu-theme");
  assert.ok(group);
  const buttons = [...group.querySelectorAll("button")], before = { ...f.renders };
  const operation = f.operation();
  assert.deepEqual(buttons.map(button => button.getAttribute("aria-pressed")), ["false", "false", "true"]);
  await f.changeSystem(true);
  assert.deepEqual(f.renders, before);
  assert.equal(f.operation(), operation);
  assert.equal(f.mounted.element.querySelector(".ros-usermenu-theme"), group);
  assert.deepEqual(buttons.map(button => button.getAttribute("aria-pressed")), ["false", "false", "true"]);
  assert.ok(f.toggle().querySelector(".ros-theme-glyph.is-dark"));
});

test("theme chooser retains keyboard focus, Escape restoration and the original toggle node", async t => {
  const f = await fixture(t), toggle = f.toggle();
  toggle.focus();
  await act(async () => toggle.dispatchEvent(new f.env.KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
  await f.flushFrames();
  const menu = f.mounted.element.querySelector(".ros-theme-menu");
  assert.equal(toggle.getAttribute("aria-expanded"), "true");
  assert.equal(f.env.document.activeElement, menu.querySelector("button"));
  await act(async () => f.env.document.dispatchEvent(new f.env.KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  await f.flushFrames();
  assert.equal(f.mounted.element.querySelector(".ros-theme-menu"), null);
  assert.equal(f.toggle(), toggle);
  assert.equal(f.env.document.activeElement, toggle);
});

test("550ms hold opens the existing menu and suppresses its follow-up toggle click", async t => {
  const f = await fixture(t), toggle = f.toggle();
  await act(async () => toggle.dispatchEvent(new f.env.Event("pointerdown", { bubbles: true })));
  await f.fireHold();
  await act(async () => toggle.dispatchEvent(new f.env.Event("pointerup", { bubbles: true })));
  await click(toggle);
  assert.equal(toggle.getAttribute("aria-expanded"), "true");
  assert.ok(f.mounted.element.querySelector(".ros-theme-menu"));
  assert.equal(f.transitions.length, 0);
  assert.equal(f.env.document.documentElement.dataset.theme, "light");
});
