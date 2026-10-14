import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { setImmediate as nextTurn } from "node:timers/promises";
import test from "node:test";
import { prepareRum } from "./rum-bootstrap.ts";
import { loadCompiledFixture } from "./testing/compiled-fixture.mjs";

const enabled = { VITE_RUM_SAMPLE_RATE: "1", MODE: "production" };

test("disabled, invalid, development and test metrics never request the runtime", async () => {
  let loads = 0;
  for (const env of [
    {}, { VITE_RUM_SAMPLE_RATE: "0" }, { VITE_RUM_SAMPLE_RATE: "invalid" },
    { ...enabled, DEV: true }, { ...enabled, MODE: "test" },
  ]) {
    await prepareRum(() => {}, env, { load: async () => {
      loads += 1;
      throw new Error("disabled telemetry must never import");
    } });
  }
  assert.equal(loads, 0);
});

test("enabled observer setup completes before the bootstrap continuation", async () => {
  const events = [];
  const send = () => {};
  let completeImport;
  const ready = prepareRum(send, enabled, { load: () => {
    events.push("load");
    return new Promise((resolve) => { completeImport = resolve; });
  } });
  const render = ready.then(() => events.push("render"));
  await nextTurn();
  assert.deepEqual(events, ["load"]);
  completeImport({ armRum(actualSend, actualEnv) {
    assert.equal(actualSend, send);
    assert.equal(actualEnv, enabled);
    events.push("observers");
  } });
  await render;
  assert.deepEqual(events, ["load", "observers", "render"]);
});

test("import or setup rejection cannot fail the application bootstrap", async () => {
  for (const load of [
    () => { throw new Error("synchronous loader failure"); },
    async () => { throw new Error("offline runtime"); },
    async () => ({ armRum() { throw new Error("unsupported runtime"); } }),
  ]) {
    await assert.doesNotReject(prepareRum(() => {}, enabled, { load }));
  }
});

test("a stalled import releases boot and cannot arm late observers", async () => {
  let completeImport;
  let observations = 0;
  const ready = prepareRum(() => {}, enabled, {
    timeoutMs: 5,
    load: () => new Promise((resolve) => { completeImport = resolve; }),
  });
  await ready;
  assert.equal(typeof completeImport, "function");
  completeImport({ armRum() { observations += 1; } });
  await nextTurn();
  assert.equal(observations, 0);
});

test("main awaits optional RUM with locale and fonts before rendering", () => {
  const main = readFileSync(new URL("../main.tsx", import.meta.url), "utf8");
  assert.match(main, /import\s+type\s*\{\s*RumSample\s*\}\s*from\s*["']\.\/lib\/rum["']/);
  assert.doesNotMatch(main, /import\s*\{[^}]*armRum[^}]*\}\s*from/);
  assert.match(main, /Promise\.all\(\[initI18n\(\),\s*awaitBootFonts\(\),\s*rumReady\]\)\s*\.then\([\s\S]*?root\.render/);
});

async function withMainBootstrap(timeoutMs, exercise) {
  const descriptors = ["document", "navigator", "localStorage"].map((key) =>
    [key, Object.getOwnPropertyDescriptor(globalThis, key)]);
  const events = [];
  let rejectLocale;
  let completeImport;
  let rumReady;
  let renderedElement;
  let finishRender;
  const rendered = new Promise((resolve) => { finishRender = resolve; });
  const locale = new Promise((_, reject) => { rejectLocale = reject; });
  const mainUrl = new URL("../main.tsx", import.meta.url);
  const mainSource = readFileSync(mainUrl, "utf8");
  try {
    Object.defineProperties(globalThis, {
      document: { configurable: true, value: { getElementById: () => ({}) } },
      navigator: { configurable: true, value: { platform: "Linux" } },
      localStorage: { configurable: true, value: { getItem: () => null } },
    });
    // Vite replaces these build variables. Keep all real bootstrap control flow
    // and JSX intact while supplying the same explicit enabled public profile.
    await loadCompiledFixture(mainUrl, {
      source: mainSource.replaceAll("import.meta.env", `(${JSON.stringify(enabled)})`),
      overrides: {
        "react-dom/client": { createRoot: () => ({ render(element) {
          renderedElement = element;
          events.push(element.props.children.props.surface);
          finishRender();
        } }) },
        "@fontsource-variable/space-grotesk": {},
        "@fontsource-variable/hanken-grotesk": {},
        "@fontsource-variable/jetbrains-mono": {},
        "./i18n": { initI18n: () => locale },
        "./lib/boot-fonts": { awaitBootFonts: async () => {} },
        "./app/providers": { Providers: () => null },
        "./components/errors/SafeErrorBoundary": { SafeErrorBoundary: () => null, BootstrapFailure: () => null },
        "./lib/config": { config: { apiUrl: "https://api.example" } },
        "./lib/stale-bundle-recovery": { installStaleBundleRecovery() {} },
        "./design-system/v2": {},
        "./design-system/v2/theme": { initTheme() {} },
        "./lib/rum-bootstrap": { prepareRum(send, env) {
          rumReady = prepareRum(send, env, {
            timeoutMs,
            load: () => new Promise((resolve) => { completeImport = resolve; }),
          });
          return rumReady;
        } },
      },
    });
    await exercise({
      events, rendered, rumReady,
      failLocale(error) { rejectLocale(error); },
      finishImport() { completeImport({ armRum() { events.push("observers"); } }); },
      element: () => renderedElement,
    });
  } finally {
    if (rumReady) await rumReady;
    await nextTurn();
    for (const [key, descriptor] of descriptors) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  }
}

test("real main waits for observers before its locale-failure first render", async () => {
  await withMainBootstrap(1000, async (boot) => {
    const failure = new Error("locale unavailable");
    boot.failLocale(failure);
    await nextTurn();
    assert.deepEqual(boot.events, [], "failure rendering must also wait for bounded RUM setup");
    boot.finishImport();
    await boot.rendered;
    assert.deepEqual(boot.events, ["observers", "i18n-bootstrap"]);
    assert.equal(boot.element().props.children.props.children.props.error, failure);
  });
});

test("real main renders a locale failure after the deadline and never arms a late runtime", async () => {
  await withMainBootstrap(20, async (boot) => {
    boot.failLocale(new Error("locale unavailable"));
    await boot.rumReady;
    await boot.rendered;
    assert.deepEqual(boot.events, ["i18n-bootstrap"]);
    boot.finishImport();
    await nextTurn();
    assert.deepEqual(boot.events, ["i18n-bootstrap"]);
  });
});
