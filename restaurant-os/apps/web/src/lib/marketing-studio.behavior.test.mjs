import assert from "node:assert/strict";
import test from "node:test";
import { React, act, click, deferred, flush, input, loadComponent, mount } from "./test-support/component-harness.mjs";

const messages = loadComponent("i18n/locales/parts/pt-BR.marketing.ts").default;
const sharedMessages = loadComponent("i18n/locales/pt-BR.ts").default;
function t(key, values = {}) {
  const value = key.split(".").reduce((part, name) => part?.[name], messages)
    ?? key.split(".").reduce((part, name) => part?.[name], sharedMessages) ?? key;
  return String(value).replace(/\{\{(\w+)\}\}/g, (_, name) => String(values[name] ?? ""));
}
const product = { id: "synthetic-product", name: "Burger da casa", categoryId: "cat", type: "SIMPLE", description: "Molho da casa",
  priceCents: 2890, priceFromCents: 2890, priceLabel: "R$ 28,90", imageUrl: null, available: true, hasModifiers: false };
const context = { store: { name: "Casa de teste", slug: "test-house", publicUrl: "https://example.com/pedir/test-house", logoUrl: null,
  orderingEnabled: true, currency: "BRL", locale: "pt-BR", timeZone: "America/Sao_Paulo" },
  products: [product], categories: [{ id: "cat", name: "Burgers" }], coupons: [], ai: { available: false }, limitations: [] };
const draft = { id: "synthetic-campaign", version: 1, status: "DRAFT", readyForUse: false, title: "Burger da sexta", objective: "product",
  productId: product.id, product, channel: "instagram_story", tone: "friendly", coupon: null,
  startsAt: null, endsAt: null, quantityLimit: null, brief: "", shareUrl: null,
  kit: { headline: "O burger da casa", caption: "Burger da casa por R$ 28,90.", shortText: "Hoje tem burger da casa.", callToAction: "Peça na nossa loja", artBrief: "Use a foto real.", source: "deterministic" },
  warnings: [], createdAt: "2026-10-26T15:00:00Z", updatedAt: "2026-10-26T15:00:00Z" };
const ready = { ...draft, version: 2, status: "READY", readyForUse: true, shareUrl: "https://example.com/pedir/test-house?mc=synthetic-token" };
const user = (branch = "A") => ({ id: "owner", tenantId: "synthetic-tenant", branchId: branch,
  permissions: ["settings.manage", "product.view"], roles: ["owner"] });
class FixtureApiError extends Error { constructor(status) { super("synthetic rejection"); this.status = status; this.kind = status === 0 ? "network" : "http"; } }

async function fixture(options = {}) {
  const calls = [];
  const listeners = new Set();
  let blocked = false;
  let identity = user();
  const api = {
    context: async (...args) => { calls.push(["context", ...args]); return options.context ?? context; },
    list: async () => ({ items: options.campaigns ?? [], nextCursor: null }),
    get: async (...args) => { calls.push(["verify", ...args]); return ready; },
    save: async (...args) => { calls.push(["save", ...args]); return { ...draft, ...args[2] }; },
    transition: async (...args) => { calls.push(["transition", ...args]); return ready; },
    refine: async (...args) => { calls.push(["refine", ...args]); return { campaign: draft, ai: { status: "unavailable", reasonCode: "credit_exhausted", message: "" } }; },
    results: async (...args) => { calls.push(["results", ...args]); return { attribution: "OBSERVATIONAL", ordersCreated: 2, associatedOrderValueCents: 5780, note: "Observação, não causalidade." }; },
    ...options.api,
  };
  const { MarketingStudio } = loadComponent("components/marketing/MarketingStudio.tsx", {
    "react-i18next": { useTranslation: () => ({ t }) },
    "../../auth/use-auth": { useAuth: () => ({ user: identity, sessionVersion: 1, authorizationIdentity: "session" }) },
    "../../lib/authentication-transition": { authenticationContextReady: () => !blocked, onAuthenticationTransition(listener) { listeners.add(listener); return () => listeners.delete(listener); } },
    "../../lib/operator-error": { operatorErrorMessage: (_cause, _t, fallback) => fallback },
    "../../lib/api-error": { ApiError: FixtureApiError },
    "../../ui/formatters": { formatDateTime: (value) => new Date(value).toISOString() },
    "./marketing-api": { marketingApi: api },
    "./marketing-runtime": { marketingDevelopment: options.development ?? false },
    "./marketing-export": {
      MARKETING_SIZES: { story: [1080, 1920], feed: [1080, 1080], portrait: [1080, 1350], banner: [1200, 628] },
      marketingPng: async (...args) => {
        calls.push(["render", ...args]);
        return options.marketingPng ? options.marketingPng(...args) : new Blob(["synthetic png"]);
      },
      marketingThumbnail: async () => new Blob(["synthetic thumbnail"]),
      downloadMarketingPng: (...args) => calls.push(["download", ...args]),
    },
  });
  const props = { token: "cookie", branchId: "A", canManage: true, ...options.props };
  const app = await mount(MarketingStudio, props);
  function button(text) { return [...app.element.querySelectorAll("button")].find((element) => element.textContent.trim() === text); }
  async function toDetails() {
    await click(app.element.querySelector(".mkt-objective--product"));
    await click(app.element.querySelector(".mkt-product"));
  }
  return { ...app, calls, button, toDetails, async panel(name) { await click(app.element.querySelector(`[role=tab][aria-controls$="-panel-${name}"]`)); },
    async editMessage() { await click(app.element.querySelector('[role=tab][aria-controls$="-panel-text"]')); await click(button(t("marketing.art.editMessage"))); },
    async block() { await act(async () => { blocked = true; listeners.forEach((listener) => listener()); }); await flush(); },
    async switchBranch(branch) { identity = user(branch); await app.render({ ...props, branchId: branch }); } };
}

