import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { decidir } from "../build-injected-deps.mjs";

/*
 * A corrida de #184: `turbo run build` roda `api#build` e `web#build` em
 * paralelo, e cada um reconstruia os mesmos pacotes injetados por cima do
 * `^build` que o turbo ja tinha feito; o `clean-dist` de um apagava o `dist/`
 * que o `tsc -b` do outro estava lendo. Fora do turbo (Railway constroi cada
 * app sozinho) a reconstrucao e necessaria. O construtor decide pelo
 * TURBO_HASH, e esta prova prende a decisao e os tres scripts que a usam.
 */
const script = fileURLToPath(
  new URL("../build-injected-deps.mjs", import.meta.url),
);
const root = new URL("../../", import.meta.url);
const scriptsOf = (pkg) =>
  JSON.parse(readFileSync(new URL(`${pkg}/package.json`, root), "utf8"))
    .scripts;

test("dentro do turbo pula; fora dele constroi na ordem pedida", () => {
  const lista = ["@restaurant-os/money-core", "@restaurant-os/offline-sync"];
  assert.deepEqual(
    decidir({ env: { TURBO_HASH: "abc123" }, pacotes: lista }).acao,
    "pular",
  );
  const fora = decidir({ env: {}, pacotes: lista });
  assert.equal(fora.acao, "construir");
  assert.deepEqual(fora.pacotes, lista);
  // TURBO_HASH vazio nao e turbo
  assert.equal(
    decidir({ env: { TURBO_HASH: "" }, pacotes: lista }).acao,
    "construir",
  );
});

test("invocado direto: --plan mostra a decisao sem construir; sem pacote e erro de uso", () => {
  const env = { ...process.env };
  delete env.TURBO_HASH;
  const fora = spawnSync(
    process.execPath,
    [script, "--plan", "@restaurant-os/money-core"],
    {
      env,
      encoding: "utf8",
    },
  );
  assert.equal(fora.status, 0, fora.stderr);
  assert.match(fora.stdout, /construir .*: @restaurant-os\/money-core/);

  const dentro = spawnSync(
    process.execPath,
    [script, "--plan", "@restaurant-os/money-core"],
    {
      env: { ...env, TURBO_HASH: "deadbeef" },
      encoding: "utf8",
    },
  );
  assert.equal(dentro.status, 0, dentro.stderr);
  assert.match(dentro.stdout, /pular \(TURBO_HASH definido/);

  const semPacote = spawnSync(process.execPath, [script, "--plan"], {
    env,
    encoding: "utf8",
  });
  assert.equal(semPacote.status, 2);
});

test("api, web e menu constroem os pacotes injetados pelo construtor guardado", () => {
  const api = scriptsOf("services/api");
  assert.equal(
    api.build,
    "node ../../scripts/build-injected-deps.mjs @restaurant-os/help-catalog @restaurant-os/contracts @restaurant-os/money-core @restaurant-os/offline-sync && nest build",
  );
  const web = scriptsOf("apps/web");
  assert.equal(
    web.prebuild,
    "node ../../scripts/build-injected-deps.mjs @restaurant-os/money-core @restaurant-os/offline-sync",
  );
  assert.equal(
    web.build,
    "node ../../scripts/build-injected-deps.mjs @restaurant-os/help-catalog && node scripts/copy-marketing-ocr-assets.mjs && tsc -b && vite build",
  );
  const menu = scriptsOf("apps/menu");
  assert.equal(
    menu.prebuild,
    "node ../../scripts/build-injected-deps.mjs @restaurant-os/money-core",
  );
  // Nenhum consumidor volta a encadear `pnpm --filter ... build` no `build`:
  // e esse encadeamento, sob o turbo, que apagava o dist alheio.
  for (const [nome, scripts] of [
    ["api", api],
    ["web", web],
    ["menu", menu],
  ]) {
    for (const chave of ["build", "prebuild"]) {
      assert.doesNotMatch(
        scripts[chave] ?? "",
        /pnpm --filter @restaurant-os\/[a-z-]+ build/,
        `${nome}.${chave} encadeia build de pacote sem a guarda`,
      );
    }
  }
});
