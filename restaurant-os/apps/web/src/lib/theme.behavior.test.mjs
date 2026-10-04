import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { JSDOM } from "jsdom";
import { renderToStaticMarkup } from "react-dom/server";
import {
  React, act, click, loadComponent, mount,
} from "./test-support/component-harness.mjs";

// O loader transpila theme.ts e usa React real. So APIs de navegador ausentes
// no jsdom (matchMedia/VT) recebem controles; o hook e seus eventos sao reais.
const loadTheme = () => loadComponent("design-system/v2/theme.ts");
const transitionCss = readFileSync(new URL("../design-system/v2/theme-transition.css", import.meta.url), "utf8");

function installWindow(env) {
  const globals = {
    window: env, document: env.document, navigator: env.navigator,
    HTMLElement: env.HTMLElement, CustomEvent: env.CustomEvent,
  };
  const previous = new Map(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(globals))
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  return () => {
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  };
}

function createWindow({ storage = "normal", dark = false, reduced = false } = {}) {
  const dom = new JSDOM('<!doctype html><html><head><meta name="theme-color"></head><body><div id="root" data-ui-version="2"></div></body></html>', {
    url: "https://mawall.test/app", pretendToBeVisual: true,
  });
  const env = dom.window;
  const media = { dark, reduced };
  const listeners = new Set();
  env.matchMedia = query => query.includes("reduced-motion")
    ? { matches: media.reduced, addEventListener() {}, removeEventListener() {} }
    : {
      get matches() { return media.dark; },
      addEventListener(type, listener) { if (type === "change") listeners.add(listener); },
      removeEventListener(type, listener) { if (type === "change") listeners.delete(listener); },
    };
  if (storage === "blocked-access") {
    Object.defineProperty(env, "localStorage", {
      configurable: true,
      get() { throw new env.DOMException("blocked", "SecurityError"); },
    });
  } else if (storage === "blocked-write") {
    Object.defineProperty(env, "localStorage", {
      configurable: true,
      value: { getItem: () => "dark", setItem() { throw new Error("blocked"); } },
    });
  } else if (storage === "absent") {
    Object.defineProperty(env, "localStorage", { configurable: true, value: undefined });
  }
  const style = env.document.createElement("style");
  style.textContent = transitionCss;
  env.document.head.append(style);
  const timers = [];
  env.setTimeout = (run, delay) => {
    const timer = { run, delay, cancelled: false };
    timers.push(timer);
    return timers.length;
  };
  env.clearTimeout = id => { if (timers[id - 1]) timers[id - 1].cancelled = true; };
  return {
    dom, env, media, timers,
    changeSystem(dark) {
      media.dark = dark;
      for (const listener of listeners) listener({ matches: dark });
    },
  };
}

function fixture(t, options) {
  const view = createWindow(options);
  const restore = installWindow(view.env);
  let mounted;
  t.after(async () => {
    try { await mounted?.unmount(); }
    finally { view.dom.window.close(); restore(); }
  });
  return {
    ...view,
    async probe(theme, { animated = false } = {}) {
      const hook = {};
      function Probe() {
        const value = theme.useTheme();
        hook.value = value;
        return React.createElement("button", {
          type: "button", className: "ros-theme-toggle",
          onClick: animated
            ? () => value.setPreferenceAnimated(theme.resolveTheme() === "dark" ? "light" : "dark")
            : value.toggle,
          "data-preference": value.preference,
          "data-resolved": value.resolved,
        }, `${value.preference}:${value.resolved}`);
      }
      mounted = await mount(Probe);
      return { hook, button: mounted.element.querySelector("button") };
    },
  };
}

function assertTheme(view, theme, preference, resolved, probe) {
  const root = view.env.document.documentElement;
  assert.equal(theme.getThemePreference(), preference);
  assert.equal(theme.resolveTheme(), resolved);
  assert.equal(root.dataset.theme, resolved);
  assert.equal(root.style.colorScheme, resolved);
  assert.equal(view.env.document.querySelector('meta[name="theme-color"]').content,
    resolved === "dark" ? "#171719" : "#f3efe7");
  const color = resolved === "dark" ? "rgb(23, 23, 25)" : "rgb(243, 239, 231)";
  for (const element of [root, view.env.document.body, view.env.document.getElementById("root")])
    assert.equal(view.env.getComputedStyle(element).backgroundColor, color);
  if (probe) {
    assert.equal(probe.hook.value.preference, preference);
    assert.equal(probe.hook.value.resolved, resolved);
    assert.equal(probe.button.dataset.preference, preference);
    assert.equal(probe.button.dataset.resolved, resolved);
  }
}

function controlledTransitions(env) {
  const entries = [];
  env.document.startViewTransition = update => {
    let finish;
    let reject;
    const finished = new Promise((resolve, fail) => { finish = resolve; reject = fail; });
    const entry = { update, finish, reject, skipped: 0 };
    entries.push(entry);
    return { finished, skipTransition() { entry.skipped += 1; finish(); } };
  };
  return entries;
}