test("real deterministic flow saves a server draft and requires review before ready/export", async () => {
  const app = await fixture();
  try {
    await app.toDetails();
    await click(app.button(t("marketing.save")));
    assert.equal(app.calls.filter(([kind]) => kind === "save").length, 1);
    assert.equal(app.button("Baixar PNG").disabled, true);
    assert.equal(app.button("Preparar kit para usar").disabled, true);
    await click(app.element.querySelector(".mkt-review input"));
    await click(app.button("Preparar kit para usar"));
    assert.equal(app.calls.find(([kind]) => kind === "transition")[3], "ready");
    assert.equal(app.button("Baixar PNG").disabled, false);
    assert.equal(app.button("Preparar kit para usar"), undefined, "a prepared kit shows completion instead of asking for duplicate approval");
    assert.match(app.element.querySelector(".mkt-ready").textContent, /Kit preparado/);
    await app.panel("text");
    assert.equal(app.element.querySelector(".mkt-link input").value, ready.shareUrl);
    await app.panel("models");
    await click(app.button("Baixar PNG"));
    assert.equal(app.calls.filter(([kind]) => kind === "download").length, 1);
  } finally { await app.unmount(); }
});

test("provider without credit preserves the deterministic caption and a clear usable fallback", async () => {
  const app = await fixture({ campaigns: [draft] });
  try {
    await click(app.button("Meus kits") ?? app.element.querySelectorAll(".mkt-tabs button")[1]);
    await click(app.button("Abrir kit"));
    await app.panel("text");
    const before = app.element.querySelector(".mkt-copy-field textarea").value;
    await click(app.button("Refinar texto com a Sinapse"));
    assert.equal(app.element.querySelector(".mkt-copy-field textarea").value, before);
    assert.match(app.element.querySelector("[role=status]").textContent, /sem créditos/);
    assert.equal(app.calls.filter(([kind]) => kind === "refine").length, 1);
  } finally { await app.unmount(); }
});

test("a filtered catalog can be recovered in place without importing or changing products", async () => {
  let imported = 0;
  const app = await fixture({ props: { onImportMenu: () => { imported++; } } });
  try {
    await click(app.element.querySelector(".mkt-objective--product"));
    await input(app.element.querySelector(".mkt-filters select"), "cat");
    await input(app.element.querySelector(".mkt-filters input"), "Nenhum produto corresponde");
    assert.equal(app.element.querySelectorAll(".mkt-product").length, 0);
    const recovery = app.element.querySelector(".mkt-empty button");
    assert.equal(recovery.textContent.trim(), t("marketing.clearCatalogFilters"));
    await click(recovery);
    assert.equal(app.element.querySelector(".mkt-filters input").value, "");
    assert.equal(app.element.querySelector(".mkt-filters select").value, "");
    assert.equal(app.element.querySelectorAll(".mkt-product").length, 1);
    assert.equal(imported, 0);
    assert.equal(app.calls.filter(([kind]) => kind === "save").length, 0);
  } finally { await app.unmount(); }
});

