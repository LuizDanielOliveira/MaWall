import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

/*
 * A PREVIA PINTA A LOJA COM AS CORES DA LOJA (SPEC §7, §9.2).
 *
 * `components/settings/storefront-store.css` copia os tokens `--store-*` de
 * `apps/menu/src/shop-tokens.css` para dentro do celular da previa (a loja e
 * outro app; nao da para importar a folha dela no painel). Copia sem trava
 * diverge no primeiro ajuste de cor da loja — e o dono passaria a aprovar no
 * painel uma loja que o cliente nao ve. Este teste le as duas folhas e
 * reprova qualquer token copiado com valor diferente, nos dois temas.
 */
const read = (path) =>
  readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
/*
 * A loja e outro app: a folha de tokens dela so vale porque a ENTRADA da loja
 * (`apps/menu/src/main.tsx`) a importa. O teste segue esse import em vez de
 * abrir um arquivo pelo nome — se a loja deixar de carregar a folha, ele
 * reprova aqui, e nunca fica verde guardando uma folha morta (a regra de
 * `dead-stylesheet-contract.test.mjs`, que so enxerga os imports do painel).
 */
const menuSrc = "../../../menu/src/";
const storeSheets = [
  ...read(`${menuSrc}main.tsx`).matchAll(/^import\s+"\.\/([^"]+)";\s*$/gm),
]
  .map((match) => match[1])
  .filter((path) => /\.css$/.test(path));
const tokenSheet = storeSheets.find((path) =>
  read(`${menuSrc}${path}`).includes("--store-bg:"),
);
assert.ok(tokenSheet, "a entrada da loja importa a folha com os tokens --store-*");
const store = read(`${menuSrc}${tokenSheet}`);
const preview = read("../components/settings/storefront-store.css");
const noComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, "");
const normal = (value) => value.replace(/\s+/g, " ").replace(/\s*,\s*/g, ",").trim();

/** As declaracoes `--store-*` dos blocos cujo seletor passa no filtro. */
function tokens(css, selector) {
  const out = new Map();
  const source = noComments(css);
  for (const match of source.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!selector(match[1].trim())) continue;
    for (const [, name, value] of match[2].matchAll(/(--store-[a-z0-9-]+)\s*:\s*([^;]+);/g))
      out.set(name, normal(value));
  }
  return out;
}

const storeLight = tokens(store, (s) => s === ":root");
const storeDark = tokens(store, (s) => s === ":root[data-theme='dark']");
const previewLight = tokens(preview, (s) => s === ".sfs");
const previewDark = tokens(preview, (s) => s === ".sfs--dark");

test("every store token the preview copies has the store's value, light and dark", () => {
  assert.ok(previewLight.size >= 30, "a previa copia a paleta clara inteira");
  assert.ok(previewDark.size >= 20, "a previa copia a paleta escura");
  for (const [name, value] of previewLight) {
    assert.ok(storeLight.has(name), `${name} nao existe na loja`);
    assert.equal(value, storeLight.get(name), `${name} claro diverge da loja`);
  }
  for (const [name, value] of previewDark) {
    assert.ok(storeDark.has(name), `${name} escuro nao existe na loja`);
    assert.equal(value, storeDark.get(name), `${name} escuro diverge da loja`);
  }
});

test("the colors the store paints with are all mirrored, not just some", () => {
  for (const name of [
    "--store-bg",
    "--store-surface",
    "--store-surface-raised",
    "--store-text",
    "--store-text-muted",
    "--store-border",
    "--store-border-strong",
    "--store-brand",
    "--store-brand-contrast",
    "--store-success",
    "--store-success-soft",
    "--store-warning",
    "--store-danger",
    "--store-chip",
    "--store-promo-bg",
    "--store-promo-ink",
    "--store-tabbar-bg",
  ]) {
    assert.ok(previewLight.has(name), `${name} claro nao copiado`);
    assert.ok(previewDark.has(name), `${name} escuro nao copiado`);
  }
  for (const art of ["fry", "ember", "shrimp", "beer", "soda", "broth", "flan", "mand", "sea"])
    assert.ok(previewLight.has(`--store-art-${art}`), `arte ${art} nao copiada`);
});

test("the preview sheet stays outside the admin tab folder and scales type in rem", () => {
  // Fora de `storefront/`: la a casa so aceita tokens `--ros-*` sem gradiente,
  // e esta folha desenha a LOJA (artes e banner do Clube sao gradientes).
  const source = noComments(preview);
  for (const [, value] of source.matchAll(/font-size:\s*([^;]+);/g))
    assert.match(value.trim(), /^(?:[0-9.]+rem|inherit|1em)$/, `font-size ${value}`);
});
