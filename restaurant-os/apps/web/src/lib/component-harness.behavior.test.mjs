import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { loadComponent } from "./test-support/component-harness.mjs";

test("an explicit boundary stub also owns nested relative imports of that file", () => {
  const directory = mkdtempSync(join(tmpdir(), "mawall-component-boundary-"));
  try {
    mkdirSync(join(directory, "nested"));
    const entry = join(directory, "entry.ts");
    writeFileSync(entry, 'export { answer } from "./nested/consumer";');
    writeFileSync(
      join(directory, "nested", "consumer.ts"),
      'export { answer } from "./boundary";',
    );
    writeFileSync(
      join(directory, "nested", "boundary.ts"),
      'throw new Error("REAL_BOUNDARY_EXECUTED"); export const answer = 0;',
    );

    assert.equal(
      loadComponent(entry, { "./nested/boundary": { answer: 42 } }).answer,
      42,
    );
    assert.throws(() => loadComponent(entry), /REAL_BOUNDARY_EXECUTED/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
