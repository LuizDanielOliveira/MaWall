import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("rotation runbook inventories every executable rewrap target", () => {
  const root = new URL("../../", import.meta.url);
  const source = readFileSync(
    new URL("services/api/src/secrets/secret-rewrap.service.ts", root),
    "utf8",
  );
  const registry = source
    .split("export const REWRAP_TARGETS = [")[1]
    ?.split("] as const;")[0];
  assert.ok(registry, "executable inventory not found");
  const targets = [...registry.matchAll(/'([A-Za-z]+\.[A-Za-z]+)'/gu)].map(
    (m) => m[1],
  );
  const runbook = readFileSync(
    new URL("docs/secrets-master-key-rotation.md", root),
    "utf8",
  );
  const inventory = runbook
    .split("<!-- rewrap-targets:start -->")[1]
    ?.split("<!-- rewrap-targets:end -->")[0];
  const documented = [
    ...(inventory ?? "").matchAll(/`([A-Za-z]+\.[A-Za-z]+)`/gu),
  ].map((m) => m[1]);
  assert.deepEqual(documented.sort(), targets.sort());
});
