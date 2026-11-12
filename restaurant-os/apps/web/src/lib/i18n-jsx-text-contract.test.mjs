import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

/*
 * OS SETE ARQUIVOS QUE O PORTAO DE i18n APONTAVA (73 nos de texto JSX com duas
 * palavras ou mais, 03/09/2026) falam pelo catalogo. A mesma regra do portao
 * (`check-i18n-adoption.mjs`), aplicada arquivo a arquivo, para que um texto
 * cru novo nestes sete reprove aqui mesmo, sem depender da catraca global.
 */
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const JSX_TEXT = />\s*([^<>{}\n]*?)\s*</g;
const TWO_WORDS = /[A-Za-zÀ-ÿ]{2,}\s+[A-Za-zÀ-ÿ]{2,}/;

function rawJsxText(source) {
  const found = [];
  for (const match of source.matchAll(JSX_TEXT)) {
    if (TWO_WORDS.test(match[1])) found.push(match[1].trim());
  }
  return found;
}

const FILES = [
  "../components/reservations/ReservationsCenter.tsx",
  "../components/inventory/MenuStockDiagnosis.tsx",
  "../components/inventory/GuidedRecipeDialog.tsx",
  "../features/commerce/StorefrontAlert.tsx",
  "../components/menu/StationsCenter.tsx",
  "../features/commerce/StorefrontInbox.tsx",
  "../features/commerce/StoreStatusPill.tsx",
  "../components/orders/TicketRow.tsx",
  "../components/orders/StorefrontTicketSheet.tsx",
  "../app/settings-context.tsx",
];

for (const file of FILES) {
  test(`${file.split("/").pop()}: nenhum texto JSX de duas palavras fora do catalogo`, () => {
    assert.deepEqual(rawJsxText(read(file)), []);
  });
}

test("as chaves novas existem nos dois catalogos", () => {
  const ptBR = read("../i18n/locales/pt-BR.ts");
  const enUS = read("../i18n/locales/en-US.ts");
  for (const [top, block, keys] of [
    ["reservations", "    center: {", ["kicker", "waitForecast", "seatedWaitlist", "tablePossible"]],
    ["inventory", "    stockDiagnosis: {", ["supports_one", "supports_other", "min", "coverage"]],
    ["inventory", "    guidedRecipe: {", ["quantityAria", "removeAria", "save"]],
    ["menu", "    stations: {", ["outOfOrder_one", "productCount_other", "inactiveState"]],
    ["boot", "    regionalization: {", ["title", "body", "retry"]],
  ]) {
    for (const [name, core] of [["pt-BR", ptBR], ["en-US", enUS]]) {
      const source = ["reservations", "menu", "inventory"].includes(top)
        ? read(`../i18n/locales/parts/${name}.${top}.ts`)
        : core;
      const topStart = source.indexOf(`\n  ${top}: {\n`);
      assert.ok(topStart >= 0, `${name} ${top}`);
      const start = source.indexOf(block, topStart);
      assert.ok(start >= 0, `${name} ${top}.${block.trim()}`);
      const slice = source.slice(start, start + 4000);
      for (const key of keys) {
        assert.match(slice, new RegExp(`\\n\\s+${key}:`), `${name} ${block.trim()} ${key}`);
      }
    }
  }
});

test("as estacoes continuam traduzindo o erro do servidor pelo tradutor de operador", () => {
  const stations = read("../components/menu/StationsCenter.tsx");
  assert.equal((stations.match(/operatorErrorMessage\(/g) ?? []).length, 2);
  assert.doesNotMatch(stations, /err\.message/);
  assert.match(stations, /const \{ t \} = useTranslation\(\);/);
});