test("visual choices survive the text tab and reach the verified PNG without changing commercial facts", async () => {
  const photographed = { ...ready, product: { ...product, imageUrl: "https://example.com/burger.webp" } };
  const app = await fixture({ campaigns: [photographed], api: { get: async (...args) => { app.calls.push(["verify", ...args]); return photographed; } } });
  try {
    await click(app.button("Meus kits") ?? app.element.querySelectorAll(".mkt-tabs button")[1]); await click(app.button("Abrir kit"));
    await click([...app.element.querySelectorAll(".mkt-template-card")].find(button => button.textContent.includes(t("marketing.artStyles.spotlight"))));
    await app.panel("adjustments");
    await click(app.element.querySelector(`.mkt-palette-options button[aria-label="${t("marketing.art.palettes.citrus")}"]`));
    await click([...app.element.querySelectorAll(".mkt-format-options button")].find(button => button.textContent.includes("1200")));
    await click(app.element.querySelector(".mkt-photo-controls summary"));
    await input(app.element.querySelectorAll("input[type=range]")[0], "77");
    await input(app.element.querySelectorAll("input[type=range]")[1], "23");
    await click(app.button(t("marketing.art.centerPhoto")));
    assert.deepEqual([...app.element.querySelectorAll("input[type=range]")].map(input => input.value), ["50", "50"]);
    await click(app.element.querySelector(`button[aria-label="${t("marketing.art.undo")}"]`));
    assert.deepEqual([...app.element.querySelectorAll("input[type=range]")].map(input => input.value), ["77", "23"], "undo restores the crop before an explicit center action");
    await click(app.element.querySelector(".mkt-qr-option input"));
    await app.panel("text");
    assert.equal(app.element.querySelector(".mkt-copy-field textarea").value, ready.kit.caption);
    await app.panel("models");
    assert.equal(app.element.querySelector(".mkt-canvas-toolbar strong").textContent, t("marketing.artStyles.spotlight"));
    const before = app.calls.length;
    await click(app.button("Baixar PNG"));
    const output = app.calls.slice(before);
    assert.equal(output[0][0], "verify", "server authority is checked before exporting the chosen composition");
    // Preview renders may finish after download. Identify the export by the
    // server verification's lifetime signal rather than incidental timer order.
    const render = output.find(entry => entry[0] === "render" && entry[3] === output[0][3]);
    assert.ok(render, "the exported PNG belongs to the verified operation");
    assert.equal(render[2], "banner"); assert.equal(render[4], false); assert.equal(render[5], "spotlight");
    assert.deepEqual(render[6], { palette: "citrus", photoFocus: { x: 77, y: 23 }, showQr: false });
    assert.equal(render[1].headline, ready.kit.headline); assert.equal(render[1].price, product.priceLabel);
    assert.equal(render[1].shareUrl, ready.shareUrl);
    const downloads = output.filter(([kind]) => kind === "download");
    assert.equal(downloads.length, 1); assert.equal(downloads[0][2], "banner");
    assert.ok(output.indexOf(render) > 0 && output.indexOf(render) < output.indexOf(downloads[0]),
      "verification precedes the export renderer and the single download");
    assert.equal(app.calls.filter(([kind]) => kind === "save" || kind === "transition").length, 0, "visual controls do not mutate or reapprove commercial data");
  } finally { await app.unmount(); }
});

test("an export waiting for verification cannot download into a replacement branch", async () => {
  const pending = deferred();
  const app = await fixture({ campaigns: [ready], api: { get: async () => pending.promise } });
  try {
    await click(app.button("Meus kits") ?? app.element.querySelectorAll(".mkt-tabs button")[1]); await click(app.button("Abrir kit"));
    await click(app.button("Baixar PNG"));
    assert.equal(app.element.querySelector(".mkt-format-options").disabled, true);
    await app.switchBranch("B");
    await act(async () => pending.resolve(ready)); await flush();
    assert.equal(app.calls.filter(([kind]) => kind === "download").length, 0);
    assert.equal(app.element.querySelector(".mkt-artwork-editor"), null);
    assert.ok(app.element.querySelector(".mkt-objectives"));
  } finally { await app.unmount(); }
});

test("a new kit adopts its channel format while reopening the same kit preserves visual choices", async () => {
  const feed = { ...ready, channel: "instagram_feed" };
  const app = await fixture({ campaigns: [feed] });
  try {
    await click(app.button("Meus kits") ?? app.element.querySelectorAll(".mkt-tabs button")[1]); await click(app.button("Abrir kit"));
    assert.match(app.element.querySelector(".mkt-format-options [aria-pressed=true]").textContent, /1080 × 1080/);
    await click([...app.element.querySelectorAll(".mkt-format-options button")].find(button => button.textContent.includes("1200")));
    await click(app.button("Meus kits") ?? app.element.querySelectorAll(".mkt-tabs button")[1]); await click(app.button("Abrir kit"));
    assert.match(app.element.querySelector(".mkt-format-options [aria-pressed=true]").textContent, /1200 × 628/);
  } finally { await app.unmount(); }
});

