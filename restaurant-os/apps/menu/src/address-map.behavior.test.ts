import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import {
  act,
  click,
  input,
  mount,
} from "../../web/src/lib/test-support/component-harness.mjs";
import { t } from "./strings.ts";

// The real screen runs in React/JSDOM. esbuild supplies only Vite's build-time
// public configuration; no provider request, real token or network is used.
const require = createRequire(import.meta.url);
const esbuild = createRequire(require.resolve("vite/package.json"))("esbuild");
function screen(token: string) {
  const result = esbuild.buildSync({
    stdin: {
      contents: 'export { AddressStep } from "./screens/AddressStep"; export { ShopError } from "./api";',
      resolveDir: fileURLToPath(new URL(".", import.meta.url)),
      sourcefile: "address-test-entry.ts",
    },
    bundle: true,
    write: false,
    platform: "node",
    format: "cjs",
    jsx: "automatic",
    // JSDOM exercises the real address screen; CSS is checked by the browser
    // and cascade gates, including sheets imported by its lazy siblings.
    loader: { ".css": "empty" },
    external: ["react", "react-dom", "react/*", "@restaurant-os/money-core"],
    define: { "import.meta.env": JSON.stringify({ VITE_MAPBOX_PUBLIC_TOKEN: token }) },
    logLevel: "silent",
  });
  const module = { exports: {} as Record<string, unknown> };
  vm.runInThisContext(`(function(require,module,exports){${result.outputFiles[0].text}\n})`)(
    require, module, module.exports,
  );
  return module.exports;
}
const { AddressStep, ShopError } = screen("map-token-fixture") as {
  AddressStep: unknown;
  ShopError: new (status: number, message: string, retry: null, kind: string, code: string) => Error;
};
const AddressStepWithoutToken = screen("").AddressStep;
const noop = () => {};
window.matchMedia = (query: string) => ({
  matches: false, media: query, onchange: null,
  addEventListener: noop, removeEventListener: noop,
  addListener: noop, removeListener: noop, dispatchEvent: () => true,
});

function required<T extends Element>(root: ParentNode, selector: string): T {
  const node = root.querySelector<T>(selector);
  assert.ok(node, `Expected ${selector}`);
  return node;
}
function button(root: ParentNode, label: string) {
  const found = [...root.querySelectorAll<HTMLButtonElement>("button")]
    .find((candidate) => candidate.textContent === label);
  assert.ok(found, `Expected button: ${label}`);
  return found;
}
async function imageEvent(node: HTMLImageElement, type: "load" | "error") {
  await act(async () => node.dispatchEvent(new window.Event(type)));
}
async function settleQuote() {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 460)); });
}

test("a failed location lookup can be retried explicitly with the same address, without a false range verdict", async () => {
  let calls = 0;
  const requests: unknown[] = [];
  let resolveRetry: ((value: ReturnType<typeof quote>) => void) | undefined;
  const app = await mount(AddressStep, {
    slug: "test", currency: "BRL", locale: "pt-BR", allowMap: true,
    initial: { postalCode: "18070-230", number: "111", withoutNumber: false, complement: "", reference: "", pin: null, gps: null },
    memory: { quote: async (_call: unknown, ask: unknown) => {
      calls += 1;
      requests.push(ask);
      if (calls === 1) throw new ShopError(503, "Lookup unavailable", null, "unavailable", "DELIVERY_LOCATION_UNAVAILABLE");
      return new Promise((resolve) => { resolveRetry = resolve; });
    } },
    onConfirm: noop, onPickup: noop, onBack: noop,
  });
  try {
    await settleQuote();
    assert.equal(calls, 1);
    assert.match(app.element.textContent ?? "", /Não conseguimos localizar esse endereço agora/);
    assert.ok(!app.element.textContent?.includes(t.address.outOfRange));
    assert.equal(required<HTMLInputElement>(app.element, 'input[autocomplete="postal-code"]').value, "18070-230");
    await settleQuote();
    assert.equal(calls, 1, "no automatic loop spends the delivery quota");
    await click(button(app.element, t.address.quoteRetry));
    assert.equal(calls, 2);
    assert.deepEqual(requests[1], requests[0]);
    assert.ok([...app.element.querySelectorAll<HTMLButtonElement>("button")]
      .filter(candidate => candidate.textContent?.includes(t.address.confirming)).every(candidate => candidate.disabled));
    await act(async () => { resolveRetry?.(quote({ latitude: -23.5, longitude: -47.4 })); });
    assert.ok(!app.element.textContent?.includes(t.address.locationUnavailable));
    assert.match(app.element.textContent ?? "", /5,00/);
    assert.ok(required<HTMLButtonElement>(app.element, 'button[type="submit"]').disabled === false);
  } finally { await app.unmount(); }
});

