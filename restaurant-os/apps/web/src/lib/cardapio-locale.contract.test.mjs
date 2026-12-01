import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

/**
 * O TEXTO DO CARDAPIO NOVO viaja com o pedaco da tela (onda 1): as mesmas
 * chaves nos dois idiomas; nenhum import ESTATICO da tela nem do texto dela
 * a partir do painel; a faixa "Experimentar" nos dois idiomas da parte
 * "menu"; e as regras da casa que um descuido quebraria (comentario sem
 * acento, nenhum texto cortado, guarda de movimento reduzido).
 */
registerTsxHooks();

const src = fileURLToPath(new URL("..", import.meta.url));
const feature = join(src, "features/cardapio");
const read = (path) => readFileSync(path, "utf8");

function files(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      if (entry !== "node_modules" && entry !== "i18n") files(path, out);
    } else if (/\.(tsx?|css)$/.test(entry)) out.push(path);
  }
  return out;
}

function leafKeys(value, prefix = "", out = []) {
  for (const [key, child] of Object.entries(value)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (child && typeof child === "object") leafKeys(child, path, out);
    else out.push(path);
  }
  return out.sort();
}

test("as mesmas chaves nos dois idiomas, todas com texto", async () => {
  const pt = (await import("../i18n/locales/parts/pt-BR.cardapio.ts")).default;
  const en = (await import("../i18n/locales/parts/en-US.cardapio.ts")).default;
  assert.deepEqual(leafKeys(pt), leafKeys(en));
  for (const catalog of [pt, en]) {
    for (const key of leafKeys(catalog)) {
      const value = key.split(".").reduce((node, part) => node[part], catalog);
      assert.ok(typeof value === "string" && value.trim().length > 0, key);
    }
  }
  // Toda chave estatica que a tela pede existe no catalogo dela.
  const keys = new Set(leafKeys(pt).map((key) => key.replace(/_(one|other)$/, "")));
  for (const path of files(feature).filter((file) => /\.tsx?$/.test(file))) {
    for (const match of read(path).matchAll(/\bt\(\s*"(cardapio\.[\w.]+)"/g)) {
      assert.ok(keys.has(match[1]), `${relative(src, path)}: ${match[1]}`);
    }
  }
});

test("a faixa da porta existe nos dois idiomas da parte menu", async () => {
  for (const locale of ["pt-BR", "en-US"]) {
    const menu = (await import(`../i18n/locales/parts/${locale}.menu.ts`)).default;
    for (const key of ["label", "title", "body", "try"]) {
      assert.ok(menu.menu.door[key]?.trim(), `${locale} menu.door.${key}`);
    }
  }
});

test("o painel nunca importa a tela nova nem o texto dela de forma estatica", () => {
  const staticImport = /^\s*import\s[^;]*?from\s+["']([^"']+)["']/gm;
  for (const path of files(src)) {
    if (!/\.tsx?$/.test(path)) continue;
    const inFeature = path.startsWith(feature);
    for (const match of read(path).matchAll(staticImport)) {
      const target = match[1];
      if (/\.cardapio["']?$/.test(target) || target.endsWith(".cardapio")) {
        assert.fail(`${relative(src, path)} importa o texto do Cardapio novo de forma estatica`);
      }
      if (!inFeature && /features\/cardapio\//.test(target)) {
        assert.match(
          target,
          /features\/cardapio\/(cardapio-entry|CardapioDoor|use-cardapio-experience)$/,
          `${relative(src, path)} importa ${target}`,
        );
      }
    }
  }
  // A tela chega por dois import() (cardapio-entry -> cardapio-carga -> CardapioScreen):
  // a lista de pre-carga da casa fica no pedaco da carga, fora do pedaco do painel.
  const entry = read(join(feature, "cardapio-entry.ts"));
  assert.match(entry, /import\("\.\/cardapio-carga"\)/);
  assert.doesNotMatch(entry, /^import[^;]*(CardapioScreen|cardapio-carga)/m);
  const carga = read(join(feature, "cardapio-carga.ts"));
  assert.match(carga, /import\("\.\/CardapioScreen"\)/);
  assert.doesNotMatch(carga, /^import[^;]*CardapioScreen/m);
  const locale = read(join(feature, "cardapio-locale.ts"));
  assert.match(locale, /import\("\.\.\/\.\.\/i18n\/locales\/parts\/pt-BR\.cardapio"\)/);
  assert.match(locale, /import\("\.\.\/\.\.\/i18n\/locales\/parts\/en-US\.cardapio"\)/);
  // Nenhuma parte nova no mapa de partes do painel.
  assert.doesNotMatch(read(join(src, "i18n/index.ts")), /"cardapio"/);
});

test("regras da casa: comentario sem acento, nada cortado, movimento reduzido", () => {
  for (const path of files(feature)) {
    const source = read(path);
    const where = relative(src, path);
    if (/\.tsx?$/.test(path)) {
      for (const comment of source.match(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g) ?? []) {
        assert.doesNotMatch(comment, /[À-ſ]/, `${where}: comentario com acento`);
      }
      assert.doesNotMatch(source, /useToast|<Toast\b/, `${where}: toast`);
    } else {
      assert.doesNotMatch(source, /text-overflow:\s*ellipsis|line-clamp/, `${where}: texto cortado`);
      assert.doesNotMatch(source, /font-size:\s*[\d.]+px/, `${where}: font-size em px`);
      assert.doesNotMatch(source, /#[0-9a-f]{3,8}\b|rgba?\(/i, `${where}: cor fora dos tokens`);
      if (/@keyframes\s/.test(source)) assert.match(source, /prefers-reduced-motion:\s*reduce/, where);
    }
    assert.ok(!source.includes("\r"), `${where}: CRLF`);
  }
});

/*
 * CAMPO COM TEXTO A 16 PX OU MAIS (a regra do kit das Configuracoes,
 * settings-kit.behavior.test.mjs): toda regra que pinta input, textarea ou
 * select e diz a letra diz 1rem ou mais. Abaixo disso o iPhone aproxima a
 * tela ao focar, e a regua da casa manda "Texto digitado: 16/400". O atalho
 * `font:` com tamanho tambem conta; `font: inherit` nao diz tamanho.
 * A regua unica escreve a letra por token (`var(--ros-text-md)`, 1rem): o
 * token de texto que resolve a 1rem ou mais (md 1rem, lg 1.125rem, xl, 2xl e
 * 3xl com piso de 1.25rem ou mais em tokens.css) vale como o rem literal. Os
 * tokens abaixo de 1rem (2xs, xs, sm) reprovam. Quais tokens a casa pode usar
 * e a catraca da regua que diz (cardapio-casa-regua.contract.test.mjs).
 */
const TEXTO_DE_1REM_OU_MAIS = new Set(["md", "lg", "xl", "2xl", "3xl"]);
const letraDeCampoBasta = (valor) => {
  const rem = /^([\d.]+)rem$/.exec(valor);
  if (rem) return Number(rem[1]) >= 1;
  const token = /^var\(--ros-text-([\w-]+)\)$/.exec(valor);
  return Boolean(token && TEXTO_DE_1REM_OU_MAIS.has(token[1]));
};

test("o contrato de campo aceita o token de 1rem ou mais e reprova o resto", () => {
  for (const valor of ["1rem", "1.125rem", "var(--ros-text-md)", "var(--ros-text-xl)"]) assert.ok(letraDeCampoBasta(valor), valor);
  for (const valor of ["0.875rem", "var(--ros-text-sm)", "var(--ros-text-xs)", "var(--ros-text-2xs)", "14px", "1em", "inherit", "var(--ros-text-md, 0.875rem)"]) {
    assert.ok(!letraDeCampoBasta(valor), `devia reprovar: ${valor}`);
  }
});

test("campo com texto nunca abaixo de 1rem", () => {
  const semComentarios = (css) => css.replace(/\/\*[\s\S]*?\*\//g, "");
  for (const path of files(feature).filter((file) => file.endsWith(".css"))) {
    const where = relative(src, path);
    for (const [, cru, body] of semComentarios(read(path)).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const selector = cru.trim();
      if (!/(^|[\s,>])(?:input|textarea|select)\b/.test(selector)) continue;
      for (const [, value] of body.matchAll(/font-size:\s*([^;]+)/g)) {
        assert.ok(letraDeCampoBasta(value.trim()), `${where}: ${selector} com font-size ${value.trim()} (campo abaixo de 16px)`);
      }
      for (const [, value] of body.matchAll(/(?:^|[\s;])font:\s*([^;]+)/g)) {
        assert.doesNotMatch(value, /\d(?:px|pt)\b/, `${where}: ${selector} com font ${value.trim()} (letra fora de rem)`);
        const size = /(?:^|\s)([\d.]+)rem\b/.exec(value);
        if (size) assert.ok(Number(size[1]) >= 1, `${where}: ${selector} com font ${value.trim()} (campo abaixo de 16px)`);
      }
    }
  }
});

/*
 * TODA CHAVE DA CASA ESCRITA NO CODIGO EXISTE NOS DOIS IDIOMAS, nao so as de
 * `t("...")`: os mapas de literais (o registro, `casa-fora.ts`, um
 * `Record<CasaAreaId, string>`) chegam a tela por `t(variavel)`, e a chave
 * errada so apareceria crua. Um literal que nomeia um ramo inteiro (num
 * comentario, ou para `returnObjects`) vale se o ramo existe; a chave de
 * plural vale pela base (`_one`/`_other`). Chave montada com `${}` nao e
 * literal e fica de fora (a casa so monta chave por mapa de literais).
 */
test("todo literal cardapio.casa do codigo existe nos catalogos pt-BR e en-US", async () => {
  const catalogs = [
    ["pt-BR", (await import("../i18n/locales/parts/pt-BR.cardapio.ts")).default],
    ["en-US", (await import("../i18n/locales/parts/en-US.cardapio.ts")).default],
  ];
  const sources = files(feature)
    .filter((file) => /\.tsx?$/.test(file))
    .map((path) => [relative(src, path), read(path)]);
  for (const [locale, catalog] of catalogs) {
    const leaves = new Set(leafKeys(catalog).map((key) => key.replace(/_(one|other)$/, "")));
    const branches = new Set();
    for (const key of leaves) {
      const parts = key.split(".");
      for (let size = 1; size < parts.length; size++) branches.add(parts.slice(0, size).join("."));
    }
    for (const [where, source] of sources) {
      for (const match of source.matchAll(/["'`](cardapio\.casa\.[\w.]*\w)["'`]/g)) {
        const key = match[1].replace(/_(one|other)$/, "");
        assert.ok(leaves.has(key) || branches.has(key), `${where}: ${match[1]} nao existe no catalogo ${locale}`);
      }
    }
  }
});
