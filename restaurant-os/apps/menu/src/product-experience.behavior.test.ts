import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import test, { afterEach, beforeEach } from "node:test";
import {
  React,
  act,
  click,
  loadComponent,
  mount,
} from "../../web/src/lib/test-support/component-harness.mjs";

// Use the workspace's existing real React/JSDOM harness. Missing DOM support
// must fail setup rather than silently skip the customer interaction contract.
const component = (path: string) =>
  loadComponent(fileURLToPath(new URL(path, import.meta.url)));
const { ProductMedia } = component("./components/ProductMedia.tsx");
const { ProductCard } = component("./components/ProductCard.tsx");
const { MenuScreen } = component("./screens/MenuScreen.tsx");
const { useMenuFavorites } = component("./components/useMenuFavorites.ts");

const noop = () => {};
const mediaPrototype = window.HTMLMediaElement.prototype;
const originalPlay = mediaPrototype.play;
const originalPause = mediaPrototype.pause;
const storagePrototype = Object.getPrototypeOf(window.localStorage);
const originalSetItem = storagePrototype.setItem;
const originalHidden = Object.getOwnPropertyDescriptor(document, "hidden");
let playCalls = 0;
let pauseCalls = 0;

window.matchMedia = (query: string) => ({
  matches: false,
  media: query,
  onchange: null,
  addEventListener: noop,
  removeEventListener: noop,
  addListener: noop,
  removeListener: noop,
  dispatchEvent: () => true,
});
window.scrollTo = noop;

beforeEach(() => {
  playCalls = 0;
  pauseCalls = 0;
  window.localStorage.clear();
  mediaPrototype.play = function () {
    playCalls += 1;
    return Promise.resolve();
  };
  mediaPrototype.pause = function () {
    pauseCalls += 1;
  };
});

afterEach(() => {
  mediaPrototype.play = originalPlay;
  mediaPrototype.pause = originalPause;
  storagePrototype.setItem = originalSetItem;
  if (originalHidden) Object.defineProperty(document, "hidden", originalHidden);
  else Reflect.deleteProperty(document, "hidden");
});

function item(id = "p1", extra: Record<string, unknown> = {}) {
  return {
    id,
    name: `Prato ${id}`,
    description: "Uma descrição disponível sem reproduzir mídia.",
    imageUrl: "https://cdn.example.com/product.jpg",
    videoUrl: "https://cdn.example.com/product.mp4",
    priceCents: 1500,
    available: true,
    modifierGroups: [],
    prepMinutes: 12,
    ...extra,
  };
}

function required<T extends Element>(root: ParentNode, selector: string): T {
  const node = root.querySelector<T>(selector);
  assert.ok(node, `Expected ${selector}`);
  return node;
}

async function sourceError(root: ParentNode) {
  await act(async () => {
    required(root, "source").dispatchEvent(
      new window.Event("error", { bubbles: false }),
    );
  });
}

test("product video is not mounted before explicit play and transfers keyboard focus in both directions", async () => {
  const app = await mount(ProductMedia, { item: item() });
  try {
    assert.equal(app.element.querySelector("video, source"), null);
    assert.equal(playCalls, 0);
    const trigger = required<HTMLButtonElement>(
      app.element,
      ".shop-product-media__play",
    );
    trigger.focus();
    await click(trigger);
    const video = required<HTMLVideoElement>(app.element, "video");
    assert.equal(document.activeElement, video);
    assert.equal(video.controls, true);
    assert.equal(video.playsInline, true);
    assert.equal(video.preload, "none");
    assert.equal(playCalls, 1);
    const back = required<HTMLButtonElement>(
      app.element,
      ".shop-product-media__back",
    );
    back.focus();
    await click(back);
    assert.equal(app.element.querySelector("video, source"), null);
    assert.equal(
      document.activeElement,
      app.element.querySelector(".shop-product-media__play"),
    );
    assert.equal(pauseCalls, 1);
  } finally {
    await app.unmount();
  }
});