test("postal code alone does not ask for an incomplete quote, and completing the number quotes on blur", async () => {
  const requests: unknown[] = [];
  const app = await mount(AddressStep, {
    slug: "test", currency: "BRL", locale: "pt-BR", allowMap: true,
    initial: { postalCode: "18070230", number: "", withoutNumber: false, complement: "", reference: "", pin: null, gps: null },
    memory: { quote: async (_call: unknown, ask: unknown) => { requests.push(ask); return quote(null); } },
    onConfirm: noop, onPickup: noop, onBack: noop,
  });
  try {
    await settleQuote();
    assert.equal(requests.length, 0);
    const number = required<HTMLInputElement>(app.element, `input[placeholder="${t.address.numberPlaceholder}"]`);
    await input(number, "111");
    await settleQuote();
    assert.equal(requests.length, 0, "typing a number does not spend one lookup per pause");
    await act(async () => number.dispatchEvent(new window.FocusEvent("focusout", { bubbles: true })));
    assert.equal(requests.length, 1);
    assert.match(app.element.textContent ?? "", /5,00/);
  } finally { await app.unmount(); }
});

test("clearing a number before debounce prevents lookup and an old response cannot reject the edited address", async () => {
  const requests: Array<{ number?: string }> = [];
  let resolveOld: ((value: ReturnType<typeof quote>) => void) | undefined;
  const app = await mount(AddressStep, {
    slug: "test", currency: "BRL", locale: "pt-BR", allowMap: true,
    initial: { postalCode: "18070230", number: "111", withoutNumber: false, complement: "", reference: "", pin: null, gps: null },
    memory: { quote: async (_call: unknown, ask: { number?: string }) => {
      requests.push(ask);
      if (requests.length === 1) return new Promise(resolve => { resolveOld = resolve; });
      return quote({ latitude: -23.5, longitude: -47.4 });
    } },
    onConfirm: noop, onPickup: noop, onBack: noop,
  });
  try {
    const number = required<HTMLInputElement>(app.element, `input[placeholder="${t.address.numberPlaceholder}"]`);
    await input(number, "");
    await settleQuote();
    assert.equal(requests.length, 0, "the pending debounce must recheck completeness");
    await input(number, "111");
    await act(async () => number.dispatchEvent(new window.FocusEvent("focusout", { bubbles: true })));
    assert.equal(requests.length, 1);
    await input(number, "222");
    await act(async () => {
      resolveOld?.({ ...quote(null), delivery: { withinRange: false, feeCents: 500, distanceMeters: 25000, etaMinutes: 30 } });
    });
    assert.ok(!app.element.textContent?.includes(t.address.outOfRange), "the old destination must not reject the edited one");
    assert.ok(!app.element.querySelector(".shop-resolved"), "old resolved street must not label the new draft");
    await act(async () => number.dispatchEvent(new window.FocusEvent("focusout", { bubbles: true })));
    assert.equal(requests.length, 2);
    assert.equal(requests[1].number, "222");
    assert.match(app.element.textContent ?? "", /5,00/);
  } finally { await app.unmount(); }
});

