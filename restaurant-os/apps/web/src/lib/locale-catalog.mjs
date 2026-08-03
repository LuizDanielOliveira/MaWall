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
