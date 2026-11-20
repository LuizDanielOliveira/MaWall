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
const { useCart } = loadComponent(fileURLToPath(new URL("./state/cart.ts", import.meta.url)), {
  "../telemetry.ts": { reachedFunnelRung() {} },
});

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

const galleryPhotos = [
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
].map((name) => `https://cdn.example.com/${name}.jpg`);

async function keyOn(element: Element, key: string) {
  await act(async () =>
    element.dispatchEvent(
      new window.KeyboardEvent("keydown", {
        key,
        bubbles: true,
        cancelable: true,
      }),
    ),
  );
}

test("gallery reveals only the active photo and then the next preview, never eight originals at once", async () => {
  const app = await mount(ProductMedia, {
    item: item("gallery", { galleryImageUrls: galleryPhotos }),
  });
  const urls = () =>
    new Set(
      [...app.element.querySelectorAll<HTMLImageElement>("img")].map(
        (image) => image.src,
      ),
    );
  try {
    assert.equal(
      app.element.querySelectorAll(".shop-gallery__photos button").length,
      8,
    );
    assert.equal(urls().size, 1);
    assert.equal(app.element.querySelector("video, source"), null);
    await act(async () =>
      required(app.element, ".shop-conf__hero > img").dispatchEvent(
        new window.Event("load"),
      ),
    );
    assert.deepEqual(
      [...urls()].sort(),
      ["https://cdn.example.com/product.jpg", galleryPhotos[0]].sort(),
    );
    const previews = app.element.querySelectorAll<HTMLImageElement>(
      ".shop-gallery__photos img",
    );
    assert.ok(
      [...previews].every((image) => image.getAttribute("loading") === "lazy"),
    );
    assert.equal(playCalls, 0);
    await click(required(app.element, '[aria-label="Próxima foto"]'));
    await act(async () =>
      required(app.element, ".shop-conf__hero > img").dispatchEvent(
        new window.Event("load"),
      ),
    );
    assert.ok(urls().has(galleryPhotos[1]));
    assert.ok(!urls().has(galleryPhotos[2]));
  } finally {
    await app.unmount();
  }
});

test("gallery buttons, thumbnails and keyboard navigate and wrap without losing focus", async () => {
  const app = await mount(ProductMedia, {
    item: item("gallery", { galleryImageUrls: galleryPhotos.slice(0, 2) }),
  });
  const photo = () =>
    required<HTMLImageElement>(app.element, ".shop-conf__hero > img").src;
  try {
    const next = required<HTMLButtonElement>(
      app.element,
      '[aria-label="Próxima foto"]',
    );
    next.focus();
    await click(next);
    assert.equal(photo(), galleryPhotos[0]);
    assert.equal(document.activeElement, next);
    await keyOn(next, "End");
    assert.equal(photo(), galleryPhotos[1]);
    await keyOn(next, "ArrowRight");
    assert.equal(photo(), "https://cdn.example.com/product.jpg");
    await click(required(app.element, '[aria-label="Foto anterior"]'));
    assert.equal(photo(), galleryPhotos[1]);
    await keyOn(next, "Home");
    assert.equal(photo(), "https://cdn.example.com/product.jpg");
    await click(required(app.element, '[aria-label="Ver foto 2 de 3"]'));
    assert.equal(photo(), galleryPhotos[0]);
    assert.equal(
      required(app.element, '[aria-pressed="true"]').getAttribute("aria-label"),
      "Ver foto 2 de 3",
    );
    assert.match(
      required(app.element, '[role="status"]').textContent ?? "",
      /Foto 2 de 3/,
    );
  } finally {
    await app.unmount();
  }
});