test("a number blur before the initial debounce makes only one lookup", async () => {
  let calls = 0;
  const app = await mount(AddressStep, {
    slug: "test", currency: "BRL", locale: "pt-BR", allowMap: true,
    initial: { postalCode: "18070230", number: "111", withoutNumber: false, complement: "", reference: "", pin: null, gps: null },
    memory: { quote: async () => { calls += 1; return quote(null); } },
    onConfirm: noop, onPickup: noop, onBack: noop,
  });
  try {
    const number = required<HTMLInputElement>(app.element, `input[placeholder="${t.address.numberPlaceholder}"]`);
    await act(async () => number.dispatchEvent(new window.FocusEvent("focusout", { bubbles: true })));
    await settleQuote();
    assert.equal(calls, 1);
  } finally { await app.unmount(); }
});
function quote(coordinate: { latitude: number; longitude: number } | null) {
  return {
    address: { street: "Rua Teste", district: "Centro", city: "Sorocaba", state: "SP", postalCode: "18070230" },
    coordinate,
    precision: { source: "GEOCODE", meters: 10, preciseEnough: true },
    delivery: { withinRange: true, feeCents: 500, distanceMeters: 1000, etaMinutes: 30 },
    quoteToken: "synthetic-quote",
  };
}
async function address(options: { token?: boolean; allowMap?: boolean; coordinate?: null } = {}) {
  let currentQuote = quote(options.coordinate === null ? null : { latitude: -23.5, longitude: -47.4 });
  let quoteCalls = 0;
  let confirms = 0;
  const quoteRequests: Array<{ pin?: { latitude: number; longitude: number } }> = [];
  const props = {
    slug: "test", currency: "BRL", locale: "pt-BR",
    initial: { postalCode: "18070230", number: "111", withoutNumber: false, complement: "", reference: "", pin: null, gps: null },
    allowMap: options.allowMap ?? true,
    memory: { quote: async (_call: unknown, ask: { pin?: { latitude: number; longitude: number } }) => {
      quoteCalls += 1;
      quoteRequests.push(ask);
      return currentQuote;
    } },
    onConfirm: () => { confirms += 1; }, onPickup: noop, onBack: noop,
  };
  const app = await mount(options.token === false ? AddressStepWithoutToken : AddressStep, props);
  await settleQuote();
  return {
    ...app, props,
    quoteCalls: () => quoteCalls,
    quoteRequests: () => quoteRequests,
    confirms: () => confirms,
    async recenter(latitude = -23.51, longitude = -47.41) {
      currentQuote = quote({ latitude, longitude });
      const number = required<HTMLInputElement>(app.element, `input[placeholder="${t.address.numberPlaceholder}"]`);
      await input(number, number.value === "222" ? "333" : "222");
      await act(async () => number.dispatchEvent(new window.FocusEvent("focusout", { bubbles: true })));
    },
  };
}

test("the real address image sends only its origin and exposes no pin or adjustment until loaded", async () => {
  const app = await address();
  try {
    const image = required<HTMLImageElement>(app.element, ".shop-map__img");
    assert.equal(image.getAttribute("referrerpolicy"), "strict-origin");
    const url = new URL(image.src);
    assert.equal(url.origin, "https://api.mapbox.com");
    assert.match(url.pathname, /\/streets-v12\/static\/-47\.400000,-23\.500000,17,0\/640x360@2x$/);
    assert.equal(app.element.querySelector(".shop-map__pin, .shop-map__grab"), null);
    assert.ok(!app.element.textContent?.includes(t.address.pinAdjust));
    assert.match(app.element.textContent ?? "", /Carregando o mapa/);
    await imageEvent(image, "load");
    assert.ok(app.element.querySelector(".shop-map__pin"));
    assert.ok(button(app.element, t.address.pinAdjust));
    assert.ok(app.element.textContent?.includes(t.address.pinCredit));
  } finally { await app.unmount(); }
});

