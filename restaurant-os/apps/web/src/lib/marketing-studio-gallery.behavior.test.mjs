import assert from "node:assert/strict";
import test from "node:test";
import { React, act, click, deferred, flush, input, loadComponent, mount } from "./test-support/component-harness.mjs";

const catalog = loadComponent("components/marketing/marketing-art-catalog.ts");
const artwork = Object.freeze({ storeName: "Loja de demonstração", headline: "Produto cadastrado", price: "R$ 32,90",
  callToAction: "Confira o cardápio", conditions: "Cupom DEMO. Mínimo R$ 50. Até domingo.", imageUrl: "https://example.com/photo.png", shareUrl: null });
const t = (key, values = {}) => `${key}${Object.keys(values).length ? ` ${JSON.stringify(values)}` : ""}`;
const delay = async (ms = 150) => { await act(async () => new Promise(resolve => setTimeout(resolve, ms))); await flush(); };

async function fixture(options = {}) {
  const calls = []; const observers = []; const urls = []; const revoked = [];
  const previousStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const storage = options.storage ?? new Map();
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value),
  } });
  const originalObserver = globalThis.IntersectionObserver;
  const originalCreate = URL.createObjectURL; const originalRevoke = URL.revokeObjectURL;
  globalThis.IntersectionObserver = class {
    constructor(callback) { this.callback = callback; observers.push(this); }
    observe(target) { this.target = target; }
    disconnect() { this.disconnected = true; }
  };
  URL.createObjectURL = blob => { const url = `blob:gallery-proof-${urls.length}`; urls.push({ url, blob }); return url; };
  URL.revokeObjectURL = url => revoked.push(url);
  const thumbnail = options.thumbnail ?? (async (...args) => { calls.push(["thumbnail", ...args]); return new Blob(["synthetic-thumbnail"]); });
  const { MarketingArtworkEditor } = loadComponent("components/marketing/MarketingArtworkEditor.tsx", {
    "react-i18next": { useTranslation: () => ({ t }) },
    "./marketing-export": { MARKETING_SIZES: { story: [1080, 1920], feed: [1080, 1080], banner: [1200, 628], portrait: [1080, 1350] }, marketingThumbnail: thumbnail },
    "./MarketingArtworkPreview": { MarketingArtworkPreview: props => React.createElement("figure", { "data-preview-style": props.style, "data-preview-palette": props.options.palette, "data-preview-qr": props.options.showQr }) },
  });
  const initial = { artwork, objective: "product", format: "story", style: "signature", palette: "signature", photoFocus: { x: 50, y: 50 },
    textOnly: false, showQr: true, disabled: false, canExport: true, exporting: false, ...options.props };
  let update;
  function StatefulEditor() {
    const [state, setState] = React.useState(initial);
    update = patch => setState(current => ({ ...current, ...patch }));
    const change = (kind, value) => { calls.push([kind, value]); setState(current => ({ ...current, [kind]: value })); };
    return React.createElement(MarketingArtworkEditor, { ...state,
      onFormat: value => change("format", value), onStyle: value => change("style", value), onPalette: value => change("palette", value),
      onPhotoFocus: (value, group) => { calls.push(["photoFocusGesture", group]); change("photoFocus", value); }, onTextOnly: value => change("textOnly", value), onShowQr: value => change("showQr", value),
      onDownload: () => calls.push(["download"]), onCopy: () => calls.push(["copy"]),
      onUndo: () => calls.push(["undo"]), onRedo: () => calls.push(["redo"]) });
  }
  const app = await mount(StatefulEditor);
  const button = suffix => [...app.element.querySelectorAll("button")].find(node => node.textContent.includes(`marketing.${suffix}`));
  return { ...app, calls, observers, urls, revoked, button, storage,
    async update(patch) { await act(async () => update(patch)); await flush(); },
    async reveal() { await act(async () => observers.filter(observer => !observer.disconnected).forEach(observer => observer.callback([{ isIntersecting: true, target: observer.target }]))); await delay(); },
    async close() { await app.unmount(); globalThis.IntersectionObserver = originalObserver; URL.createObjectURL = originalCreate; URL.revokeObjectURL = originalRevoke;
      if (previousStorage) Object.defineProperty(globalThis, "localStorage", previousStorage); else delete globalThis.localStorage; } };
}

