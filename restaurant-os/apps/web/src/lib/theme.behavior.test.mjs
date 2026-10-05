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

function createWindow({ storage = "normal", dark = false, reduced = false, componentCss = "" } = {}) {
  const dom = new JSDOM('<!doctype html><html><head><meta name="theme-color"></head><body><div id="root" data-ui-version="2"></div></body></html>', {
    url: "https://mawall.test/app", pretendToBeVisual: true,
  });
  const env = dom.window;
  const media = { dark, reduced };
  const listeners = new Set();
  const motionListeners = new Set();
  env.matchMedia = query => query.includes("reduced-motion")
    ? {
      get matches() { return media.reduced; },
      addEventListener(type, listener) { if (type === "change") motionListeners.add(listener); },
      removeEventListener(type, listener) { if (type === "change") motionListeners.delete(listener); },
    }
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
  // Instalar a folha local primeiro: jsdom registra as folhas por insercao,
  // mesmo quando um prepend posterior as deixa antes no DOM.
  if (componentCss) {
    const componentStyle = env.document.createElement("style");
    componentStyle.textContent = componentCss;
    env.document.head.append(componentStyle);
  }
  const style = env.document.createElement("style");
  // A folha real nao depende de pseudo-classes de atividade nativa. jsdom
  // verifica a cascata declarada; captura, pixels e custos exigem prova nativa.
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
    dom, env, media, timers, motionListeners,
    changeReduced(reduced) {
      media.reduced = reduced;
      for (const listener of [...motionListeners]) listener({ matches: reduced });
    },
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

test("real theme stylesheet contains only the class freeze and keeps native circle rules", t => {
  const view = fixture(t);
  assert.doesNotMatch(transitionCss, /:active-view-transition(?:-type)?\s*\(/,
    "an inactive native-type selector must not remain registered in the sheet");
  const rules = [...view.env.document.styleSheets[0].cssRules];
  const freeze = rules.find(rule => rule.selectorText === "html.ros-theme-freeze *");
  assert.ok(freeze);
  assert.equal(freeze.style.transition, "none");
  assert.equal(freeze.style.getPropertyPriority("transition"), "important");
  assert.equal(freeze.style.getPropertyValue("animation"), "");
  for (const [pseudo, animation] of [
    ["old", "ros-theme-recede"], ["new", "ros-theme-circle-reveal"],
  ]) {
    const rule = rules.find(candidate => candidate.selectorText ===
      `html.ros-theme-transition::view-transition-${pseudo}(root)`);
    assert.equal(rule.style.animation,
      `${animation} 520ms cubic-bezier(0.32, 0.72, 0, 1) both`);
  }
});

test("idle theme cleanup does not mutate root classes and preserves unrelated classes", t => {
  const view = fixture(t, { reduced: true });
  const theme = loadTheme();
  const root = view.env.document.documentElement;
  root.className = "user-visual";
  const observer = new view.env.MutationObserver(() => {});
  observer.observe(root, { attributes: true, attributeFilter: ["class"] });
  t.after(() => observer.disconnect());
  theme.setThemePreferenceAnimated("dark");
  theme.setThemePreferenceAnimated("light");
  assert.equal(observer.takeRecords().length, 0, "no redundant class writes before a new theme");
  root.classList.add("ros-theme-transition", "ros-theme-freeze", "ros-theme-fading");
  observer.takeRecords();
  theme.setThemePreference("dark");
  assert.equal(observer.takeRecords().length, 1, "existing theme markers are removed together");
  assert.equal(root.className, "user-visual");
  theme.setThemePreference("light");
  assert.equal(observer.takeRecords().length, 0);
});

function controlledTransitions(env) {
  const entries = [];
  env.document.startViewTransition = update => {
    let finish;
    let reject;
    let present;
    let rejectReady;
    const finished = new Promise((resolve, fail) => { finish = resolve; reject = fail; });
    const ready = new Promise((resolve, fail) => { present = resolve; rejectReady = fail; });
    const entry = { update, finish, reject, present, rejectReady, skipped: 0 };
    entries.push(entry);
    return { ready, finished, skipTransition() { entry.skipped += 1; finish(); } };
  };
  return entries;
}

function controlledTypedTransitions(env, {
  selector = "supported", types = "supported", active = true, synchronous = false,
} = {}) {
  const selectorText = ":active-view-transition-type(ros-theme)";
  const root = env.document.documentElement;
  const entries = controlledTransitions(env);
  const start = env.document.startViewTransition;
  const ordinaryMatches = root.matches.bind(root);
  const supportCalls = [];
  const matchCalls = [];
  let activeEntry;
  Object.defineProperty(env, "CSS", {
    configurable: true,
    value: selector === "absent" ? undefined : {
      supports(query) {
        supportCalls.push(query);
        if (selector === "throws") throw new Error("selector unsupported");
        return selector !== "unsupported";
      },
    },
  });
  root.matches = query => {
    if (query !== selectorText) return ordinaryMatches(query);
    matchCalls.push(query);
    if (active === "throws") throw new Error("matches unsupported");
    return Boolean(active && activeEntry?.types.has("ros-theme"));
  };
  env.document.startViewTransition = update => {
    const transition = start(update);
    const entry = entries.at(-1);
    entry.types = new Set();
    entry.addCalls = [];
    entry.manualTypeCleanup = 0;
    const finish = entry.finish;
    const reject = entry.reject;
    // A UA limpa a atividade, nao o conteudo do Setlike exposto pela API.
    entry.finish = () => { if (activeEntry === entry) activeEntry = undefined; finish(); };
    entry.reject = error => { if (activeEntry === entry) activeEntry = undefined; reject(error); };
    transition.skipTransition = () => { entry.skipped += 1; entry.finish(); };
    if (types === "getter-throws") {
      Object.defineProperty(transition, "types", {
        get() { entry.typeReads += 1; throw new Error("types access unsupported"); },
      });
    } else if (types !== "absent") {
      transition.types = {
        ...(types === "missing-add" ? {} : {
          add(value) {
            entry.addCalls.push({ value, theme: root.dataset.theme });
            if (types === "throws") throw new Error("types unsupported");
            entry.types.add(value);
            return this;
          },
        }),
        delete(value) { entry.manualTypeCleanup += 1; return entry.types.delete(value); },
        clear() { entry.manualTypeCleanup += 1; entry.types.clear(); },
      };
    }
    entry.typeReads = 0;
    activeEntry = entry;
    if (synchronous) entry.update();
    return transition;
  };
  return { entries, supportCalls, matchCalls };
}

function controlledAnimations(env, { reject = false, ignoresPseudo = false, withoutCss = false } = {}) {
  const entries = [];
  const cssCircle = {
    animationName: "ros-theme-circle-reveal", startTime: 1000, cancelled: 0,
    effect: { pseudoElement: "::view-transition-new(root)" },
    cancel() { this.cancelled += 1; },
  };
  const unrelated = {
    animationName: "ros-auth-enter", cancelled: 0,
    effect: { pseudoElement: "::view-transition-new(root)" },
    cancel() { this.cancelled += 1; },
  };
  const otherCircle = {
    animationName: "ros-theme-circle-reveal", cancelled: 0,
    effect: { pseudoElement: "::view-transition-old(root)" },
    cancel() { this.cancelled += 1; },
  };
  env.document.documentElement.getAnimations = () => [otherCircle, ...withoutCss ? [] : [cssCircle], unrelated, ...entries];
  env.document.documentElement.animate = (keyframes, options) => {
    if (reject) throw new env.DOMException("pseudo unsupported", "NotSupportedError");
    let rejectFinished;
    let finish;
    const finished = new Promise((resolve, fail) => { finish = resolve; rejectFinished = fail; });
    const entry = {
      keyframes, options, finished, finish, startTime: null, cancelled: 0,
      effect: { pseudoElement: ignoresPseudo ? null : options.pseudoElement },
      cancel() { this.cancelled += 1; rejectFinished(new Error("cancelled")); },
    };
    entries.push(entry);
    return entry;
  };
  return { entries, cssCircle, unrelated, otherCircle };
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
    const view = fixture(t, {
      componentCss: ".theme-descendant-probe { transition: filter 180ms ease; animation: local-pulse 600ms; }",
    });
    view.env.document.documentElement.dataset.rosPower = power;
    Object.defineProperty(view.env, "innerWidth", { value: 1792, configurable: true });
    Object.defineProperty(view.env, "innerHeight", { value: 1120, configurable: true });
    view.env.HTMLElement.prototype.getBoundingClientRect = () => { throw new Error("layout read"); };
    const entries = controlledTransitions(view.env);
    const animations = controlledAnimations(view.env);
    const theme = loadTheme();
    theme.initTheme();
    const probe = await view.probe(theme);
    const root = view.env.document.documentElement;
    const descendant = view.env.document.createElement("img");
    descendant.className = "theme-descendant-probe";
    view.env.document.body.append(descendant);
    await act(async () => theme.setThemePreferenceAnimated("dark", { x: 1760, y: 30 }));
    assert.equal(entries.length, 1, "modo leve deve manter a transicao de vista");
    assert.equal(root.dataset.theme, "light", "a API captura o tema antigo antes da atualizacao");
    assert.equal(theme.getThemePreference(), "dark", "o proximo comando conhece o desejo antes da captura");
    assert.equal(probe.hook.value.preference, "system", "consumidores ainda estao no tema aplicado");
    assert.equal(probe.hook.value.resolved, "light");
    assert.ok(!root.classList.contains("ros-theme-transition"), "preparacao nao invalida estilo do tema antigo");
    assert.ok(!root.classList.contains("ros-theme-freeze"), "fallback tambem espera a captura antiga");
    assert.equal(view.env.getComputedStyle(descendant).transition, "filter 180ms ease", "captura antiga conserva as transicoes locais");
    assert.ok(!root.classList.contains("ros-theme-fading"));
    assert.equal(root.style.length, 1, "apenas color-scheme do boot; nenhuma origem herdavel");
    assert.equal(animations.entries.length, 0, "nao anima antes da captura nova");
    await act(async () => entries[0].update());
    assertTheme(view, theme, "dark", "dark", probe);
    assert.ok(root.classList.contains("ros-theme-transition"));
    assert.ok(root.classList.contains("ros-theme-freeze"), "sem tipos nativos, o freeze usa a classe local");
    assert.equal(view.env.getComputedStyle(descendant).transition, "none", "captura nova nao interpola o filtro do componente");
    assert.equal(view.env.getComputedStyle(descendant).animation, "local-pulse 600ms", "freeze de transicao nao desliga animacoes locais");
    await act(async () => entries[0].present());
    assert.equal(animations.entries.length, 1);
    const animation = animations.entries[0];
    assert.equal(animation.options.duration, 520);
    assert.equal(animation.options.pseudoElement, "::view-transition-new(root)");
    assert.equal(animation.options.fill, "both");
    assert.equal(animation.options.easing, "linear");
    assert.deepEqual(animation.keyframes.map(frame => frame.offset), [0, 0.35, 1]);
    assert.equal(animation.keyframes[0].clipPath, "circle(12px at 1760px 30px)");
    assert.equal(animation.keyframes[1].clipPath, "circle(18vmax at 1760px 30px)");
    assert.equal(animation.keyframes[0].easing, "cubic-bezier(0.32, 0.72, 0, 1)");
    assert.equal(animation.keyframes[1].easing, animation.keyframes[0].easing);
    const radius = Number.parseFloat(animation.keyframes[2].clipPath.slice("circle(".length));
    for (const [x, y] of [[0, 0], [1792, 0], [0, 1120], [1792, 1120]])
      assert.ok(radius > Math.hypot(1760 - x, 30 - y), "o circulo cobre todos os cantos");
    assert.ok(radius < 1.42 * 1792, "o raio nao extrapola a viewport por 142vmax");
    assert.equal(animation.startTime, animations.cssCircle.startTime);
    assert.equal(animations.cssCircle.cancelled, 1, "so substitui o circulo CSS apos aceitar WAAPI");
    assert.equal(animations.unrelated.cancelled, 0, "nao cancela animacao de autenticacao");
    assert.equal(animations.otherCircle.cancelled, 0, "nome igual em outro pseudo-elemento nao e alvo");
    assert.equal(view.timers.length, 0, "a animacao nativa nao cria loop/timer auxiliar");
    await act(async () => entries[0].finish());
    assert.equal(animation.cancelled, 1);
    assert.equal(view.motionListeners.size, 0, "fim remove o listener da preferencia de movimento");
    assert.equal(root.className, "");
    assert.equal(view.env.getComputedStyle(descendant).transition, "filter 180ms ease", "fim restaura as transicoes do componente");
    for (const property of ["--ros-vt-x", "--ros-vt-y", "--ros-vt-radius"])
      assert.equal(root.style.getPropertyValue(property), "");
  });
}