// Independent geographic reference: at zoom 17, a 640px-wide Static Image
// spans 0.0034332275390625 degrees of longitude (Mapbox's 512px tile grid).
// The expected coordinates below are fixed goldens for moving 32 SCREEN px
// eastward, making the selected point move west. 435.5px includes the CSS
// enlargement (335px * 1.3). @2x changes density, not geographic bounds.
// https://github.com/mapbox/geo-viewport#tile-sizes
for (const { width, expectedLongitude } of [
  { width: 640, expectedLongitude: -47.40017166137695 },
  { width: 435.5, expectedLongitude: -47.40025226930252 },
]) {
  test(`a 32px keyboard pan at rendered width ${width} quotes the actual Static Image point`, async () => {
    const app = await address();
    try {
      const image = required<HTMLImageElement>(app.element, ".shop-map__img");
      await imageEvent(image, "load");
      await click(button(app.element, t.address.pinAdjust));
      image.getBoundingClientRect = () => ({ width, height: width * 360 / 640 }) as DOMRect;
      const grab = required<HTMLElement>(app.element, ".shop-map__grab");
      await act(async () => {
        for (let step = 0; step < 2; step += 1) {
          grab.dispatchEvent(new window.KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
        }
      });
      assert.equal(image.style.transform, "translate3d(32px, 0px, 0)");
      assert.equal(app.quoteCalls(), 1, "moving alone does not spend a quotation");
      await click(button(app.element, t.address.pinSave));
      await settleQuote();
      assert.equal(app.quoteCalls(), 2);
      const pin = app.quoteRequests().at(-1)?.pin;
      assert.ok(pin, "the confirmed point must reach the delivery quotation");
      assert.ok(Math.abs(pin.longitude - expectedLongitude) < 1e-10,
        `expected longitude ${expectedLongitude}, received ${pin.longitude}`);
      assert.ok(Math.abs(pin.latitude - (-23.5)) < 1e-10);
      assert.equal(app.confirms(), 0, "confirming the pin does not submit the address/order");
    } finally { await app.unmount(); }
  });
}

test("a failed image retries only on an explicit button without quoting or submitting, and restores usable focus", async () => {
  const app = await address();
  try {
    const failed = required<HTMLImageElement>(app.element, ".shop-map__img");
    await imageEvent(failed, "error");
    assert.equal(app.element.querySelector(".shop-map__img, .shop-map__pin, .shop-map__grab"), null);
    assert.ok(app.element.textContent?.includes(t.address.mapUnavailable));
    assert.ok(!app.element.textContent?.includes(t.address.pinCredit));
    await settleQuote();
    assert.equal(app.element.querySelector(".shop-map__img"), null, "no automatic retry loop");
    const retry = button(app.element, t.address.mapRetry);
    assert.equal(retry.type, "button");
    retry.focus();
    await click(retry);
    assert.equal(document.activeElement, app.element.querySelector(".shop-pin"));
    const retried = required<HTMLImageElement>(app.element, ".shop-map__img");
    assert.notEqual(retried, failed);
    assert.equal(retried.src, failed.src, "retry does not change coordinates or bypass the provider cache");
    assert.equal(app.quoteCalls(), 1);
    assert.equal(app.confirms(), 0);
    await imageEvent(failed, "load");
    assert.equal(app.element.querySelector(".shop-map__pin"), null, "stale attempt cannot mark the new image loaded");
    await imageEvent(retried, "load");
    assert.ok(app.element.querySelector(".shop-map__pin"));
    assert.ok(button(app.element, t.address.pinAdjust));
    await imageEvent(failed, "error");
    assert.equal(app.element.querySelector(".shop-map__img"), retried);
  } finally { await app.unmount(); }
});

test("a successful recotation replaces a failed image without requiring manual retry", async () => {
  const app = await address();
  try {
    const previous = required<HTMLImageElement>(app.element, ".shop-map__img");
    await imageEvent(previous, "error");
    await app.recenter();
    const next = required<HTMLImageElement>(app.element, ".shop-map__img");
    assert.notEqual(next, previous);
    assert.notEqual(next.src, previous.src);
    assert.equal(app.element.querySelector(".shop-map__pin"), null);
    assert.ok(!app.element.textContent?.includes(t.address.mapRetry));
    await imageEvent(previous, "load");
    assert.equal(app.element.querySelector(".shop-map__pin"), null);
    await imageEvent(next, "load");
    assert.ok(app.element.querySelector(".shop-map__pin"));
    assert.equal(app.quoteCalls(), 2);
  } finally { await app.unmount(); }
});

test("recentering a loaded map clears its marker, drag offset and keyboard adjustment until the new image loads", async () => {
  const app = await address();
  try {
    const previous = required<HTMLImageElement>(app.element, ".shop-map__img");
    await imageEvent(previous, "load");
    // JSDOM has no layout; provide the actual logical map dimensions so the
    // existing keyboard clamp and projection receive a nonzero viewport.
    previous.getBoundingClientRect = () => ({ width: 640, height: 360 }) as DOMRect;
    await click(button(app.element, t.address.pinAdjust));
    const grab = required<HTMLElement>(app.element, ".shop-map__grab");
    await act(async () => grab.dispatchEvent(new window.KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true })));
    assert.notEqual(previous.style.transform, "translate3d(0px, 0px, 0)");
    await app.recenter();
    const next = required<HTMLImageElement>(app.element, ".shop-map__img");
    assert.equal(app.element.querySelector(".shop-map__pin, .shop-map__grab"), null);
    assert.equal(next.style.transform, "translate3d(0px, 0px, 0)");
    await imageEvent(next, "load");
    await click(button(app.element, t.address.pinAdjust));
    assert.ok(app.element.querySelector(".shop-map__grab"));
    await click(button(app.element, t.address.pinReset));
    assert.equal(next.style.transform, "translate3d(0px, 0px, 0)");
  } finally { await app.unmount(); }
});

