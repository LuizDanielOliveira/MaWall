import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * Le um catalogo de traducao INTEIRO como texto, para os contratos que afirmam
 * "esta string existe nos dois idiomas".
 *
 * O catalogo deixou de ser um arquivo so: virou nucleo (`locales/<locale>.ts`)
 * mais partes por rota (`locales/parts/<locale>.<parte>.ts`), porque o arquivo
 * unico sozinho estourava o orcamento de bundle e todo mundo pagava no boot por
 * texto de tela que nunca abria. Um contrato que leia so o nucleo passa a dar
 * falso negativo em toda chave que mudou de arquivo — e o sintoma ("a string
 * sumiu do catalogo") aponta para o lugar errado.
 */
/**
 * O catalogo como OBJETO, para o contrato que precisa perguntar por uma CHAVE
 * e nao por um pedaco de texto.
 *
 * `readCatalogSource` devolve o arquivo inteiro como string, e um
 * `catalogo.includes("ready:")` acha qualquer chave `ready` de qualquer tela —
 * o contrato passava sem que `orders.nextAction.ready` existisse. Aqui a
 * pergunta e a de verdade: este caminho existe e tem texto?
 *
 * Le o NUCLEO (`locales/<locale>.ts`), onde moram as chaves compartilhadas; as
 * partes por rota continuam sendo assunto de `readCatalogSource`. Exige os
 * hooks de TS registrados pelo chamador (`registerTsxHooks`).
 */
export async function loadCatalogCore(locale) {
  const module = await import(`../i18n/locales/${locale}.ts`);
  return module.default;
}

/**
 * O catalogo como OBJETO que a ROTA ve: o nucleo fundido (deep, como o
 * `addResourceBundle` do app) com as partes que ela carrega por
 * `withLocalePart`. Para o contrato que pergunta por uma chave de uma tela cujo
 * texto mora numa parte — `delivery.simulation.*` vive em
 * `parts/<locale>.delivery.ts` desde 27/09/2026, e perguntar so ao nucleo
 * daria "falta a chave" apontando para o lugar errado. Copia antes de fundir:
 * o objeto importado do nucleo nao pode ganhar chaves que o nucleo nao tem.
 */
export async function loadCatalogWithParts(locale, parts) {
  const catalog = structuredClone(await loadCatalogCore(locale));
  for (const part of parts) {
    const module = await import(`../i18n/locales/parts/${locale}.${part}.ts`);
    mergeDeep(catalog, module.default);
  }
  return catalog;
}

function mergeDeep(target, source) {
  for (const [key, value] of Object.entries(source)) {
    if (
      value !== null &&
      typeof value === "object" &&
      target[key] !== null &&
      typeof target[key] === "object"
    ) {
      mergeDeep(target[key], value);
    } else {
      target[key] = value;
    }
  }
}

/** Valor de "a.b.c" no catalogo, ou `undefined` se o caminho nao existe. */
export function catalogValue(catalog, key) {
  let node = catalog;
  for (const segment of key.split(".")) {
    if (node === null || typeof node !== "object") return undefined;
    node = node[segment];
  }
  return node;
}

export function readCatalogSource(locale) {
  const localesDir = new URL("../i18n/locales/", import.meta.url);
  const partsDir = new URL("parts/", localesDir);
  const parts = readdirSync(fileURLToPath(partsDir))
    .filter((name) => name.startsWith(locale + ".") && name.endsWith(".ts"))
    .sort()
    .map((name) => readFileSync(fileURLToPath(new URL(name, partsDir)), "utf8"));
  const core = readFileSync(
    fileURLToPath(new URL(locale + ".ts", localesDir)),
    "utf8",
  );
  return [core, ...parts].join("\n");
}
