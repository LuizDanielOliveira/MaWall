import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { React, act, click, deferred, loadComponent, mount, waitFor } from "./test-support/component-harness.mjs";
import { catalogValue, loadCatalogWithParts } from "./locale-catalog.mjs";

const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
const h = React.createElement;
const { ApiError } = loadComponent("lib/api-error.ts");
const t = (key, args) => args ? `${key} ${JSON.stringify(args)}` : key;
let allowed = true, requests = [], respond;
const stubs = {
  "react-i18next": { useTranslation: () => ({ t }) },
  "../../auth/permissions": { usePermissions: () => ({ canAll: () => allowed }) },
  "../../lib/api-error": { ApiError },
  "../../lib/api": { api: { request: async (path, options) => { requests.push({ path, options }); return respond(path, options); } } },
  "../../lib/operator-error": { operatorErrorMessage: (_e, _t, fallback) => fallback },
  "../../ui/formatters": { formatCurrency: (value, currency) => `${currency || "BRL"}:${value}`, formatDateTime: v => v },
  "../../ui/components": { Button: ({ children, variant: _variant, ...props }) => h("button", props, children) },
};
const { DishComparison } = loadComponent("components/brain/DishComparison.tsx", stubs);
const { ChatActionCards } = loadComponent("components/brain/ChatActionCards.tsx", stubs);
const fixture = () => ({ snapshotToken: "signed-synthetic-only", currency: "USD", observedAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 600000).toISOString(), variantes: [
  { indice: 0, nome: "Opção São João", status: "pronta", precoCents: 2000, custoInsumosCents: 2500, contribuicaoParcialCents: -500, cmvPercent: 125, porcoes: 2, dadosFaltantes: [], avisos: ["Estoque baixo"], fontes: ["Receita: revisão local"] },
  { indice: 1, nome: "Opção sem custo", status: "faltam_dados", precoCents: 0, custoInsumosCents: null, contribuicaoParcialCents: null, cmvPercent: null, porcoes: null, dadosFaltantes: ["Custo de ingrediente ausente"], avisos: [], fontes: [] },
] });
const proposed = () => ({ id: "draft-id", actionKey: "menu.create_dish", status: "PROPOSED", titulo: "Novo prato", linhas: ["Recalculado pelo servidor"], avisos: [], expiresAt: new Date(Date.now()+600000).toISOString(), resultado: null, link: null });
function reset() {
  allowed = true; requests = []; respond = async () => proposed();
  Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
}
async function render(tctx, comparison = fixture()) {
  const prepared = [];
  const ui = await mount(DishComparison, { comparison, token: "tok", onPrepared: card => prepared.push(card) });
  tctx.after(() => ui.unmount());
  return { ...ui, prepared };
}

test("comparison preserves negative contribution, zero, unknowns, source and common snapshot", async tctx => {
  reset(); const { element } = await render(tctx);
  assert.match(element.textContent, /USD:-500/);
  assert.match(element.textContent, /USD:0/);
  assert.match(element.textContent, /125%/);
  assert.match(element.textContent, /dishComparison.unknown/);
  assert.match(element.textContent, /Receita: revisão local/);
  assert.match(element.textContent, /dishComparison.partial/);
  assert.match(element.textContent, /dishComparison.basis/);
  assert.equal(element.querySelectorAll("button")[1].disabled, true);
  assert.equal(requests.length, 0);
});

test("selection prepares one draft, never confirms; duplicate clicks stay one request", async tctx => {
  reset(); const gate = deferred(); respond = () => gate.promise;
  const ui = await render(tctx); const button = ui.element.querySelector("button");
  await act(async () => { button.click(); button.click(); });
  assert.equal(requests.length, 1);
  assert.equal(button.disabled, true);
  assert.deepEqual(requests[0].options.body, { snapshotToken: "signed-synthetic-only", indice: 0 });
  assert.ok(requests[0].options.idempotencyKey);
  await act(async () => gate.resolve(proposed()));
  await waitFor(() => ui.prepared.length === 1);
  assert.equal(ui.prepared[0].status, "PROPOSED");
  assert.ok(requests.every(r => !r.path.endsWith("/confirm")));
  assert.match(ui.element.textContent, /dishComparison.next/);
  assert.equal(button.disabled, true);
});

