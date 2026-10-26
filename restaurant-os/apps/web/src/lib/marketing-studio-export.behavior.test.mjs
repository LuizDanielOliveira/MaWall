import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { loadComponent } from "./test-support/component-harness.mjs";

const renderer = loadComponent("components/marketing/marketing-export.ts", { "./marketing-runtime": { marketingDevelopment: false } });
Object.defineProperty(document, "fonts", { configurable: true, value: { load: async () => [{}] } });
const catalog = loadComponent("components/marketing/marketing-art-catalog.ts");
const art = { storeName: "Casa <real>", headline: "Burger & molho da casa", price: "R$ 28,90", callToAction: "Peça na loja",
  conditions: "Cupom CASA. Mínimo R$ 50. Válido até domingo.", imageUrl: null, shareUrl: null };
const css = readFileSync(new URL("../components/marketing/marketing-studio.css", import.meta.url), "utf8");
const colors = new Map([...css.matchAll(/(--ros-marketing-art-[\w-]+):\s*(#[\da-f]+)/g)].map((match) => [match[1], match[2]]));
for (const [token, value] of colors) document.documentElement.style.setProperty(token, value);

function canvasFixture(fontMetrics = false) {
  const original = document.createElement.bind(document);
  const draws = []; const canvases = [];
  document.createElement = (tag, options) => {
    const element = original(tag, options);
    if (tag === "canvas") {
      canvases.push(element);
      element.getContext = () => ({ fillRect: (...args) => draws.push(["rect", ...args]), fillText: (...args) => draws.push(["text", ...args]),
        drawImage: (...args) => draws.push(["image", ...args]),
        measureText(text) { return { width: text.length * (fontMetrics ? Number(this.font.match(/([\d.]+)px/)[1]) * .55 : 10) }; },
        save() {}, restore() {}, beginPath() {}, closePath() {}, fill() {}, stroke() {}, clip() {},
        setLineDash() {}, moveTo() {}, lineTo() {}, quadraticCurveTo() {},
        strokeRect: (...args) => draws.push(["stroke", ...args]), ellipse: (...args) => draws.push(["ellipse", ...args]),
        scale: (...args) => draws.push(["scale", ...args]),
      });
      element.toBlob = (callback) => callback(new Blob(["PNG pixels"], { type: "image/png" }));
    }
    return element;
  };
  return { draws, canvases, restore: () => { document.createElement = original; } };
}

test("all formats render explicit pixel dimensions and literal text without markup interpretation", async () => {
  const fixture = canvasFixture();
  try {
    assert.deepEqual(renderer.MARKETING_SIZES, { story: [1080, 1920], feed: [1080, 1080], portrait: [1080, 1350], banner: [1200, 628] });
    for (const [format, dimensions] of Object.entries(renderer.MARKETING_SIZES)) {
      const blob = await renderer.marketingPng(art, format, new AbortController().signal, true);
      const canvas = fixture.canvases.at(-1);
      assert.deepEqual([canvas.width, canvas.height], dimensions);
      assert.equal(blob.type, "image/png");
    }
    const text = fixture.draws.filter(([type]) => type === "text").map(([, value]) => value).join(" ");
    assert.match(text, /Casa <real>/); assert.match(text, /Cupom CASA/); assert.match(text, /Mínimo R\$ 50/);
    assert.equal(document.querySelector("real"), null);
    assert.equal(fixture.draws.filter(([type]) => type === "image").length, 0, "no invented image");
  } finally { fixture.restore(); }
});

test("commercial conditions are never silently truncated to fit artwork", async () => {
  const fixture = canvasFixture();
  try {
    await assert.rejects(renderer.marketingPng({ ...art, conditions: "Condição obrigatória. ".repeat(500) }, "banner", new AbortController().signal, true), /text-overflow/);
  } finally { fixture.restore(); }
});

test("image load uses anonymous CORS and rejects protocols before any source assignment", async () => {
  const originalImage = globalThis.Image;
  const images = [];
  globalThis.Image = class {
    naturalWidth = 800; naturalHeight = 600;
    constructor() { images.push(this); }
    set src(value) { this.source = value; if (value) queueMicrotask(() => this.onload?.()); }
  };
  try {
    const image = await renderer.marketingImage("https://example.com/product.webp", new AbortController().signal);
    assert.equal(image.crossOrigin, "anonymous"); assert.equal(image.referrerPolicy, "no-referrer");
    await assert.rejects(renderer.marketingImage("data:image/svg+xml,<svg/>", new AbortController().signal));
    assert.equal(images.length, 1);
  } finally { globalThis.Image = originalImage; }
});

test("failed real photo is reported rather than silently replaced by a fake", async () => {
  const originalImage = globalThis.Image;
  globalThis.Image = class { set src(value) { if (value) queueMicrotask(() => this.onerror?.()); } };
  const fixture = canvasFixture();
  try {
    await assert.rejects(renderer.marketingPng({ ...art, imageUrl: "https://example.com/missing.webp" }, "feed", new AbortController().signal), /image/);
    assert.equal(fixture.canvases.length, 0);
  } finally { fixture.restore(); globalThis.Image = originalImage; }
});

test("aborted export never constructs an artifact", async () => {
  const fixture = canvasFixture();
  const controller = new AbortController(); controller.abort();
  try { await assert.rejects(renderer.marketingPng(art, "feed", controller.signal, true)); assert.equal(fixture.canvases.length, 0); }
  finally { fixture.restore(); }
});

test("every creative palette preserves readable text contrast, independent of editor theme", () => {
  const luminance = (hex) => hex.slice(1).match(/../g).map((value) => parseInt(value, 16) / 255)
    .map((value) => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4)
    .reduce((sum, value, index) => sum + value * [.2126, .7152, .0722][index], 0);
  for (const { id: style } of catalog.MARKETING_ART_PALETTES) for (const ink of ["ink", "accent"]) {
    const values = ["background", ink].map((role) => luminance(colors.get(`--ros-marketing-art-${style}-${role}`))).sort((a, b) => b - a);
    assert.ok((values[0] + .05) / (values[1] + .05) >= 4.5, `${style} ${ink}`);
  }
});

test("the catalogue has 36 compositions, four families and six independent palettes with descriptive metadata", () => {
  assert.equal(catalog.MARKETING_ART_STYLES.length, 36);
  assert.equal(new Set(catalog.MARKETING_ART_STYLES.map((style) => style.id)).size, 36);
  assert.equal(new Set(catalog.MARKETING_ART_STYLES.map((style) => style.family)).size, 4);
  assert.equal(catalog.MARKETING_ART_PALETTES.length, 6);
  for (const style of catalog.MARKETING_ART_STYLES) {
    assert.ok(style.recommendedFor.length > 0);
    assert.ok(catalog.MARKETING_ART_PALETTES.some((palette) => palette.id === style.defaultPalette));
    assert.ok(["generous", "balanced", "compact"].includes(style.titleSpace));
    assert.ok(["open", "bordered", "cutout", "full-bleed"].includes(style.frame));
  }
});

test("narrow columns shrink type before splitting normal words or monetary amounts", async () => {
  const fixture = canvasFixture(true); const originalImage = globalThis.Image;
  globalThis.Image = class { naturalWidth = 1200; naturalHeight = 800; set src(value) { if (value) queueMicrotask(() => this.onload?.()); } };
  const sample = { ...art, storeName: "Estúdio MaWall · demonstração", headline: "Burger de demonstração", price: "R$ 32,90", imageUrl: "https://example.com/real.webp" };
  try {
    for (const { id: style } of catalog.MARKETING_ART_STYLES) for (const format of Object.keys(renderer.MARKETING_SIZES)) {
      fixture.draws.length = 0;
      await assert.doesNotReject(renderer.marketingPng(sample, format, new AbortController().signal, false, style, { palette: "signature" }), `${style}/${format}: ordinary content must fit`);
      const words = fixture.draws.filter(([kind]) => kind === "text").map(([, value]) => value).join(" ");
      assert.ok(words.includes(sample.headline), `${style}/${format}: ordinary headline words remain whole`);
      assert.ok(words.includes(sample.price), `${style}/${format}: monetary amount remains whole`);
    }
  } finally { fixture.restore(); globalThis.Image = originalImage; }
});

test("font failures produce no fallback artifact, can be retried, and successful fonts are shared", async () => {
  const fixture = canvasFixture(); const descriptor = Object.getOwnPropertyDescriptor(document, "fonts");
  const renderer = loadComponent("components/marketing/marketing-export.ts", { "./marketing-runtime": { marketingDevelopment: false } });
  let loaded = false; let requests = 0;
  Object.defineProperty(document, "fonts", { configurable: true, value: { load: async () => { requests++; return loaded ? [{}] : []; } } });
  try {
    await assert.rejects(renderer.marketingPng(art, "feed", new AbortController().signal, true), /fonts/);
    assert.equal(fixture.canvases.length, 0);
    loaded = true; await renderer.marketingPng(art, "feed", new AbortController().signal, true);
    const confirmed = requests; await renderer.marketingThumbnail(art, "feed", new AbortController().signal, true);
    assert.equal(requests, confirmed);
  } finally {
    if (descriptor) Object.defineProperty(document, "fonts", descriptor); else delete document.fonts;
    fixture.restore();
  }
});

test("pending fonts fail at twelve seconds, retry cleanly, and ignore the expired load's late completion", async (t) => {
  const fixture = canvasFixture(); const descriptor = Object.getOwnPropertyDescriptor(document, "fonts");
  const renderer = loadComponent("components/marketing/marketing-export.ts", { "./marketing-runtime": { marketingDevelopment: false } });
  const loads = [];
  const settle = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
  Object.defineProperty(document, "fonts", { configurable: true, value: { load: () => new Promise(resolve => loads.push(resolve)) } });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let first = "pending"; let retry = "pending";
  try {
    void renderer.marketingPng(art, "feed", new AbortController().signal, true).then(() => { first = "rendered"; }, error => { first = error.message; });
    await settle(); assert.equal(loads.length, 2);
    t.mock.timers.tick(11_999); await settle();
    assert.equal(first, "pending"); assert.equal(fixture.canvases.length, 0);
    t.mock.timers.tick(1); await settle();
    assert.equal(first, "fonts"); assert.equal(fixture.canvases.length, 0, "no fallback artifact on timeout");
    const retried = renderer.marketingPng(art, "feed", new AbortController().signal, true)
      .then(blob => { retry = blob.type; }, error => { retry = error.message; });
    await settle(); assert.equal(loads.length, 4, "retry starts a fresh bounded font load");
    loads[0]([{}]); loads[1]([{}]); await settle();
    assert.equal(retry, "pending"); assert.equal(fixture.canvases.length, 0, "late expired request cannot release the retry");
    loads[2]([{}]); loads[3]([{}]); await retried;
    assert.equal(retry, "image/png");
    await renderer.marketingThumbnail(art, "feed", new AbortController().signal, true);
    assert.equal(loads.length, 4, "successful retry remains shared");
  } finally {
    loads.forEach(resolve => resolve([{}])); await settle();
    Object.defineProperty(document, "fonts", descriptor); fixture.restore(); t.mock.timers.reset();
  }
});

test("aborting a font waiter immediately releases its render without poisoning another consumer", async () => {
  const fixture = canvasFixture(); const descriptor = Object.getOwnPropertyDescriptor(document, "fonts");
  const renderer = loadComponent("components/marketing/marketing-export.ts", { "./marketing-runtime": { marketingDevelopment: false } });
  const loads = [];
  const settle = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
  Object.defineProperty(document, "fonts", { configurable: true, value: { load: () => new Promise(resolve => loads.push(resolve)) } });
  const controller = new AbortController(); let cancelled = "pending"; let survivor = "pending";
  try {
    void renderer.marketingThumbnail(art, "feed", controller.signal, true)
      .then(() => { cancelled = "rendered"; }, error => { cancelled = error.message; });
    const surviving = renderer.marketingPng(art, "feed", new AbortController().signal, true)
      .then(blob => { survivor = blob.type; }, error => { survivor = error.message; });
    await settle(); assert.equal(loads.length, 2);
    controller.abort(); await settle();
    assert.equal(cancelled, "aborted"); assert.equal(survivor, "pending"); assert.equal(fixture.canvases.length, 0);
    loads.forEach(resolve => resolve([{}])); await surviving;
    assert.equal(survivor, "image/png"); assert.equal(fixture.canvases.length, 1);
    await renderer.marketingThumbnail(art, "feed", new AbortController().signal, true);
    assert.equal(loads.length, 2, "consumer cancellation preserves shared font cache");
  } finally {
    loads.forEach(resolve => resolve([{}])); await settle();
    Object.defineProperty(document, "fonts", descriptor); fixture.restore();
  }
});

test("missing Font Loading API rejects instead of drawing with an uncontrolled fallback", async () => {
  const fixture = canvasFixture(); const descriptor = Object.getOwnPropertyDescriptor(document, "fonts");
  const renderer = loadComponent("components/marketing/marketing-export.ts", { "./marketing-runtime": { marketingDevelopment: false } });
  delete document.fonts;
  try {
    await assert.rejects(renderer.marketingPng(art, "feed", new AbortController().signal, true), /fonts/);
    assert.equal(fixture.canvases.length, 0);
  } finally { Object.defineProperty(document, "fonts", descriptor); fixture.restore(); }
});

test("every composition preserves literal commercial content across all formats with and without a photograph", async () => {
  const fixture = canvasFixture(); const originalImage = globalThis.Image;
  globalThis.Image = class { naturalWidth = 1200; naturalHeight = 800; set src(value) { if (value) queueMicrotask(() => this.onload?.()); } };
  try {
    const signatures = new Set();
    for (const { id: style } of catalog.MARKETING_ART_STYLES) for (const format of Object.keys(renderer.MARKETING_SIZES)) for (const withPhoto of [false, true]) {
      fixture.draws.length = 0;
      await assert.doesNotReject(renderer.marketingPng({ ...art, imageUrl: withPhoto ? "https://example.com/real-photo.webp" : null }, format,
        new AbortController().signal, !withPhoto, style, { palette: "signature" }), `${style}/${format}/${withPhoto}: ordinary content must fit`);
      const texts = fixture.draws.filter(([kind]) => kind === "text").map(([, value]) => value).join(" ");
      for (const fact of [art.storeName, art.headline, art.price, art.callToAction, art.conditions]) assert.ok(texts.includes(fact), `${style}/${format}/${withPhoto}: ${fact}`);
      assert.equal(fixture.draws.some(([kind]) => kind === "image"), withPhoto);
      if (format === "feed" && withPhoto) signatures.add(JSON.stringify(fixture.draws.map(([kind, first, ...rest]) => [kind, kind === "image" ? "photo" : first, ...rest])));
    }
    assert.equal(signatures.size, 36, "geometry/content traces differ; visual quality is reviewed separately on real PNGs");
  } finally { fixture.restore(); globalThis.Image = originalImage; }
});

test("gallery thumbnails use the identical composition at a bounded smaller raster size", async () => {
  const fixture = canvasFixture();
  try {
    for (const format of Object.keys(renderer.MARKETING_SIZES)) {
      fixture.draws.length = 0;
      await renderer.marketingPng(art, format, new AbortController().signal, true, "gazette", { palette: "signature" });
      const full = [...fixture.draws]; fixture.draws.length = 0;
      await renderer.marketingThumbnail(art, format, new AbortController().signal, true, "gazette", { palette: "signature" }, 240);
      const canvas = fixture.canvases.at(-1); const [width, height] = renderer.MARKETING_SIZES[format];
      assert.deepEqual([canvas.width, canvas.height], [240, Math.round(height * 240 / width)]);
      assert.deepEqual(fixture.draws.filter(([kind]) => kind !== "scale"), full);
    }
    await renderer.marketingThumbnail(art, "feed", new AbortController().signal, true, "signature", {}, 100_000);
    assert.equal(fixture.canvases.at(-1).width, 640);
    await renderer.marketingPng(art, "feed", new AbortController().signal, true, "signature");
    assert.equal(fixture.canvases.at(-1).width, 1080, "thumbnail choices never reduce export resolution");
  } finally { fixture.restore(); }
});

test("photo focus clamps crop coordinates and never changes the full photograph's source", async () => {
  const fixture = canvasFixture(); const originalImage = globalThis.Image;
  globalThis.Image = class { naturalWidth = 1600; naturalHeight = 600; set src(value) { if (value) queueMicrotask(() => this.onload?.()); } };
  try {
    const crops = [];
    for (const x of [-50, 0, 50, 100, 200, NaN, Infinity]) {
      fixture.draws.length = 0;
      await renderer.marketingPng({ ...art, imageUrl: "https://example.com/real.webp" }, "story", new AbortController().signal, false, "signature", { photoFocus: { x, y: 50 } });
      crops.push(fixture.draws.find(([kind]) => kind === "image").slice(2));
    }
    assert.deepEqual(crops[0], crops[1]); assert.deepEqual(crops[3], crops[4]);
    assert.deepEqual(crops[2], crops[5]); assert.deepEqual(crops[2], crops[6]);
    assert.ok(crops[1][0] < crops[2][0] && crops[2][0] < crops[3][0]);
  } finally { fixture.restore(); globalThis.Image = originalImage; }
});

test("invalid preset identifiers fail before producing an artifact or requesting a photo", async () => {
  const fixture = canvasFixture();
  try {
    await assert.rejects(renderer.marketingPng(art, "feed", new AbortController().signal, true, "unknown"), /style/);
    await assert.rejects(renderer.marketingPng(art, "feed", new AbortController().signal, true, "signature", { palette: "unknown" }), /style/);
    assert.equal(fixture.canvases.length, 0);
  } finally { fixture.restore(); }
});

test("QR is included by default; explicit omission preserves all commercial facts and export dimensions", async () => {
  const fixture = canvasFixture();
  const linked = { ...art, shareUrl: "https://example.com/pedir/casa?mc=synthetic" };
  try {
    for (const format of Object.keys(renderer.MARKETING_SIZES)) {
      fixture.draws.length = 0;
      await renderer.marketingPng(linked, format, new AbortController().signal, true, "gazette");
      const withQr = fixture.draws.filter(([kind]) => kind === "rect").length;
      fixture.draws.length = 0;
      await renderer.marketingPng(linked, format, new AbortController().signal, true, "gazette", { showQr: false });
      assert.ok(withQr > fixture.draws.filter(([kind]) => kind === "rect").length + 100);
      const text = fixture.draws.filter(([kind]) => kind === "text").map(([, value]) => value).join(" ");
      for (const fact of [art.storeName, art.headline, art.price, art.callToAction, art.conditions]) assert.ok(text.includes(fact));
      const canvas = fixture.canvases.at(-1); assert.deepEqual([canvas.width, canvas.height], renderer.MARKETING_SIZES[format]);
    }
  } finally { fixture.restore(); }
});

test("the canvas encoder releases an aborted thumbnail without waiting for its late callback", async () => {
  const fixture = canvasFixture(); const create = document.createElement;
  let deliver;
  document.createElement = (...args) => {
    const element = create(...args);
    if (args[0] === "canvas") element.toBlob = (callback) => { deliver = callback; };
    return element;
  };
  try {
    const controller = new AbortController();
    const rendering = renderer.marketingThumbnail(art, "feed", controller.signal, true);
    const rejected = assert.rejects(rendering, /aborted/);
    for (let i = 0; !deliver && i < 20; i++) await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(typeof deliver, "function"); controller.abort(); await rejected;
    deliver(new Blob(["late pixels"], { type: "image/png" }));
  } finally { fixture.restore(); }
});

test("QR modules use integer coordinates with four-module quiet zones and a minimum readable size", () => {
  for (const format of Object.keys(renderer.MARKETING_SIZES)) for (const count of [21, 29, 37, 45, 53]) {
    const { cell, size } = renderer.marketingQrLayout(count, format);
    assert.equal(Number.isInteger(cell), true); assert.ok(cell >= 3);
    assert.equal(size, (count + 8) * cell); assert.ok(size >= 150);
  }
  assert.throws(() => renderer.marketingQrLayout(177, "feed"), /text-overflow/);
});

test("all three compositions retain every commercial fact and produce distinct content ordering", async () => {
  const fixture = canvasFixture(); const originalImage = globalThis.Image;
  globalThis.Image = class { naturalWidth = 800; naturalHeight = 600; set src(value) { if (value) queueMicrotask(() => this.onload?.()); } };
  try {
    const sequences = [];
    for (const style of ["signature", "spotlight", "poster"]) {
      fixture.draws.length = 0;
      await renderer.marketingPng({ ...art, imageUrl: "https://example.com/photo.webp" }, "story", new AbortController().signal, false, style);
      const events = fixture.draws.filter(([type]) => type === "text" || type === "image");
      assert.match(events.filter(([type]) => type === "text").map(([, text]) => text).join(" "), /Cupom CASA/);
      sequences.push(events.map(([type, text]) => type === "image" ? "image" : text));
    }
    assert.notDeepEqual(sequences[0], sequences[1]); assert.notDeepEqual(sequences[1], sequences[2]);
  } finally { fixture.restore(); globalThis.Image = originalImage; }
});

test("a failed optional logo retains the store name and successful product photo", async () => {
  const fixture = canvasFixture(); const originalImage = globalThis.Image;
  globalThis.Image = class { naturalWidth = 800; naturalHeight = 600; set src(value) { if (value) queueMicrotask(() => value.includes("logo") ? this.onerror?.() : this.onload?.()); } };
  try {
    await renderer.marketingPng({ ...art, imageUrl: "https://example.com/photo.webp", logoUrl: "https://example.com/logo.webp" }, "story", new AbortController().signal);
    assert.equal(fixture.draws.filter(([type]) => type === "image").length, 1);
    assert.ok(fixture.draws.some(([type, text]) => type === "text" && text === art.storeName));
  } finally { fixture.restore(); globalThis.Image = originalImage; }
});
