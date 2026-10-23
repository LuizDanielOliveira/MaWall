import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { React, act, click, input, loadComponent, mount, waitFor } from "./test-support/component-harness.mjs";

const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider, onlineManager } = require("@tanstack/react-query");
const h = React.createElement;
const t = key => key;
const i18n = { __esModule: true, default: { t, language: "pt-BR" } };
const formatting = loadComponent("ui/formatters.ts", { "../i18n": i18n });
formatting.configureFormatting({ locale: "pt-BR", currency: "BRL", timeZone: "America/Sao_Paulo" });
const product = () => ({ id: "dish", name: "Original", description: "Original description", categoryId: "cat", kitchenStationId: null, type: "SERVICE", sku: "SKU", tags: ["Original"], builderKind: "NONE", priceCents: 1200, costCents: 500, preparationTimeMinutes: 5, imageUrl: null, galleryImageUrls: [], videoUrl: null, isActive: true, isAvailable: true, updatedAt: "2026-10-13T12:00:00Z", modifierGroups: [] });
const category = () => ({ id: "cat", name: "Category", sortOrder: 0, isActive: true, publicNote: "Original note", isFeatured: false, updatedAt: "2026-10-13T12:00:00Z" });

async function fixture({ width = 1280 } = {}) {
  window.history.replaceState(null, "", "/app/menu");
  Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
  window.dispatchEvent(new window.Event("online"));
  onlineManager.setOnline(true);
  const media = new Map();
  const matches = query => query.includes("min-width") ? width >= Number(query.match(/\d+/)[0]) : query.includes("max-width") ? width <= Number(query.match(/\d+/)[0]) : false;
  window.matchMedia = query => {
    if (!media.has(query)) {
      const listeners = new Set();
      media.set(query, { get matches() { return matches(query); }, addEventListener: (_, fn) => listeners.add(fn), removeEventListener: (_, fn) => listeners.delete(fn), listeners });
    }
    return media.get(query);
  };
  window.HTMLElement.prototype.getClientRects = function () { return this.isConnected ? [{ width: 1, height: 1 }] : []; };
  globalThis.getComputedStyle = element => new Proxy(window.getComputedStyle(element), { get: (target, key) => key === "scrollbarGutter" ? "stable" : Reflect.get(target, key) });
  const authCore = loadComponent("lib/authorization-session.ts");
  const draftModule = loadComponent("app/menu-resize-draft.ts", { "../lib/authorization-session": authCore });
  const AuthContext = React.createContext(null);
  let auth = { token: "cookie", initializing: false, recoveryCodes: null, sessionVersion: 1, authorizationIdentity: 1, authorizationRevision: 1, user: { id: "operator", tenantId: "tenant", branchId: "branch", roles: ["owner"], permissions: ["product.view", "product.manage"] } };
  authCore.advanceAuthenticationTransition(auth.user);
  let products = [product()], categories = [category()], pauseRead = null, failRead = false, pauseWrite = null;
  const writes = [], reads = [];
  let lateUpload;
  const api = {
    products: async () => { reads.push("products"); if (pauseRead) await pauseRead; if (failRead) throw Error("synthetic read failure"); return products; },
    categories: async () => { reads.push("categories"); if (pauseRead) await pauseRead; if (failRead) throw Error("synthetic read failure"); return categories; },
    kitchenStations: async () => [], modifierGroups: async () => [],
  };
  const { MenuCenter } = loadComponent("components/menu/MenuCenter.tsx", {
    "react-i18next": { useTranslation: () => ({ t, i18n: { language: "pt-BR" } }) },
    "../../i18n": i18n, "../i18n": i18n, "../../ui/formatters": formatting,
    "../../lib/api": { api, apiFetch: async (path, options) => { writes.push({ path, ...options }); if (pauseWrite) await pauseWrite; return { ...product(), ...options.body }; } },
    "../../lib/authorization-session": authCore,
    "../../auth/use-auth": { AuthContext, useAuth: () => auth },
    "../../app/menu-resize-draft": draftModule,
    "../remote-data/RemoteDataGroup": { RemoteDataGroup: ({ children }) => children },
    "../../lib/image-probe": { useImageProbe: () => ({ status: "idle" }) },
    "./ProductPhotoBrief": { ProductPhotoBrief: () => null },
    "./ProductRecipePanel": { ProductRecipePanel: () => null },
    "../modifiers/ProductModifierGroupsPanel": { ProductModifierGroupsPanel: () => null },
    "./ProductMediaUpload": { ProductMediaUpload: ({ onUploaded }) => { lateUpload = onUploaded; return null; } },
  });
  const props = { token: "cookie", canView: true, canManage: true, canViewInventory: false, canManageInventory: false, realtimeActive: true };
  let mounts = 0, unmounts = 0, loads = 0;
  function Dashboard() {
    React.useEffect(() => { mounts++; return () => { unmounts++; }; }, []);
    return h(AuthContext.Provider, { value: auth }, h(MenuCenter, { ...props, canManage: auth.user?.permissions.includes("product.manage") }));
  }
  const { App } = loadComponent("app/App.tsx", {
    "../auth/use-auth": { useAuth: () => auth },
    "./menu-resize-draft": draftModule,
    "./use-effective-feature-flags": { useEffectiveFeatureFlags: () => ({ status: "ready", flags: {}, releaseCapabilities: {}, isEnabled: () => false }) },
    "../i18n": { withLocalePart: (_part, loader) => loader },
    "../lib/should-warm-modules": { shouldWarmModules: () => false },
    "../components/boot/RestaurantBootScreen": { RestaurantBootScreen: () => h("p", { "data-boot": true }, "boot") },
    "../components/errors/SafeErrorBoundary": { SafeErrorBoundary: ({ children }) => children },
    "../components/layout/SmallScreenGate": { SmallScreenGate: () => h("p", { "data-gate": true }, "phone gate") },
    "../components/errors/SectionAccessDenied": { SectionAccessDenied: () => h("p", { "data-denied": true }, "denied") },
    "../auth/LoginPage": { LoginPage: () => h("p", { "data-login": true }, "login") },
    get "../pages/OperationalDashboard"() { loads++; return { OperationalDashboard: Dashboard }; },
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity, staleTime: 30_000 } } });
  const view = await mount(App, {}, child => h(QueryClientProvider, { client }, child));
  if (width >= 768) await waitFor(() => view.element.querySelector(".mw-row"));
  return {
    ...view, writes, reads, authCore, counts: () => ({ mounts, unmounts, loads }),
    async resize(next) { await act(async () => { width = next; Object.defineProperty(window, "innerWidth", { configurable: true, value: width }); for (const mq of media.values()) for (const fn of mq.listeners) fn(); }); },
    async editAndCollapse(element, value) { await act(async () => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), "value").set.call(element, value);
      element.dispatchEvent(new window.Event("input", { bubbles: true }));
      width = 390;
      Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
      for (const mq of media.values()) for (const fn of mq.listeners) fn();
    }); },
    async route(path) { await act(async () => { window.history.pushState(null, "", path); window.dispatchEvent(new window.Event("restaurant-os:dashboard-navigation")); window.dispatchEvent(new window.PopStateEvent("popstate")); }); },
    async replace(change) { auth = { ...auth, ...change, user: change.user === null ? null : { ...auth.user, ...(change.user ?? {}) } }; authCore.advanceAuthenticationTransition(auth.user); await view.render({}); },
    async offline() { Object.defineProperty(navigator, "onLine", { configurable: true, value: false }); await act(async () => window.dispatchEvent(new window.Event("offline"))); },
    setProducts: next => { products = next; }, setCategories: next => { categories = next; },
    setReadFailure: value => { failRead = value; },
    pauseReads() { let resolve; pauseRead = new Promise(done => { resolve = done; }); return async () => { pauseRead = null; await act(async () => resolve()); }; },
    pauseWrites() { let resolve; pauseWrite = new Promise(done => { resolve = done; }); return async () => { pauseWrite = null; await act(async () => resolve()); }; },
    uploadCallback: () => lateUpload,
    async unmount() { await view.unmount(); client.clear(); },
  };
}
const form = view => view.element.querySelector(".menu-form-panel form");
const field = (view, key) => [...form(view).querySelectorAll("label")].find(label => label.textContent.trim().startsWith(key))?.querySelector("input,textarea,select");
const submit = view => act(async () => form(view).dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true })));
const openProduct = (view, editing = true) => click(view.element.querySelector(editing ? ".mw-row__actions button" : ".mw-head__actions .is-primary"));
const openCategory = (view, editing = true) => click(view.element.querySelector(editing ? ".mw-rail__edit" : ".mw-rail__new"));
const cycle = async view => { await view.resize(390); assert.equal(form(view), null); assert.ok(view.element.querySelector("[data-gate]")); await view.resize(1280); await waitFor(() => view.element.querySelector(".mw-row")); };

