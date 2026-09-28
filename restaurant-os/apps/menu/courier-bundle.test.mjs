import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

/*
 * O PORTAL DO MOTOBOY SAI SEM O POLYFILL DE `modulepreload` (Entregas V3 5.7).
 *
 * O polyfill so trata `<link rel="modulepreload">`: no documento e nos que um
 * `import()` injeta. O portal e UM chunk, sem `import()`, e o `courier.html`
 * nao liga pre-carga nenhuma — ali ele era codigo morto no JS total do menu
 * (`performance-budget.test.mjs`), ~240 B brotli. A loja continua com ele:
 * tem telas lazy e liga `jsx-runtime`/`schedule` por `modulepreload`.
 *
 * Se o portal ganhar um `import()`, o primeiro teste falha e a decisao volta
 * a mesa: ou o `import()` sai, ou o polyfill volta para o portal.
 */

const COURIER = fileURLToPath(new URL("./src/courier/", import.meta.url));
const DIST = fileURLToPath(new URL("./dist/", import.meta.url));
const POLYFILL = /\.supports\([`'"]modulepreload[`'"]\)/;

test("o portal nao tem import() e so o build do portal desliga o polyfill", () => {
  const sources = readdirSync(COURIER).filter(
    (name) => extname(name) === ".ts" && !name.endsWith(".test.ts"),
  );
  assert.ok(sources.includes("main.ts"), "a fonte do portal mudou de lugar");
  for (const name of sources) {
    const source = readFileSync(join(COURIER, name), "utf8");
    assert.doesNotMatch(source, /\bimport\s*\(/, `${name} carrega modulo sob demanda`);
  }
  const config = readFileSync(new URL("./vite.config.ts", import.meta.url), "utf8");
  const off = config.match(/modulePreload:\s*\{\s*polyfill:\s*false\s*\}/g) ?? [];
  assert.equal(off.length, 1, "o polyfill e desligado num lugar so");
  // E esse lugar e o ramo do portal, nunca a configuracao comum a loja.
  const courierBranch = config.slice(
    config.indexOf("...(document === 'courier'"),
    config.indexOf(": {}),", config.indexOf("...(document === 'courier'")),
  );
  assert.match(courierBranch, /modulePreload:\s*\{\s*polyfill:\s*false\s*\}/);
});

test("no artefato: o chunk do portal sem o polyfill, o da loja com ele", (context) => {
  if (!existsSync(DIST)) {
    assert.notEqual(process.env.MENU_ARTIFACT_REQUIRED, "1", "dist obrigatorio ausente");
    context.skip("dist ausente; o gate de build mede o artefato gerado");
    return;
  }
  const assets = readdirSync(join(DIST, "assets")).filter((name) => extname(name) === ".js");
  const courier = assets.filter((name) => basename(name).startsWith("courier-"));
  assert.equal(courier.length, 1, `o portal e um chunk so, achei ${courier.length}`);
  const courierJs = readFileSync(join(DIST, "assets", courier[0]), "utf8");
  assert.doesNotMatch(courierJs, POLYFILL, "o polyfill voltou ao portal");
  assert.doesNotMatch(courierJs, /\bimport\(/, "o chunk do portal carrega outro chunk");
  assert.doesNotMatch(
    readFileSync(join(DIST, "courier.html"), "utf8"),
    /rel="modulepreload"/,
    "o courier.html passou a pre-carregar modulo",
  );

  const entry = assets.filter((name) => basename(name).startsWith("index-"));
  assert.equal(entry.length, 1);
  assert.match(
    readFileSync(join(DIST, "assets", entry[0]), "utf8"),
    POLYFILL,
    "a loja perdeu o polyfill de modulepreload",
  );
  assert.match(readFileSync(join(DIST, "index.html"), "utf8"), /rel="modulepreload"/);
});
