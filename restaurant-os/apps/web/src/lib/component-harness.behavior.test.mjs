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

test("stub getters stay lazy, failed loads retry and successful aliases share module identity", async () => {
  const directory = mkdtempSync(join(tmpdir(), "mawall-component-boundary-"));
  try {
    mkdirSync(join(directory, "nested"));
    const entry = join(directory, "entry.ts");
    writeFileSync(
      entry,
      'export const open = () => import("./nested/consumer");',
    );
    writeFileSync(
      join(directory, "nested", "consumer.ts"),
      'export { marker } from "./boundary"; export { marker as alias } from "../nested/boundary";',
    );
    writeFileSync(
      join(directory, "nested", "boundary.ts"),
      'throw new Error("REAL_BOUNDARY_EXECUTED"); export const marker = null;',
    );
    let available = false;
    let loads = 0;
    const stubs = {
      get "./nested/boundary"() {
        loads += 1;
        if (!available) throw new Error("CHUNK_UNAVAILABLE");
        return { marker: {} };
      },
    };
    const component = loadComponent(entry, stubs);
    assert.equal(loads, 0, "registration must not evaluate a lazy getter");
    await assert.rejects(component.open(), /CHUNK_UNAVAILABLE/);
    assert.equal(loads, 1);
    available = true;
    const loaded = await component.open();
    assert.ok(
      loaded.marker,
      "retry must execute the consumer after failed evaluation",
    );
    assert.equal(loaded.marker, loaded.alias);
    assert.equal(
      loads,
      2,
      "one failed attempt and one successful shared module",
    );
    assert.equal((await component.open()).marker, loaded.marker);
    assert.equal(loads, 2);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