test("gallery swipes are horizontal touch gestures and do not steal vertical page scrolling", async () => {
  const app = await mount(ProductMedia, {
    item: item("gallery", { galleryImageUrls: galleryPhotos.slice(0, 2) }),
  });
  const swipe = async (dx: number, dy: number) => {
    const hero = required(app.element, ".shop-conf__hero");
    await act(async () => {
      for (const [type, x, y] of [
        ["pointerdown", 180, 100],
        ["pointerup", 180 + dx, 100 + dy],
      ] as const) {
        const event = new window.MouseEvent(type, {
          clientX: x,
          clientY: y,
          bubbles: true,
        });
        Object.defineProperty(event, "pointerType", { value: "touch" });
        hero.dispatchEvent(event);
      }
    });
  };
  try {
    await swipe(-70, 3);
    assert.equal(
      required<HTMLImageElement>(app.element, ".shop-conf__hero > img").src,
      galleryPhotos[0],
    );
    await swipe(-80, 120);
    assert.equal(
      required<HTMLImageElement>(app.element, ".shop-conf__hero > img").src,
      galleryPhotos[0],
    );
    await swipe(70, 0);
    assert.match(
      required(app.element, '[role="status"]').textContent ?? "",
      /Foto 1 de 3/,
    );
  } finally {
    await app.unmount();
  }
});

test("changing a gallery photo pauses video and leaves native video arrow controls alone", async () => {
  const app = await mount(ProductMedia, {
    item: item("gallery", { galleryImageUrls: galleryPhotos.slice(0, 2) }),
  });
  try {
    await click(required(app.element, ".shop-product-media__play"));
    const video = required<HTMLVideoElement>(app.element, "video");
    await keyOn(video, "ArrowRight");
    assert.equal(app.element.querySelector("video"), video);
    assert.equal(pauseCalls, 0);
    const back = required<HTMLButtonElement>(
      app.element,
      ".shop-product-media__back",
    );
    back.focus();
    await keyOn(back, "Home");
    await keyOn(back, "ArrowRight");
    assert.equal(document.activeElement, back);
    assert.equal(app.element.querySelector("video"), video);
    const second = required<HTMLButtonElement>(
      app.element,
      '[aria-label="Ver foto 2 de 3"]',
    );
    second.focus();
    await click(second);
    assert.equal(app.element.querySelector("video, source"), null);
    assert.equal(pauseCalls, 1);
    assert.equal(document.activeElement, second);
    await click(required(app.element, ".shop-product-media__play"));
    assert.equal(
      required<HTMLVideoElement>(app.element, "video").poster,
      galleryPhotos[0],
    );
  } finally {
    await app.unmount();
  }
});

test("broken gallery photos keep navigation and do not invalidate other photos", async () => {
  const app = await mount(ProductMedia, {
    item: item("gallery", { galleryImageUrls: galleryPhotos.slice(0, 2) }),
  });
  try {
    await act(async () =>
      required(app.element, ".shop-conf__hero > img").dispatchEvent(
        new window.Event("error"),
      ),
    );
    assert.equal(app.element.querySelector(".shop-conf__hero > img"), null);
    assert.match(
      required(app.element, '[role="status"]').textContent ?? "",
      /Imagem indisponível/,
    );
    await click(required(app.element, '[aria-label="Próxima foto"]'));
    assert.equal(
      required<HTMLImageElement>(app.element, ".shop-conf__hero > img").src,
      galleryPhotos[0],
    );
    await click(required(app.element, '[aria-label="Foto anterior"]'));
    assert.equal(app.element.querySelector(".shop-conf__hero > img"), null);
    assert.ok(app.element.querySelector(".shop-product-media__play"));
  } finally {
    await app.unmount();
  }
});

test("switching product or replacing its gallery resets failures, selected photo and playing video", async () => {
  const app = await mount(ProductMedia, {
    item: item("gallery", { galleryImageUrls: galleryPhotos.slice(0, 2) }),
  });
  try {
    await click(required(app.element, '[aria-label="Próxima foto"]'));
    await click(required(app.element, ".shop-product-media__play"));
    await app.render({
      item: item("replacement", {
        imageUrl: null,
        galleryImageUrls: [galleryPhotos[2], galleryPhotos[3]],
      }),
    });
    assert.equal(pauseCalls, 1);
    assert.equal(app.element.querySelector("video, source"), null);
    assert.equal(
      required<HTMLImageElement>(app.element, ".shop-conf__hero > img").src,
      galleryPhotos[2],
    );
    assert.match(
      required(app.element, '[role="status"]').textContent ?? "",
      /Foto 1 de 2/,
    );
    await app.render({
      item: item("replacement", {
        imageUrl: null,
        galleryImageUrls: [galleryPhotos[4]],
      }),
    });
    assert.equal(
      required<HTMLImageElement>(app.element, ".shop-conf__hero > img").src,
      galleryPhotos[4],
    );
    assert.equal(app.element.querySelector(".shop-gallery"), null);
  } finally {
    await app.unmount();
  }
});

