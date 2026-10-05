import assert from "node:assert/strict";
import test from "node:test";
import { POWER_ATTRIBUTE, readPowerPreference, setPowerPreference } from "./power-mode.js";
import { act, click, deferred, flush, loadComponent, mount } from "./test-support/component-harness.mjs";

const COPY = {
  "settings.powerMode.kicker": "Este aparelho",
  "settings.powerMode.title": "Modo leve",
  "settings.powerMode.subtitle": "Menos efeitos, mais fluidez. No automático, liga sozinho no Mac.",
  "settings.powerMode.auto": "Automático",
  "settings.powerMode.on": "Ligado",
  "settings.powerMode.off": "Desligado",
  "settings.powerMode.stateOn": "Agora ligado neste aparelho.",
  "settings.powerMode.stateOff": "Agora desligado neste aparelho.",
};
const isLowPowerMode = () => document.documentElement.getAttribute(POWER_ATTRIBUTE) === "lite";

function panel(power) {
  return loadComponent("components/settings/PowerModePanel.tsx", {
    "lucide-react": { Feather: () => null },
    "react-i18next": { useTranslation: () => ({ t: (key) => COPY[key] ?? key }) },
    "../../design-system/v2/theme": { isLowPowerMode },
    "../../lib/power-mode": power,
  }).PowerModePanel;
}

test("a legenda le a mudanca que aconteceu entre render e assinatura do observador", async () => {
  const root = document.documentElement;
  root.removeAttribute(POWER_ATTRIBUTE);
  const NativeObserver = globalThis.MutationObserver;
  const observerDescriptor = Object.getOwnPropertyDescriptor(globalThis, "MutationObserver");
  let changed = false;
  // A dica do boot chegou depois do snapshot inicial e antes do observe.
  // A checagem de assinatura de useSyncExternalStore deve recuperar o valor.
  Object.defineProperty(globalThis, "MutationObserver", { configurable: true, value: class extends NativeObserver {
    observe(...args) {
      if (!changed) {
        changed = true;
        root.setAttribute(POWER_ATTRIBUTE, "lite");
      }
      super.observe(...args);
    }
  } });
  let view;
  try {
    view = await mount(panel({ readPowerPreference: () => "auto", setPowerPreference: async () => "full" }));
    assert.equal(changed, true);
    assert.equal(view.element.querySelector('[role="status"]').textContent, COPY["settings.powerMode.stateOn"]);
    await act(async () => root.removeAttribute(POWER_ATTRIBUTE));
    await flush();
    assert.equal(view.element.querySelector('[role="status"]').textContent, COPY["settings.powerMode.stateOff"]);
  } finally {
    await view?.unmount();
    Object.defineProperty(globalThis, "MutationObserver", observerDescriptor);
    root.removeAttribute(POWER_ATTRIBUTE);
  }
});

test("promessas fora de ordem nao invertem a legenda nem a escolha mais nova", async () => {
  const root = document.documentElement;
  root.removeAttribute(POWER_ATTRIBUTE);
  const calls = [];
  const view = await mount(panel({
    readPowerPreference: () => "auto",
    setPowerPreference(preference) {
      const pending = deferred();
      calls.push(pending);
      if (preference === "lite") root.setAttribute(POWER_ATTRIBUTE, "lite");
      else root.removeAttribute(POWER_ATTRIBUTE);
      return pending.promise;
    },
  }));
  try {
    await click(view.element.querySelector('input[value="lite"]'));
    assert.equal(view.element.querySelector('[role="status"]').textContent, COPY["settings.powerMode.stateOn"]);
    await click(view.element.querySelector('input[value="full"]'));
    assert.equal(view.element.querySelector('[role="status"]').textContent, COPY["settings.powerMode.stateOff"]);
    await act(async () => calls[1].resolve("full"));
    await act(async () => calls[0].resolve("lite"));
    await flush();
    assert.equal(view.element.querySelector('input[value="full"]').checked, true);
    assert.equal(view.element.querySelector('[role="status"]').textContent, COPY["settings.powerMode.stateOff"]);
  } finally {
    await view.unmount();
    root.removeAttribute(POWER_ATTRIBUTE);
  }
});

test("escolha sobrevive ao remontar o painel nesta aba mesmo quando armazenamento e bloqueado", async () => {
  const root = document.documentElement;
  root.removeAttribute(POWER_ATTRIBUTE);
  const env = {
    navigator: { platform: "Win32" },
    document: { documentElement: root },
    localStorage: {
      getItem() { throw new Error("SecurityError"); },
      setItem() { throw new Error("SecurityError"); },
      removeItem() { throw new Error("SecurityError"); },
    },
  };
  const Panel = panel({
    readPowerPreference: () => readPowerPreference(env),
    setPowerPreference: (choice) => setPowerPreference(choice, env),
  });
  let view = await mount(Panel);
  try {
    await click(view.element.querySelector('input[value="lite"]'));
    assert.equal(readPowerPreference(env), "lite");
    await view.unmount();
    view = await mount(Panel);
    assert.equal(view.element.querySelector('input[value="lite"]').checked, true);
    assert.equal(view.element.querySelector('[role="status"]').textContent, COPY["settings.powerMode.stateOn"]);
    await click(view.element.querySelector('input[value="auto"]'));
    assert.equal(readPowerPreference(env), "auto");
    assert.equal(view.element.querySelector('[role="status"]').textContent, COPY["settings.powerMode.stateOff"]);
  } finally {
    await view.unmount();
    root.removeAttribute(POWER_ATTRIBUTE);
  }
});