test("uncertain network retry reuses the gesture key; immutable payload is retained", async tctx => {
  reset(); respond = async () => { throw new ApiError("network", 0, null); };
  const ui = await render(tctx); const button = ui.element.querySelector("button");
  await click(button); await waitFor(() => ui.element.querySelector("[role=alert]"));
  await click(button); await waitFor(() => requests.length === 2);
  assert.equal(requests[0].options.idempotencyKey, requests[1].options.idempotencyKey);
  assert.deepEqual(requests[0].options.body, requests[1].options.body);
  assert.equal(ui.prepared.length, 0);
});

for (const status of [401,403,409,410]) test(`HTTP${status} invalidates selection instead of preparing again`, async tctx => {
  reset(); respond = async () => { throw new ApiError("changed", status, null); };
  const ui = await render(tctx); const button = ui.element.querySelector("button");
  await click(button); await waitFor(() => ui.element.querySelector("[role=alert]"));
  assert.equal(button.disabled, true);
  assert.match(ui.element.textContent, /dishComparison.changed/);
  assert.equal(ui.prepared.length, 0);
});

for (const condition of ["expired", "offline", "permissions"]) test(`${condition} keeps comparison read-only`, async tctx => {
  reset(); const comparison = fixture();
  if (condition === "expired") comparison.expiresAt = new Date(Date.now()-1000).toISOString();
  if (condition === "offline") Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
  if (condition === "permissions") allowed = false;
  const ui = await render(tctx, comparison);
  assert.ok([...ui.element.querySelectorAll("button")].every(b => b.disabled));
  assert.equal(requests.length, 0);
});

test("unmount aborts a pending selection and never updates another conversation", async tctx => {
  reset(); const gate = deferred(); respond = () => gate.promise;
  const prepared = [];
  const ui = await mount(DishComparison, { comparison: fixture(), token: "tok", onPrepared: c => prepared.push(c) });
  await click(ui.element.querySelector("button"));
  await ui.unmount();
  assert.equal(requests[0].options.signal.aborted, true);
  await act(async () => gate.resolve(proposed()));
  assert.deepEqual(prepared, []);
});

test("real action cards keep PREVIEW and require a second explicit click on the prepared draft", async tctx => {
  reset();
  respond = async path => path.endsWith("/confirm") ? { ...proposed(), status: "EXECUTED", resultado: "Criado" } : proposed();
  const comparison = { ...proposed(), id: "preview:synthetic", actionKey: "menu.compare_dishes", status: "PREVIEW", comparacao: fixture() };
  function Conversation() {
    const [cards, setCards] = React.useState([comparison]);
    return h(ChatActionCards, { cards, token: "tok", onChange: updated => setCards(old => old.some(c => c.id === updated.id) ? old.map(c => c.id === updated.id ? updated : c) : [...old, updated]) });
  }
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false, gcTime: Infinity } } });
  const ui = await mount(Conversation, {}, child => h(QueryClientProvider, { client }, child));
  tctx.after(async () => { await ui.unmount(); client.clear(); });
  assert.equal(ui.element.querySelectorAll(".bchat-action-confirm").length, 0);
  await click(ui.element.querySelector(".bchat-dish-comparison button"));
  await waitFor(() => ui.element.querySelector(".bchat-action-confirm"));
  assert.equal(ui.element.querySelectorAll(".bchat-action.is-preview").length, 1);
  assert.equal(ui.element.querySelectorAll(".bchat-action.is-proposed").length, 1);
  assert.equal(requests.length, 1);
  await click(ui.element.querySelector(".bchat-action-confirm"));
  await waitFor(() => ui.element.querySelector(".bchat-action.is-executed"));
  assert.equal(requests[1].path, "/assistant/chat/actions/draft-id/confirm");
});

test("pt/en explain partial contribution and separate preparation from confirmation", async () => {
  for (const lang of ["pt-BR", "en-US"]) {
    const catalog = await loadCatalogWithParts(lang, ["brain"]);
    for (const key of ["partial", "next", "expired", "changed", "permission", "failed", "invalidResponse"]) assert.ok(catalogValue(catalog, `brain.dishComparison.${key}`));
  }
});
