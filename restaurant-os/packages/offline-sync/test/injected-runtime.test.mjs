import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const workspaceRoot = resolve(packageRoot, "../..");
const expectedSourceSha256 = createHash("sha256")
  .update(await readFile(resolve(packageRoot, "src/index.ts")))
  .digest("hex");

const consumers = ["apps/web", "services/api"];

async function assertRealInjectedCopy() {
  const tempRoot = await mkdtemp(resolve(tmpdir(), "offline-sync-injected-"));
  const installedPackage = resolve(
    tempRoot,
    "consumer/node_modules/@restaurant-os/offline-sync",
  );
  try {
    await mkdir(dirname(installedPackage), { recursive: true });
    await cp(packageRoot, installedPackage, {
      recursive: true,
      filter(source) {
        return !source.split(/[\\/]/u).includes("node_modules");
      },
    });
    await writeFile(
      resolve(tempRoot, "consumer/package.json"),
      '{"private":true,"type":"module"}\n',
      "utf8",
    );

    for (const mode of ["esm", "cjs"]) {
      const code =
        mode === "esm"
          ? 'console.log(import.meta.resolve("@restaurant-os/offline-sync")); await import("@restaurant-os/offline-sync");'
          : 'console.log(require.resolve("@restaurant-os/offline-sync")); require("@restaurant-os/offline-sync");';
      const args =
        mode === "esm" ? ["--input-type=module", "-e", code] : ["-e", code];
      const result = spawnSync(process.execPath, args, {
        cwd: resolve(tempRoot, "consumer"),
        encoding: "utf8",
        env: { ...process.env, NODE_OPTIONS: "" },
      });
      assert.equal(
        result.status,
        0,
        `copied package ${mode}: ${result.stderr}`,
      );
      assert.match(
        result.stdout.trim().replaceAll("\\", "/"),
        new RegExp(
          `/node_modules/@restaurant-os/offline-sync/dist/${mode}/index\\.js$`,
        ),
      );
    }
  } finally {
    await rm(tempRoot, { force: true, recursive: true });
  }
}

function runConsumer(consumer, mode) {
  const cwd = resolve(workspaceRoot, consumer);
  const code =
    mode === "esm"
      ? [
          'const resolved = import.meta.resolve("@restaurant-os/offline-sync");',
          'const value = await import("@restaurant-os/offline-sync");',
          'if (typeof value.createOfflineQueue !== "function") process.exit(90);',
          "console.log(JSON.stringify({ resolved }));",
        ].join("\n")
      : [
          'const resolved = require.resolve("@restaurant-os/offline-sync");',
          'const value = require("@restaurant-os/offline-sync");',
          'if (typeof value.createOfflineQueue !== "function") process.exit(91);',
          "console.log(JSON.stringify({ resolved }));",
        ].join("\n");
  const args =
    mode === "esm" ? ["--input-type=module", "-e", code] : ["-e", code];
  const result = spawnSync(process.execPath, args, {
    cwd,
    encoding: "utf8",
    env: { ...process.env, NODE_OPTIONS: "" },
  });
  assert.equal(
    result.status,
    0,
    `${consumer} ${mode} import failed:\n${result.stderr || result.stdout}`,
  );
  return JSON.parse(result.stdout.trim()).resolved;
}

function resolvedPackageRoot(resolved) {
  const path = resolved.startsWith("file:")
    ? fileURLToPath(resolved)
    : resolved;
  return resolve(dirname(path), "../..");
}

for (const consumer of consumers) {
  test(`${consumer} importa o pacote injetado compilado em ESM e CJS`, async () => {
    const esmResolved = runConsumer(consumer, "esm");
    const cjsResolved = runConsumer(consumer, "cjs");

    assert.match(esmResolved.replaceAll("\\", "/"), /\/dist\/esm\/index\.js$/);
    assert.match(cjsResolved.replaceAll("\\", "/"), /\/dist\/cjs\/index\.js$/);
    assert.doesNotMatch(esmResolved, /\/src\/|\\src\\|\.ts$/);
    assert.doesNotMatch(cjsResolved, /\/src\/|\\src\\|\.ts$/);

    for (const resolved of [esmResolved, cjsResolved]) {
      const manifest = JSON.parse(
        await readFile(
          resolve(resolvedPackageRoot(resolved), "dist/build-manifest.json"),
          "utf8",
        ),
      );
      assert.equal(
        manifest.sourceSha256,
        expectedSourceSha256,
        `${consumer} resolved an injected package built from stale source`,
      );
    }
  });
}

test("copia fisica injetada importa somente artefatos dist no Node 22", async () => {
  await assertRealInjectedCopy();
});
