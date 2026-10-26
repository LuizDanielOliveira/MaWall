import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { React, click, loadComponent, mount, waitFor } from "./test-support/component-harness.mjs";
import { readImportJournal, writeImportJournal } from "./marketing-import-journal.js";

const { marketingImportScope } = loadComponent("lib/marketing-import-scope.ts");
const operator = { id: "operator-a", tenantId: "tenant-a", branchId: "branch-a" };
const receipt = {
  key: "11111111-1111-4111-8111-111111111111", startedAt: 1000, status: "uncertain",
  payload: { name: "Burger revisado", priceCents: 2890, type: "SIMPLE", isActive: false, isAvailable: false },
};
function storage() {
  const values = new Map();
  return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
}
function read(store, user) { return readImportJournal(store, marketingImportScope(user), 2000); }

test("journal: two operators in the same branch never share receipts", () => {
  const store = storage();
  writeImportJournal(store, marketingImportScope(operator), [receipt]);
  assert.equal(read(store, operator)[0].payload.name, receipt.payload.name);
  assert.deepEqual(read(store, { ...operator, id: "operator-b" }), []);
  assert.deepEqual(read(store, { ...operator, tenantId: "tenant-b" }), []);
  assert.deepEqual(read(store, { ...operator, branchId: "branch-b" }), []);
});

test("journal: reload, token refresh and renewed authorization preserve the same actor's receipt", () => {
  const store = storage();
  writeImportJournal(store, marketingImportScope({ ...operator, token: "old", sessionVersion: 19, authorizationIdentity: 8 }), [receipt]);
  const restored = { ...JSON.parse(JSON.stringify(operator)), token: "new", sessionVersion: 1, authorizationIdentity: 0, permissions: ["product.manage"] };
  assert.equal(read(store, restored)[0].key, receipt.key);
  assert.equal(read(store, restored)[0].status, "uncertain");
});

test("journal: support is partitioned by session, actor and subject, apart from ordinary access", () => {
  const support = { ...operator, supportSession: { id: "support-1", actorUserId: "support-a", subjectUserId: operator.id } };
  const store = storage();
  writeImportJournal(store, marketingImportScope(support), [receipt]);
  assert.equal(read(store, structuredClone(support)).length, 1);
  assert.deepEqual(read(store, operator), []);
  for (const change of [{ id: "support-2" }, { actorUserId: "support-b" }, { subjectUserId: "operator-b" }]) {
    assert.deepEqual(read(store, { ...support, supportSession: { ...support.supportSession, ...change } }), []);
  }
});

test("journal: legacy epoch keys are neither adopted nor migrated without an actor", () => {
  const store = storage();
  writeImportJournal(store, "tenant-a:branch-a:1:0", [receipt]);
  assert.deepEqual(read(store, operator), []);
  assert.equal(readImportJournal(store, "tenant-a:branch-a:1:0", 2000).length, 1);
  assert.notEqual(marketingImportScope({ ...operator, id: "a:b", tenantId: "c" }), marketingImportScope({ ...operator, id: "a", tenantId: "b:c" }));
});

test("MarketingWorkspace gives the importer the stable scope and remounts it on actor changes", async () => {
  const store = storage();
  writeImportJournal(store, marketingImportScope(operator), [receipt]);
  const { MarketingWorkspace } = loadComponent("features/marketing/MarketingWorkspace.tsx", {
    "react-i18next": { useTranslation: () => ({ t: key => key }) },
    "../../components/marketing/MarketingStudio": {
      MarketingStudio: ({ onImportMenu }) => React.createElement("button", { onClick: onImportMenu }, "import"),
    },
    "../../pages/LoadingPanel": { LoadingPanel: () => null },
    "../../components/marketing-import/MarketingMenuImport": {
      MarketingMenuImport: ({ scopeKey }) => {
        const [entries] = React.useState(() => readImportJournal(store, scopeKey, 2000));
        return React.createElement("output", { "data-journal": scopeKey }, entries.map(entry => entry.payload.name).join(","));
      },
    },
  });
  const props = { token: "token-a", branchId: operator.branchId, importIdentity: operator, authorizationFingerprint: "auth-a", canImport: true, canViewResults: false };
  const view = await mount(MarketingWorkspace, props);
  try {
    await click(view.element.querySelector("button"));
    await waitFor(() => view.element.querySelector("output"));
    const first = view.element.querySelector("output");
    assert.equal(first.textContent, receipt.payload.name);
    await view.render({ ...props, token: "refreshed", importIdentity: { ...operator } });
    assert.equal(view.element.querySelector("output"), first);
    await view.render({ ...props, importIdentity: { ...operator, id: "operator-b" }, authorizationFingerprint: "auth-b" });
    assert.equal(view.element.querySelector("output").textContent, "");
    assert.notEqual(view.element.querySelector("output"), first);
  } finally { await view.unmount(); }
});

test("Dashboard forwards the authenticated identity instead of an ephemeral journal scope", () => {
  const source = readFileSync(new URL("../pages/OperationalDashboard.tsx", import.meta.url), "utf8");
  const marketing = source.slice(source.indexOf('case "marketing":'), source.indexOf('case "ai":'));
  assert.match(marketing, /return token && user/);
  assert.match(marketing, /importIdentity=\{user\}/);
  assert.doesNotMatch(marketing, /scopeKey=\{keepAliveIdentity\}/);
  assert.match(marketing, /key=\{keepAliveIdentity\}/, "ephemeral remount still tracks authorization/session changes");
});