test("a repeated failure hides loaded pin controls and keeps manual recovery bounded", async () => {
  const app = await address();
  try {
    const image = required<HTMLImageElement>(app.element, ".shop-map__img");
    await imageEvent(image, "load");
    const adjust = button(app.element, t.address.pinAdjust);
    adjust.focus();
    await click(adjust);
    required<HTMLElement>(app.element, ".shop-map__grab").focus();
    await imageEvent(image, "error");
    assert.equal(document.activeElement, app.element.querySelector(".shop-pin"));
    assert.equal(app.element.querySelector(".shop-map__pin, .shop-map__grab"), null);
    await click(button(app.element, t.address.mapRetry));
    await imageEvent(required<HTMLImageElement>(app.element, ".shop-map__img"), "error");
    assert.equal(app.element.querySelector(".shop-map__img"), null);
    assert.ok(button(app.element, t.address.mapRetry));
    assert.equal(app.quoteCalls(), 1);
    assert.equal(app.confirms(), 0);
  } finally { await app.unmount(); }
});

test("no token, no coordinate and a disabled map capability never offer a useless map retry", async () => {
  for (const options of [{ token: false }, { coordinate: null }, { allowMap: false }] as const) {
    const app = await address(options);
    try {
      assert.equal(app.element.querySelector(".shop-map__img, .shop-map__pin, .shop-map__grab"), null);
      assert.ok(!app.element.textContent?.includes(t.address.mapRetry));
      assert.ok(!app.element.textContent?.includes(t.address.pinAdjust));
      assert.ok(app.element.textContent?.includes("R$"), "the address quotation remains available");
    } finally { await app.unmount(); }
  }
});

test("an approximate house requires explicit review and never claims a confirmed entrance", async () => {
  let confirms = 0;
  const app = await mount(AddressStep, {
    slug: "test", currency: "BRL", locale: "pt-BR", allowMap: true,
    initial: { postalCode: "18070230", number: "31B", withoutNumber: false, complement: "", reference: "", pin: null, gps: null },
    memory: { quote: async () => ({ ...quote({ latitude: -23.5, longitude: -47.4 }), precision: { source: "GEOCODE", meters: 200, preciseEnough: false } }) },
    onConfirm: () => { confirms += 1; }, onPickup: noop, onBack: noop,
  });
  try {
    await settleQuote();
    assert.match(required(app.element, ".shop-resolved").textContent ?? "", /Rua Teste,\s31B/);
    const review = [...app.element.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].find(node => node.parentElement?.textContent?.includes(t.address.approximateReview));
    assert.ok(review);
    review.parentElement!.parentElement!.scrollIntoView = noop;
    const submit = () => act(async () => required(app.element, "form").dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true })));
    await submit();
    assert.equal(confirms, 0);
    assert.equal(document.activeElement, review);
    await click(review);
    await submit();
    assert.equal(confirms, 1);
    assert.ok(app.element.textContent?.includes(t.address.approximateReviewHint), "acknowledgement never hides the provider uncertainty");
  } finally { await app.unmount(); }
});

