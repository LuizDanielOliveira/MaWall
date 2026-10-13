import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import {
  React,
  act,
  click,
  flush,
  loadComponent,
  mount,
} from "./test-support/component-harness.mjs";

/*
 * O SHELL NAO BAIXA POR PASSAGEM DE MOUSE E NAO PERDE O QUE A PESSOA DIGITOU
 * ENQUANTO A BUSCA CARREGA — montado (auditoria de testes, item 12, fase 2,
 * continuacao).
 *
 * `loading-performance-contract.test.mjs` procurava no texto do `AppShell` o
 * `}, 140)`, o `setPaletteLoadState("error")` e o
 * `pendingPaletteQueryRef.current += event.key`. Aqui o `AppShell` real roda
 * num documento proprio com relogio de mentira e com o chunk da paleta sob
 * controle do teste: o mouse que so passa pelo menu nao aquece secao; o que
 * para 140 ms aquece; a busca que nao carrega diz isso em alerta com
 * "Tentar novamente"; e as teclas digitadas antes de o chunk chegar viram o
 * termo inicial da paleta.
 */
async function shell(t, { palette = "pending" } = {}) {
  const dom = new JSDOM(
    "<!doctype html><html><head></head><body></body></html>",
    {
      url: "https://mawall.test/app",
      pretendToBeVisual: true,
    },
  );
  const env = dom.window;
  env.matchMedia = () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  });
  let now = 0;
  let nextTimer = 0;
  const timers = new Map();
  env.setTimeout = (callback, delay = 0) => {
    timers.set(++nextTimer, { callback, at: now + Number(delay) });
    return nextTimer;
  };
  env.clearTimeout = (id) => timers.delete(id);
  env.requestAnimationFrame = (callback) =>
    env.setTimeout(() => callback(now), 0);
  env.cancelAnimationFrame = (id) => env.clearTimeout(id);
  const globals = {
    window: env,
    document: env.document,
    navigator: env.navigator,
    Node: env.Node,
    HTMLElement: env.HTMLElement,
    Element: env.Element,
    HTMLInputElement: env.HTMLInputElement,
    HTMLTextAreaElement: env.HTMLTextAreaElement,
    requestAnimationFrame: env.requestAnimationFrame,
    cancelAnimationFrame: env.cancelAnimationFrame,
    CSS: { supports: () => false },
    getComputedStyle: (element) => {
      const style = env.getComputedStyle(element);
      if (typeof style.scrollbarGutter !== "string")
        Object.defineProperty(style, "scrollbarGutter", { value: "" });
      return style;
    },
    ResizeObserver: class {
      observe() {}
      disconnect() {}
    },
  };
  const saved = new Map(
    Object.keys(globals).map((key) => [
      key,
      Object.getOwnPropertyDescriptor(globalThis, key),
    ]),
  );
  for (const [key, value] of Object.entries(globals))
    Object.defineProperty(globalThis, key, {
      configurable: true,
      writable: true,
      value,
    });

  // O chunk da paleta: pendente ate o teste entregar, ou quebrado.
  const opened = [];
  const waiting = [];
  let delivered = null;
  const paletteModule = {
    __esModule: true,
    then(resolve) {
      if (delivered) resolve(delivered);
      else waiting.push(resolve);
    },
  };
  const stubs = {
    "../../design-system/v2/theme": {
      resolveTheme: () => "light",
      setThemePreferenceAnimated: () => {},
    },
    "./ThemeControlsScope": {
      ThemeControlsScope: ({ children }) =>
        children({ preference: "system", resolved: "light" }),
    },
    "react-i18next": {
      useTranslation: () => ({
        t: (key, fallback) =>
          typeof fallback === "string"
            ? fallback
            : (fallback?.defaultValue ?? key),
      }),
    },
    "../../auth/use-auth": {
      useAuth: () => ({ user: { id: "shell-test" }, token: null }),
    },
    "../../lib/use-idle-logout": { useIdleLogout: () => {} },
    "../../lib/api": { api: {} },
    "@tanstack/react-query": {
      useQuery: () => ({ data: undefined, isFetching: false, isError: false }),
    },
    "../alerts/AlertsBell": { AlertsBell: () => null },
    "./LiveShiftChip": { LiveShiftChip: () => null },
    "../help/HelpButton": { HelpButton: () => null },
    "./ShellSignalStrip": { ShellSignalStrip: () => null },
  };
  Object.defineProperty(stubs, "./CommandPalette", {
    enumerable: true,
    get() {
      if (palette === "broken") throw new Error("chunk da busca fora do ar");
      return paletteModule;
    },
  });
  const { AppShell } = loadComponent("components/layout/AppShell.tsx", stubs);
  const intents = [];
  const props = {
    activeSection: "overview",
    availableSections: ["overview", "orders", "tables", "cash"],
    onSectionChange() {},
    onSectionIntent: (section) => intents.push(section),
    userName: "Shell",
    userEmail: "shell@test",
  };
  const mounted = await mount(AppShell, props);
  t.after(async () => {
    try {
      await mounted.unmount();
    } finally {
      dom.window.close();
      for (const [key, descriptor] of saved) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else delete globalThis[key];
      }
    }
  });
  const q = (selector) => env.document.querySelector(selector);
  return {
    env,
    intents,
    opened,
    q,
    async advance(ms) {
      now += ms;
      const due = [...timers.entries()]
        .filter(([, timer]) => timer.at <= now)
        .sort((a, b) => a[1].at - b[1].at);
      for (const [id] of due) timers.delete(id);
      await act(async () => {
        for (const [, timer] of due) timer.callback();
      });
      await flush();
    },
    async pointer(element, type) {
      await act(async () => {
        element.dispatchEvent(
          new env.MouseEvent(type, {
            bubbles: true,
            relatedTarget: env.document.body,
          }),
        );
      });
    },
    async key(key, init = {}) {
      await act(async () => {
        (env.document.activeElement ?? env.document.body).dispatchEvent(
          new env.KeyboardEvent("keydown", {
            key,
            bubbles: true,
            cancelable: true,
            ...init,
          }),
        );
      });
      await flush();
    },
    async deliverPalette() {
      delivered = {
        __esModule: true,
        CommandPalette: ({ initialTerm }) => {
          opened.push(initialTerm);
          return React.createElement("div", {
            role: "dialog",
            "data-palette": initialTerm,
          });
        },
      };
      await act(async () => {
        for (const resolve of waiting.splice(0)) resolve(delivered);
      });
      await flush();
    },
  };
}

