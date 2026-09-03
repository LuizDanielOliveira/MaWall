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

  // `dev` e invocado direto (fora do grafo do turbo), entao continua
  // construindo o Money Core antes de resolver o dist.
  assert.equal(
    packageJson.scripts.predev,
    "pnpm --filter @restaurant-os/money-core build",
    "predev must compile Money Core before the menu resolves its dist exports",
  );
  // `build` e invocado direto pelo Railway E pelo turbo. No turbo, `^build` ja
  // construiu o Money Core, e reconstrui-lo em paralelo com os outros
  // consumidores e a corrida de #184; o construtor guardado por TURBO_HASH
  // constroi fora do turbo e pula dentro dele.
  assert.equal(
    packageJson.scripts.prebuild,
    "node ../../scripts/build-injected-deps.mjs @restaurant-os/money-core",
    "prebuild must compile Money Core through the TURBO_HASH-guarded builder",
  );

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
