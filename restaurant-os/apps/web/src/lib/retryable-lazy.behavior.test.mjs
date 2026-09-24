import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

registerTsxHooks();
const React = await import("react");
const { SafeErrorBoundary } = await import("../components/errors/SafeErrorBoundary.tsx");
const { FloorStudioBoundary } = await import("../features/floor/FloorStudioBoundary.tsx");
const {
  createRetryableLazySource,
  retryRejectedLazy,
  retryableLazyComponent,
} = await import("./retryable-lazy.ts");
const { default: i18next } = await import("i18next");
const { initReactI18next } = await import("react-i18next");
await i18next.use(initReactI18next).init({
  lng: "en-US", fallbackLng: "en-US", resources: {},
});
const h = React.createElement;

function controlledLoader() {
  const attempts = [];
  return {
    attempts,
    load: () => new Promise((resolve, reject) => attempts.push({ resolve, reject })),
  };
}

async function mount(t) {
  const dom = new JSDOM('<div id="root"></div>', {
    url: "https://mawall.test/app/integrations", pretendToBeVisual: true,
  });
  const globals = {
    window: dom.window, document: dom.window.document, navigator: dom.window.navigator,
    HTMLElement: dom.window.HTMLElement, Node: dom.window.Node,
    CustomEvent: dom.window.CustomEvent, IS_REACT_ACT_ENVIRONMENT: true,
  };
  const previous = new Map(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }
  const diagnostics = [];
  dom.window.addEventListener("restaurant-os:client-error", event => diagnostics.push(event.detail));
  t.mock.method(console, "error", () => {});
  const { createRoot } = await import("react-dom/client");
  const container = dom.window.document.getElementById("root");
  const root = createRoot(container);
  t.after(async () => {
    await React.act(async () => root.unmount());
    dom.window.close();
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  return {
    container, diagnostics, dom,
    render: async tree => React.act(async () => root.render(tree)),
    clickRetry: async (scope = container) => {
      const button = scope.querySelector('[role="alert"] button');
      assert.ok(button, "a falha oferece tentativa explicita");
      await React.act(async () => button.click());
    },
  };
}

function screenTree(Screen, props = {}, boundaryProps = {}) {
  return h(SafeErrorBoundary, { surface: "lazy-test", ...boundaryProps },
    h(React.Suspense, { fallback: h("p", { "data-loading": true }, "LOADING") }, h(Screen, props)),
  );
}
const Ready = () => h("p", { "data-ready": true }, "READY");

// A manually rejected promise makes this fail deterministically on the old
// implementation: acquire starts load #2 and leaves Suspense in LOADING.
// No sleeps, internal React _payload access or simulated boundary lifecycle.
test("mounted rejected lazy exits Suspense and stays in the real error boundary", async t => {
  const app = await mount(t);
  const loader = controlledLoader();
  const Screen = retryableLazyComponent(loader.load);
  await app.render(h(React.StrictMode, null, screenTree(Screen)));
  assert.equal(loader.attempts.length, 1);
  assert.ok(app.container.querySelector("[data-loading]"));
  await React.act(async () => loader.attempts[0].reject(new Error("transient-private-detail")));
  assert.ok(app.container.querySelector('[role="alert"]'),
    `rejection must reach the real React boundary; loads=${loader.attempts.length}, loading=${Boolean(app.container.querySelector("[data-loading]"))}`);
  assert.equal(app.container.querySelector("[data-loading]"), null);
  assert.equal(loader.attempts.length, 1, "React render/StrictMode must not retry a rejected loader");
  assert.equal(app.diagnostics.length, 1);
  assert.doesNotMatch(app.container.textContent, /transient-private-detail/);
  assert.doesNotMatch(JSON.stringify(app.diagnostics), /transient-private-detail/);
  await app.render(h(React.StrictMode, null, screenTree(Screen)));
  assert.equal(loader.attempts.length, 1);
});

test("explicit retry of a nested lazy recovers with exactly one new load", async t => {
  const app = await mount(t);
  const loader = controlledLoader();
  const Screen = retryableLazyComponent(loader.load);
  await app.render(screenTree(Screen));
  await React.act(async () => loader.attempts[0].reject(new Error("temporary")));
  await app.clickRetry();
  assert.equal(loader.attempts.length, 2);
  await React.act(async () => loader.attempts[1].resolve({ default: Ready }));
  assert.ok(app.container.querySelector("[data-ready]"));
  assert.equal(app.container.querySelector('[role="alert"]'), null);
  await app.render(null);
  await app.render(screenTree(Screen));
  assert.ok(app.container.querySelector("[data-ready]"));
  assert.equal(loader.attempts.length, 2, "successful modal/route remount reuses the resolved payload");
  assert.equal(app.dom.window.sessionStorage.length, 0, "normal retry does not trigger stale reload recovery");
});

// The 3D salon is not precached, so offline its lazy chunk rejects on an
// ordinary path. The salon boundary owns its Suspense: remounting it alone
// rethrows the rejected payload, and "Tentar novamente" would never refetch.
test("the 3D salon boundary retry fetches the rejected chunk again and renders the scene", async t => {
  const app = await mount(t);
  const loader = controlledLoader();
  const Scene = retryableLazyComponent(loader.load);
  let backs = 0;
  await app.render(h(FloorStudioBoundary, { onBack: () => backs++ }, h(Scene)));
  assert.ok(app.container.querySelector('[role="status"]'), "the salon shows its loading state");
  await React.act(async () => loader.attempts[0].reject(new TypeError("Failed to fetch")));
  const alert = app.container.querySelector('[role="alert"]');
  assert.ok(alert, "the failed import reaches the salon boundary");
  const retry = [...alert.querySelectorAll("button")].find(button => button.textContent === "floor.studio.retry");
  assert.ok(retry, "the failure offers an explicit retry");
  await React.act(async () => retry.click());
  assert.equal(loader.attempts.length, 2, "retry imports the chunk again instead of rethrowing the old rejection");
  await React.act(async () => loader.attempts[1].resolve({ default: Ready }));
  assert.ok(app.container.querySelector("[data-ready]"), "the second import renders the scene");
  assert.equal(app.container.querySelector('[role="alert"]'), null);
  assert.equal(backs, 0);
});

test("repeated failure after manual retry returns to a stable error screen", async t => {
  const app = await mount(t);
  const loader = controlledLoader();
  const Screen = retryableLazyComponent(loader.load);
  await app.render(screenTree(Screen));
  await React.act(async () => loader.attempts[0].reject(new Error("temporary")));
  await app.clickRetry();
  await React.act(async () => loader.attempts[1].reject(new Error("still unavailable")));
  assert.ok(app.container.querySelector('[role="alert"]'));
  assert.equal(app.container.querySelector("[data-loading]"), null);
  assert.equal(loader.attempts.length, 2);
});

test("resetKey navigation explicitly retries a rejected nested source", async t => {
  const app = await mount(t);
  const loader = controlledLoader();
  const Screen = retryableLazyComponent(loader.load);
  await app.render(screenTree(Screen, {}, { resetKey: "/app/integrations" }));
  await React.act(async () => loader.attempts[0].reject(new Error("temporary")));
  await app.render(screenTree(Screen, {}, { resetKey: "/app/help" }));
  assert.equal(loader.attempts.length, 2);
  await React.act(async () => loader.attempts[1].resolve({ default: Ready }));
  assert.ok(app.container.querySelector("[data-ready]"));
});

test("route-owned onRetry resets the nested source before changing generation", async t => {
  const app = await mount(t);
  const loader = controlledLoader();
  const Screen = retryableLazyComponent(loader.load);
  let delegated = 0;
  function Route() {
    const [generation, setGeneration] = React.useState(0);
    return screenTree(Screen, {}, {
      resetKey: `/app/integrations:${generation}`,
      onRetry: () => { delegated++; setGeneration(value => value + 1); },
    });
  }
  await app.render(h(Route));
  await React.act(async () => loader.attempts[0].reject(new Error("temporary")));
  await app.clickRetry();
  assert.equal(delegated, 1);
  assert.equal(loader.attempts.length, 2);
  await React.act(async () => loader.attempts[1].resolve({ default: Ready }));
  assert.ok(app.container.querySelector("[data-ready]"));
});

for (const reason of ["string rejection", null]) {
  test(`primitive rejection ${JSON.stringify(reason)} reaches the boundary and retries`, async t => {
    const app = await mount(t);
    const loader = controlledLoader();
    const Screen = retryableLazyComponent(loader.load);
    await app.render(screenTree(Screen));
    await React.act(async () => loader.attempts[0].reject(reason));
    assert.ok(app.container.querySelector('[role="alert"]'));
    assert.equal(loader.attempts.length, 1);
    await app.clickRetry();
    assert.equal(loader.attempts.length, 2);
    await React.act(async () => loader.attempts[1].resolve({ default: Ready }));
    assert.ok(app.container.querySelector("[data-ready]"));
  });
}

test("two sources rejecting the SAME Error retry independently", async t => {
  const app = await mount(t);
  const a = controlledLoader(), b = controlledLoader();
  const A = retryableLazyComponent(a.load), B = retryableLazyComponent(b.load);
  const shared = new TypeError("same error object");
  const tree = () => h("div", null,
    h("section", { id: "a" }, screenTree(A)),
    h("section", { id: "b" }, screenTree(B)),
  );
  await app.render(tree());
  await React.act(async () => { a.attempts[0].reject(shared); b.attempts[0].reject(shared); });
  assert.equal(app.container.querySelectorAll('[role="alert"]').length, 2);
  await app.clickRetry(app.container.querySelector("#a"));
  assert.equal(a.attempts.length, 2);
  assert.equal(b.attempts.length, 1);
  await React.act(async () => a.attempts[1].resolve({ default: Ready }));
  // A complete remount also demonstrates B's rejected payload was not reset.
  await app.render(null);
  await app.render(tree());
  assert.ok(app.container.querySelector("#a [data-ready]"));
  assert.ok(app.container.querySelector('#b [role="alert"]'));
  assert.equal(b.attempts.length, 1);
  await app.clickRetry(app.container.querySelector("#b"));
  assert.equal(b.attempts.length, 2);
  await React.act(async () => b.attempts[1].resolve({ default: Ready }));
  assert.equal(app.container.querySelectorAll("[data-ready]").length, 2);
  assert.ok(app.diagnostics.every(item => item.failureType === "TypeError"));
});

test("successful StrictMode renders and modal remounts never restart the loader", async t => {
  const app = await mount(t);
  const loader = controlledLoader();
  const Screen = retryableLazyComponent(loader.load);
  await app.render(h(React.StrictMode, null, screenTree(Screen)));
  await React.act(async () => loader.attempts[0].resolve({ default: Ready }));
  await app.render(null);
  await app.render(h(React.StrictMode, null, screenTree(Screen)));
  assert.ok(app.container.querySelector("[data-ready]"));
  assert.equal(loader.attempts.length, 1);
  assert.equal(app.diagnostics.length, 0);
  assert.equal(app.dom.window.sessionStorage.length, 0);
});

test("stale bundle rejection offers explicit online recovery without repeating the dead import", async t => {
  const app = await mount(t);
  const loader = controlledLoader();
  const Screen = retryableLazyComponent(loader.load);
  app.dom.window.sessionStorage.setItem("ros-stale-bundle-reload:lazy-test", "1");
  t.mock.method(globalThis, "fetch", async () => new Response("unavailable", { status: 503 }));
  await app.render(screenTree(Screen));
  await React.act(async () => loader.attempts[0].reject(
    new TypeError("Failed to fetch dynamically imported module: /assets/old.js"),
  ));
  assert.ok(app.container.querySelector('[role="alert"]'));
  await app.clickRetry();
  assert.match(app.container.textContent, /temporarily unavailable/);
  assert.equal(app.container.querySelector('button').disabled, false, "network failure remains retryable");
  assert.equal(loader.attempts.length, 1, "stale module recovery does not retry the cached failed URL");
});

test("synchronous loader throws are captured once and remain retryable", async t => {
  const app = await mount(t);
  let loads = 0;
  const Screen = retryableLazyComponent(() => {
    loads++;
    if (loads === 1) throw new Error("sync failure");
    return Promise.resolve({ default: Ready });
  });
  await app.render(screenTree(Screen));
  assert.ok(app.container.querySelector('[role="alert"]'));
  assert.equal(loads, 1);
  await app.clickRetry();
  assert.ok(app.container.querySelector("[data-ready]"));
  assert.equal(loads, 2);
});

test("a late retry for an old rejection cannot discard a newer successful payload", async () => {
  let loads = 0;
  const source = createRetryableLazySource(async () => {
    if (++loads === 1) throw new Error("old failure");
    return { default: Ready };
  });
  const old = source.acquire();
  let promise;
  try { old._init(old._payload); } catch (value) { promise = value; }
  let rejection;
  try { await promise; } catch (value) { rejection = value; }
  assert.ok(rejection instanceof Error);
  assert.equal(rejection.cause.message, "old failure");
  source.retry();
  const fresh = source.acquire();
  try { fresh._init(fresh._payload); } catch (value) { await value; }
  assert.equal(fresh._init(fresh._payload), Ready);
  retryRejectedLazy(rejection);
  assert.equal(source.acquire(), fresh, "old failure handle is generation guarded");
});
