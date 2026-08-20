import { readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { spawnSync } from "node:child_process";

const testDirectory = resolve(import.meta.dirname, "../test");
const tests = (await readdir(testDirectory))
  .filter(
    (name) => name.endsWith(".test.mjs") && !name.endsWith(".runtime.test.mjs"),
  )
  .sort()
  .map((name) => resolve(testDirectory, name));

if (tests.length === 0) throw new Error("WATCHDOG_UNIT_TESTS_NOT_FOUND");

const result = spawnSync(process.execPath, ["--test", ...tests], {
  cwd: resolve(import.meta.dirname, ".."),
  env: process.env,
  stdio: "inherit",
});

if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
