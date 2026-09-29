import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

for (const positive of [true, false]) {
  test(`Leaflet collects obsolete pin snapshots with mounted markers: ${positive ? "former listener positive control" : "isolated listeners"}`, () => {
    const child = spawnSync(
      process.execPath,
      [
        "--expose-gc",
        fileURLToPath(
          new URL(
            "./testing/leaflet-selection-retention-child.mjs",
            import.meta.url,
          ),
        ),
        ...(positive ? ["--positive-control"] : []),
      ],
      { encoding: "utf8", timeout: 60_000, windowsHide: true },
    );
    assert.equal(child.error, undefined, child.error?.message);
    assert.equal(child.status, 0, `${child.stdout}\n${child.stderr}`);
    const result = JSON.parse(child.stdout.trim().split("\n").at(-1));
    assert.equal(result.positive, positive);
    console.log(JSON.stringify(result));
  });
}
