import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { catalogValue, loadCatalogWithParts } from "./locale-catalog.mjs";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

/*
 * TODA CHAVE QUE O CODIGO PEDE EXISTE NOS DOIS IDIOMAS — de uma vez, para o
 * app inteiro (auditoria de testes, item 12, fase 3, 10/10/2026).
 *
 * Antes, cada contrato de tela conferia "as chaves novas existem" para a sua
 * lista, por regex no arquivo do catalogo (`/^\s+blindTitle:/m`). Isso deixava
 * passar o pior caso: a chave existir com o NOME certo no LUGAR errado. Foi o
 * que aconteceu com a conciliacao D+1 — o painel pede `settings.settlement.*`,
 * o bloco morava em `admin.settlement`, o contrato do painel achava cada nome
 * no arquivo e a tela inteira mostrava chaves cruas. Este teste resolve o
 * CAMINHO no catalogo real (nucleo + todas as partes, como o app funde) para
 * toda chamada estatica `t("a.b.c")` do codigo de produto.
 *
 * Fora do alcance, de proposito: chave montada em tempo de execucao
 * (`t(\`x.${tipo}\`)`) e chamada com texto padrao embutido (`defaultValue` ou
 * segundo argumento string), que mostra o padrao em vez da chave crua. Estas
 * ultimas ficam numa catraca exata abaixo: quem fala ingles ve o padrao em
 * portugues, e a lista so pode encolher.
 */
registerTsxHooks();

const src = fileURLToPath(new URL("..", import.meta.url));
const partsDir = join(src, "i18n/locales/parts");
const parts = [
  ...new Set(
    readdirSync(partsDir)
      .map((name) => /^pt-BR\.(.+)\.ts$/.exec(name)?.[1])
      .filter(Boolean),
  ),
];
const catalogs = {
  "pt-BR": await loadCatalogWithParts("pt-BR", parts),
  "en-US": await loadCatalogWithParts("en-US", parts),
};

function productFiles(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      if (entry !== "i18n" && entry !== "node_modules") productFiles(path, out);
    } else if (
      /\.tsx?$/.test(entry) &&
      !/\.(test|spec)\.tsx?$/.test(entry) &&
      !entry.endsWith(".d.ts")
    ) {
      out.push(path);
    }
  }
  return out;
}

/** O texto entre o fim da chave e o `)` que fecha a chamada. */
function restOfCall(source, from) {
  let depth = 1;
  let at = from;
  for (; at < source.length && depth > 0; at += 1) {
    const char = source[at];
    if (char === "(" || char === "{" || char === "[") depth += 1;
    else if (char === ")" || char === "}" || char === "]") depth -= 1;
  }
  return source.slice(from, at - 1).trim();
}

const calls = { strict: new Map(), withDefault: new Map() };
for (const file of productFiles(src)) {
  const source = readFileSync(file, "utf8");
  const where = file.slice(src.length);
  for (const match of source.matchAll(
    /(?<![\w.$])(?:i18n(?:ext)?\.)?t\(\s*(["'])([A-Za-z][\w-]*(?:\.[\w-]+)+)\1/g,
  )) {
    const rest = restOfCall(source, match.index + match[0].length);
    const withDefault = /^,\s*["'`]/.test(rest) || /\bdefaultValue\b/.test(rest);
    const bucket = withDefault ? calls.withDefault : calls.strict;
    if (!bucket.has(match[2])) bucket.set(match[2], new Set());
    bucket.get(match[2]).add(where);
  }
}

const PLURAL = ["_zero", "_one", "_two", "_few", "_many", "_other"];
function resolves(catalog, key) {
  if (typeof catalogValue(catalog, key) === "string") return true;
  return PLURAL.some((suffix) => typeof catalogValue(catalog, key + suffix) === "string");
}
function missing(bucket) {
  const out = [];
  for (const [key, files] of bucket) {
    for (const locale of Object.keys(catalogs)) {
      if (!resolves(catalogs[locale], key)) {
        out.push(`${locale} ${key} <- ${[...files].slice(0, 2).join(", ")}`);
      }
    }
  }
  return out.sort();
}

test("a varredura enxerga o app (nao passa por estar olhando o vazio)", () => {
  assert.ok(calls.strict.size > 5000, `so ${calls.strict.size} chaves achadas`);
});

test("toda chave estatica sem texto padrao resolve para texto em pt-BR e en-US", () => {
  assert.deepEqual(missing(calls.strict), []);
});

/*
 * CATRACA EXATA: chamadas com texto padrao cuja chave nao existe no catalogo.
 * O operador nao ve a chave crua, mas ve o padrao (em portugues) em qualquer
 * idioma. A lista so encolhe: chave nova aqui reprova; chave que passou a
 * existir tem de sair da lista.
 */
const KNOWN_WITH_DEFAULT = [
  "alerts.center.noPermission",
  "brain.chat.dockAria",
  "floor.editorShell.cancel",
  "floor.editorShell.deleteCta",
  "floor.editorShell.deleteTitle",
  "floor.editorShell.exitBody",
  "floor.editorShell.exitDiscard",
  "floor.editorShell.exitSave",
  "floor.editorShell.preview",
  "floor.editorShell.previewHeading",
  "floor.editorShell.previewNote",
  "floor.editorShell.previewState.dirty",
  "floor.editorShell.previewState.free",
  "floor.editorShell.previewState.occupied",
  "floor.editorShell.previewState.payment",
  "floor.editorShell.previewState.waiting",
  "floor.editorShell.previewTitle",
  "remoteData.authorityRequired",
  "shell.search.inputAria",
  "shell.search.inputPlaceholder",
  "shell.search.loadError",
  "shell.search.loading",
];

test("chaves com texto padrao ausentes do catalogo so diminuem", () => {
  const absent = [
    ...new Set(
      missing(calls.withDefault).map((line) => line.split(" ")[1]),
    ),
  ].sort();
  assert.deepEqual(
    absent.filter((key) => !KNOWN_WITH_DEFAULT.includes(key)),
    [],
    "chave nova sem catalogo: escreva nos dois idiomas em vez de depender do padrao",
  );
  assert.deepEqual(
    KNOWN_WITH_DEFAULT.filter((key) => !absent.includes(key)),
    [],
    "esta chave ja existe nos dois idiomas: tire-a da lista",
  );
});