test("flyout exit releases the shell immediately and retains no keyboard target", async (t) => {
  const ui = await shell(t);
  const trigger = ui.q('[data-nav-flyout="trigger"]');
  trigger.focus();
  await click(trigger);
  assert.equal(ui.q(".ros-rail").hasAttribute("inert"), true);
  await click(ui.q(".ros-flyout-close"));
  assert.equal(trigger.getAttribute("aria-expanded"), "false");
  assert.equal(ui.q(".ros-rail").hasAttribute("inert"), false);
  const leaving = ui.q(".ros-flyout");
  assert.equal(leaving.dataset.motionState, "closing");
  assert.equal(leaving.hasAttribute("inert"), true);
  assert.equal(leaving.getAttribute("aria-hidden"), "true");
  await ui.advance(140);
  assert.equal(ui.q(".ros-flyout"), null);
  assert.equal(ui.q(".ros-flyout-backdrop"), null);
});

test("o mouse que so passa pelo menu nao aquece secao; o que para 140 ms aquece", async (t) => {
  const ui = await shell(t);
  // O trilho mostra as secoes fixadas; a intencao vale para qualquer uma.
  const link = ui.q("a.ros-rail-link");
  assert.ok(link, "o trilho tem uma secao");
  await ui.pointer(link, "pointerover");
  await ui.advance(100);
  await ui.pointer(link, "pointerout");
  await ui.advance(500);
  assert.deepEqual(ui.intents, [], "passagem de 100 ms baixou a secao");
  await ui.pointer(link, "pointerover");
  await ui.advance(139);
  assert.deepEqual(ui.intents, [], "antes de 140 ms nada sai");
  await ui.advance(1);
  assert.deepEqual(ui.intents, ["overview"]);
});

test("a busca que nao carrega diz isso em alerta e oferece tentar de novo", async (t) => {
  const ui = await shell(t, { palette: "broken" });
  await click(ui.q('[data-command-palette="trigger"]'));
  await ui.advance(0);
  const notice = ui.q(".ros-command-palette-notice");
  assert.ok(notice, "a falha ficou muda");
  assert.equal(notice.getAttribute("role"), "alert");
  assert.match(notice.textContent, /Não foi possível carregar a busca/);
  assert.ok(
    [...notice.querySelectorAll("button")].some(
      (button) => button.textContent === "Tentar novamente",
    ),
  );
});

test("o que a pessoa digita enquanto a busca carrega vira o termo inicial da paleta", async (t) => {
  const ui = await shell(t);
  await click(ui.q('[data-command-palette="trigger"]'));
  const notice = ui.q(".ros-command-palette-notice");
  assert.ok(notice, "enquanto carrega, a busca diz que esta abrindo");
  assert.equal(notice.getAttribute("role"), "status");
  // As teclas caem fora do campo (o foco ainda no botao, no corpo...).
  ui.env.document.body.focus();
  for (const key of ["m", "e", "s", "a"]) {
    await act(async () => {
      ui.env.document.body.dispatchEvent(
        new ui.env.KeyboardEvent("keydown", {
          key,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
  }
  assert.equal(
    ui.q(".ros-command-palette-buffer").value,
    "mesa",
    "as teclas se perderam",
  );
  await ui.deliverPalette();
  await ui.advance(0);
  assert.deepEqual(
    ui.opened.at(-1),
    "mesa",
    "a paleta abriu sem o que foi digitado",
  );
  assert.ok(ui.q('[role="dialog"][data-palette="mesa"]'));
});