test("first visit at 390 keeps operational loader, menu queries and forms absent", async () => {
  const view = await fixture({ width: 390 });
  try { assert.deepEqual(view.counts(), { loads: 0, mounts: 0, unmounts: 0 }); assert.deepEqual(view.reads, []); assert.equal(form(view), null); }
  finally { await view.unmount(); }
});

for (const kind of ["product", "category"]) test(`${kind}: real App unmounts at 390 and restores raw edits at 1280 with no writes`, async () => {
  const view = await fixture();
  try {
    await (kind === "product" ? openProduct(view) : openCategory(view));
    const edits = kind === "product"
      ? [["menu.productForm.name", "Draft name"], ["menu.productForm.description", "Draft description"], ["menu.productForm.price", "12,"], ["menu.productForm.cost", "bad"], ["menu.productForm.prepTime", ""], ["menu.storefrontFields.tags", "pending tag"], ["menu.productForm.gallery.urlLabel", "https://draft.invalid/unfinished"]]
      : [["menu.categoryForm.name", "Draft category"], ["menu.categoryForm.sortOrder", ""], ["menu.storefrontFields.publicNote", "Draft note"]];
    for (const [key, value] of edits) { assert.ok(field(view, key), key); await input(field(view, key), value); }
    if (kind === "product") {
      await click(form(view).querySelector(".menu-product-tags__add"));
      await input(field(view, "menu.storefrontFields.tags"), "unfinished");
      await input(field(view, "menu.productForm.gallery.urlLabel"), "https://media.invalid/photo.webp");
      await click(form(view).querySelector(".product-gallery__add button"));
      await input(field(view, "menu.productForm.gallery.urlLabel"), "https://draft.invalid/unfinished");
      await click(form(view).querySelector('.menu-form-switches input[type="checkbox"]'));
    } else {
      await click(field(view, "menu.storefrontFields.isFeatured"));
      await click(field(view, "menu.categoryForm.activeLabel"));
    }
    const before = [...form(view).querySelectorAll("input,textarea,select")].map(element => ({ value: element.value, checked: element.checked }));
    await view.resize(390);
    assert.equal(view.counts().unmounts, 1, "the operational component really unmounted");
    const readsAtGate = view.reads.length;
    await view.replace({ authorizationRevision: 9 });
    assert.equal(view.reads.length, readsAtGate, "refresh pulse behind gate never mounts queries");
    await view.resize(1280);
    await waitFor(() => form(view));
    assert.deepEqual([...form(view).querySelectorAll("input,textarea,select")].map(element => ({ value: element.value, checked: element.checked })), before);
    assert.deepEqual(view.writes, []);
    await click(form(view).querySelector('footer button[type="button"]'));
    await click(document.querySelector(".mw-discard .is-danger"));
    await cycle(view);
    assert.equal(form(view), null, "cancel consumes the draft");
  } finally { await view.unmount(); }
});

