import assert from "node:assert/strict";
import test from "node:test";
import { React, act, click, deferred, input, loadComponent, mount, waitFor } from "./test-support/component-harness.mjs";
import { catalogValue, loadCatalogWithParts } from "./locale-catalog.mjs";
const h = React.createElement;
const { ApiError } = loadComponent("lib/api-error.ts");
const { HANDOFF_PERMISSIONS, handoffSnapshotReady, handoffDestinationValid } = loadComponent("lib/shift-handoff.ts");
let allowed = true, requests = [], respond, online = true;
const { ShiftHandoff } = loadComponent("components/brain/ShiftHandoff.tsx", {
  "react-i18next": { useTranslation: () => ({ t: (key, vars) => `${key}${vars ? JSON.stringify(vars) : ""}` }) },
  "../../auth/permissions": { usePermissions: () => ({ canAll: () => allowed }) },
  "../../lib/api": { api: { request: async (path, options) => { requests.push({ path, options }); return respond(path, options); } } },
  "../../lib/api-error": { ApiError },
  "../../ui/formatters": { formatDateTime: value => value },
  "../../ui/components/Button": { Button: ({ children, variant: _v, size: _s, ...props }) => h("button", props, children) },
  "../remote-data/use-online-status": { useOnlineStatus: () => online },
  "./ShiftDrawer": { ShiftDrawer: ({ children }) => h("section", {}, children) },
});
function snapshot() { return { schemaVersion: 1, version: "a".repeat(64), observedAt: new Date(Date.now()-100).toISOString(), freshUntil: new Date(Date.now()+300000).toISOString(), domains: [
  { key: "money", status: "known", reason: null, sources: ["bills"], items: [{ id: "bill1", label: "Conta pendente", status: "OPEN", sourceRef: "bill:1", destination: { section: "billing", entityId: "bill1" }, responsible: { kind: "role", ref: "cashier" } }] },
  { key: "delivery", status: "known", reason: null, sources: ["delivery"], items: [] },
  { key: "production", status: "known", reason: null, sources: ["kitchen"], items: [] },
] }; }
const context = () => ({ schemaVersion: 1, snapshot: snapshot(), recentReceipts: [] });
function receipt() { return { id: "receipt1", schemaVersion: 1, createdAt: new Date().toISOString(), createdBy: "actor-author", receivedAt: null, receivedBy: null, expiresAt: new Date(Date.now()+86400000).toISOString(), retentionUntil: new Date(Date.now()+30*86400000).toISOString(), status: "pending", snapshot: snapshot(), notes: [], currentVersion: "a".repeat(64), changedSinceSnapshot: false, snapshotFresh: true }; }
function reset() { allowed = true; online = true; requests = []; respond = async path => path === "/shifts/handoff/context" ? context() : receipt(); }
const button = (root, key) => [...root.querySelectorAll("button")].find(n => n.textContent === "brain.handoff." + key);
async function render(ctx) { const sources = []; const props = { token: "test", onClose() {}, canOpenSource: () => true, onOpenSource: target => { sources.push(target); return true; } }; const ui = await mount(ShiftHandoff, props); ctx.after(() => ui.unmount()); return { ...ui, props, sources }; }

