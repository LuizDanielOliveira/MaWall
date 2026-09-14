import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const script = join(projectRoot, "scripts/check-salon-studio-console.mjs");

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), "mawall studio & launcher-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

test("studio build launches the inherited pnpm with literal arguments and preserves failure", (t) => {
  const directory = fixture(t);
  const cli = join(directory, "pnpm & fixture.cjs");
  writeFileSync(cli, `
    console.log('STUDIO_LAUNCH_PROBE:' + JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd() }));
    process.exitCode = 19;
  `);
  const result = spawnSync(process.execPath, [script], {
    cwd: directory,
    // No pnpm on PATH: this must execute the inherited CLI, never a global shim.
    env: { PATH: directory, SystemRoot: process.env.SystemRoot ?? "", npm_execpath: cli },
    encoding: "utf8",
    timeout: 10_000,
    shell: false,
    windowsHide: true,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 1);
  const probe = result.stdout.match(/^STUDIO_LAUNCH_PROBE:(.+)$/mu);
  assert.ok(probe, result.stderr);
  assert.deepEqual(JSON.parse(probe[1]), {
    args: ["exec", "vite", "build", "--config", "vite.studio.config.ts"],
    cwd: join(projectRoot, "apps", "web"),
  });
  assert.match(result.stderr, /STUDIO_BUILD_FAILED: status=19, signal=none/u);
  assert.doesNotMatch(result.stdout, /PASS salao/u);
});

test("studio reports a launcher failure without treating an unstarted build as success", {
  skip: process.platform !== "win32",
}, (t) => {
  const directory = fixture(t);
  const result = spawnSync(process.execPath, [script], {
    cwd: directory,
    env: {
      PATH: directory,
      SystemRoot: process.env.SystemRoot ?? "",
      ComSpec: join(directory, "missing-command.exe"),
    },
    encoding: "utf8",
    timeout: 10_000,
    shell: false,
    windowsHide: true,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /STUDIO_BUILD_LAUNCH_FAILED: ENOENT/u);
  assert.doesNotMatch(result.stdout, /PASS salao/u);
});