test("the last input gesture is retained even when the viewport unmount happens in the same turn", async () => {
  const view = await fixture();
  try { await openProduct(view); await view.editAndCollapse(field(view, "menu.productForm.name"), "Last gesture"); assert.equal(form(view), null); await view.resize(1280); await waitFor(() => form(view)); assert.equal(field(view, "menu.productForm.name").value, "Last gesture"); assert.deepEqual(view.writes, []); }
  finally { await view.unmount(); }
});

for (const [name, change] of [
  ["user", { user: { id: "other" } }], ["tenant", { user: { tenantId: "other" } }], ["branch", { user: { branchId: "other" } }],
  ["session", { sessionVersion: 2 }], ["authorization", { authorizationIdentity: 2 }],
  ["revocation", { user: { permissions: ["product.view"] } }], ["logout", { token: null, user: null }],
]) test(`draft cannot survive ${name} while behind the viewport gate`, async () => {
  const view = await fixture();
  try { await openProduct(view); await input(field(view, "menu.productForm.name"), "Scoped draft"); await view.resize(390); await view.replace(change); await view.resize(1280); assert.equal(form(view), null); assert.deepEqual(view.writes, []); }
  finally { await view.unmount(); }
});

test("route departure clears memory even before App rerenders; returning cannot revive it", async () => {
  const view = await fixture();
  try { await openProduct(view); await input(field(view, "menu.productForm.name"), "Private draft"); await view.route("/app/orders"); await view.route("/app/menu"); await cycle(view); assert.equal(form(view), null); }
  finally { await view.unmount(); }
});