test("the visual library exposes all thirty-six models in bounded pages with one semantic selection", async () => {
  const app = await fixture();
  try {
    assert.equal(app.element.querySelectorAll(".mkt-template-card").length <= 6, true);
    assert.equal(app.element.querySelector(".mkt-library-filters"), null, "curated suggestions should not begin with search and filter controls");
    assert.equal(catalog.MARKETING_ART_STYLES.length, 36);
    await click(app.button("art.panels.adjustments"));
    assert.equal(app.element.querySelectorAll(".mkt-palette-options button[aria-pressed]").length, 6);
    await click(app.button("art.panels.models"));
    assert.equal(app.element.querySelectorAll(".mkt-format-options button[aria-pressed]").length, 4);
    assert.match(app.element.querySelector(".mkt-format-options").textContent, /1080 × 1920/);
    assert.match(app.element.querySelector(".mkt-format-options").textContent, /1080 × 1350/);
    await click(app.button("art.libraryModes.all"));
    assert.ok(app.element.querySelector(".mkt-library-filters input"));
    assert.ok(app.element.querySelector(".mkt-library-filters select"));
    const seen = new Set();
    for (let page = 0; page < 6; page++) {
      for (const card of app.element.querySelectorAll(".mkt-template-card")) seen.add(card.querySelector("strong").textContent);
      if (page < 5) await click(app.button("art.next"));
    }
    assert.deepEqual([...seen].sort(), catalog.MARKETING_ART_STYLES.map(item => `marketing.artStyles.${item.id}`).sort());
    assert.equal(app.button("art.next").disabled, true);
    const selected = app.element.querySelector(".mkt-template-card"); await click(selected);
    assert.equal(selected.getAttribute("aria-pressed"), "true");
    assert.equal(app.element.querySelectorAll('.mkt-template-card[aria-pressed="true"]').length, 1);
    assert.equal(app.element.querySelector("[data-preview-style]").dataset.previewStyle, app.calls.findLast(([kind]) => kind === "style")[1]);
  } finally { await app.close(); }
});

test("family and search filters recover from no matches without changing the campaign facts", async () => {
  const app = await fixture();
  try {
    await click(app.button("art.libraryModes.all"));
    await input(app.element.querySelector(".mkt-library-filters select"), "typographic");
    const expected = catalog.MARKETING_ART_STYLES.filter(item => item.family === "typographic");
    const filtered = [];
    for (let page = 0; page < Math.ceil(expected.length / 6); page++) {
      filtered.push(...[...app.element.querySelectorAll(".mkt-template-card strong")].map(node => node.textContent));
      if (page + 1 < Math.ceil(expected.length / 6)) await click(app.button("art.next"));
    }
    assert.deepEqual(filtered, expected.map(item => `marketing.artStyles.${item.id}`));
    await input(app.element.querySelector(".mkt-library-filters input"), "no-such-artwork");
    assert.equal(app.element.querySelectorAll(".mkt-template-card").length, 0);
    assert.ok(app.element.querySelector(".mkt-library-empty"));
    await click(app.button("art.clearFilters"));
    assert.equal(app.element.querySelectorAll(".mkt-template-card").length, 6);
    assert.equal(app.element.querySelector(".mkt-library-filters input").value, "");
    assert.equal(app.calls.filter(([kind]) => ["style", "palette", "format", "download"].includes(kind)).length, 0);
    assert.equal(artwork.price, "R$ 32,90");
    assert.equal(artwork.conditions, "Cupom DEMO. Mínimo R$ 50. Até domingo.");
  } finally { await app.close(); }
});