test("freeze local precede a estampa, ignora tipos nativos e permanece ate finished", async t => {
  const view = fixture(t, {
    componentCss: ".theme-descendant-probe { transition: filter 180ms ease; animation: local-pulse 600ms; }",
  });
  const { entries, supportCalls, matchCalls } = controlledTypedTransitions(view.env);
  const animations = controlledAnimations(view.env);
  const theme = loadTheme();
  theme.initTheme();
  const probe = await view.probe(theme);
  const root = view.env.document.documentElement;
  const descendant = view.env.document.createElement("img");
  descendant.className = "theme-descendant-probe";
  view.env.document.body.append(descendant);
  const classWrites = [], add = root.classList.add.bind(root.classList);
  root.classList.add = (...tokens) => {
    classWrites.push({ tokens, theme: root.dataset.theme });
    return add(...tokens);
  };
  await act(async () => theme.setThemePreferenceAnimated("dark", { x: 42, y: 84 }));
  assert.equal(root.dataset.theme, "light", "captura antiga permanece no tema aplicado");
  assert.equal(entries[0].addCalls.length, 0, "nenhum tipo antes do callback pos-captura");
  assert.equal(supportCalls.length, 0);
  assert.equal(matchCalls.length, 0);
  assert.equal(root.className, "");
  await act(async () => entries[0].update());
  assert.deepEqual(classWrites, [
    { tokens: ["ros-theme-transition"], theme: "light" },
    { tokens: ["ros-theme-freeze"], theme: "light" },
  ], "marker e freeze conservam a ordem anterior a estampa nova");
  assert.deepEqual(entries[0].addCalls, []);
  assert.deepEqual(supportCalls, []);
  assert.deepEqual(matchCalls, []);
  assertTheme(view, theme, "dark", "dark", probe);
  assert.ok(root.classList.contains("ros-theme-transition"), "marker continua protegendo snapshots e warm blocker");
  assert.ok(root.classList.contains("ros-theme-freeze"));
  assert.equal(view.env.getComputedStyle(descendant).transition, "none");
  assert.equal(view.env.getComputedStyle(descendant).animation, "local-pulse 600ms");
  await act(async () => entries[0].present());
  assert.equal(entries[0].addCalls.length, 0, "ready tambem nao usa tipos nativos");
  const animation = animations.entries[0];
  assert.equal(animation.options.duration, 520);
  assert.equal(animation.options.fill, "both");
  assert.equal(animation.keyframes[0].clipPath, "circle(12px at 42px 84px)");
  await act(async () => animation.finish());
  assert.equal(animation.cancelled, 0, "fim WAAPI nao cancela recuo/clip preenchido");
  assert.ok(root.classList.contains("ros-theme-transition"));
  assert.ok(root.classList.contains("ros-theme-freeze"), "fim WAAPI nao antecipa o fim nativo");
  assert.equal(view.motionListeners.size, 1, "preferencia de movimento ainda e observada");
  assert.equal(entries[0].manualTypeCleanup, 0);
  await act(async () => entries[0].finish());
  assert.equal(root.className, "");
  assert.equal(animation.cancelled, 1);
  assert.equal(view.motionListeners.size, 0);
  assert.equal(entries[0].types.size, 0, "o freeze local nao ativa tipos nativos");
  assert.equal(entries[0].manualTypeCleanup, 0);
  assert.equal(view.env.getComputedStyle(descendant).transition, "filter 180ms ease");
});

