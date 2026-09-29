import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// Evaluate the actual route key rather than reimplementing its identity rule.
// The mounted draft tests separately prove clear() cancels deferred gestures.
const dashboard = readFileSync(
  new URL("../pages/OperationalDashboard.tsx", import.meta.url),
  "utf8",
);
const route = dashboard.slice(dashboard.indexOf("<RoutesDeliveries"));
const expression = route.match(/key=\{(`[^`]+`)\}/)?.[1];
assert.ok(expression, "delivery must expose its React reconciliation boundary");
const readKey = new Function(
  "user",
  "sessionVersion",
  "authorizationIdentity",
  "authorizationRevision",
  "token",
  `"use strict"; return (${expression});`,
);
const base = {
  user: { id: "operator-a", tenantId: "tenant-a", branchId: "branch-a" },
  sessionVersion: 1,
  authorizationIdentity: 1,
  authorizationRevision: 1,
  token: "cookie",
};
const key = (state) =>
  readKey(
    state.user,
    state.sessionVersion,
    state.authorizationIdentity,
    state.authorizationRevision,
    state.token,
  );

test("delivery drafts stay mounted on an unchanged authorization refresh", () => {
  assert.equal(
    key({ ...base, user: { ...base.user }, authorizationRevision: 40 }),
    key(base),
  );
});

test("same-branch cookie sessions cannot inherit another session or authorization draft", () => {
  for (const patch of [
    { sessionVersion: 2 },
    { authorizationIdentity: 2 },
    { user: { ...base.user, tenantId: "tenant-b" } },
    { user: { ...base.user, branchId: "branch-b" } },
  ])
    assert.notEqual(key({ ...base, ...patch }), key(base));
  assert.match(
    dashboard,
    /\{[^}]*sessionVersion[^}]*authorizationIdentity[^}]*\}\s*=\s*useAuth\(\)/,
  );
});