test("cards and collections use a gallery cover and recover from a broken first photo", async () => {
  const product = item("gallery", {
    imageUrl: null,
    galleryImageUrls: galleryPhotos.slice(0, 2),
  });
  const app = await mount(ProductCard, {
    item: product,
    currency: "BRL",
    locale: "pt-BR",
    quantityInOrder: 0,
    disabled: false,
    onOpen: noop,
    onQuickAdd: () => true,
    featured: true,
  });
  try {
    assert.equal(
      required<HTMLImageElement>(app.element, ".shop-card__thumb img").src,
      galleryPhotos[0],
    );
    await act(async () =>
      required(app.element, ".shop-card__thumb img").dispatchEvent(
        new window.Event("error"),
      ),
    );
    assert.equal(
      required<HTMLImageElement>(app.element, ".shop-card__thumb img").src,
      galleryPhotos[1],
    );
    await act(async () =>
      required(app.element, ".shop-card__thumb img").dispatchEvent(
        new window.Event("error"),
      ),
    );
    assert.ok(app.element.querySelector(".shop-card__thumb.is-fallback"));
    assert.ok(app.element.querySelector("button:not(:disabled)"));
  } finally {
    await app.unmount();
  }
});

test("gallery keeps the selected preview visible by scrolling only its horizontal strip", async () => {
  const app = await mount(ProductMedia, {
    item: item("gallery", { galleryImageUrls: galleryPhotos }),
  });
  try {
    const strip = required<HTMLDivElement>(
      app.element,
      ".shop-gallery__photos",
    );
    const first = required<HTMLButtonElement>(
      app.element,
      '[aria-label="Ver foto 1 de 8"]',
    );
    const last = required<HTMLButtonElement>(
      app.element,
      '[aria-label="Ver foto 8 de 8"]',
    );
    const rect = (left: number, right: number) => ({
      left,
      right,
      top: 20,
      bottom: 90,
      width: right - left,
      height: 70,
      x: left,
      y: 20,
      toJSON: () => ({}),
    });
    strip.getBoundingClientRect = () => rect(20, 350);
    first.getBoundingClientRect = () => rect(-180, -116);
    last.getBoundingClientRect = () => rect(530, 594);
    await keyOn(required(app.element, '[aria-label="Próxima foto"]'), "End");
    assert.equal(strip.scrollLeft, 244);
    assert.equal(document.documentElement.scrollTop, 0);
    assert.equal(document.body.scrollTop, 0);
    await keyOn(required(app.element, '[aria-label="Próxima foto"]'), "Home");
    assert.equal(strip.scrollLeft, 44);
    assert.equal(document.documentElement.scrollTop, 0);
  } finally {
    await app.unmount();
  }
});

