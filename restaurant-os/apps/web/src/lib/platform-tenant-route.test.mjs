import assert from "node:assert/strict";
import test from "node:test";
import {
  PLATFORM_TENANT_TABS,
  parsePlatformTenantRoute,
  platformTenantTabPath,
} from "./platform-tenant-route.js";

test("gives every superadmin tenant tab a refresh-safe URL", () => {
  for (const tab of PLATFORM_TENANT_TABS) {
    const pathname = platformTenantTabPath("tenant/a b", tab);
    assert.deepEqual(parsePlatformTenantRoute(pathname), {
      tenantId: "tenant/a b",
      tab,
    });
  }
});

test("does not claim malformed or unrelated platform routes", () => {
  for (const pathname of [
    "/platform",
    "/platform/tenants",
    "/platform/tenants/id",
    "/platform/tenants/id/unknown",
    "/platform/tenants/%E0%A4%A/summary",
    "/platform/tenants/id/summary/extra",
  ]) {
    assert.equal(parsePlatformTenantRoute(pathname), null);
  }
  assert.equal(platformTenantTabPath("", "summary"), "/platform");
});

test("global destinations and list filter URLs are explicit and refresh-safe", async () => {
  const {
    PLATFORM_GLOBAL_PATHS,
    parsePlatformRoute,
    parsePlatformClientFilters,
    platformClientsPath,
  } = await import("./platform-tenant-route.js");
  assert.deepEqual(Object.keys(PLATFORM_GLOBAL_PATHS), [
    "operation",
    "clients",
    "activity",
    "new",
    "outbox",
    "queue",
  ]);
  for (const [kind, path] of Object.entries(PLATFORM_GLOBAL_PATHS))
    assert.deepEqual(parsePlatformRoute(path + "/?ignored=1"), { kind });
  const filters = { q: "Cafe / & #", condition: "blocked", sort: "za" };
  const href = platformClientsPath(filters);
  assert.deepEqual(
    parsePlatformClientFilters(new URL(href, "https://fixture.example").search),
    filters,
  );
  assert.deepEqual(
    parsePlatformClientFilters("?condition=invalid&sort=invalid"),
    { q: "", condition: "all", sort: "az" },
  );
  assert.deepEqual(parsePlatformRoute("/platform/review/delete"), {
    kind: "not-found",
  });
  assert.deepEqual(parsePlatformRoute("/platform/tenants/id/account"), {
    kind: "tenant",
    tenantId: "id",
    tab: "account",
  });
});