for (const storage of ["blocked-access", "blocked-write", "absent"]) {
  test(`tema da sessao e hook seguem a escolha com localStorage ${storage}`, async t => {
    const view = fixture(t, { storage, dark: true });
    const theme = loadTheme();
    theme.initTheme();
    const probe = await view.probe(theme);
    assertTheme(view, theme, storage === "blocked-write" ? "dark" : "system", "dark", probe);
    await act(async () => {
      probe.hook.value.setPreference("light");
      assert.equal(view.env.document.documentElement.dataset.theme, "light", "estampa sincrona");
    });
    assertTheme(view, theme, "light", "light", probe);
    await click(probe.button);
    assertTheme(view, theme, "dark", "dark", probe);
    await click(probe.button);
    assertTheme(view, theme, "light", "light", probe);
    await act(async () => { view.changeSystem(false); view.changeSystem(true); theme.initTheme(); });
    assertTheme(view, theme, "light", "light", probe);
    await act(async () => probe.hook.value.setPreference("system"));
    assertTheme(view, theme, "system", "dark", probe);
    await act(async () => view.changeSystem(false));
    assertTheme(view, theme, "system", "light", probe);
  });
}

test("preferencia salva e boot continuam funcionando sem memoria da sessao anterior", async t => {
  const view = fixture(t);
  view.env.localStorage.setItem("ros-theme", "dark");
  const theme = loadTheme();
  theme.initTheme();
  const probe = await view.probe(theme);
  assertTheme(view, theme, "dark", "dark", probe);
  await act(async () => probe.hook.value.setPreference("light"));
  assert.equal(view.env.localStorage.getItem("ros-theme"), "light");
  const reloaded = loadTheme();
  reloaded.initTheme();
  assert.equal(reloaded.getThemePreference(), "light");
  assert.equal(reloaded.resolveTheme(), "light");
});

for (const power of ["full", "lite"]) {
  test(`circulo funciona em ${power}, com raio da viewport e sem leituras de layout`, async t => {
    const view = fixture(t);
    view.env.document.documentElement.dataset.rosPower = power;
    Object.defineProperty(view.env, "innerWidth", { value: 1792, configurable: true });
    Object.defineProperty(view.env, "innerHeight", { value: 1120, configurable: true });
    view.env.HTMLElement.prototype.getBoundingClientRect = () => { throw new Error("layout read"); };
    const entries = controlledTransitions(view.env);
    const theme = loadTheme();
    theme.initTheme();
    const probe = await view.probe(theme);
    const root = view.env.document.documentElement;
    await act(async () => theme.setThemePreferenceAnimated("dark", { x: 1760, y: 30 }));
    assert.equal(entries.length, 1, "modo leve deve manter a transicao de vista");
    assert.equal(root.dataset.theme, "light", "a API captura o tema antigo antes da atualizacao");
    assert.equal(theme.getThemePreference(), "dark", "o proximo comando conhece o desejo antes da captura");
    assert.equal(probe.hook.value.preference, "system", "consumidores ainda estao no tema aplicado");
    assert.equal(probe.hook.value.resolved, "light");
    assert.ok(root.classList.contains("ros-theme-transition"));
    assert.ok(!root.classList.contains("ros-theme-fading"));
    const radius = Number.parseFloat(root.style.getPropertyValue("--ros-vt-radius"));
    for (const [x, y] of [[0, 0], [1792, 0], [0, 1120], [1792, 1120]])
      assert.ok(radius > Math.hypot(1760 - x, 30 - y), "o circulo cobre todos os cantos");
    assert.ok(radius < 1.42 * 1792, "o raio nao extrapola a viewport por 142vmax");
    assert.equal(view.timers.length, 0, "a animacao nativa nao cria loop/timer auxiliar");
    await act(async () => entries[0].update());
    assertTheme(view, theme, "dark", "dark", probe);
    await act(async () => entries[0].finish());
    assert.equal(root.className, "");
    for (const property of ["--ros-vt-x", "--ros-vt-y", "--ros-vt-radius"])
      assert.equal(root.style.getPropertyValue(property), "");
  });
}

test("transicao interrompida nao apaga a origem/classe da nova nem ressuscita tema antigo", async t => {
  const view = fixture(t, { storage: "blocked-write" });
  const entries = controlledTransitions(view.env);
  const theme = loadTheme();
  theme.setThemePreference("light");
  const probe = await view.probe(theme);
  const root = view.env.document.documentElement;
  await act(async () => theme.setThemePreferenceAnimated("dark", { x: 10, y: 20 }));
  await act(async () => entries[0].update());
  assertTheme(view, theme, "dark", "dark", probe);
  await act(async () => theme.setThemePreferenceAnimated("light", { x: 300, y: 400 }));
  assert.equal(entries[0].skipped, 1);
  assert.ok(root.classList.contains("ros-theme-transition"), "finished antigo nao limpa a transicao atual");
  assert.equal(root.style.getPropertyValue("--ros-vt-x"), "300px");
  await act(async () => entries[1].update());
  assertTheme(view, theme, "light", "light", probe);
  await act(async () => entries[1].finish());
  assert.equal(root.className, "");
  await act(async () => theme.setThemePreferenceAnimated("dark"));
  assert.equal(root.style.getPropertyValue("--ros-vt-x"), `${view.env.innerWidth / 2}px`);
  await act(async () => theme.setThemePreference("light"));
  await act(async () => { entries[2].update(); entries[2].finish(); });
  assertTheme(view, theme, "light", "light", probe);
  assert.equal(root.className, "", "callback antigo nao estampa nem deixa classe presa");
});

