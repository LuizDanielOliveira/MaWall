import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const packageJson = JSON.parse(
  await readFile(new URL("./package.json", import.meta.url), "utf8"),
);
const [menuViteConfig, webViteConfig] = await Promise.all([
  readFile(new URL("./vite.config.ts", import.meta.url), "utf8"),
  readFile(new URL("../web/vite.config.ts", import.meta.url), "utf8"),
]);

test("all menu entrypoints build the canonical Money Core dependency first", () => {
  assert.equal(
    packageJson.dependencies["@restaurant-os/money-core"],
    "workspace:*",
  );

  for (const lifecycle of ["predev", "prebuild", "pretypecheck", "pretest"]) {
    assert.equal(
      packageJson.scripts[lifecycle],
      "pnpm --filter @restaurant-os/money-core build",
      `${lifecycle} must compile Money Core before the menu resolves its dist exports`,
    );
  }
});

test("both browser bundles transform the injected CommonJS Money Core workspace", () => {
  for (const [surface, config] of [
    ["menu", menuViteConfig],
    ["web", webViteConfig],
  ]) {
    assert.match(
      config,
      /commonjsOptions:\s*\{[\s\S]*include:\s*\[\/node_modules\/,\s*\/packages\[\\\\\/\]money-core\[\\\\\/\]\//,
      `${surface} must transform the injected workspace path, not only node_modules`,
    );
  }
});