test("offscreen thumbnails do no work and visible requests stay within two concurrent renders", async () => {
  const pending = []; let active = 0; let peak = 0;
  const app = await fixture({ thumbnail: (...args) => {
    const job = deferred(); const signal = args[2]; active++; peak = Math.max(peak, active);
    signal.addEventListener("abort", () => job.reject(new Error("aborted")), { once: true });
    pending.push({ ...job, signal, args });
    return job.promise.finally(() => { active--; });
  } });
  try {
    await click(app.button("art.libraryModes.all"));
    await delay(); assert.equal(pending.length, 0, "a gallery mount must not eagerly render hidden thumbnails");
    await app.reveal(); assert.equal(pending.length, 2); assert.equal(peak, 2);
    await act(async () => pending[0].resolve(new Blob(["first"]))); await flush();
    assert.equal(pending.length, 3); assert.equal(peak, 2);
    assert.equal(pending[0].args[6], 240, "thumbnail work uses the small raster path");
    await app.unmount(); await flush();
    assert.equal(pending.length, 3, "unmount must discard queued work instead of starting the remaining models");
    assert.equal(pending.every(job => job.signal.aborted), true);
    assert.equal(active, 0);
    assert.deepEqual(app.revoked, app.urls.map(item => item.url));
  } finally { await app.close(); }
});

test("thumbnail failures retain labelled selectable models and an explicit fallback state", async () => {
  const app = await fixture({ thumbnail: async () => { throw new Error("synthetic photo failure"); } });
  try {
    await app.reveal();
    const cards = [...app.element.querySelectorAll(".mkt-template-card")];
    assert.ok(cards.length > 1);
    assert.equal(cards.every(card => card.textContent.includes("marketing.art.thumbnailFailed")), true);
    const card = cards[1]; await click(card);
    assert.equal(card.getAttribute("aria-pressed"), "true");
    assert.equal(app.calls.filter(([kind]) => kind === "style").length, 1);
  } finally { await app.close(); }
});

test("palette, format and photo focus reach the preview without enabling export of a draft", async () => {
  const app = await fixture({ props: { canExport: false } });
  try {
    assert.equal(app.button("download").disabled, true); assert.equal(app.button("art.copyCaption").disabled, true);
    await click(app.button("art.panels.adjustments"));
    await click(app.element.querySelectorAll(".mkt-palette-options button[aria-pressed]")[3]);
    await click(app.element.querySelectorAll(".mkt-format-options button")[1]);
    for (const range of app.element.querySelectorAll('input[type="range"]')) {
      assert.ok(range.labels.length || range.getAttribute("aria-label"), "photo-focus sliders need their own accessible name; an earlier output can capture the implicit label");
    }
    await input(app.element.querySelector('input[type="range"]'), "12");
    assert.deepEqual(app.calls.filter(([kind]) => ["palette", "format", "photoFocus"].includes(kind)), [["palette", "citrus"], ["format", "feed"], ["photoFocus", { x: 12, y: 50 }]]);
    assert.equal(app.element.querySelector("[data-preview-palette]").dataset.previewPalette, "citrus");
    await click(app.element.querySelector('.mkt-qr-option input'));
    assert.equal(app.element.querySelector("[data-preview-qr]").dataset.previewQr, "false");
    assert.equal(app.element.querySelector("[data-preview-palette]").dataset.previewPalette, "citrus");
    assert.equal(app.element.querySelector('.mkt-format-options button[aria-pressed="true"]').textContent.includes("marketing.art.formatNames.feed"), true);
    assert.deepEqual(app.calls.findLast(([kind]) => kind === "photoFocus"), ["photoFocus", { x: 12, y: 50 }]);
    assert.equal(app.button("download").disabled, true);
    assert.equal(app.calls.some(([kind]) => kind === "download"), false);
  } finally { await app.close(); }
});