test("editing a complement preserves the entrance, but another house invalidates the previous pin and GPS", async () => {
  const requests: Array<{ pin?: unknown; gps?: unknown; number?: string }> = [];
  const chosen = { latitude: -23.501, longitude: -47.401 };
  const app = await mount(AddressStep, {
    slug: "test", currency: "BRL", locale: "pt-BR", allowMap: true,
    initial: { postalCode: "18070230", number: "111", withoutNumber: false, complement: "", reference: "", pin: chosen, gps: { ...chosen, accuracyMeters: 20 } },
    memory: { quote: async (_call: unknown, request: { pin?: unknown; gps?: unknown; number?: string }) => { requests.push(request); return quote(chosen); } },
    onConfirm: noop, onPickup: noop, onBack: noop,
  });
  try {
    await settleQuote();
    await input(required(app.element, `input[placeholder="${t.address.complementPlaceholder}"]`), "Casa dos fundos");
    await act(async () => required(app.element, "form").dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true })));
    assert.deepEqual(requests.at(-1)?.pin, chosen);
    await input(required(app.element, `input[placeholder="${t.address.numberPlaceholder}"]`), "222");
    await act(async () => required(app.element, `input[placeholder="${t.address.numberPlaceholder}"]`).dispatchEvent(new window.FocusEvent("focusout", { bubbles: true })));
    assert.equal(requests.at(-1)?.number, "222");
    assert.equal(requests.at(-1)?.pin, undefined);
    assert.equal(requests.at(-1)?.gps, undefined);
  } finally { await app.unmount(); }
});

test("a location permission answered after changing the house cannot replace the new destination", async () => {
  let success: ((position: unknown) => void) | undefined;
  const previous = Object.getOwnPropertyDescriptor(navigator, "geolocation");
  Object.defineProperty(navigator, "geolocation", { configurable: true, value: { getCurrentPosition(callback: (position: unknown) => void) { success = callback; } } });
  const app = await address();
  try {
    // Endereco achado: o CEP e os atalhos voltam pelo "Trocar" (folha igual ao prototipo, 19/11/2026).
    await click(button(app.element, "Trocar"));
    await click(button(app.element, t.address.useLocation));
    await app.recenter();
    const count = app.quoteCalls();
    await act(async () => success?.({ coords: { latitude: 0, longitude: 0, accuracy: 10 } }));
    await settleQuote();
    assert.equal(app.quoteCalls(), count);
    assert.ok(!app.element.textContent?.includes(t.address.locationDone));
    assert.match(required<HTMLImageElement>(app.element, ".shop-map__img").src, /-47\.410000,-23\.510000/);
  } finally {
    await app.unmount();
    if (previous) Object.defineProperty(navigator, "geolocation", previous);
    else Reflect.deleteProperty(navigator, "geolocation");
  }
});

test("a reference edited while confirmation is in flight cannot submit the previous delivery instructions", async () => {
  let finish: ((result: ReturnType<typeof quote>) => void) | undefined;
  const requests: Array<{ reference?: string }> = [];
  const confirmed: Array<{ reference: string }> = [];
  const app = await mount(AddressStep, {
    slug: "test", currency: "BRL", locale: "pt-BR", allowMap: true,
    initial: { postalCode: "18070230", number: "111", withoutNumber: false, complement: "", reference: "Portão A", pin: null, gps: null },
    memory: { quote: async (_call: unknown, request: { reference?: string }) => {
      requests.push(request);
      return requests.length === 1 ? new Promise(resolve => { finish = resolve; }) : quote(null);
    } },
    onConfirm: (form: { reference: string }) => confirmed.push(form), onPickup: noop, onBack: noop,
  });
  try {
    const submit = () => act(async () => required(app.element, "form").dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true })));
    await submit();
    await input(required(app.element, `input[placeholder="${t.address.referencePlaceholder}"]`), "Portão B");
    await act(async () => finish?.(quote(null)));
    assert.equal(confirmed.length, 0);
    await submit();
    assert.equal(requests.at(-1)?.reference, "Portão B");
    assert.equal(confirmed[0]?.reference, "Portão B");
  } finally { await app.unmount(); }
});

