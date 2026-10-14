import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { loadCompiledFixture } from "./testing/compiled-fixture.mjs";
import {
  React,
  act,
  loadComponent,
  mount,
} from "./test-support/component-harness.mjs";

/*
 * O TEMA CHEGA ANTES DO PRIMEIRO RENDER E ALCANCA OS PORTAIS — montado
 * (auditoria de testes, item 12, fase 2, continuacao).
 *
 * `theme-contract.test.mjs` conferia `initTheme();` no texto do `main.tsx` e
 * `data-ui-version="2"` / `data-ui-scope="portal"` no texto do `Toast` e do
 * `Modal`. Aqui o `main.tsx` real roda o boot (com o `theme.ts` real) e o
 * tema salvo ja esta na raiz quando o primeiro render acontece; o `Toast` e o
 * `Modal` reais abrem fora da arvore do app e o portador do portal e um escopo
 * V2 marcado como portal (os tokens resolvem nele, e a pintura/altura de raiz,
 * que a folha exclui de `[data-ui-scope="portal"]`, nao). As folhas seguem no
 * contrato reduzido.
 */
const h = React.createElement;

test("o boot estampa o tema salvo na raiz antes do primeiro render", async (t) => {
  const root = document.documentElement;
  const before = { theme: root.dataset.theme, scheme: root.style.colorScheme };
  delete root.dataset.theme;
  root.style.colorScheme = "";
  window.localStorage.setItem("ros-theme", "dark");
  const host = document.createElement("div");
  host.id = "root";
  document.body.append(host);
  t.after(() => {
    window.localStorage.removeItem("ros-theme");
    host.remove();
    if (before.theme) root.dataset.theme = before.theme;
    else delete root.dataset.theme;
    root.style.colorScheme = before.scheme;
  });
  const seen = [];
  let rendered;
  const firstRender = new Promise((resolve) => {
    rendered = resolve;
  });
  const stub = (name) => ({ [name]: () => null });
  const mainUrl = new URL("../main.tsx", import.meta.url);
  const publicEnv = { VITE_RUM_SAMPLE_RATE: "0", MODE: "test", DEV: true };
  let rumPreparations = 0;
  // Model Vite's explicit build environment without rewriting main's control
  // flow. Theme initialization remains real; optional metrics are a boundary.
  const source = readFileSync(mainUrl, "utf8").replaceAll(
    "import.meta.env", "(" + JSON.stringify(publicEnv) + ")",
  );
  await loadCompiledFixture(mainUrl, {
    source,
    overrides: {
      "react-dom/client": {
        createRoot: (element) => {
          seen.push(["createRoot", element.id, root.dataset.theme]);
          return {
            render() {
              seen.push(["render", root.dataset.theme, root.style.colorScheme]);
              rendered();
            },
          };
        },
      },
      "@fontsource-variable/space-grotesk": {},
      "@fontsource-variable/hanken-grotesk": {},
      "@fontsource-variable/jetbrains-mono": {},
      "./i18n": { initI18n: async () => undefined },
      "./app/providers": stub("Providers"),
      "./components/errors/SafeErrorBoundary": {
        ...stub("SafeErrorBoundary"),
        ...stub("BootstrapFailure"),
      },
      "./lib/config": { config: { apiUrl: "http://fixture.invalid" } },
      "./lib/rum-bootstrap": {
        prepareRum(_send, env) {
          assert.deepEqual(env, publicEnv);
          rumPreparations += 1;
          return Promise.resolve();
        },
      },
      "./lib/stale-bundle-recovery": {
        installStaleBundleRecovery: () => undefined,
      },
      "./design-system/v2": {},
    },
  });
  await firstRender;
  assert.equal(rumPreparations, 1, "main prepares optional metrics once");
  assert.deepEqual(seen, [
    ["createRoot", "root", "dark"],
    ["render", "dark", "dark"],
  ]);
});

test("o toast abre fora da arvore do app num portador V2 marcado como portal", async () => {
  const context = React.createContext(null);
  const { ToastProvider } = loadComponent("ui/components/Toast.tsx", {
    "./toast-context": { ToastContext: context },
    "react-i18next": { useTranslation: () => ({ t: (key) => key }) },
  });
  let api;
  function Probe() {
    api = React.useContext(context);
    return h("main", { id: "app-tree" });
  }
  const oldMatch = window.matchMedia;
  window.matchMedia = () => ({
    matches: true,
    addEventListener() {},
    removeEventListener() {},
  });
  const view = await mount(() => h(ToastProvider, null, h(Probe)), {});
  try {
    await act(async () => {
      api.show("salvo", "success", { duration: 1000 });
    });
    const toast = document.querySelector(".ros-toast");
    assert.ok(toast, "o toast abriu");
    assert.equal(
      view.element.contains(toast),
      false,
      "o toast nao mora na arvore do app",
    );
    const carrier = toast.closest('[data-ui-version="2"]');
    assert.ok(carrier, "os tokens V2 resolvem no toast");
    assert.equal(carrier.getAttribute("data-ui-scope"), "portal");
    assert.equal(view.element.contains(carrier), false);
  } finally {
    await view.unmount();
    if (oldMatch) window.matchMedia = oldMatch;
    else delete window.matchMedia;
  }
});

test("o modal abre fora da arvore do app num portador V2 marcado como portal", async () => {
  const lifecycle = loadComponent("ui/dialog-lifecycle.ts");
  const { Modal } = loadComponent("ui/components/Modal.tsx", {
    "../../lib/section-portals": {
      useSectionPortalTarget: () => document.body,
    },
    "../dialog-lifecycle": lifecycle,
    "../press-origin": { applyPressOrigin: () => undefined },
  });
  const previousStyle = Object.getOwnPropertyDescriptor(
    globalThis,
    "getComputedStyle",
  );
  Object.defineProperty(globalThis, "getComputedStyle", {
    configurable: true,
    value: window.getComputedStyle.bind(window),
  });
  const view = await mount(
    () =>
      h(
        "main",
        null,
        h(
          Modal,
          { title: "Fechar caixa", onClose() {} },
          h("p", null, "corpo"),
        ),
      ),
    {},
  );
  try {
    const dialog = document.querySelector('[role="dialog"]');
    assert.ok(dialog, "o modal abriu");
    assert.equal(
      view.element.contains(dialog),
      false,
      "o modal nao mora na arvore do app",
    );
    const carrier = dialog.closest('[data-ui-version="2"]');
    assert.ok(carrier, "os tokens V2 resolvem no modal");
    assert.equal(carrier.getAttribute("data-ui-scope"), "portal");
    assert.ok(carrier.parentElement === document.body);
  } finally {
    await view.unmount();
    if (previousStyle)
      Object.defineProperty(globalThis, "getComputedStyle", previousStyle);
    else delete globalThis.getComputedStyle;
  }
});