for (const [name, options] of [
  ["CSS ausente", { selector: "absent" }],
  ["seletor sem suporte", { selector: "unsupported" }],
  ["supports rejeita seletor", { selector: "throws" }],
  ["types ausente", { types: "absent" }],
  ["types sem add", { types: "missing-add" }],
  ["acessor de types rejeitado", { types: "getter-throws" }],
  ["add rejeitado", { types: "throws" }],
  ["matches rejeitado", { active: "throws" }],
  ["VT deixou de estar ativa", { active: false }],
  ["callback sincronico antes do retorno", { synchronous: true }],
]) {
  test(`freeze local com ${name} preserva transicao, circulo e cleanup sem consultar tipos`, async t => {
    const view = fixture(t, {
      componentCss: ".theme-descendant-probe { transition: filter 180ms ease; animation: local-pulse 600ms; }",
    });
    const { entries, supportCalls, matchCalls } = controlledTypedTransitions(view.env, options);
    const animations = controlledAnimations(view.env);
    const theme = loadTheme();
    theme.initTheme();
    const root = view.env.document.documentElement;
    const descendant = view.env.document.createElement("img");
    descendant.className = "theme-descendant-probe";
    view.env.document.body.append(descendant);
    assert.equal(view.env.getComputedStyle(descendant).transition, "filter 180ms ease");
    await act(async () => theme.setThemePreferenceAnimated("dark", { x: 21, y: 34 }));
    if (!options.synchronous) {
      assert.equal(root.dataset.theme, "light");
      assert.ok(!root.classList.contains("ros-theme-freeze"));
      assert.equal(entries[0].addCalls.length, 0);
      await act(async () => entries[0].update());
    }
    assertTheme(view, theme, "dark", "dark");
    assert.ok(root.classList.contains("ros-theme-transition"));
    assert.ok(root.classList.contains("ros-theme-freeze"));
    assert.equal(entries[0].addCalls.length, 0);
    assert.equal(entries[0].typeReads, 0);
    assert.deepEqual(supportCalls, []);
    assert.deepEqual(matchCalls, []);
    assert.equal(view.env.getComputedStyle(descendant).transition, "none", "fallback real da folha congela a interpolacao");
    assert.equal(view.env.getComputedStyle(descendant).animation, "local-pulse 600ms", "animacao local permanece fora do freeze");
    await act(async () => entries[0].present());
    assert.equal(entries[0].addCalls.length, 0, "ready nao troca o caminho escolhido em update");
    assert.equal(animations.entries[0].options.duration, 520);
    assert.equal(animations.entries[0].options.pseudoElement, "::view-transition-new(root)");
    assert.equal(animations.entries[0].keyframes[0].clipPath, "circle(12px at 21px 34px)");
    await act(async () => entries[0].finish());
    assert.equal(root.className, "");
    assert.equal(view.motionListeners.size, 0);
    assert.equal(entries[0].manualTypeCleanup, 0);
    assert.equal(view.env.getComputedStyle(descendant).transition, "filter 180ms ease");
  });
}

