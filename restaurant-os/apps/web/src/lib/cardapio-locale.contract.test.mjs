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
  const entry = read(join(feature, "cardapio-entry.ts"));
  assert.match(entry, /import\("\.\/CardapioScreen"\)/);
  assert.doesNotMatch(entry, /^import[^;]*CardapioScreen/m);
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