test("undo restores design choices without reapproving edits to the campaign message", async () => {
  const app = await fixture({ campaigns: [ready] });
  const control = key => app.element.querySelector(`button[aria-label="${t(`marketing.art.${key}`)}"]`);
  try {
    await click(app.button("Meus kits") ?? app.element.querySelectorAll(".mkt-tabs button")[1]); await click(app.button("Abrir kit"));
    await app.panel("adjustments");
    await click(app.element.querySelector(`.mkt-palette-options button[aria-label="${t("marketing.art.palettes.citrus")}"]`));
    await click(control("undo"));
    assert.equal(app.element.querySelector(".mkt-palette-options [aria-pressed=true]").getAttribute("aria-label"), t("marketing.art.palettes.signature"));
    await click(control("redo"));
    assert.equal(app.element.querySelector(".mkt-palette-options [aria-pressed=true]").getAttribute("aria-label"), t("marketing.art.palettes.citrus"));
    await app.editMessage();
    assert.ok(app.element.querySelector(".mkt-form"), "Text panel has a direct path to editing the underlying message");
    await input(app.element.querySelector("input[maxlength]"), "Novo nome do kit");
    await click(app.button(t("marketing.save")));
    assert.equal(app.button("Baixar PNG").disabled, true);
    await click(control("undo"));
    assert.equal(app.button("Baixar PNG").disabled, true, "visual undo does not restore old commercial approval");
    assert.ok(app.element.querySelector(".mkt-review input"));
    assert.equal(app.calls.filter(([kind]) => kind === "transition").length, 0);
  } finally { await app.unmount(); }
});

test("double save sends one command; explicit retry reuses the exact idempotency key", async () => {
  const delayed = deferred(); const keys = []; let attempt = 0;
  const app = await fixture({ api: { save: async (_token, _campaign, _input, options) => { keys.push(options.idempotencyKey); if (++attempt === 1) return delayed.promise; return draft; } } });
  try {
    await app.toDetails();
    await click(app.button(t("marketing.save")));
    await click(app.button(t("marketing.save")));
    assert.equal(keys.length, 1);
    await act(async () => delayed.reject(new Error("synthetic network failure"))); await flush();
    await click(app.button(t("marketing.save")));
    assert.equal(keys.length, 2); assert.equal(keys[1], keys[0]);
  } finally { await app.unmount(); }
});

test("authorization transition aborts a pending mutation and does not render its late result", async () => {
  const delayed = deferred(); let signal;
  const app = await fixture({ api: { save: async (_t, _c, _i, options) => { signal = options.signal; return delayed.promise; } } });
  try {
    await app.toDetails(); await click(app.button(t("marketing.save")));
    await app.block(); assert.equal(signal.aborted, true);
    await act(async () => delayed.resolve(draft)); await flush();
    assert.equal(app.element.querySelector(".mkt-artwork-editor"), null);
    assert.match(app.element.textContent, /confirmação da sessão/);
  } finally { await app.unmount(); }
});

test("changing branch discards editor identity and ignores the old response", async () => {
  const delayed = deferred();
  const app = await fixture({ api: { save: async () => delayed.promise } });
  try {
    await app.toDetails(); await click(app.button(t("marketing.save")));
    await app.switchBranch("B");
    await act(async () => delayed.resolve(draft)); await flush();
    assert.equal(app.element.querySelector(".mkt-artwork-editor"), null);
    assert.ok(app.element.querySelector(".mkt-objectives"));
  } finally { await app.unmount(); }
});

test("results permission is required before requesting any report", async () => {
  const app = await fixture({ campaigns: [ready] });
  try {
    await click(app.element.querySelectorAll(".mkt-tabs button")[2]);
    assert.match(app.element.textContent, /permissão de visualizar relatórios/);
    assert.equal(app.calls.filter(([kind]) => kind === "results").length, 0);
  } finally { await app.unmount(); }
});

test("real result values are called associated orders rather than paid revenue", async () => {
  const app = await fixture({ campaigns: [ready], props: { canViewResults: true } });
  try {
    await click(app.element.querySelectorAll(".mkt-tabs button")[2]);
    await input(app.element.querySelector(".mkt-result-select select"), ready.id);
    assert.equal(app.calls.filter(([kind]) => kind === "results").length, 1);
    assert.match(app.element.querySelector(".mkt-results").textContent, /Valor dos pedidos associados/);
    assert.match(app.element.textContent, /Não provam que ela causou a venda/);
  } finally { await app.unmount(); }
});

test("expired campaign and absent promotion coupon cannot enable export or readiness", async () => {
  const app = await fixture({ campaigns: [{ ...ready, objective: "promotion", endsAt: "2020-01-01T00:00:00Z" }] });
  try {
    await click(app.button("Meus kits") ?? app.element.querySelectorAll(".mkt-tabs button")[1]); await click(app.button("Abrir kit"));
    assert.equal(app.button("Baixar PNG").disabled, true);
    await click(app.element.querySelector(".mkt-review input"));
    assert.equal(app.button("Preparar kit para usar").disabled, true);
    assert.match(app.element.textContent, /Prazo encerrado/);
  } finally { await app.unmount(); }
});