test("a non-bubbling source error restores the poster and a focused accessible fallback", async () => {
  const app = await mount(ProductMedia, { item: item() });
  try {
    await click(required(app.element, ".shop-product-media__play"));
    assert.equal(document.activeElement, app.element.querySelector("video"));
    await sourceError(app.element);
    assert.equal(app.element.querySelector("video, source"), null);
    assert.ok(app.element.querySelector("img"));
    assert.equal(app.element.querySelector(".shop-product-media__play"), null);
    const status = required(app.element, '[role="status"]');
    assert.match(status.textContent ?? "", /Não foi possível reproduzir/);
    assert.equal(document.activeElement, status);
  } finally {
    await app.unmount();
  }
});

test("an asynchronous video error does not take focus away from another customer field", async () => {
  const app = await mount(ProductMedia, { item: item() });
  const field = document.createElement("input");
  field.setAttribute("aria-label", "Observação do pedido");
  document.body.append(field);
  try {
    await click(required(app.element, ".shop-product-media__play"));
    field.focus();
    await sourceError(app.element);
    assert.ok(app.element.querySelector('[role="status"]'));
    assert.equal(document.activeElement, field);
  } finally {
    field.remove();
    await app.unmount();
  }
});

test("hiding the page pauses video and unmount removes the visibility listener", async () => {
  const app = await mount(ProductMedia, { item: item() });
  let unmounted = false;
  try {
    await click(required(app.element, ".shop-product-media__play"));
    Object.defineProperty(document, "hidden", {
      configurable: true,
      value: true,
    });
    document.dispatchEvent(new window.Event("visibilitychange"));
    assert.equal(pauseCalls, 1);
    Object.defineProperty(document, "hidden", {
      configurable: true,
      value: false,
    });
    document.dispatchEvent(new window.Event("visibilitychange"));
    assert.equal(
      playCalls,
      1,
      "Visibility must not start playback again without a customer action",
    );
    await app.unmount();
    unmounted = true;
    const stopped = pauseCalls;
    Object.defineProperty(document, "hidden", {
      configurable: true,
      value: true,
    });
    document.dispatchEvent(new window.Event("visibilitychange"));
    assert.equal(pauseCalls, stopped);
  } finally {
    if (!unmounted) await app.unmount();
  }
});

test("a rejected play request keeps native controls usable without claiming a failed product", async () => {
  mediaPrototype.play = () =>
    Promise.reject(
      new window.DOMException("Gesture required", "NotAllowedError"),
    );
  const app = await mount(ProductMedia, { item: item() });
  try {
    await click(required(app.element, ".shop-product-media__play"));
    const video = required<HTMLVideoElement>(app.element, "video");
    assert.equal(video.controls, true);
    assert.equal(document.activeElement, video);
    assert.equal(app.element.querySelector('[role="status"]'), null);
    await click(required(app.element, ".shop-product-media__back"));
    assert.equal(
      document.activeElement,
      app.element.querySelector(".shop-product-media__play"),
    );
  } finally {
    await app.unmount();
  }
});

test("broken product photography keeps the explicit video path and then a usable static fallback", async () => {
  const app = await mount(ProductMedia, { item: item() });
  try {
    await act(async () =>
      required(app.element, "img").dispatchEvent(new window.Event("error")),
    );
    assert.equal(app.element.querySelector("img"), null);
    assert.ok(app.element.querySelector(".shop-conf__hero.is-fallback"));
    await click(required(app.element, ".shop-product-media__play"));
    assert.equal(required(app.element, "video").hasAttribute("poster"), false);
    await sourceError(app.element);
    assert.equal(app.element.querySelector("img, video, source"), null);
    assert.ok(app.element.querySelector('[role="status"]'));
  } finally {
    await app.unmount();
  }
});

type FavoriteSnapshot = {
  favorites: ReadonlySet<string>;
  toggle: (id: string) => void;
  notice: string;
};

function favoriteProbe() {
  let snapshot: FavoriteSnapshot;
  function Probe({ slug }: { slug: string }) {
    snapshot = useMenuFavorites(slug);
    return React.createElement(
      "output",
      null,
      [...snapshot.favorites].join(","),
    );
  }
  return { Probe, current: () => snapshot };
}

const favoriteKey = (slug: string) =>
  `mawall:menu:favorites:v1:${encodeURIComponent(slug)}`;