test("freeze local mantem posse no clique rapido e no listener de movimento reduzido", async t => {
  const view = fixture(t);
  const { entries } = controlledTypedTransitions(view.env);
  const animations = controlledAnimations(view.env);
  const theme = loadTheme();
  theme.initTheme();
  const root = view.env.document.documentElement;
  await act(async () => theme.setThemePreferenceAnimated("dark"));
  const oldListener = [...view.motionListeners][0];
  await act(async () => { entries[0].update(); entries[0].present(); });
  await act(async () => theme.setThemePreferenceAnimated("light"));
  assert.equal(entries[0].skipped, 1);
  assert.equal(animations.entries[0].cancelled, 1);
  assert.equal(root.className, "", "a nova escolha ainda espera sua captura antiga");
  await act(async () => { entries[1].update(); entries[1].present(); });
  assert.ok(root.classList.contains("ros-theme-transition"));
  assert.ok(root.classList.contains("ros-theme-freeze"));
  await act(async () => entries[0].finish());
  assert.ok(root.classList.contains("ros-theme-transition"), "finished antigo nao remove marker novo");
  assert.ok(root.classList.contains("ros-theme-freeze"), "finished antigo nao remove freeze novo");
  assert.equal(animations.entries[1].cancelled, 0);
  assert.equal(view.motionListeners.size, 1);
  view.media.reduced = true;
  await act(async () => oldListener({ matches: true }));
  assert.equal(entries[1].skipped, 0, "listener antigo nao e dono do freeze/WAAPI atual");
  assert.equal(animations.entries[1].cancelled, 0);
  await act(async () => view.changeReduced(true));
  assertTheme(view, theme, "light", "light");
  assert.equal(entries[1].skipped, 1);
  assert.equal(animations.entries[1].cancelled, 1);
  assert.equal(root.className, "");
  assert.equal(view.motionListeners.size, 0);
  assert.equal(entries[0].manualTypeCleanup, 0);
  assert.equal(entries[1].manualTypeCleanup, 0);
  assert.deepEqual(entries[0].addCalls, []);
  assert.deepEqual(entries[1].addCalls, []);
  await act(async () => { entries[0].update(); entries[0].present(); entries[1].finish(); });
  assert.equal(root.className, "", "callbacks atrasados nao ressuscitam freeze");
  assert.equal(animations.entries.length, 2);
});