test("a superseded preview cannot replace the current artwork and every owned blob URL is revoked", async () => {
  const pending = []; const created = []; const revoked = [];
  const originalCreate = URL.createObjectURL; const originalRevoke = URL.revokeObjectURL;
  URL.createObjectURL = blob => { created.push(blob); return `blob:preview-${created.length}`; };
  URL.revokeObjectURL = url => revoked.push(url);
  const { MarketingArtworkPreview } = loadComponent("components/marketing/MarketingArtworkPreview.tsx", {
    "react-i18next": { useTranslation: () => ({ t }) },
    "./marketing-export": { marketingPng: (...args) => { const job = deferred(); pending.push({ ...job, signal: args[2] }); return job.promise; } },
  });
  const props = { artwork, format: "story", textOnly: false, style: "signature", options: { palette: "signature" } };
  const app = await mount(MarketingArtworkPreview, props);
  try {
    await delay(); assert.equal(pending.length, 1);
    await app.render({ ...props, style: "ticket" }); await delay();
    assert.equal(pending[0].signal.aborted, true); assert.equal(pending.length, 2);
    await act(async () => pending[0].resolve(new Blob(["stale"]))); await flush();
    assert.equal(created.length, 0); assert.equal(app.element.querySelector("img"), null);
    const latest = new Blob(["current"]); await act(async () => pending[1].resolve(latest)); await flush();
    assert.deepEqual(created, [latest]); assert.equal(app.element.querySelector("img").getAttribute("src"), "blob:preview-1");
    await app.unmount(); assert.deepEqual(revoked, ["blob:preview-1"]);
  } finally { await app.unmount(); URL.createObjectURL = originalCreate; URL.revokeObjectURL = originalRevoke; }
});

test("returning A to B to A never resurrects the revoked full preview while the new A is pending", async () => {
  const pending = []; const revoked = []; let created = 0;
  const originalCreate = URL.createObjectURL; const originalRevoke = URL.revokeObjectURL;
  URL.createObjectURL = () => `blob:preview-aba-${++created}`;
  URL.revokeObjectURL = url => revoked.push(url);
  const { MarketingArtworkPreview } = loadComponent("components/marketing/MarketingArtworkPreview.tsx", {
    "react-i18next": { useTranslation: () => ({ t }) },
    "./marketing-export": { marketingPng: () => { const job = deferred(); pending.push(job); return job.promise; } },
  });
  const props = { artwork, format: "story", textOnly: false, style: "signature", options: { palette: "signature" } };
  const app = await mount(MarketingArtworkPreview, props);
  try {
    await delay(); await act(async () => pending[0].resolve(new Blob(["completed A"]))); await flush();
    assert.equal(app.element.querySelector("img").getAttribute("src"), "blob:preview-aba-1");
    await app.render({ ...props, options: { palette: "poster" } });
    assert.deepEqual(revoked, ["blob:preview-aba-1"]);
    await app.render(props);
    assert.equal(Boolean(app.element.querySelector("img")), false, "the earlier A URL belongs to an ended lifetime and is already revoked");
    assert.equal(app.element.querySelector("figure").getAttribute("aria-busy"), "true");
    await delay(); await act(async () => pending.at(-1).resolve(new Blob(["fresh A"]))); await flush();
    assert.equal(app.element.querySelector("img").getAttribute("src"), "blob:preview-aba-2");
  } finally { await app.unmount(); URL.createObjectURL = originalCreate; URL.revokeObjectURL = originalRevoke; }
});

test("returning A to B to A never resurrects revoked gallery thumbnails", async () => {
  const app = await fixture();
  try {
    await click(app.button("art.libraryModes.all"));
    await app.reveal(); await flush();
    const initial = [...app.element.querySelectorAll(".mkt-template-card img")].map(image => image.getAttribute("src"));
    assert.equal(initial.length, 6);
    await app.update({ palette: "poster" });
    assert.equal(initial.every(url => app.revoked.includes(url)), true);
    await app.update({ palette: "signature" });
    assert.equal(app.element.querySelectorAll(".mkt-template-card img").length, 0, "old A thumbnails cannot reappear during fresh A work");
    await delay();
    const fresh = [...app.element.querySelectorAll(".mkt-template-card img")].map(image => image.getAttribute("src"));
    assert.equal(fresh.length, 6); assert.equal(fresh.some(url => initial.includes(url)), false);
  } finally { await app.close(); }
});

