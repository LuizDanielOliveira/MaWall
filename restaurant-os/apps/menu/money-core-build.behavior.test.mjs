import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { relative } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

/*
 * O MONEY CORE NOS DOIS BUNDLES — a configuracao EXECUTADA (auditoria de
 * testes, item 12, fase 2, continuacao).
 *
 * `money-core-build-contract.test.mjs` procurava no texto dos dois
 * `vite.config.ts` a ausencia de `commonjsOptions:`, um `optimizeDeps` com o
 * pacote, e no recorte entre `resolve:` e `envDir:` as cadeias
 * `command === 'build'`, `money-core$/` e o caminho da fonte. Aqui o proprio
 * Vite carrega cada config (`loadConfigFromFile`, o mesmo caminho do `vite
 * build` e do `vite dev`) nos dois comandos, e o objeto resultante e lido:
 * o alias da loja so existe no build, casa so o especificador exato e aponta
 * para a fonte ESM que existe; o servidor de dev das duas superficies
 * pre-empacota o pacote; e nenhum build carrega o bloco morto do Vite 7.
 *
 * Os scripts do `package.json` sao a propria configuracao (valores, nao
 * forma de codigo) e continuam conferidos aqui, como estavam.
 */
const menuRoot = fileURLToPath(new URL(".", import.meta.url));
const webRoot = fileURLToPath(new URL("../web/", import.meta.url));
const moneyCoreSource = fileURLToPath(
  new URL("../../packages/money-core/src/index.ts", import.meta.url),
);
const require = createRequire(import.meta.url);
// No Windows o import() do ESM so aceita URL file://, nao `C:\...`.
const { loadConfigFromFile } = await import(
  pathToFileURL(require.resolve("vite")).href
);

async function viteConfig(root, command) {
  const loaded = await loadConfigFromFile(
    { command, mode: command === "build" ? "production" : "development" },
    `${root}vite.config.ts`,
    root,
    "silent",
  );
  return loaded.config;
}

const aliasesOf = (config) => {
  const alias = config.resolve?.alias ?? [];
  return Array.isArray(alias)
    ? alias
    : Object.entries(alias).map(([find, replacement]) => ({
        find,
        replacement,
      }));
};
const matches = (find, specifier) =>
  find instanceof RegExp ? find.test(specifier) : find === specifier;
const moneyCoreAlias = (config) =>
  aliasesOf(config).filter(({ find }) =>
    matches(find, "@restaurant-os/money-core"),
  );

const packageJson = JSON.parse(
  await readFile(new URL("./package.json", import.meta.url), "utf8"),
);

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

for (const [surface, root] of [
  ["menu", menuRoot],
  ["web", webRoot],
]) {
  test(`${surface}: o dev pre-empacota o Money Core e nenhum build carrega o bloco morto do Vite 7`, async () => {
    const dev = await viteConfig(root, "serve");
    // Sem o pre-empacotamento explicito do link de workspace: "does not
    // provide an export named ..." antes do primeiro render.
    assert.ok(
      dev.optimizeDeps?.include?.includes("@restaurant-os/money-core"),
      `${surface} must keep Money Core in optimizeDeps.include for the dev server`,
    );
    // Vite 8 (Rolldown) converte CommonJS em qualquer caminho:
    // `build.commonjsOptions` virou no-op, e manter o bloco diria ao leitor
    // que algo depende dele.
    const build = await viteConfig(root, "build");
    assert.equal(build.build?.commonjsOptions, undefined);
    assert.equal(dev.build?.commonjsOptions, undefined);
  });
}

test("o build da loja le o Money Core pela FONTE ESM (tree-shaking), e so no build", async () => {
  // Integracao R1/R2 (02/10/2026): o `dist` do pacote e CommonJS, que nao tem
  // tree-shaking; o alias aponta o MESMO codigo, em ESM, para o Rolldown
  // descartar o que ninguem importa. O dev continua no `optimizeDeps`.
  const build = await viteConfig(menuRoot, "build");
  const [alias, ...extra] = moneyCoreAlias(build);
  assert.ok(alias, "o build da loja resolve o Money Core por alias");
  assert.equal(extra.length, 0);
  assert.equal(
    relative(moneyCoreSource, alias.replacement),
    "",
    "o alias aponta a fonte ESM do pacote",
  );
  assert.ok(existsSync(alias.replacement), "a fonte apontada existe");
  // So o especificador exato: um subcaminho do pacote segue a resolucao normal.
  assert.equal(
    matches(alias.find, "@restaurant-os/money-core/dist/index.js"),
    false,
  );
  assert.equal(matches(alias.find, "@restaurant-os/money-core-extra"), false);

  const dev = await viteConfig(menuRoot, "serve");
  assert.deepEqual(
    moneyCoreAlias(dev),
    [],
    "o dev nao usa o alias: le o dist pelo optimizeDeps",
  );
});