test("transicao interrompida cancela somente sua animacao e nao ressuscita tema antigo", async t => {
  const view = fixture(t, { storage: "blocked-write" });
  const entries = controlledTransitions(view.env);
  const animations = controlledAnimations(view.env);
  const theme = loadTheme();
  theme.setThemePreference("light");
  const probe = await view.probe(theme);
  const root = view.env.document.documentElement;
  await act(async () => theme.setThemePreferenceAnimated("dark", { x: 10, y: 20 }));
  assert.equal(view.motionListeners.size, 1);
  await act(async () => entries[0].update());
  await act(async () => entries[0].present());
  assertTheme(view, theme, "dark", "dark", probe);
  await act(async () => theme.setThemePreferenceAnimated("light", { x: 300, y: 400 }));
  assert.equal(entries[0].skipped, 1);
  assert.equal(view.motionListeners.size, 1, "interrupcao remove listener antigo antes de observar a nova escolha");
  assert.equal(animations.entries[0].cancelled, 1);
  assert.ok(!root.classList.contains("ros-theme-transition"), "classe nova espera o callback de captura");
  await act(async () => entries[1].update());
  assertTheme(view, theme, "light", "light", probe);
  await act(async () => entries[1].present());
  assert.equal(animations.entries[1].keyframes[0].clipPath, "circle(12px at 300px 400px)");
  await act(async () => entries[0].finish());
  assert.ok(root.classList.contains("ros-theme-transition"), "finished antigo nao limpa a transicao atual");
  assert.equal(animations.entries[1].cancelled, 0);
  await act(async () => entries[1].finish());
  assert.equal(root.className, "");
  await act(async () => theme.setThemePreferenceAnimated("dark"));
  await act(async () => theme.setThemePreference("light"));
  await act(async () => { entries[2].update(); entries[2].present(); entries[2].finish(); });
  assert.equal(animations.entries.length, 2, "ready antigo nao cria uma animacao apos cancelamento");
  assertTheme(view, theme, "light", "light", probe);
  assert.equal(root.className, "", "callback antigo nao estampa nem deixa classe presa");
});