const seed = (slug: string, ids: string[]) =>
  window.localStorage.setItem(favoriteKey(slug), JSON.stringify(ids));

test("favorites mount, StrictMode effects and remote synchronization never write storage", async () => {
  seed("favorite-shop", ["p1"]);
  let writes = 0;
  storagePrototype.setItem = function (...args: string[]) {
    writes += 1;
    return originalSetItem.apply(this, args);
  };
  const probe = favoriteProbe();
  const app = await mount(
    probe.Probe,
    { slug: "favorite-shop" },
    (child: unknown) => React.createElement(React.StrictMode, null, child),
  );
  try {
    assert.deepEqual([...probe.current().favorites], ["p1"]);
    assert.equal(writes, 0);
    await act(async () =>
      window.dispatchEvent(
        new window.StorageEvent("storage", {
          key: favoriteKey("favorite-shop"),
        }),
      ),
    );
    assert.equal(writes, 0);
    assert.deepEqual([...probe.current().favorites], ["p1"]);
  } finally {
    await app.unmount();
  }
});

test("favorites preserve multiple explicit actions before the same React commit", async () => {
  const probe = favoriteProbe();
  const app = await mount(probe.Probe, { slug: "fast-shop" });
  try {
    await act(async () => {
      probe.current().toggle("p1");
      probe.current().toggle("p2");
    });
    assert.deepEqual([...probe.current().favorites], ["p1", "p2"]);
    assert.deepEqual(
      JSON.parse(window.localStorage.getItem(favoriteKey("fast-shop")) ?? ""),
      ["p1", "p2"],
    );
    await act(async () => {
      probe.current().toggle("p3");
      probe.current().toggle("p3");
    });
    assert.deepEqual([...probe.current().favorites], ["p1", "p2"]);
    assert.deepEqual(
      JSON.parse(window.localStorage.getItem(favoriteKey("fast-shop")) ?? ""),
      ["p1", "p2"],
    );
  } finally {
    await app.unmount();
  }
});

test("denied persistence preserves favorites for the visit and explains the limitation", async () => {
  storagePrototype.setItem = () => {
    throw new window.DOMException("Storage denied", "SecurityError");
  };
  const probe = favoriteProbe();
  const app = await mount(probe.Probe, { slug: "private-shop" });
  try {
    assert.equal(
      probe.current().notice,
      "",
      "Mount must not manufacture a persistence error",
    );
    await act(async () => {
      probe.current().toggle("p1");
      probe.current().toggle("p2");
    });
    assert.deepEqual([...probe.current().favorites], ["p1", "p2"]);
    assert.match(probe.current().notice, /nesta visita/);
    await act(async () => probe.current().toggle("p1"));
    assert.deepEqual([...probe.current().favorites], ["p2"]);
  } finally {
    await app.unmount();
  }
});

test("changing store slug isolates favorites and ignores storage events from the previous store", async () => {
  seed("shop-a", ["a"]);
  seed("shop-b", ["b"]);
  const probe = favoriteProbe();
  const app = await mount(probe.Probe, { slug: "shop-a" });
  try {
    await app.render({ slug: "shop-b" });
    assert.deepEqual([...probe.current().favorites], ["b"]);
    await act(async () => probe.current().toggle("b2"));
    assert.deepEqual(
      JSON.parse(window.localStorage.getItem(favoriteKey("shop-a")) ?? ""),
      ["a"],
    );
    assert.deepEqual(
      JSON.parse(window.localStorage.getItem(favoriteKey("shop-b")) ?? ""),
      ["b", "b2"],
    );
    await act(async () =>
      window.dispatchEvent(
        new window.StorageEvent("storage", { key: favoriteKey("shop-a") }),
      ),
    );
    assert.deepEqual([...probe.current().favorites], ["b", "b2"]);
    await app.render({ slug: "shop-a" });
    assert.deepEqual([...probe.current().favorites], ["a"]);
  } finally {
    await app.unmount();
  }
});