test("a font failure explains the retry and never offers a photo workaround for a font problem", async () => {
  let attempts = 0; let textOnlyRequests = 0;
  const originalCreate = URL.createObjectURL; const originalRevoke = URL.revokeObjectURL;
  URL.createObjectURL = () => "blob:fonts-recovered"; URL.revokeObjectURL = () => {};
  const { MarketingArtworkPreview } = loadComponent("components/marketing/MarketingArtworkPreview.tsx", {
    "react-i18next": { useTranslation: () => ({ t }) },
    "./marketing-export": { marketingPng: async () => { if (++attempts === 1) throw new Error("fonts"); return new Blob(["fonts loaded"]); } },
  });
  const app = await mount(MarketingArtworkPreview, { artwork, format: "story", textOnly: false, style: "signature",
    onUseTextOnly: () => { textOnlyRequests++; } });
  try {
    await delay();
    assert.equal(app.element.querySelector('[role="status"]').textContent, "marketing.fontsError");
    assert.deepEqual([...app.element.querySelectorAll("button")].map(button => button.textContent), ["marketing.retry"]);
    assert.equal(textOnlyRequests, 0);
    await click(app.element.querySelector("button")); await delay();
    assert.equal(attempts, 2);
    assert.equal(app.element.querySelector("img").getAttribute("src"), "blob:fonts-recovered");
    assert.equal(textOnlyRequests, 0);
  } finally { await app.unmount(); URL.createObjectURL = originalCreate; URL.revokeObjectURL = originalRevoke; }
});

for (const scenario of [
  { message: "text-overflow", copy: "marketing.exportOverflow", canRemovePhoto: false },
  { message: "image unavailable", copy: "marketing.previewFailed", canRemovePhoto: true },
]) {
  test(`the preview gives the correct explicit recovery for ${scenario.message}`, async () => {
    let attempts = 0, textOnlyRequests = 0;
    const originalCreate = URL.createObjectURL, originalRevoke = URL.revokeObjectURL;
    URL.createObjectURL = () => "blob:preview-recovered"; URL.revokeObjectURL = () => {};
    const { MarketingArtworkPreview } = loadComponent("components/marketing/MarketingArtworkPreview.tsx", {
      "react-i18next": { useTranslation: () => ({ t }) },
      "./marketing-export": { marketingPng: async () => { if (++attempts === 1) throw new Error(scenario.message); return new Blob(["recovered"]); } },
    });
    const app = await mount(MarketingArtworkPreview, { artwork, format: "story", textOnly: false, style: "signature",
      onUseTextOnly: () => { textOnlyRequests++; } });
    try {
      await delay();
      assert.equal(app.element.querySelector('[role="status"]').textContent, scenario.copy);
      assert.equal(app.element.querySelector("figure").getAttribute("aria-busy"), "false");
      assert.equal(app.element.querySelector("img"), null);
      const buttons = [...app.element.querySelectorAll("button")];
      assert.deepEqual(buttons.map(button => button.textContent), scenario.canRemovePhoto
        ? ["marketing.retry", "marketing.art.tryTextOnly"] : ["marketing.retry"]);
      assert.equal(textOnlyRequests, 0, "an error must never silently remove the product photo");
      if (scenario.canRemovePhoto) {
        await click(buttons[1]);
        assert.equal(textOnlyRequests, 1);
        assert.equal(attempts, 1, "only the owner decides whether the visual input changes");
      }
      await click(buttons[0]); await delay();
      assert.equal(attempts, 2);
      assert.equal(app.element.querySelector("img").getAttribute("src"), "blob:preview-recovered");
      assert.equal(app.element.querySelector('[role="status"]'), null);
    } finally { await app.unmount(); URL.createObjectURL = originalCreate; URL.revokeObjectURL = originalRevoke; }
  });
}