test("dois cliques reais antes do callback alternam o desejo e nao repetem a mesma cor", async t => {
  const view = fixture(t, { storage: "blocked-access" });
  const entries = controlledTransitions(view.env);
  const animations = controlledAnimations(view.env);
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
  await act(async () => { entries[0].update(); entries[0].present(); entries[0].finish(); });
  assert.equal(animations.entries.length, 0, "ready antigo nao anima o tema cancelado");
  assertTheme(view, theme, "light", "light", probe);
  assert.equal(view.env.document.documentElement.className, "");
  await click(probe.button);
  assert.equal(entries.length, 2, "uma nova escolha ainda inicia o circulo");
  await act(async () => entries[1].update());
  assertTheme(view, theme, "dark", "dark", probe);
  await act(async () => entries[1].finish());
});

for (const support of ["absent", "reject", "ignoresPseudo"]) {
  test(`WAAPI ${support} conserva o circulo CSS sem animar html nem outros snapshots`, async t => {
    const view = fixture(t);
    const entries = controlledTransitions(view.env);
    const animations = controlledAnimations(view.env, { [support]: true });
    if (support === "absent") delete view.env.document.documentElement.animate;
    const theme = loadTheme();
    theme.initTheme();
    const probe = await view.probe(theme);
    await act(async () => theme.setThemePreferenceAnimated("dark", { x: 20, y: 30 }));
    await act(async () => entries[0].update());
    await act(async () => entries[0].present());
    assertTheme(view, theme, "dark", "dark", probe);
    assert.ok(view.env.document.documentElement.classList.contains("ros-theme-transition"));
    assert.equal(animations.cssCircle.cancelled, 0, "o circulo CSS nao e cancelado pela falta de WAAPI");
    assert.equal(animations.unrelated.cancelled, 0);
    const rule = [...view.env.document.styleSheets[0].cssRules]
      .find(rule => rule.selectorText === "html.ros-theme-transition::view-transition-new(root)");
    assert.equal(rule.style.animation, "ros-theme-circle-reveal 520ms cubic-bezier(0.32, 0.72, 0, 1) both");
    if (support === "ignoresPseudo") {
      assert.equal(animations.entries.length, 1);
      assert.equal(animations.entries[0].effect.pseudoElement, null);
      assert.equal(animations.entries[0].cancelled, 1, "o html nunca fica com uma animacao criada por engano");
    } else assert.equal(animations.entries.length, 0);
    await act(async () => entries[0].finish());
    assert.equal(view.env.document.documentElement.className, "");
  });
}