test("confirmed context keeps references, responsibility, exact version, timestamps and unknown separate from zero", async ctx => {
  reset(); const data = context(); data.snapshot.domains[1].status = "unknown"; respond = async () => data;
  const ui = await render(ctx);
  assert.match(ui.element.textContent, /bill:1/); assert.match(ui.element.textContent, /cashier/); assert.match(ui.element.textContent, /brain.handoff.basis/);
  assert.match(ui.element.textContent, /brain.handoff.unknown/);
  assert.equal(ui.element.textContent.match(/brain.handoff.emptyAtReading/g)?.length, 1);
  assert.equal(button(ui.element, "save").disabled, true);
  assert.equal(button(ui.element, "openSource").disabled, true);
});
test("only selected bounded notes are submitted; no source mutation; acknowledgement remains separate", async ctx => {
  reset(); const ui = await render(ctx);
  await click(button(ui.element, "addNote")); await input(ui.element.querySelector("textarea"), "  Conferir louça  ");
  await click(button(ui.element, "addNote")); await input(ui.element.querySelectorAll("textarea")[1], "Não compartilhar");
  await click(ui.element.querySelectorAll('input[type="checkbox"]')[1]);
  assert.equal(ui.element.querySelector("textarea").maxLength, 500);
  await click(button(ui.element, "save"));
  const writes = requests.filter(r => r.options.method === "POST"); assert.equal(writes.length, 1);
  assert.equal(writes[0].path, "/shifts/handoff");
  assert.deepEqual(writes[0].options.body, { snapshotVersion: "a".repeat(64), notes: [{ domain: "money", text: "Conferir louça" }] });
  assert.ok(writes[0].options.idempotencyKey);
  assert.match(ui.element.textContent, /brain.handoff.status.pending/); assert.ok(button(ui.element, "receive"));
  assert.equal(ui.element.querySelectorAll(".shift-handoff__history button").length, 1, "new receipt appears without reloading or claiming an empty history");
});
test("duplicate save clicks do not create duplicate requests", async ctx => {
  reset(); const pending = deferred(); respond = async path => path.endsWith("context") ? context() : pending.promise;
  const ui = await render(ctx); const save = button(ui.element, "save");
  await act(async () => { save.click(); save.click(); });
  assert.equal(requests.filter(r => r.options.method === "POST").length, 1);
  await act(async () => pending.resolve(receipt()));
});
test("uncertain save retains idempotency across explicit recheck and unchanged notes", async ctx => {
  reset(); respond = async path => { if (path.endsWith("context")) return context(); throw new ApiError("network", 0, null); };
  const ui = await render(ctx); await click(button(ui.element, "save"));
  assert.equal(button(ui.element, "save").disabled, true);
  await click(button(ui.element, "refresh")); await click(button(ui.element, "save"));
  const writes = requests.filter(r => r.options.method === "POST"); assert.equal(writes.length, 2); assert.equal(writes[0].options.idempotencyKey, writes[1].options.idempotencyKey);
});
test("source navigation rechecks the entire version and uses the canonical current target", async ctx => {
  reset(); const ui = await render(ctx); await click(button(ui.element, "openSource"));
  assert.equal(requests.length, 2); assert.equal(ui.sources.length, 1); assert.deepEqual(ui.sources[0], { section: "billing", entityId: "bill1" });
});
test("source drift blocks navigation and preserves original receipt reading", async ctx => {
  reset(); const ui = await render(ctx); respond = async () => ({ ...context(), snapshot: { ...snapshot(), version: "b".repeat(64) } });
  await click(button(ui.element, "openSource"));
  assert.equal(ui.sources.length, 0); assert.match(ui.element.textContent, /brain.handoff.changed/); assert.equal(button(ui.element, "save").disabled, true);
  assert.equal(ui.element.querySelector("code").title, "a".repeat(64));
});
for (const status of [401, 403]) test(`HTTP${status} invalidates displayed authority without claiming zero`, async ctx => {
  reset(); const ui = await render(ctx); respond = async () => { throw new ApiError("denied", status, null); };
  await click(button(ui.element, "refresh")); assert.match(ui.element.textContent, /brain.handoff.permission/); assert.match(ui.element.textContent, /brain.handoff.unknown/);
  assert.equal(button(ui.element, "save"), undefined); assert.doesNotMatch(ui.element.textContent, /brain.handoff.emptyAtReading/);
});
test("offline, missing permission and expired reading never submit", async ctx => {
  reset(); const expired = context(); expired.snapshot.freshUntil = new Date(Date.now()-1).toISOString(); respond = async () => expired;
  const ui = await render(ctx); assert.equal(button(ui.element, "save").disabled, true);
  online = false; await ui.render(ui.props); assert.match(ui.element.textContent, /brain.handoff.offline/);
  allowed = false; await ui.render(ui.props); assert.match(ui.element.textContent, /brain.handoff.permission/);
  assert.equal(requests.filter(r => r.options.method === "POST").length, 0);
});
test("history reopens immutable receipt and ack records actor receipt only", async ctx => {
  reset(); respond = async path => path.endsWith("context") ? { ...context(), recentReceipts: [receipt()] } : path.endsWith("acknowledge") ? { ...receipt(), status: "received", receivedAt: new Date().toISOString(), receivedBy: "actor-next" } : receipt();
  const ui = await render(ctx); await click(ui.element.querySelector(".shift-handoff__history button"));
  await click(button(ui.element, "receive"));
  const writes = requests.filter(r => r.options.method === "POST"); assert.equal(writes.length, 1); assert.equal(writes[0].path, "/shifts/handoff/receipt1/acknowledge"); assert.equal(writes[0].options.body, undefined);
  assert.match(ui.element.textContent, /brain.handoff.status.received/); assert.match(ui.element.textContent, /actor-ne/); assert.equal(button(ui.element, "receive"), undefined);
  assert.match(ui.element.querySelector(".shift-handoff__history").textContent, /brain.handoff.status.received/);
});
test("server409 on ack requires new handoff rather than changing source states", async ctx => {
  reset(); const ui = await render(ctx); await click(button(ui.element, "save")); respond = async () => { throw new ApiError("changed", 409, null); };
  await click(button(ui.element, "receive")); assert.equal(button(ui.element, "receive").disabled, true); assert.match(ui.element.textContent, /brain.handoff.changed/);
  assert.ok(requests.every(r => r.path.startsWith("/shifts/handoff")));
});
test("source drift returned immediately after create is visible and blocks actions before reopening history", async ctx => {
  reset(); respond = async path => path.endsWith("context") ? context() : { ...receipt(), changedSinceSnapshot: true, currentVersion: "b".repeat(64) };
  const ui = await render(ctx); await click(button(ui.element, "save"));
  assert.match(ui.element.textContent, /brain.handoff.changed/);
  assert.equal(button(ui.element, "receive").disabled, true);
  assert.equal(button(ui.element, "openSource").disabled, true);
});
test("unmount aborts pending request and late response cannot navigate or leak state", async () => {
  reset(); const gate = deferred(); respond = () => gate.promise;
  const ui = await mount(ShiftHandoff, { token: "test", onClose() {}, canOpenSource: () => true, onOpenSource: () => { assert.fail("unmounted navigation"); } });
  const signal = requests[0].options.signal; await ui.unmount(); assert.equal(signal.aborted, true); await act(async () => gate.resolve(context()));
});
test("transport readiness refuses missing domains, malformed version and arbitrary destination", () => {
  assert.equal(handoffSnapshotReady(snapshot(), Date.now()), true);
  assert.equal(handoffSnapshotReady({ ...snapshot(), domains: [] }, Date.now()), false);
  assert.equal(handoffSnapshotReady({ ...snapshot(), version: "bad" }, Date.now()), false);
  assert.equal(handoffDestinationValid({ section: "https://evil.invalid", entityId: "1" }), false);
  assert.equal(handoffDestinationValid({ section: "reports", entityId: "1" }), false);
  assert.equal(handoffDestinationValid({ section: "reports", entityId: "1", report: "gateway" }), true);
  assert.equal(handoffDestinationValid({ section: "delivery" }), true);
  assert.ok(HANDOFF_PERMISSIONS.includes("bill.payment.register"));
});
test("both loaded catalogs explain receipt boundary, unknowns, retention and receipt actions", async () => {
  for (const locale of ["pt-BR", "en-US"]) {
    const catalog = await loadCatalogWithParts(locale, ["brain"]);
    for (const key of ["title", "boundary", "unknown", "offline", "retention", "receive", "changed", "responsible.courier"]) assert.ok(catalogValue(catalog, "brain.handoff." + key));
  }
});