test("authentication transition and explicit invalidation clear suspended drafts synchronously", async () => {
  for (const invalidate of [core => core.advanceAuthenticationTransition(), core => core.emitAuthorizationInvalidated()]) {
    const view = await fixture();
    try { await openProduct(view); await view.resize(390); await act(async () => invalidate(view.authCore)); await view.replace({}); await view.resize(1280); assert.equal(form(view), null); }
    finally { await view.unmount(); }
  }
});

for (const kind of ["product", "category"]) test(`${kind}: restored edits wait for fresh data, keep identity and refuse changed records`, async () => {
  const view = await fixture();
  try {
    await (kind === "product" ? openProduct(view) : openCategory(view));
    const name = kind === "product" ? "menu.productForm.name" : "menu.categoryForm.name";
    await input(field(view, name), "Preserved conflict text");
    await view.resize(390); const release = view.pauseReads(); await view.resize(1280); await waitFor(() => form(view));
    assert.equal(form(view).querySelector('[type="submit"]').disabled, true, "cached success is insufficient");
    await submit(view); assert.equal(view.writes.length, 0);
    if (kind === "product") view.setProducts([{ ...product(), updatedAt: "2026-10-13T13:00:00Z" }]); else view.setCategories([]);
    await release(); await waitFor(() => form(view).textContent.includes("menu.draftResume.changed"));
    assert.equal(field(view, name).value, "Preserved conflict text");
    await submit(view); assert.equal(view.writes.length, 0);
  } finally { await view.unmount(); }
});

test("offline or failed revalidation cannot unlock a restored edit", async () => {
  const view = await fixture();
  try { await openProduct(view); await view.resize(390); view.setReadFailure(true); await view.resize(1280); await waitFor(() => form(view)); await view.offline(); assert.equal(form(view).querySelector('[type="submit"]').disabled, true); await submit(view); assert.equal(view.writes.length, 0); }
  finally { await view.unmount(); }
});

test("a confirmed unchanged record resumes one PATCH and consumes its draft on success", async () => {
  const view = await fixture();
  try { await openProduct(view); await input(field(view, "menu.productForm.name"), "Reviewed name"); await cycle(view); await waitFor(() => !form(view).querySelector('[type="submit"]').disabled); await submit(view); await waitFor(() => view.writes.length === 1); assert.equal(view.writes[0].path, "/products/dish"); assert.equal(view.writes[0].method, "PATCH"); await waitFor(() => !form(view)); await cycle(view); assert.equal(form(view), null); }
  finally { await view.unmount(); }
});

test("an interrupted creation is never restored or replayed, including late callbacks", async () => {
  const view = await fixture();
  let release;
  try {
    await openProduct(view, false);
    await input(field(view, "menu.productForm.name"), "New draft");
    await input(field(view, "menu.productForm.prepTime"), "5");
    const lateUpload = view.uploadCallback();
    release = view.pauseWrites(); await submit(view); assert.equal(view.writes.length, 1);
    await view.resize(390); assert.equal(view.writes[0].signal.aborted, true);
    await act(async () => lateUpload?.("https://media.invalid/late.webp"));
    await view.resize(1280); await waitFor(() => view.element.querySelector(".mw-row"));
    assert.equal(form(view), null); await release(); release = null; assert.equal(view.writes.length, 1); assert.equal(form(view), null);
  } finally { if (release) await release(); await view.unmount(); }
});