test("combo workflow only offers existing combos and gives an honest empty state", async () => {
  const app = await fixture();
  try {
    await click(app.element.querySelector(".mkt-objective--combo"));
    assert.equal(app.element.querySelector(".mkt-product"), null);
    assert.match(app.element.textContent, /somente os combos já cadastrados/);
  } finally { await app.unmount(); }
});

test("unsaved work requires an explicit discard before importing a menu", async () => {
  let imports = 0;
  const app = await fixture({ props: { onImportMenu: () => imports++ } });
  try {
    await app.toDetails(); await click(app.button("Trazer meu cardápio"));
    assert.equal(imports, 0); assert.ok(app.element.querySelector(".mkt-leave"));
    assert.equal(document.activeElement.textContent, "Continuar editando");
    await click(app.button("Descartar alterações")); assert.equal(imports, 1);
  } finally { await app.unmount(); }
});

test("export failure keeps the saved kit and provides a text-only alternative", async () => {
  const app = await fixture({ campaigns: [ready], marketingPng: async () => { throw new Error("CORS"); } });
  try {
    await click(app.button("Meus kits") ?? app.element.querySelectorAll(".mkt-tabs button")[1]); await click(app.button("Abrir kit"));
    await click(app.button("Baixar PNG"));
    assert.match(app.element.querySelector("[role=alert]").textContent, /arte só com texto/);
    assert.ok(app.element.querySelector(".mkt-artwork-editor"));
    assert.equal(app.calls.filter(([kind]) => kind === "download").length, 0);
  } finally { await app.unmount(); }
});

test("a font loading failure explains a connection retry without blaming the product photo", async () => {
  const app = await fixture({ campaigns: [ready], marketingPng: async () => { throw new Error("fonts"); } });
  try {
    await click(app.button("Meus kits") ?? app.element.querySelectorAll(".mkt-tabs button")[1]); await click(app.button("Abrir kit"));
    await click(app.button("Baixar PNG"));
    assert.equal(app.element.querySelector("[role=alert]").textContent, t("marketing.fontsError"));
    assert.equal(app.calls.filter(([kind]) => kind === "download").length, 0);
    assert.ok(app.element.querySelector(".mkt-artwork-editor"));
    assert.equal(app.button("Baixar PNG").disabled, false, "the saved ready kit can be retried");
  } finally { await app.unmount(); }
});

test("unavailable catalog is not rendered as an empty successful catalog", async () => {
  const app = await fixture({ api: { context: async () => { throw Error("synthetic unavailable"); } } });
  try { assert.equal(app.element.querySelector("[data-remote-state]").dataset.remoteState, "failed"); assert.equal(app.element.querySelector(".mkt-objectives"), null); }
  finally { await app.unmount(); }
});

test("failed reads never certify empty data; a complete successful retry reports its real timestamp", async () => {
  let attempts = 0; const states = [];
  const app = await fixture({ props: { onRemoteStateChange: (...args) => states.push(args) }, api: {
    context: async () => { if (++attempts === 1) throw new FixtureApiError(503); return { ...context, products: [] }; },
  } });
  try {
    assert.equal(app.element.querySelector("[data-remote-state]").dataset.remoteState, "unavailable");
    assert.deepEqual(states.at(-1), ["unavailable", 0]);
    assert.equal(app.element.querySelector(".mkt-empty"), null);
    await click(app.element.querySelector(".remote-data-state button"));
    assert.equal(app.element.querySelector("[data-remote-state]").dataset.remoteState, "ready-empty");
    assert.equal(states.at(-1)[0], "ready-empty"); assert.ok(states.at(-1)[1] > 0);
  } finally { await app.unmount(); }
  assert.deepEqual(states.at(-1), [null, 0], "the shell must stop observing an unmounted workspace");
});

test("an initial permission verdict hides the workspace without a retry loop", async () => {
  const states = [];
  const app = await fixture({ props: { onRemoteStateChange: (...args) => states.push(args) }, api: {
    list: async () => { throw new FixtureApiError(403); },
  } });
  try {
    assert.equal(app.element.querySelector("[data-remote-state]").dataset.remoteState, "forbidden");
    assert.equal(app.element.querySelector("button"), null);
    assert.equal(app.element.querySelector(".mkt-studio"), null);
    assert.deepEqual(states.at(-1), ["forbidden", 0]);
  } finally { await app.unmount(); }
});

