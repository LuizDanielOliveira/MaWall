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

  // `dev` e `build` sao invocados direto (fora do grafo do turbo), entao
  // continuam construindo o Money Core antes de resolver o dist.
  for (const lifecycle of ["predev", "prebuild"]) {
    assert.equal(
      packageJson.scripts[lifecycle],
      "pnpm --filter @restaurant-os/money-core build",
      `${lifecycle} must compile Money Core before the menu resolves its dist exports`,
    );
  }

  // `typecheck` e `test` rodam dentro do turbo, que ja constroi as dependencias
  // (`dependsOn: ["^build"]`). Um hook aqui reconstruiria o mesmo pacote em
  // paralelo com os outros consumidores e o `clean-dist` de um apagava o dist
  // que o outro estava lendo (a corrida pnpm/turbo de 03/09/2026). Para a
  // invocacao direta existe `build:packages` na raiz.
  for (const lifecycle of ["pretypecheck", "pretest"]) {
    assert.equal(
      packageJson.scripts[lifecycle],
      undefined,
      `${lifecycle} would race the turbo graph; the dependency build lives in turbo.json and build:packages`,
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