test("dois cliques reais antes do callback alternam o desejo e nao repetem a mesma cor", async t => {
  const view = fixture(t, { storage: "blocked-access" });
  const entries = controlledTransitions(view.env);
  const theme = loadTheme();
  theme.initTheme();
  const probe = await view.probe(theme, { animated: true });
  await click(probe.button);
  assert.equal(entries.length, 1);
  assert.equal(theme.getThemePreference(), "dark");
  assert.equal(probe.hook.value.resolved, "light", "consumidores nao mudam antes da captura nativa");
  assert.equal(view.env.document.documentElement.dataset.theme, "light");
  await click(probe.button);
  assert.equal(entries[0].skipped, 1);
  assertTheme(view, theme, "light", "light", probe);
  await act(async () => { entries[0].update(); entries[0].finish(); });
  assertTheme(view, theme, "light", "light", probe);
  assert.equal(view.env.document.documentElement.className, "");
  await click(probe.button);
  assert.equal(entries.length, 2, "uma nova escolha ainda inicia o circulo");
  await act(async () => entries[1].update());
  assertTheme(view, theme, "dark", "dark", probe);
  await act(async () => entries[1].finish());
});

test("rejeicao/ausencia da API e movimento reduzido sempre aplicam a escolha", async t => {
  const view = fixture(t);
  const theme = loadTheme();
  theme.initTheme();
  const probe = await view.probe(theme);
  view.env.document.startViewTransition = () => { throw new Error("busy"); };
  await act(async () => theme.setThemePreferenceAnimated("dark"));
  assertTheme(view, theme, "dark", "dark", probe);
  assert.ok(view.env.document.documentElement.classList.contains("ros-theme-fading"));
  const staleTimer = view.timers[0];
  const entries = controlledTransitions(view.env);
  await act(async () => theme.setThemePreferenceAnimated("light"));
  assert.ok(staleTimer.cancelled);
  staleTimer.run();
  assert.ok(view.env.document.documentElement.classList.contains("ros-theme-transition"));
  await act(async () => entries[0].update());
  await act(async () => entries[0].reject(new Error("interrupted")));
  assertTheme(view, theme, "light", "light", probe);
  assert.equal(view.env.document.documentElement.className, "");
  view.media.reduced = true;
  await act(async () => theme.setThemePreferenceAnimated("dark"));
  assertTheme(view, theme, "dark", "dark", probe);
  assert.equal(entries.length, 1, "reduced motion nao cria snapshot");
  assert.equal(view.env.document.documentElement.className, "");
  delete view.env.matchMedia;
  await act(async () => { theme.initTheme(); theme.setThemePreferenceAnimated("light"); });
  assertTheme(view, theme, "light", "light", probe);
});

test("preferencias e callbacks de transicao pertencem a Window que iniciou a escolha", async t => {
  const view = fixture(t, { storage: "absent" });
  const theme = loadTheme();
  theme.initTheme();
  theme.setThemePreference("dark");
  const entries = controlledTransitions(view.env);
  theme.setThemePreferenceAnimated("light");
  const other = createWindow({ storage: "absent", dark: true });
  const restore = installWindow(other.env);
  try {
    theme.initTheme();
    assertTheme(other, theme, "system", "dark");
    theme.setThemePreference("system");
    entries[0].update();
    entries[0].finish();
    await Promise.resolve();
    assertTheme(other, theme, "system", "dark");
    assert.equal(view.env.document.documentElement.dataset.theme, "light");
    other.changeSystem(false);
    assertTheme(other, theme, "system", "light");
  } finally { other.dom.window.close(); restore(); }
  assertTheme(view, theme, "light", "light");
});

test("SSR mantem tema claro e nao depende de Window, storage ou animacao", () => {
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const previousDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
  delete globalThis.window;
  delete globalThis.document;
  try {
    const theme = loadTheme();
    assert.equal(theme.getThemePreference(), "light");
    assert.equal(theme.resolveTheme(), "light");
    assert.doesNotThrow(() => { theme.initTheme(); theme.setThemePreferenceAnimated("dark"); });
    function Probe() {
      const value = theme.useTheme();
      return React.createElement("output", null, `${value.preference}:${value.resolved}`);
    }
    assert.equal(renderToStaticMarkup(React.createElement(Probe)), "<output>light:light</output>");
  } finally {
    if (previousWindow) Object.defineProperty(globalThis, "window", previousWindow);
    if (previousDocument) Object.defineProperty(globalThis, "document", previousDocument);
  }
});