test("offline and failed refetches preserve the same dirty editor DOM until authority is confirmed", async () => {
  let reads = 0; const failed = deferred(); const recovered = deferred(); const states = [];
  const app = await fixture({ props: { onRemoteStateChange: (...args) => states.push(args) }, api: {
    context: async () => ++reads === 1 ? context : reads === 2 ? failed.promise : recovered.promise,
  } });
  try {
    await app.toDetails(); const title = app.element.querySelector('input[maxlength="100"]');
    await input(title, "Meu rascunho ainda não salvo");
    const confirmedAt = states.at(-1)[1];
    await act(async () => window.dispatchEvent(new Event("offline"))); await flush();
    assert.equal(states.at(-1)[0], "offline-stale");
    assert.ok(app.element.querySelector(".remote-data-content[inert]"));
    await click(app.element.querySelector(".remote-data-state button"));
    await act(async () => window.dispatchEvent(new Event("online"))); await flush();
    assert.equal(states.at(-1)[0], "stale-refetch");
    await act(async () => failed.reject(new FixtureApiError(503))); await flush();
    assert.deepEqual(states.at(-1), ["stale-refetch", confirmedAt]);
    assert.equal(app.element.querySelector('input[maxlength="100"]'), title);
    assert.equal(title.value, "Meu rascunho ainda não salvo");
    await click(app.element.querySelector(".remote-data-state button"));
    await act(async () => recovered.resolve(context)); await flush();
    assert.equal(states.at(-1)[0], "ready");
    assert.equal(app.element.querySelector('input[maxlength="100"]'), title);
    assert.equal(title.value, "Meu rascunho ainda não salvo");
    assert.equal(app.element.querySelector(".remote-data-content[inert]"), null);
    assert.equal(app.calls.filter(([kind]) => kind === "save").length, 0);
  } finally { await app.unmount(); }
});

test("revoked read access hides cached data while leaving explicit draft discard accessible", async () => {
  let reads = 0; let proceeded = 0;
  const app = await fixture({ api: { context: async () => { if (++reads > 1) throw new FixtureApiError(403); return context; } } });
  try {
    await app.toDetails();
    await act(async () => window.dispatchEvent(new Event("offline"))); await flush();
    await click(app.element.querySelector(".remote-data-state button"));
    assert.equal(app.element.querySelector("[data-remote-state]").dataset.remoteState, "forbidden");
    assert.equal(app.element.querySelector(".mkt-form"), null);
    assert.equal(app.element.querySelector(".remote-data-state button"), null);
    const { requestWorkspaceNavigation } = loadComponent("ui/workspace-navigation.ts");
    await act(async () => requestWorkspaceNavigation(() => proceeded++)); await flush();
    assert.ok(app.element.querySelector(".mkt-leave"));
    await click(app.button("Descartar alterações")); assert.equal(proceeded, 1);
  } finally { await app.unmount(); }
});

test("selected report failures preserve observations, propagate to Data, and 403 offers no retry", async () => {
  let reads = 0; const delayed = deferred(); const states = [];
  const app = await fixture({ campaigns: [ready], props: { canViewResults: true, onRemoteStateChange: (...args) => states.push(args) }, api: {
    results: async () => {
      reads++; if (reads === 1) return { ordersCreated: 2, associatedOrderValueCents: 5780, note: "Dado confirmado" };
      if (reads === 2) return delayed.promise;
      throw new FixtureApiError(403);
    },
  } });
  try {
    await click(app.element.querySelectorAll(".mkt-tabs button")[2]);
    await input(app.element.querySelector(".mkt-result-select select"), ready.id);
    const content = app.element.querySelector(".mkt-results");
    await click(app.button("Meus kits") ?? app.element.querySelectorAll(".mkt-tabs button")[1]);
    await click(app.element.querySelectorAll(".mkt-tabs button")[2]);
    assert.equal(states.at(-1)[0], "stale-refetch");
    assert.match(app.element.querySelector(".mkt-results").textContent, /Dado confirmado/);
    await act(async () => delayed.reject(new FixtureApiError(503))); await flush();
    assert.equal(states.at(-1)[0], "stale-refetch");
    assert.equal(app.element.querySelector(".mkt-results").textContent, content.textContent);
    await click(app.element.querySelector('[data-surface="marketing-results"] .remote-data-state button'));
    assert.equal(states.at(-1)[0], "forbidden");
    assert.equal(app.element.querySelector('[data-surface="marketing-results"] button'), null);
    assert.equal(app.element.querySelector(".mkt-results"), null);
    await click(app.element.querySelectorAll(".mkt-tabs button")[0]);
    assert.equal(states.at(-1)[0], "ready", "a report-only denial does not hide the permitted editor");
  } finally { await app.unmount(); }
});

test("catalog drift discovered before export prevents downloading an obsolete ready kit", async () => {
  const app = await fixture({ campaigns: [ready], api: { get: async () => ({ ...ready, readyForUse: false, shareUrl: null, warnings: ["O preço mudou."] }) } });
  try {
    await click(app.button("Meus kits") ?? app.element.querySelectorAll(".mkt-tabs button")[1]); await click(app.button("Abrir kit"));
    await click(app.button("Baixar PNG"));
    assert.equal(app.calls.filter(([kind]) => kind === "download").length, 0);
    assert.equal(app.button("Baixar PNG").disabled, true);
    assert.match(app.element.textContent, /Confira e salve/);
  } finally { await app.unmount(); }
});

