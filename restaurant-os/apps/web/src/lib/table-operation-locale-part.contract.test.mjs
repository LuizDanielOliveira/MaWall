import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import ptBRCore from "../i18n/locales/pt-BR.ts";
import enUSCore from "../i18n/locales/en-US.ts";
import ptBRTableOperation from "../i18n/locales/parts/pt-BR.tableOperation.ts";
import enUSTableOperation from "../i18n/locales/parts/en-US.tableOperation.ts";

/*
 * A PARTE `tableOperation` (09/10/2026): `tableOp` e `pad`, o texto do modal da
 * mesa, sairam do nucleo do catalogo — que TODA rota do painel baixa — e chegam
 * com o chunk do modal. Esta prova prende as tres coisas que fazem isso nao
 * virar chave crua: (1) a parte existe nos dois idiomas com as mesmas chaves e
 * os ramos nao voltam ao nucleo; (2) o unico carregador do modal traz a parte
 * junto; (3) nenhum arquivo fora de `components/table-action/` le esses ramos.
 */
const SRC = fileURLToPath(new URL("../", import.meta.url));
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const MOVED = ["terminalManual", "cardMachine", "tableOp", "pad"];
/*
 * `cardMachine` (17/10/2026): a faixa da Point Mini NFC 2 mora em
 * `components/billing/`, mas so e montada pelo painel de pagamento do modal da
 * mesa. Os dois arquivos que leem o ramo so podem ser importados de
 * `components/table-action/` — senao uma tela fora do modal pintaria chave crua.
 */
const CARD_MACHINE_READERS = [
  "components/billing/CardMachineLinkPicker.tsx",
  "components/billing/card-machine-labels.ts",
];

test("terminalManual stays behind the table operation locale boundary", () => {
  const files = readdirSync(SRC, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(tsx?|jsx?)$/.test(entry.name))
    .map((entry) => join(entry.parentPath ?? entry.path, entry.name))
    .map((file) => relative(SRC, file).split(sep).join("/"))
    .filter((file) => !file.startsWith("i18n/"));
  const readers = files.filter((file) =>
    /["'`]terminalManual\.[A-Za-z_$]/.test(
      readFileSync(join(SRC, file), "utf8"),
    ),
  );
  assert.deepEqual(readers, ["components/billing/TerminalManualPayment.tsx"]);
  const importers = files.filter((file) =>
    /from ["'][^"']*TerminalManualPayment["']/.test(
      readFileSync(join(SRC, file), "utf8"),
    ),
  );
  assert.deepEqual(importers, ["components/table-action/PaymentPanel.tsx"]);
});

function keyPaths(node, prefix = "") {
  if (typeof node !== "object" || node === null) return [prefix];
  return Object.keys(node).flatMap((key) =>
    keyPaths(node[key], prefix ? `${prefix}.${key}` : key),
  );
}

test("tableOperation: a parte existe nos dois idiomas, com as mesmas chaves, e saiu do nucleo", () => {
  for (const [name, part] of [
    ["pt-BR", ptBRTableOperation],
    ["en-US", enUSTableOperation],
  ]) {
    assert.deepEqual(
      Object.keys(part),
      MOVED,
      `${name}: namespaces exclusivos da operacao da mesa`,
    );
  }
  const ptKeys = keyPaths(ptBRTableOperation).sort();
  assert.ok(
    ptKeys.length > 100,
    `parte tableOperation com ${ptKeys.length} chaves`,
  );
  assert.deepEqual(keyPaths(enUSTableOperation).sort(), ptKeys);
  for (const [name, core] of [
    ["pt-BR", ptBRCore],
    ["en-US", enUSCore],
  ]) {
    for (const ns of MOVED) {
      assert.equal(ns in core, false, `${name}: ${ns} voltou ao nucleo`);
    }
    // O painel de pagamento da mesa continua no nucleo (contrato da cortesia).
    assert.ok("tableOps" in core, `${name}: tableOps saiu do nucleo`);
  }
});

test("tableOperation: o carregador do modal traz a parte, e e o unico caminho ate o modal", () => {
  const index = read("../i18n/index.ts");
  assert.match(
    index,
    /^ {2}"tableOperation",$/m,
    "tableOperation fora de LOCALE_PARTS",
  );
  for (const locale of ["pt-BR", "en-US"]) {
    assert.ok(
      index.includes(
        `tableOperation: () => import("./locales/parts/${locale}.tableOperation")`,
      ),
      `loader ${locale}.tableOperation nao registrado`,
    );
  }
  const dashboard = read("../pages/OperationalDashboard.tsx");
  assert.match(
    dashboard,
    /const loadTableOperation = withLocalePart\("tableOperation", \(\) =>\s*import\("\.\.\/components\/table-action\/TableOperationModal"\),?\s*\);/,
  );
  // O modal so e importado por esse carregador: um import estatico ou um
  // segundo `import()` montaria o modal sem a parte.
  const files = readdirSync(SRC, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(tsx?|jsx?)$/.test(entry.name))
    .map((entry) => join(entry.parentPath ?? entry.path, entry.name));
  const importers = files
    .filter((file) =>
      /table-action\/TableOperationModal["']/.test(readFileSync(file, "utf8")),
    )
    .map((file) => relative(SRC, file).split(sep).join("/"));
  assert.deepEqual(importers, ["pages/OperationalDashboard.tsx"]);
});

test("tableOperation: so components/table-action le tableOp e pad", () => {
  const key = /["'`](?:tableOp|pad)\.[A-Za-z_$]/;
  const readers = readdirSync(SRC, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(tsx?|jsx?)$/.test(entry.name))
    .map((entry) => join(entry.parentPath ?? entry.path, entry.name))
    .map((file) => relative(SRC, file).split(sep).join("/"))
    .filter((file) => !file.startsWith("i18n/"))
    .filter((file) => key.test(readFileSync(join(SRC, file), "utf8")));
  assert.ok(readers.length > 0, "a varredura nao achou leitor nenhum");
  assert.deepEqual(
    readers.filter((file) => !file.startsWith("components/table-action/")),
    [],
    "ramo da parte tableOperation lido fora do modal da mesa",
  );
});

test("tableOperation: cardMachine so e lido pela faixa da maquininha, montada so no modal da mesa", () => {
  const key = /["'`]cardMachine\.[A-Za-z_$]/;
  const files = readdirSync(SRC, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(tsx?|jsx?)$/.test(entry.name))
    .map((entry) => join(entry.parentPath ?? entry.path, entry.name))
    .map((file) => relative(SRC, file).split(sep).join("/"))
    .filter((file) => !file.startsWith("i18n/") && !file.endsWith(".test.mjs"));
  const readers = files.filter((file) =>
    key.test(readFileSync(join(SRC, file), "utf8")),
  );
  assert.deepEqual(readers.sort(), [...CARD_MACHINE_READERS].sort());
  const importer =
    /from ["'][^"']*(?:CardMachineLinkPicker|card-machine-labels)["']/;
  const importers = files
    .filter((file) => !CARD_MACHINE_READERS.includes(file))
    .filter((file) => importer.test(readFileSync(join(SRC, file), "utf8")));
  assert.ok(importers.length > 0, "a varredura nao achou quem monta a faixa");
  assert.deepEqual(
    importers.filter((file) => !file.startsWith("components/table-action/")),
    [],
    "a faixa da maquininha foi montada fora do modal da mesa",
  );
});
