import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const workflow = await readFile(
  new URL("../../../.github/workflows/ci.yml", import.meta.url),
  "utf8",
);

test("CI executa os contratos operacionais novos antes do candidato de release", () => {
  for (const command of [
    "pnpm check:production-observability",
    "pnpm test:db-backup",
    "pnpm test:synthetic-monitor",
    "pnpm test:external-watchdog",
  ]) {
    assert.equal(workflow.includes(command), true, command);
  }
});
