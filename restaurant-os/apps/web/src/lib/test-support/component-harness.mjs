import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, isAbsolute, resolve } from "node:path";
import { performance as testPerformance } from "node:perf_hooks";
import { fileURLToPath, pathToFileURL } from "node:url";
import vm from "node:vm";

const require = createRequire(import.meta.url);
const srcRoot = fileURLToPath(new URL("../../", import.meta.url));
// A missing DOM is a setup failure, never a silently skipped regression test.
const { JSDOM } = require(process.env.TEST_DOM_PATH || "jsdom");
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "http://localhost/",
  pretendToBeVisual: true,
});
for (const key of [
  "window",
  "document",
  "navigator",
  "HTMLElement",
  "HTMLInputElement",
  "HTMLTextAreaElement",
  "HTMLSelectElement",
  "Event",
  "MouseEvent",
  "MutationObserver",
]) {
  Object.defineProperty(globalThis, key, {
    configurable: true,
    value: dom.window[key],
  });
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
globalThis.requestAnimationFrame = dom.window.requestAnimationFrame.bind(
  dom.window,
);
globalThis.cancelAnimationFrame = dom.window.cancelAnimationFrame.bind(
  dom.window,
);

export const React = require("react");
export const { act } = React;
const { createRoot } = require("react-dom/client");
const ts = require("typescript");

/** Execute the source component with real React; replace only explicit imports. */
/**
 * Um stub que devolve isto carrega o modulo de verdade (no mesmo grafo): um
 * getter que lanca enquanto "a rede esta fora" e depois devolve PASSTHROUGH
 * modela o pedaco preguicoso que falha e volta.
 */
export const PASSTHROUGH = Symbol("passthrough");

export function loadComponent(file, stubs = {}) {
  const entry = isAbsolute(file) ? file : resolve(srcRoot, file);
  const cache = new Map();
  function resolveLocalModule(filename, id) {
    const base = resolve(dirname(filename), id);
    return [
      base,
      `${base}.tsx`,
      `${base}.ts`,
      `${base}.js`,
      `${base}/index.tsx`,
      `${base}/index.ts`,
    ].find(
      (candidate) => existsSync(candidate) && /\.[cm]?[jt]sx?$/.test(candidate),
    );
  }
  // A boundary explicitly replaced at the entry remains the same boundary
  // when a nested module imports it through another relative path.
  const resolvedStubs = new Map();
  for (const id of Object.keys(stubs)) {
    if (!id.startsWith(".")) continue;
    const target = resolveLocalModule(entry, id);
    if (target) resolvedStubs.set(target, id);
  }
  const loadedStubs = new Map();
  function loadStub(id) {
    // Getters model lazy chunks: registration cannot evaluate them. Cache
    // only a successful load so aliases share identity and failed chunks can
    // be retried after the test restores their availability.
    if (!loadedStubs.has(id)) loadedStubs.set(id, stubs[id]);
    return loadedStubs.get(id);
  }
  function load(filename) {
    if (cache.has(filename)) return cache.get(filename).exports;
    const module = { exports: {} };
    cache.set(filename, module);
    try {
      const source = ts
        .transpileModule(readFileSync(filename, "utf8"), {
          compilerOptions: {
            module: ts.ModuleKind.CommonJS,
            jsx: ts.JsxEmit.ReactJSX,
            target: ts.ScriptTarget.ES2022,
            esModuleInterop: true,
          },
          fileName: filename,
        })
        // The CommonJS wrapper below cannot hold `import.meta`; the module's own
        // file URL is what it means (e.g. Vite's `new Worker(new URL(...,
        // import.meta.url))`, which only runs where a Worker exists).
        .outputText.replace(
          /\bimport\.meta\.url\b/g,
          JSON.stringify(pathToFileURL(filename).href),
        );
      function localRequire(id) {
        if (Object.hasOwn(stubs, id)) {
          const stub = loadStub(id);
          if (stub !== PASSTHROUGH) return stub;
          const real = resolveLocalModule(filename, id);
          if (!real) throw new Error(`Cannot resolve ${id} from ${filename}`);
          return load(real);
        }
        if (id.endsWith(".css")) return {};
        if (!id.startsWith(".")) return require(id);
        const base = resolve(dirname(filename), id);
        if (id.endsWith(".json")) return JSON.parse(readFileSync(base, "utf8"));
        const target = resolveLocalModule(filename, id);
        if (!target) throw new Error(`Cannot resolve ${id} from ${filename}`);
        if (resolvedStubs.has(target))
          return loadStub(resolvedStubs.get(target));
        return load(target);
      }
      const run = vm.runInThisContext(
        `(function(require,module,exports){\n${source}\n})`,
        { filename },
      );
      run(localRequire, module, module.exports);
      return module.exports;
    } catch (error) {
      // Match CommonJS: a failed module evaluation must not leave partially
      // initialized exports in the cache and make the next import look valid.
      cache.delete(filename);
      throw error;
    }
  }
  return load(entry);
}

export async function flush() {
  await act(async () => {
    await new Promise((done) => setTimeout(done, 0));
  });
}

export async function waitFor(
  check,
  message = "component state did not settle",
) {
  // Dialog exits use real time. A fixed number of zero-delay flushes can run
  // out before a valid animation finishes on a faster machine.
  const deadline = testPerformance.now() + 1_000;
  while (testPerformance.now() < deadline) {
    if (check()) return;
    await flush();
  }
  assert.ok(check(), message);
}

/** Wrapper receives a React element, e.g. child => <QueryClientProvider>{child}. */
export async function mount(
  Component,
  initialProps = {},
  wrap = (child) => child,
) {
  const element = document.createElement("div");
  document.body.append(element);
  const root = createRoot(element);
  async function render(props) {
    await act(async () => {
      root.render(wrap(React.createElement(Component, props)));
    });
    await flush();
  }
  await render(initialProps);
  return {
    element,
    render,
    async unmount() {
      await act(async () => {
        root.unmount();
      });
      element.remove();
    },
  };
}

export async function click(element) {
  assert.ok(element, "click target exists");
  await act(async () => {
    element.click();
  });
  await flush();
}

export async function input(element, value) {
  assert.ok(element, "input target exists");
  const prototype = Object.getPrototypeOf(element);
  const setter = Object.getOwnPropertyDescriptor(prototype, "value").set;
  await act(async () => {
    setter.call(element, value);
    element.dispatchEvent(
      new dom.window.Event(element.tagName === "SELECT" ? "change" : "input", {
        bubbles: true,
      }),
    );
  });
  await flush();
}

export function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