test("a 403 during final export verification revokes the cached kit without download or retry", async () => {
  const states = [];
  const app = await fixture({ campaigns: [ready], props: { onRemoteStateChange: (...args) => states.push(args) },
    api: { get: async () => { throw new FixtureApiError(403); } } });
  try {
    await click(app.button("Meus kits") ?? app.element.querySelectorAll(".mkt-tabs button")[1]); await click(app.button("Abrir kit"));
    await click(app.button("Baixar PNG"));
    assert.equal(app.calls.filter(([kind]) => kind === "download").length, 0);
    assert.equal(states.at(-1)[0], "forbidden");
    assert.equal(app.element.querySelector(".mkt-artwork-editor"), null);
    assert.equal(app.element.querySelector(".remote-data-state button"), null);
  } finally { await app.unmount(); }
});

test("late report response cannot replace another selected campaign", async () => {
  const old = deferred();
  const second = { ...ready, id: "second", title: "Outra campanha" };
  const app = await fixture({ campaigns: [ready, second], props: { canViewResults: true }, api: {
    results: async (_token, id) => id === ready.id ? old.promise : { attribution: "OBSERVATIONAL", ordersCreated: 9, associatedOrderValueCents: 12345, note: "Second result" },
  } });
  try {
    await click(app.element.querySelectorAll(".mkt-tabs button")[2]);
    await input(app.element.querySelector(".mkt-result-select select"), ready.id);
    await input(app.element.querySelector(".mkt-result-select select"), second.id);
    await act(async () => old.resolve({ ordersCreated: 999, associatedOrderValueCents: 999999, note: "Obsolete result" })); await flush();
    assert.match(app.element.querySelector(".mkt-results").textContent, /Second result/);
    assert.doesNotMatch(app.element.textContent, /Obsolete result/);
  } finally { await app.unmount(); }
});

test("sidebar navigation waits for the same explicit discard as local navigation", async () => {
  const app = await fixture(); let proceeded = 0;
  try {
    await app.toDetails();
    const { requestWorkspaceNavigation } = loadComponent("ui/workspace-navigation.ts");
    await act(async () => requestWorkspaceNavigation(() => proceeded++)); await flush();
    assert.equal(proceeded, 0); assert.ok(app.element.querySelector(".mkt-leave"));
    await click(app.button("Descartar alterações")); assert.equal(proceeded, 1);
  } finally { await app.unmount(); }
});

test("version conflict preserves local edits until an explicit reload decision", async () => {
  const app = await fixture({ campaigns: [draft], api: {
    save: async () => { throw new FixtureApiError(409); },
    get: async () => ({ ...draft, version: 7, title: "Versão de outra pessoa" }),
  } });
  try {
    await click(app.button("Meus kits") ?? app.element.querySelectorAll(".mkt-tabs button")[1]); await click(app.button("Abrir kit"));
    await app.editMessage();
    await input(app.element.querySelector(".mkt-form input"), "Minha edição local");
    await click(app.button(t("marketing.save")));
    assert.equal(app.element.querySelector(".mkt-form input").value, "Minha edição local");
    assert.equal(app.button(t("marketing.save")).disabled, true);
    await click(app.button("Reabrir versão salva"));
    assert.ok(app.element.querySelector(".mkt-leave"));
    await click(app.button("Descartar alterações"));
    assert.equal(app.element.querySelector(".mkt-form input").value, "Versão de outra pessoa");
    assert.equal(app.button(t("marketing.save")).disabled, false);
  } finally { await app.unmount(); }
});