test("the inspector uses one linked active panel and supports arrows, Home and End without mutating the offer", async () => {
  const app = await fixture({ props: { textPanel: React.createElement("textarea", { "aria-label": "Synthetic campaign copy", defaultValue: "Existing copy" }) } });
  const key = async value => { await act(async () => document.activeElement.dispatchEvent(new window.KeyboardEvent("keydown", { key: value, bubbles: true }))); await flush(); };
  try {
    const tabs = [...app.element.querySelectorAll('[role="tab"]')];
    assert.equal(tabs.length, 3);
    tabs[0].focus();
    const selected = index => {
      assert.equal(document.activeElement, tabs[index]);
      assert.equal(tabs[index].getAttribute("aria-selected"), "true");
      assert.equal(tabs.filter(tab => tab.tabIndex === 0).length, 1);
      const panels = app.element.querySelectorAll('[role="tabpanel"]');
      assert.equal(panels.length, 1);
      assert.equal(tabs[index].getAttribute("aria-controls"), panels[0].id);
      assert.equal(panels[0].getAttribute("aria-labelledby"), tabs[index].id);
    };
    selected(0);
    await key("ArrowRight"); selected(1);
    assert.ok(app.element.querySelector(".mkt-palette-options"));
    assert.equal(app.element.querySelector(".mkt-template-library"), null);
    await key("End"); selected(2);
    assert.equal(app.element.querySelector("textarea").value, "Existing copy");
    assert.equal(app.element.querySelector(".mkt-palette-options"), null);
    await key("Home"); selected(0);
    assert.equal(app.element.querySelector("textarea"), null);
    await key("ArrowLeft"); selected(2);
    assert.deepEqual(app.calls, []);
  } finally { await app.close(); }
});

test("favoriting is separate from selecting and stores only known generic model IDs", async () => {
  const storage = new Map();
  const app = await fixture({ storage });
  let chosen;
  try {
    const item = app.element.querySelectorAll(".mkt-template-item")[1];
    const selection = item.querySelector(".mkt-template-card"), favorite = item.querySelector(".mkt-template-favorite");
    assert.equal(selection.contains(favorite), false, "a favorite action cannot be nested in a selection button");
    chosen = selection.querySelector("strong").textContent.replace("marketing.artStyles.", "");
    assert.ok(favorite.getAttribute("aria-label").includes(chosen));
    await click(favorite);
    assert.equal(favorite.getAttribute("aria-pressed"), "true");
    assert.equal(app.calls.length, 0, "favorite does not select a model or mutate campaign state");
    assert.deepEqual([...storage.values()].map(JSON.parse), [[chosen]]);
    await click(app.button("art.libraryModes.favorites"));
    assert.equal(app.element.querySelectorAll(".mkt-template-card").length, 1);
    assert.ok(app.element.querySelector(".mkt-template-card").textContent.includes(chosen));
  } finally { await app.close(); }
  const restored = await fixture({ storage });
  try {
    await click(restored.button("art.libraryModes.favorites"));
    assert.equal(restored.element.querySelectorAll(".mkt-template-card").length, 1);
    assert.ok(restored.element.querySelector(".mkt-template-card").textContent.includes(chosen));
    await click(restored.element.querySelector(".mkt-template-favorite"));
    assert.ok(restored.element.querySelector(".mkt-library-empty"));
    assert.deepEqual([...storage.values()].map(JSON.parse), [[]]);
  } finally { await restored.close(); }
});

test("untrusted or unavailable favorites storage cannot import campaign data or block the editor", async () => {
  const key = "ros:marketing:art-favorites:v1";
  const invalid = ["{", JSON.stringify({ title: "Private campaign" }), JSON.stringify(["unknown-template"]), JSON.stringify(["signature", { price: "R$ 1" }]), " ".repeat(4097), JSON.stringify(Array(37).fill("signature"))];
  for (const value of invalid) {
    const app = await fixture({ storage: new Map([[key, value]]) });
    try {
      await click(app.button("art.libraryModes.favorites"));
      assert.equal(app.element.querySelectorAll(".mkt-template-card").length, 0);
      assert.ok(app.element.querySelector(".mkt-library-empty"));
    } finally { await app.close(); }
  }
  const app = await fixture({ storage: { get() { throw Error("Synthetic denied storage"); }, set() { throw Error("Synthetic denied storage"); } } });
  try {
    await click(app.element.querySelector(".mkt-template-favorite"));
    await click(app.button("art.libraryModes.favorites"));
    assert.equal(app.element.querySelectorAll(".mkt-template-card").length, 1, "the favorite remains usable for the visit");
    assert.equal(app.element.querySelector('.mkt-favorites-hint[role="status"]').textContent, "marketing.art.favoritesVisitOnly");
  } finally { await app.close(); }
});