test("an approximate point can zoom out over a kilometer without spending a delivery quotation per zoom", async () => {
  const requests: Array<{ pin?: { latitude: number; longitude: number } }> = [];
  const center = { latitude: -23.5, longitude: -47.4 };
  const app = await mount(AddressStep, {
    slug: "test", currency: "BRL", locale: "pt-BR", allowMap: true,
    initial: { postalCode: "18070230", number: "111", withoutNumber: false, complement: "", reference: "", pin: null, gps: null },
    memory: { quote: async (_call: unknown, request: { pin?: { latitude: number; longitude: number } }) => {
      requests.push(request);
      return { ...quote(request.pin ?? center), precision: { source: "GEOCODE", meters: 800, preciseEnough: false } };
    } },
    onConfirm: noop, onPickup: noop, onBack: noop,
  });
  try {
    await settleQuote();
    assert.match(required<HTMLImageElement>(app.element, ".shop-map__img").src, /,14,0\//);
    await click(button(app.element, t.address.mapZoomOut));
    await click(button(app.element, t.address.mapZoomOut));
    assert.equal(button(app.element, t.address.mapZoomOut).disabled, true);
    const image = required<HTMLImageElement>(app.element, ".shop-map__img");
    assert.match(image.src, /,12,0\//);
    image.getBoundingClientRect = () => ({ width: 640, height: 360 }) as DOMRect;
    await imageEvent(image, "load");
    await click(button(app.element, t.address.pinAdjust));
    for (let count = 0; count < 10; count += 1) {
      await act(async () => required<HTMLElement>(app.element, ".shop-map__grab").dispatchEvent(new window.KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true })));
    }
    assert.equal(requests.length, 1, "zooming and moving the draft do not request a road quote");
    await click(button(app.element, t.address.pinSave));
    await settleQuote();
    assert.equal(requests.length, 2);
    const pin = requests[1]?.pin;
    assert.ok(pin);
    assert.ok(Math.abs(pin.longitude - center.longitude) > 0.01, "coarse zoom can correct a centroid more than one kilometer away in one quotation");
    assert.ok(Math.abs(pin.latitude - center.latitude) < 1e-8);
  } finally { await app.unmount(); }
});


test('saved addresses arriving after mount show choices first, and New address explicitly reveals the form', async () => {
  const props = { slug: 'test', currency: 'BRL', locale: 'pt-BR', allowMap: false, initial: null, memory: { quote: async () => quote(null) }, onConfirm: noop, onPickup: noop, onBack: noop, onSelectAddress: noop, onNewAddress: noop, savedAddresses: [] };
  const app = await mount(AddressStep, props);
  try {
    assert.equal(required(app.element, '.shop-co__block').hidden, false);
    await app.render({ ...props, savedAddresses: [{ id: 'home', label: 'Casa', postalCode: '18070230', number: '111', street: 'Rua Local', district: 'Centro', city: 'Sorocaba', state: 'SP', complement: '', reference: '' }] });
    assert.equal(required(app.element, '.shop-co__block').hidden, true);
    assert.equal(required(app.element, '.shop-bar').hidden, true);
    await click([...app.element.querySelectorAll('button')].find(node => node.textContent?.includes('Novo endereço')));
    assert.equal(required(app.element, '.shop-co__block').hidden, false);
    assert.equal(required(app.element, '.shop-bar').hidden, false);
  } finally { await app.unmount(); }
});
