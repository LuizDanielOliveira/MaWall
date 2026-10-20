import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  React,
  act,
  click,
  deferred,
  loadComponent,
  mount,
} from "../../web/src/lib/test-support/component-harness.mjs";

const reportedSurfaces: string[] = [];
const { LazyScreenBoundary } = loadComponent(
  fileURLToPath(
    new URL("./components/LazyScreenBoundary.tsx", import.meta.url),
  ),
  {
    "../client-error-telemetry": {
      reportClientError: (_error: unknown, surface: string) => {
        reportedSurfaces.push(surface);
        return {
          surface,
          releaseSha: "local",
          fingerprint: "boundary-fixture",
        };
      },
    },
  },
);

test("lazy screen shows the existing accessible skeleton until the screen resolves", async () => {
  const loaded = deferred();
  const LazyScreen = React.lazy(() => loaded.promise);
  const screen = await mount(LazyScreenBoundary, {
    surface: "public-orders",
    resetKey: "orders:shop",
    contactPhone: null,
    children: React.createElement(LazyScreen),
  });
  try {
    const skeleton = screen.element.querySelector(
      "#conteudo-principal.shop-skel-form",
    );
    assert.equal(skeleton?.getAttribute("aria-busy"), "true");
    assert.ok(skeleton?.querySelector('.shop-sr[role="status"]')?.textContent);
    assert.equal(skeleton?.querySelectorAll(".shop-skel-block").length, 2);
    assert.equal(skeleton?.querySelectorAll(".shop-skeleton--field").length, 3);
    assert.ok(skeleton?.querySelector(".shop-skeleton--cta"));
    await act(async () => {
      loaded.resolve({
        default: () =>
          React.createElement("main", { id: "loaded-screen" }, "Pedidos"),
      });
      await loaded.promise;
    });
    assert.equal(
      screen.element.querySelector("#loaded-screen")?.textContent,
      "Pedidos",
    );
    assert.equal(screen.element.querySelector('[aria-busy="true"]'), null);
  } finally {
    await screen.unmount();
  }
});

test("rerendering the stable boundary preserves child state and does not remount it", async () => {
  let mounts = 0;
  function StatefulScreen() {
    const [quantity, setQuantity] = React.useState(1);
    React.useEffect(() => {
      mounts += 1;
    }, []);
    return React.createElement(
      "button",
      { onClick: () => setQuantity((value: number) => value + 1) },
      quantity,
    );
  }
  const props = () => ({
    surface: "public-cart",
    resetKey: "cart:shop",
    contactPhone: null,
    children: React.createElement(StatefulScreen),
  });
  const screen = await mount(LazyScreenBoundary, props());
  try {
    await click(screen.element.querySelector("button"));
    await screen.render(props());
    assert.equal(screen.element.querySelector("button")?.textContent, "2");
    assert.equal(mounts, 1);
  } finally {
    await screen.unmount();
  }
});

test("render errors retain surface/contact, wait for resetKey or retry, and recover", async (context) => {
  context.mock.method(console, "error", () => {});
  reportedSurfaces.length = 0;
  let fails = true;
  function Screen() {
    if (fails) throw new Error("private test details");
    return React.createElement(
      "main",
      { id: "recovered-screen" },
      "Escolhas preservadas",
    );
  }
  const props = (resetKey: string) => ({
    surface: "public-checkout",
    resetKey,
    contactPhone: "+55 11 98765-4321",
    children: React.createElement(Screen),
  });
  const screen = await mount(LazyScreenBoundary, props("checkout:first"));
  try {
    assert.match(
      screen.element.textContent ?? "",
      /Esta tela encontrou uma falha/,
    );
    assert.doesNotMatch(
      screen.element.textContent ?? "",
      /private test details/,
    );
    assert.equal(
      screen.element.querySelector('a[href^="tel:"]')?.getAttribute("href"),
      "tel:+5511987654321",
    );
    assert.deepEqual(reportedSurfaces, ["public-checkout"]);
    fails = false;
    await screen.render(props("checkout:first"));
    assert.equal(
      screen.element.querySelector("#recovered-screen"),
      null,
      "same key preserves the error state",
    );
    await screen.render(props("checkout:second"));
    assert.ok(
      screen.element.querySelector("#recovered-screen"),
      "new key clears the error state",
    );
    fails = true;
    await screen.render(props("checkout:second"));
    assert.match(
      screen.element.textContent ?? "",
      /Esta tela encontrou uma falha/,
    );
    fails = false;
    const retry = [...screen.element.querySelectorAll("button")].find(
      (button) => button.textContent === "Tentar novamente",
    );
    await click(retry);
    assert.equal(
      screen.element.querySelector("#recovered-screen")?.textContent,
      "Escolhas preservadas",
    );
    assert.deepEqual(reportedSurfaces, ["public-checkout", "public-checkout"]);
  } finally {
    await screen.unmount();
  }
});
