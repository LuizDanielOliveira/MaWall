import { test } from "node:test";
import assert from "node:assert/strict";
import { hasTenantBranchIndex } from "../lib/tenant-index-contract.mjs";

for (const declaration of [
  "@@id([tenantId, branchId])",
  "@@index([tenantId, branchId, capturedAt, id])",
  "@@unique([tenantId, branchId, id])",
]) {
  test(`accepts scoped left prefix: ${declaration}`, () => {
    assert.equal(hasTenantBranchIndex(declaration), true);
  });
}
for (const declaration of [
  "@@id([branchId, tenantId])",
  "@@id([tenantId, id])",
  "@@index([tenantId, branchIdSuffix])",
  "@@unique([id, tenantId, branchId])",
  "tenantId String\nbranchId String",
]) {
  test(`rejects missing or reordered scope prefix: ${declaration}`, () => {
    assert.equal(hasTenantBranchIndex(declaration), false);
  });
}