test("three recommendations preview their default palettes and use one explicit preset callback", async () => {
  const recommendations = [];
  const app = await fixture({ props: { onRecommend: style => recommendations.push(style) } });
  try {
    const cards = [...app.element.querySelectorAll(".mkt-template-card")];
    assert.equal(cards.length, 3);
    await app.reveal();
    for (const [, , , , , style, options] of app.calls.filter(([kind]) => kind === "thumbnail")) {
      assert.equal(options.palette, catalog.MARKETING_ART_STYLES.find(item => item.id === style).defaultPalette);
    }
    const selectedStyle = cards[0].querySelector("strong").textContent.replace("marketing.artStyles.", "");
    await click(cards[0]);
    assert.deepEqual(recommendations, [selectedStyle]);
    assert.equal(app.calls.some(([kind]) => ["style", "palette", "download"].includes(kind)), false);
    const chosen = catalog.MARKETING_ART_STYLES.find(item => item.id === selectedStyle);
    await app.update({ style: chosen.id, palette: chosen.defaultPalette });
    assert.equal(cards[0].getAttribute("aria-pressed"), "true");
    await app.update({ palette: catalog.MARKETING_ART_PALETTES.find(item => item.id !== chosen.defaultPalette).id });
    assert.equal(cards[0].getAttribute("aria-pressed"), "false", "the recommendation is a model-and-palette preset");
    await click(app.button("art.libraryModes.all"));
    assert.ok(app.element.querySelector('.mkt-template-card[aria-pressed="true"]'), "the same model remains selected when browsing models independently of palettes");
  } finally { await app.close(); }
});

test("undo and redo respect availability and remain explicit actions", async () => {
  const app = await fixture({ props: { canUndo: false, canRedo: true } });
  const control = name => app.element.querySelector(`[aria-label="marketing.art.${name}"]`);
  try {
    assert.equal(control("undo").disabled, true);
    assert.equal(control("redo").disabled, false);
    await click(control("redo"));
    assert.deepEqual(app.calls, [["redo"]]);
    await app.update({ canUndo: true, canRedo: false });
    await click(control("undo"));
    assert.deepEqual(app.calls, [["redo"], ["undo"]]);
    await app.update({ disabled: true });
    assert.equal(control("undo").disabled, true);
    assert.equal(control("redo").disabled, true);
  } finally { await app.close(); }
});

