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
    assert.deepEqual(parsePlatformTenantRoute(pathname), { tenantId: "tenant/a b", tab });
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