const model = loadComponent("components/marketing/marketing-model.ts");
test("reloading changed branch timezone preserves the original campaign instants on the next save", async () => {
  let reads = 0; let writes = 0; let saved;
  const timed = { ...draft, startsAt: "2026-11-01T21:30:00.000Z" };
  const app = await fixture({ campaigns: [timed], api: {
    context: async () => ++reads === 1 ? context : { ...context, store: { ...context.store, timeZone: "UTC" } },
    get: async () => timed,
    save: async (_token, _campaign, input) => { if (++writes === 1) throw new FixtureApiError(409); saved = input; return { ...timed, ...input }; },
  } });
  try {
    await click(app.button("Meus kits") ?? app.element.querySelectorAll(".mkt-tabs button")[1]); await click(app.button("Abrir kit"));
    await app.editMessage(); await click(app.button(t("marketing.save")));
    await click(app.button("Reabrir versão salva"));
    assert.equal(app.element.querySelector('input[type="datetime-local"]').value, "2026-11-01T21:30");
    await click(app.button(t("marketing.save"))); assert.equal(saved.startsAt, timed.startsAt);
  } finally { await app.unmount(); }
});
test("an ineligible saved coupon remains explicit and cannot be silently saved as removed", async () => {
  const app = await fixture({ campaigns: [{ ...draft, objective: "promotion", couponId: "expired-coupon", coupon: null }] });
  try {
    await click(app.button("Meus kits") ?? app.element.querySelectorAll(".mkt-tabs button")[1]); await click(app.button("Abrir kit")); await app.editMessage();
    const selected = [...app.element.querySelectorAll("select")].find((element) => element.value === "expired-coupon");
    assert.ok(selected); assert.match(selected.selectedOptions[0].textContent, /indisponível/);
    await click(app.button(t("marketing.save"))); assert.equal(app.calls.filter(([kind]) => kind === "save").length, 0);
    assert.match(app.element.querySelector("[role=alert]").textContent, /cupom disponível/);
  } finally { await app.unmount(); }
});
test("dates use the store zone rather than the operator's computer zone", () => {
  assert.equal(model.marketingInstant("2026-10-26T18:30", "America/Sao_Paulo"), "2026-10-26T21:30:00.000Z");
  assert.equal(model.marketingLocalDate("2026-10-26T21:30:00Z", "America/Sao_Paulo"), "2026-10-26T18:30");
  assert.throws(() => model.marketingInstant("2026-02-30T12:00", "America/Sao_Paulo"));
  assert.throws(() => model.marketingInstant("2026-03-08T02:30", "America/New_York"));
  assert.throws(() => model.marketingInstant("2026-11-01T01:30", "America/New_York"));
});
test("quantity and dates reject coercion and never invent a price", () => {
  const form = { ...model.emptyMarketingForm(), productId: product.id };
  for (const quantityLimit of ["0", "-1", "1.5", "1e3", "Infinity"]) assert.throws(() => model.marketingInput({ ...form, quantityLimit }, context));
  const result = model.marketingInput({ ...form, quantityLimit: "20" }, context);
  assert.equal(result.quantityLimit, 20); assert.equal(Object.hasOwn(result, "priceCents"), false);
  assert.throws(() => model.marketingInput({ ...form, startsAt: "2026-10-27T12:00", endsAt: "2026-10-26T12:00" }, context));
});
function urlWithSyntheticCredentials(value) {
  const url = new URL(value);
  url.username = "synthetic-user";
  url.password = "synthetic-password";
  return url.href;
}

test("untrusted image/link protocols and credentials never enter rendering", () => {
  for (const value of ["javascript:alert(1)", "data:image/svg+xml,x", urlWithSyntheticCredentials("https://example.com/x"), "http://example.com/x", "/relative"]) assert.equal(model.marketingHttpsUrl(value), null);
  assert.equal(model.marketingHttpsUrl("https://example.com/photo.webp"), "https://example.com/photo.webp");
});
test("HTTP share links are local-only and development-only; photos remain HTTPS-only", () => {
  for (const host of ["localhost", "127.0.0.1", "[::1]"]) {
    const value = `http://${host}:5174/pedir/casa?mc=synthetic`;
    assert.equal(model.marketingPublicLink(value, true), value);
    assert.equal(model.marketingPublicLink(value, false), null);
    assert.equal(model.marketingPublicLink(value), null);
    assert.equal(model.marketingHttpsUrl(value), null);
  }
  for (const value of ["http://example.com/pedir", "http://localhost.example.com/x", "http://127.0.0.2/x", urlWithSyntheticCredentials("http://localhost/x"), urlWithSyntheticCredentials("https://example.com/x"), "javascript:alert(1)"])
    for (const development of [false, true]) assert.equal(model.marketingPublicLink(value, development), null);
  assert.equal(model.marketingPublicLink("https://example.com/pedir", false), "https://example.com/pedir");
});
test("the development workspace exposes a ready local menu link while production does not", async () => {
  const local = { ...ready, shareUrl: "http://localhost:5174/pedir/casa?mc=synthetic" };
  for (const development of [false, true]) {
    const app = await fixture({ development, campaigns: [local] });
    try {
      await click(app.button("Meus kits") ?? app.element.querySelectorAll(".mkt-tabs button")[1]); await click(app.button("Abrir kit"));
      await app.panel("text");
      assert.equal(app.element.querySelector(".mkt-link input")?.value ?? null, development ? local.shareUrl : null);
    } finally { await app.unmount(); }
  }
});
test("all marketing copy has a matching English key", () => {
  const en = loadComponent("i18n/locales/parts/en-US.marketing.ts").default;
  const keys = (value, prefix = "") => Object.entries(value).flatMap(([key, child]) => typeof child === "object" ? keys(child, `${prefix}${key}.`) : [`${prefix}${key}`]);
  assert.deepEqual(keys(messages).sort(), keys(en).sort());
});