test("ready rejeitado ou entregue depois de finished nao cria animacao residual", async t => {
  const view = fixture(t);
  const entries = controlledTransitions(view.env);
  const animations = controlledAnimations(view.env);
  const theme = loadTheme();
  theme.initTheme();
  await act(async () => theme.setThemePreferenceAnimated("dark"));
  await act(async () => entries[0].update());
  await act(async () => { entries[0].rejectReady(new Error("skip")); entries[0].finish(); });
  assertTheme(view, theme, "dark", "dark");
  assert.equal(view.env.document.documentElement.className, "");
  await act(async () => theme.setThemePreferenceAnimated("light"));
  await act(async () => entries[1].update());
  await act(async () => entries[1].finish());
  await act(async () => entries[1].present());
  assertTheme(view, theme, "light", "light");
  assert.equal(animations.entries.length, 0);
  assert.equal(view.env.document.documentElement.className, "");
});

test("sem CSSAnimation enumerada, cleanup espera finished nativo e preserva o recuo", async t => {
  const view = fixture(t);
  const entries = controlledTransitions(view.env);
  const animations = controlledAnimations(view.env, { withoutCss: true });
  const theme = loadTheme();
  theme.initTheme();
  await act(async () => theme.setThemePreferenceAnimated("dark"));
  await act(async () => entries[0].update());
  await act(async () => entries[0].present());
  const animation = animations.entries[0];
  assert.equal(animation.options.duration, 520);
  assert.equal(animation.startTime, null, "sem timestamp CSS, WAAPI usa a propria timeline");
  assert.equal(animations.otherCircle.cancelled, 0);
  assert.equal(animations.unrelated.cancelled, 0);
  await act(async () => animation.finish());
  assert.ok(view.env.document.documentElement.classList.contains("ros-theme-transition"), "terminar o novo circulo nao apaga o recuo antigo");
  assert.equal(animation.cancelled, 0);
  await act(async () => entries[0].finish());
  assert.equal(animation.cancelled, 1);
  assert.equal(view.env.document.documentElement.className, "");
});

