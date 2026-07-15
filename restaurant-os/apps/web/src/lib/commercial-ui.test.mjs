import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { clampUsageForAria } from "./commercial-ui.js";

test("keeps progressbar aria-valuenow inside its declared range", () => {
  assert.equal(clampUsageForAria(40, 100), 40);
  assert.equal(clampUsageForAria(140, 100), 100);
  assert.equal(clampUsageForAria(-2, 100), 0);
  assert.equal(clampUsageForAria(40, null), undefined);
});

test("keeps one idempotency key across retries of the same commercial operation", () => {
  const component = readFileSync(new URL("../components/platform/PlatformTenantPanels.tsx", import.meta.url), "utf8");
  assert.match(component, /idempotencyKey: assignOperationKey/);
  assert.match(component, /operationKey: overrideOperationKey/);
  assert.match(component, /setAssignOperationKey\(operationKey\("subscription"\)\)/);
  assert.match(component, /setOverrideOperationKey\(operationKey\("override"\)\)/);
  assert.doesNotMatch(component, /idempotencyKey: operationKey\(/);
});