test("thumbnail End and Home move focus to the visible selected photo without scrolling the page", async () => {
  const app = await mount(ProductMedia, {
    item: item("gallery", { galleryImageUrls: galleryPhotos }),
  });
  try {
    const strip = required<HTMLDivElement>(
      app.element,
      ".shop-gallery__photos",
    );
    const first = required<HTMLButtonElement>(
      app.element,
      '[aria-label="Ver foto 1 de 8"]',
    );
    const last = required<HTMLButtonElement>(
      app.element,
      '[aria-label="Ver foto 8 de 8"]',
    );
    const rect = (left: number, right: number) => ({
      left,
      right,
      top: 20,
      bottom: 90,
      width: right - left,
      height: 70,
      x: left,
      y: 20,
      toJSON: () => ({}),
    });
    strip.getBoundingClientRect = () => rect(20, 350);
    first.getBoundingClientRect = () =>
      rect(20 - strip.scrollLeft, 84 - strip.scrollLeft);
    last.getBoundingClientRect = () =>
      rect(524 - strip.scrollLeft, 588 - strip.scrollLeft);
    const focusOptions: Array<FocusOptions | undefined> = [];
    for (const button of [first, last]) {
      const focus = button.focus.bind(button);
      button.focus = (options?: FocusOptions) => {
        focusOptions.push(options);
        focus(options);
      };
    }
    first.focus();
    focusOptions.length = 0;
    await keyOn(first, "End");
    assert.equal(document.activeElement, last);
    assert.equal(last.getAttribute("aria-pressed"), "true");
    assert.equal(strip.scrollLeft, 238);
    assert.equal(
      last.getBoundingClientRect().right,
      strip.getBoundingClientRect().right,
    );
    await keyOn(last, "Home");
    assert.equal(document.activeElement, first);
    assert.equal(first.getAttribute("aria-pressed"), "true");
    assert.equal(strip.scrollLeft, 0);
    assert.equal(
      first.getBoundingClientRect().left,
      strip.getBoundingClientRect().left,
    );
    assert.deepEqual(focusOptions, [
      { preventScroll: true },
      { preventScroll: true },
    ]);
    assert.equal(document.documentElement.scrollTop, 0);
    assert.equal(document.body.scrollTop, 0);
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
      // A barra da sacola mostra "Retire em X–Y min" (prototipo v7): o prazo faz parte de toda loja real.
      prepMinutes: { min: 20, max: 30 },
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
  // 18/11/2026: no celular o campo de busca so aparece pela lupa da capa (prototipo v6).
  const app = await mount(MenuScreen, { ...menuProps("menu-remote"), searchOpen: true });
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
    assert.ok(document.activeElement === search, "o foco continua na busca");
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

test("catalog badges follow the real basket through repeated adds, configured lines, edits, removal and undo", async () => {
  const originalComputedStyle = globalThis.getComputedStyle;
  globalThis.getComputedStyle = window.getComputedStyle.bind(window);
  const product = item("p1", { popularity: 1, videoUrl: null });
  const props = menuProps("quantity-parity");
  let basket: ReturnType<typeof useCart>;
  const line = { productId: product.id, name: product.name, priceCents: product.priceCents, note: null };
  function Probe() {
    basket = useCart("quantity-parity");
    return React.createElement(MenuScreen, {
      ...props,
      categories: [{ id: "pratos", name: "Pratos", items: [product, item("p2", { popularity: 2 }), item("p3", { popularity: 3 })] }],
      cart: basket,
      onQuickAdd: () => { basket.add(line); return true; },
    });
  }
  const app = await mount(Probe);
  const badges = () => [...app.element.querySelectorAll('[data-product-id="p1"] .shop-card__inorder')].map(node => node.textContent);
  const check = (quantity: number) => {
    assert.equal(basket.count, quantity);
    assert.equal(basket.subtotalCents, quantity * product.priceCents);
    const copies = app.element.querySelectorAll('[data-product-id="p1"]').length;
    // v7 (19/11/2026): "Mais pedidos" virou o trilho numerado (atalho, sem selo de sacola);
    // o cartao da categoria e o unico cartao do produto e carrega a quantidade real.
    assert.equal(copies, 1, "the category card carries the basket badge; the ranking rail is a shortcut");
    assert.deepEqual(badges(), quantity ? Array(copies).fill(`${quantity} na sacola`) : []);
  };
  try {
    check(0);
    const add = required<HTMLButtonElement>(app.element, '[data-product-id="p1"] .shop-card__add');
    await click(add); check(1);
    await act(async () => { add.click(); add.click(); }); check(3);
    await act(async () => basket.add({ ...line, note: "Sem cebola" }, 2)); check(5);
    assert.equal(basket.lines.length, 2, "different preparations stay separate in the bag");
    await act(async () => basket.replace(1, { ...line, note: "Sem cebola" }, 1)); check(4);
    let removed: ReturnType<typeof basket.removeAt>;
    await act(async () => { removed = basket.removeAt(0); }); check(1);
    await act(async () => basket.restore(removed!.index, removed!.line)); check(4);
    await act(async () => basket.clear()); check(0);
  } finally { await app.unmount(); globalThis.getComputedStyle = originalComputedStyle; }
});