test("reduced-motion antes de ready impede WAAPI e conserva a escolha antes do callback", async t => {
  const view = fixture(t, { storage: "blocked-access" });
  const entries = controlledTransitions(view.env);
  const animations = controlledAnimations(view.env);
  const theme = loadTheme();
  theme.initTheme();
  const probe = await view.probe(theme);
  await act(async () => theme.setThemePreferenceAnimated("dark"));
  assert.equal(view.motionListeners.size, 1);
  await act(async () => entries[0].update());
  // O valor ja mudou, mas o evento change ainda nao foi entregue.
  view.media.reduced = true;
  await act(async () => entries[0].present());
  assertTheme(view, theme, "dark", "dark", probe);
  assert.equal(animations.entries.length, 0, "ready rele a MQL em vez de usar o boolean do clique");
  assert.equal(entries[0].skipped, 1);
  assert.equal(view.motionListeners.size, 0);
  assert.equal(view.env.document.documentElement.className, "");

  await act(async () => view.changeReduced(false));
  await act(async () => theme.setThemePreferenceAnimated("light"));
  assert.equal(view.env.document.documentElement.dataset.theme, "dark", "a captura ainda nao executou update");
  assert.equal(theme.getThemePreference(), "light", "a escolha desejada ja existe na sessao");
  await act(async () => view.changeReduced(true));
  assertTheme(view, theme, "light", "light", probe);
  assert.equal(entries[1].skipped, 1);
  assert.equal(view.motionListeners.size, 0);
  await act(async () => { entries[1].update(); entries[1].present(); });
  assertTheme(view, theme, "light", "light", probe);
  assert.equal(animations.entries.length, 0);
  assert.equal(view.env.document.documentElement.className, "");
});

test("reduced-motion durante os520ms cancela WAAPI e listener antigo nao interrompe novo epoch", async t => {
  const view = fixture(t);
  const entries = controlledTransitions(view.env);
  const animations = controlledAnimations(view.env);
  const theme = loadTheme();
  theme.initTheme();
  const probe = await view.probe(theme);
  await act(async () => theme.setThemePreferenceAnimated("dark"));
  const oldListener = [...view.motionListeners][0];
  await act(async () => { entries[0].update(); entries[0].present(); });
  assert.equal(animations.entries.length, 1);
  assert.equal(animations.entries[0].cancelled, 0);
  await act(async () => view.changeReduced(true));
  assertTheme(view, theme, "dark", "dark", probe);
  assert.equal(animations.entries[0].cancelled, 1);
  assert.equal(entries[0].skipped, 1);
  assert.equal(animations.unrelated.cancelled, 0);
  assert.equal(view.motionListeners.size, 0);
  assert.equal(view.env.document.documentElement.className, "");

  await act(async () => view.changeReduced(false));
  await act(async () => theme.setThemePreferenceAnimated("light"));
  await act(async () => { entries[1].update(); entries[1].present(); });
  assert.equal(view.motionListeners.size, 1);
  view.media.reduced = true;
  await act(async () => oldListener({ matches: true }));
  assert.equal(animations.entries[1].cancelled, 0, "listener antigo nao tem posse da nova WAAPI");
  assert.equal(entries[1].skipped, 0);
  assert.ok(view.env.document.documentElement.classList.contains("ros-theme-transition"));
  await act(async () => view.changeReduced(true));
  assertTheme(view, theme, "light", "light", probe);
  assert.equal(animations.entries[1].cancelled, 1);
  assert.equal(entries[1].skipped, 1);
  assert.equal(view.motionListeners.size, 0);
  assert.equal(view.env.document.documentElement.className, "");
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
  assert.ok(!view.env.document.documentElement.classList.contains("ros-theme-fading"));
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