test("expanded preview reuses the current blob and Escape closes the named dialog", async () => {
  let renders = 0, closed = 0;
  const originalCreate = URL.createObjectURL, originalRevoke = URL.revokeObjectURL;
  URL.createObjectURL = () => "blob:expanded-current"; URL.revokeObjectURL = () => {};
  const { MarketingArtworkPreview } = loadComponent("components/marketing/MarketingArtworkPreview.tsx", {
    "react-i18next": { useTranslation: () => ({ t }) },
    "./marketing-export": { marketingPng: async () => { renders++; return new Blob(["current raster"]); } },
  });
  const props = { artwork, format: "portrait", textOnly: false, style: "signature", onCloseExpanded: () => { closed++; } };
  const app = await mount(MarketingArtworkPreview, props);
  try {
    await delay(); assert.equal(renders, 1);
    await app.render({ ...props, expanded: true });
    const dialog = document.querySelector('[role="dialog"]');
    assert.ok(dialog); assert.equal(dialog.getAttribute("aria-modal"), "true");
    assert.equal(document.getElementById(dialog.getAttribute("aria-labelledby")).textContent, "marketing.art.expand");
    assert.equal(dialog.querySelector("img").getAttribute("src"), app.element.querySelector("img").getAttribute("src"));
    await delay(); assert.equal(renders, 1, "expansion must not run a second canvas export");
    await act(async () => document.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    assert.equal(closed, 1);
  } finally { await app.unmount(); URL.createObjectURL = originalCreate; URL.revokeObjectURL = originalRevoke; }
});

test("photo drags have distinct undo groups and centering is an independent command", async () => {
  const app = await fixture();
  const event = async (element, type) => { await act(async () => element.dispatchEvent(new window.MouseEvent(type, { bubbles: true }))); await flush(); };
  try {
    await click(app.button("art.panels.adjustments"));
    const range = app.element.querySelector('input[type="range"]');
    await event(range, "pointerdown");
    await input(range, "25"); await input(range, "77");
    await event(range, "pointerup");
    const first = app.calls.filter(([kind]) => kind === "photoFocusGesture").map(([, group]) => group);
    assert.equal(typeof first[0], "string"); assert.ok(first[0]); assert.equal(first[0], first[1]);
    await click(app.button("art.centerPhoto"));
    assert.deepEqual(app.calls.findLast(([kind]) => kind === "photoFocus"), ["photoFocus", { x: 50, y: 50 }]);
    assert.equal(app.calls.findLast(([kind]) => kind === "photoFocusGesture")[1], undefined, "centering cannot merge into the previous drag");
    await event(range, "pointerdown"); await input(range, "63"); await event(range, "pointerup");
    const second = app.calls.findLast(([kind]) => kind === "photoFocusGesture")[1];
    assert.equal(typeof second, "string"); assert.notEqual(second, first[0], "separate drags must be independently undoable");
    await event(range, "pointerdown"); await event(range, "pointercancel"); await input(range, "64");
    assert.equal(app.calls.findLast(([kind]) => kind === "photoFocusGesture")[1], undefined, "a canceled pointer cannot retain its group");
  } finally { await app.close(); }
});

test("repeated focus keys share one gesture but keyup and blur close it", async () => {
  const app = await fixture();
  const key = async (element, type, repeat = false) => { await act(async () => element.dispatchEvent(new window.KeyboardEvent(type, { key: "ArrowRight", repeat, bubbles: true }))); await flush(); };
  try {
    await click(app.button("art.panels.adjustments"));
    const range = app.element.querySelector('input[type="range"]');
    await key(range, "keydown"); await input(range, "51");
    await key(range, "keydown", true); await input(range, "52"); await key(range, "keyup");
    const groups = app.calls.filter(([kind]) => kind === "photoFocusGesture").map(([, group]) => group);
    assert.equal(typeof groups[0], "string"); assert.equal(groups[0], groups[1]);
    await key(range, "keydown"); await input(range, "53");
    assert.notEqual(app.calls.findLast(([kind]) => kind === "photoFocusGesture")[1], groups[0]);
    await act(async () => range.dispatchEvent(new window.FocusEvent("focusout", { bubbles: true }))); await input(range, "54");
    assert.equal(app.calls.findLast(([kind]) => kind === "photoFocusGesture")[1], undefined);
  } finally { await app.close(); }
});

test("the compact native format selector exposes dimensions and keeps the same controlled selection", async () => {
  const app = await fixture({ props: { canExport: false } });
  try {
    const select = app.element.querySelector('.mkt-format-mobile select');
    assert.ok(select);
    assert.equal(select.getAttribute("aria-label"), "marketing.art.format");
    assert.equal(select.options.length, 4);
    assert.match(select.querySelector('option[value="portrait"]').textContent, /1080 × 1350/);
    await input(select, "portrait");
    assert.deepEqual(app.calls.findLast(([kind]) => kind === "format"), ["format", "portrait"]);
    assert.match(app.element.querySelector('.mkt-format-desktop [aria-pressed="true"]').textContent, /marketing.art.formatNames.portrait/);
    assert.equal(app.button("download").disabled, true, "a layout control never authorizes draft export");
    await app.update({ disabled: true });assert.equal(select.disabled, true);
  } finally { await app.close(); }
});
