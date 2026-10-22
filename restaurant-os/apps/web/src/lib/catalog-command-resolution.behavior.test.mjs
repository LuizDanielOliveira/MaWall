import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { React, click, input, loadComponent, mount, waitFor } from "./test-support/component-harness.mjs";
const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
const prefix = "integrations.center.commandResolution.";
const command = { id: "command-id", type: "PAUSE_CATALOG_ITEM", externalId: "product", merchantRef: "merchant",
  executionRevision: null, updatedAt: "2026-10-22T12:00:00.000Z", createdAt: "2026-10-22T11:00:00.000Z", lastError: "UNKNOWN", providerRef: null };
const button = (view, name) => [...view.element.querySelectorAll("button")].find((el) => el.textContent === prefix + name);
async function open({ writable = true, failFirst = false, hasMore = false } = {}) {
  const calls = [], lists = [];
  let allowed = writable;
  const api = {
    catalogUncertainCommands: async (_token, publicId, page) => { lists.push({ publicId, page }); return { executionRevision: 3, page, hasMore, items: [command] }; },
    resolveCatalogCommand: async (...args) => { calls.push(args); if (failFirst && calls.length === 1) throw new Error("lost response"); return { id: command.id, status: "ABANDONED" }; },
  };
  const { CatalogCommandResolutionPanel } = loadComponent("components/integrations/CatalogCommandResolutionPanel.tsx", {
    "../../lib/api": { api }, "../../auth/permissions": { usePermissions: () => ({ can: (permission) => permission !== "product.manage" || allowed }) },
    "../../lib/operator-error": { operatorErrorMessage: (_error, _t, fallback) => fallback },
    "../../ui/formatters": { formatDateTime: String },
    "react-i18next": { useTranslation: () => ({ t: (key) => key }) },
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false, gcTime: 0 } } });
  const props = { token: "session", publicId: "public" };
  const view = await mount(CatalogCommandResolutionPanel, props, (child) => React.createElement(QueryClientProvider, { client }, child));
  await waitFor(() => button(view, "review"));
  return { view, calls, lists, close: async () => { await view.unmount(); client.clear(); }, revoke: async () => { allowed = false; await view.render(props); } };
}
async function fill(view) {
  await click(button(view, "review"));
  await input(view.element.querySelector("select"), "NOT_APPLIED");
  const areas = view.element.querySelectorAll("textarea");
  await input(areas[0], "Partner support protocol ABC confirms this request terminated without applying at 12h.");
  await input(areas[1], "Operator confirmed the final outcome");
  await input(view.element.querySelector('input:not([type="checkbox"])'), command.id);
}
test("requires finality acknowledgement as well as evidence, reason and the exact command", async () => {
  const h = await open();
  try {
    await fill(h.view);
    assert.equal(button(h.view, "save").disabled, true);
    await click(h.view.element.querySelector('input[type="checkbox"]'));
    assert.equal(button(h.view, "save").disabled, false);
    await click(button(h.view, "save"));
    await waitFor(() => h.calls.length === 1);
    assert.deepEqual(h.calls[0].slice(0, 3), ["session", "public", command.id]);
    assert.equal(h.calls[0][3].expectedCommandRevision, null);
    assert.equal(h.calls[0][3].expectedExecutionRevision, 3);
    assert.equal(h.calls[0][3].expectedUpdatedAt, command.updatedAt);
    assert.equal(h.calls[0][3].merchantRef, "merchant");
    assert.equal(h.calls[0][3].finalityConfirmed, true);
    await waitFor(() => h.view.element.textContent.includes(prefix + "saved"));
  } finally { await h.close(); }
});
test("retries a lost response with the same idempotency key and body", async () => {
  const h = await open({ failFirst: true });
  try {
    await fill(h.view); await click(h.view.element.querySelector('input[type="checkbox"]'));
    await click(button(h.view, "save"));
    await waitFor(() => h.view.element.querySelector('[role="alert"]'));
    await click(button(h.view, "save")); await waitFor(() => h.calls.length === 2);
    assert.deepEqual(h.calls[0], h.calls[1]);
  } finally { await h.close(); }
});
test("a changed decision after failure receives a fresh intent key", async () => {
  const h = await open({ failFirst: true });
  try {
    await fill(h.view); await click(h.view.element.querySelector('input[type="checkbox"]'));
    await click(button(h.view, "save")); await waitFor(() => h.view.element.querySelector('[role="alert"]'));
    await input(h.view.element.querySelector("select"), "APPLIED");
    await click(button(h.view, "save")); await waitFor(() => h.calls.length === 2);
    assert.notEqual(h.calls[0][4], h.calls[1][4]);
    assert.equal(h.calls[1][3].outcome, "APPLIED");
  } finally { await h.close(); }
});
test("revoking product management removes the open decision form and prevents submission", async () => {
  const h = await open();
  try { await fill(h.view); await h.revoke(); assert.equal(h.view.element.querySelector("form"), null); assert.equal(h.calls.length, 0); }
  finally { await h.close(); }
});
test("paging and reloading discard a stale decision without sending anything", async () => {
  const h = await open({ hasMore: true });
  try {
    await fill(h.view); await click(button(h.view, "next"));
    await waitFor(() => h.lists.some((entry) => entry.page === 2));
    assert.equal(h.view.element.querySelector("form"), null);
    await fill(h.view); await click(button(h.view, "reload"));
    assert.equal(h.view.element.querySelector("form"), null); assert.equal(h.calls.length, 0);
  } finally { await h.close(); }
});