test("the favorite limit explains a refused addition while allowing replacement in the same commit", async () => {
  seed(
    "full-shop",
    Array.from({ length: 100 }, (_, index) => `p${index}`),
  );
  const probe = favoriteProbe();
  const app = await mount(probe.Probe, { slug: "full-shop" });
  try {
    await act(async () => probe.current().toggle("extra"));
    assert.equal(probe.current().favorites.has("extra"), false);
    assert.match(probe.current().notice, /100 favoritos/);
    await act(async () => {
      probe.current().toggle("p0");
      probe.current().toggle("extra");
    });
    assert.equal(probe.current().favorites.size, 100);
    assert.equal(probe.current().favorites.has("p0"), false);
    assert.equal(probe.current().favorites.has("extra"), true);
    assert.equal(probe.current().notice, "");
  } finally {
    await app.unmount();
  }
});

function menuProps(slug: string) {
  return {
    store: {
      slug,
      name: "Casa",
      currency: "BRL",
      locale: "pt-BR",
      minOrderCents: 0,
      fulfillment: ["PICKUP"],
    },
    categories: [
      { id: "pratos", name: "Pratos", items: [item("p1"), item("p2")] },
    ],
    skeletonVisible: false,
    cart: { lines: [], count: 0, subtotalCents: 0, stepQuantity: noop },
    availability: "open",
    orderingEnabled: true,
    orderOpen: false,
    fulfillment: "PICKUP",
    onFulfillmentChange: noop,
    onPick: noop,
    onQuickAdd: () => true,
    onCheckout: noop,
    onOpenOrder: noop,
    onEditLine: noop,
    onRemoveLine: noop,
    searchRef: React.createRef(),
  };
}

test("removing favorites preserves keyboard position for the next product and the empty state", async () => {
  seed("menu-focus", ["p1", "p2"]);
  const app = await mount(MenuScreen, menuProps("menu-focus"));
  try {
    const filter = required<HTMLButtonElement>(
      app.element,
      "[data-discovery-favorites]",
    );
    await click(filter);
    const first = required<HTMLButtonElement>(app.element, ".shop-card__save");
    first.focus();
    await click(first);
    assert.equal(app.element.querySelectorAll(".shop-card").length, 1);
    const remaining = required<HTMLButtonElement>(
      app.element,
      ".shop-card__save",
    );
    assert.equal(document.activeElement, remaining);
    await click(remaining);
    assert.equal(app.element.querySelectorAll(".shop-card").length, 0);
    assert.equal(document.activeElement, filter);
    assert.match(app.element.textContent ?? "", /Seus favoritos ficam aqui/);
  } finally {
    await app.unmount();
  }
});

test("a remote favorite update does not steal focus from the menu search", async () => {
  seed("menu-remote", ["p1", "p2"]);
  const app = await mount(MenuScreen, menuProps("menu-remote"));
  try {
    await click(required(app.element, "[data-discovery-favorites]"));
    const search = required<HTMLInputElement>(app.element, "input");
    await act(async () => search.focus());
    seed("menu-remote", ["p2"]);
    await act(async () =>
      window.dispatchEvent(
        new window.StorageEvent("storage", { key: favoriteKey("menu-remote") }),
      ),
    );
    assert.equal(app.element.querySelectorAll(".shop-card").length, 1);
    assert.equal(document.activeElement, search);
  } finally {
    await app.unmount();
  }
});

test("the same product in a collection and category keeps distinct native labels", async () => {
  const props = {
    item: item(),
    currency: "BRL",
    locale: "pt-BR",
    quantityInOrder: 0,
    disabled: false,
    onOpen: noop,
    onQuickAdd: () => true,
  };
  const app = await mount(() =>
    React.createElement(
      React.Fragment,
      null,
      React.createElement(ProductCard, { ...props, featured: true }),
      React.createElement(ProductCard, props),
    ),
  );
  try {
    const ids = [...app.element.querySelectorAll("[id]")].map(
      (node) => node.id,
    );
    assert.equal(new Set(ids).size, ids.length);
    const cards = app.element.querySelectorAll(".shop-card");
    assert.equal(cards.length, 2);
    for (const card of cards) {
      const label = document.getElementById(
        card.getAttribute("aria-labelledby") ?? "",
      );
      assert.ok(label && card.contains(label));
      assert.equal(label.textContent, "Prato p1");
    }
  } finally {
    await app.unmount();
  }
});
