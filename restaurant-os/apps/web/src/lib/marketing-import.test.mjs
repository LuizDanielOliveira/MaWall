import test from "node:test";
import assert from "node:assert/strict";
import {
  buildImportPayload,
  importNameKey,
  parseImportPrice,
  parseMenuImport,
  validateImportRow,
} from "./marketing-import.js";
import {
  importJournalKey,
  canRetryImportAttempt,
  readImportJournal,
  writeImportJournal,
} from "./marketing-import-journal.js";
import pt from "../i18n/locales/parts/pt-BR.marketing-import.js";
import en from "../i18n/locales/parts/en-US.marketing-import.js";
import { marketingImportCopy } from "../i18n/marketing-import-copy.js";

test("CSV BOM, quotes, escaped quotes, multiline description and Brazilian money are preserved", () => {
  const [row] = parseMenuImport(
    '\uFEFFnome;preço;categoria;descrição\r\n"X; Bacon";"R$ 1.234,56";Lanches;"Pão ""artesanal""\ncarne"',
  );
  assert.equal(row.name, "X; Bacon");
  assert.equal(row.description, 'Pão "artesanal"\ncarne');
  assert.equal(parseImportPrice(row.price), 123456);
  assert.equal(row.reviewed, false);
});
test("comma CSV requires named columns and accepts a quoted decimal comma", () => {
  const [row] = parseMenuImport('nome,preço,categoria\nBurger,"29,90",Lanches');
  assert.equal(parseImportPrice(row.price), 2990);
  assert.equal(parseMenuImport("Burger,29,90")[0].price, "");
});
for (const delimiter of [";", "\t", "|"])
  test(`structured text supports ${JSON.stringify(delimiter)}`, () => {
    const row = parseMenuImport(
      ["Burger", "29,90", "Lanches"].join(delimiter),
    )[0];
    assert.equal(row.category, "Lanches");
  });
test("plain text never invents missing or multiple prices", () => {
  const rows = parseMenuImport(
    "Burger 29,90\nPizza a partir de 39,90\nPizza P 39,90 G 59,90\nBebidas",
  );
  assert.equal(rows[0].price, "29,90");
  assert.deepEqual(
    rows.slice(1).map((row) => row.price),
    ["", "", ""],
  );
});
test("money is exact and rejects zero, negatives, ambiguity, nonfinite and mixed values", () => {
  for (const value of [
    "",
    "0",
    "0,00",
    "-1",
    "1.234",
    "1,234",
    "29,9",
    "NaN",
    "Infinity",
    "29,90 / 32,90",
    "=2+2",
    "99999999999",
  ])
    assert.equal(parseImportPrice(value), null, value);
  assert.equal(parseImportPrice("29.90"), 2990);
  assert.equal(parseImportPrice("29"), 2900);
});
test("formula injection, controls and inactive-catalog duplicates are blocked before creation", () => {
  const [row] = parseMenuImport('X-Bacon;29,90;Lanches;"=HYPERLINK(""evil"")"');
  assert.ok(
    validateImportRow(row, [{ name: "x bacon", isActive: false }], [row]).some(
      (message) => /Já existe/.test(message),
    ),
  );
  assert.ok(
    validateImportRow(row, [], [row]).some((message) =>
      /fórmulas/.test(message),
    ),
  );
  for (const value of [
    "=IMPORTXML()",
    "+2+3",
    "@SUM()",
    "-5",
    "\t=1",
    "bad\u0000name",
  ])
    assert.ok(
      validateImportRow({ ...row, name: value }, [], []).some((message) =>
        /fórmulas/.test(message),
      ),
    );
});
test("normalized names and selected-row duplicates cannot silently create two products", () => {
  assert.equal(importNameKey("  AÇAÍ — grande "), "acai grande");
  const rows = parseMenuImport("X-Bacon;29,90\nx bacon;32,90");
  assert.ok(
    validateImportRow(rows[0], [], rows).some((message) =>
      /repetido/.test(message),
    ),
  );
  rows[1].selected = false;
  assert.deepEqual(validateImportRow(rows[0], [], rows), []);
});
test("malformed CSV, duplicate header, excessive columns/rows/bytes are rejected as a whole", () => {
  for (const value of [
    'nome;preço\n"Burger;29,90',
    "nome;preço;preço\nBurger;29;30",
    "Burger;29;A;B;C",
    Array.from({ length: 101 }, (_, i) => `Item${i};29`).join("\n"),
    "x".repeat(131073),
  ])
    assert.throws(() => parseMenuImport(value));
});
test("100 items can be reviewed but only the first30 start selected", () => {
  const rows = parseMenuImport(
    Array.from({ length: 100 }, (_, i) => `Item${i};29`).join("\n"),
  );
  assert.equal(rows.length, 100);
  assert.equal(rows.filter((row) => row.selected).length, 30);
});
test("payload never publishes, guesses costs, or creates categories", () => {
  const [row] = parseMenuImport("Burger;29,90;Lanches;Carne");
  const payload = buildImportPayload(row, [{ id: "cat", name: "Lanches" }]);
  assert.deepEqual(payload, {
    name: "Burger",
    priceCents: 2990,
    categoryId: "cat",
    description: "Carne",
    type: "SIMPLE",
    isActive: false,
    isAvailable: false,
  });
  assert.throws(() => buildImportPayload(row, []));
  assert.throws(() => buildImportPayload({ ...row, price: "" }, []));
  assert.ok(Object.isFrozen(payload));
});
test("retry receipts are scoped and never extend the original safe retry window", () => {
  const memory = new Map();
  const storage = {
    setItem: (key, value) => memory.set(key, value),
    getItem: (key) => memory.get(key) ?? null,
  };
  const now = Date.now();
  const entry = {
    key: "12345678-1234-1234-1234-123456789abc",
    startedAt: now,
    status: "uncertain",
    payload: buildImportPayload(parseMenuImport("Burger;29")[0], []),
  };
  writeImportJournal(storage, "tenantA/branchA/userA", [entry]);
  assert.deepEqual(
    readImportJournal(storage, "tenantB/branchA/userA", now),
    [],
  );
  const [restored] = readImportJournal(storage, "tenantA/branchA/userA", now);
  assert.equal(restored.key, entry.key);
  assert.deepEqual(restored.payload, entry.payload);
  assert.equal(canRetryImportAttempt(restored, now + 20 * 3600000), false);
  assert.equal(canRetryImportAttempt(restored, now - 1), false);
  assert.equal(
    canRetryImportAttempt({ ...restored, status: "created" }, now),
    false,
  );
});
test("receipt parser rejects added fields, malformed data, excessive prices and duplicate command IDs", () => {
  const entry = {
    key: "12345678-1234-1234-1234-123456789abc",
    startedAt: Date.now() - 1000,
    status: "uncertain",
    payload: buildImportPayload(parseMenuImport("Burger;29")[0], []),
  };
  for (const payload of [
    { ...entry.payload, costCents: 1 },
    { ...entry.payload, isActive: true },
    { ...entry.payload, description: {} },
    { ...entry.payload, categoryId: 2 },
    { ...entry.payload, priceCents: 10000001 },
  ])
    assert.throws(() =>
      readImportJournal(
        { getItem: () => JSON.stringify([{ ...entry, payload }]) },
        "scope",
      ),
    );
  assert.throws(() =>
    readImportJournal(
      { getItem: () => JSON.stringify([entry, entry]) },
      "scope",
    ),
  );
  const [restored] = readImportJournal(
    { getItem: () => JSON.stringify([{ ...entry, unknown: "not trusted" }]) },
    "scope",
  );
  assert.equal(restored.unknown, undefined);
  assert.ok(Object.isFrozen(restored.payload));
  assert.ok(
    importJournalKey("actor/tenant/branch").includes(
      encodeURIComponent("actor/tenant/branch"),
    ),
  );
});
test("localization has complete English coverage and English CSV examples parse without guessing", () => {
  assert.deepEqual(Object.keys(en).sort(), Object.keys(pt).sort());
  assert.equal(
    marketingImportCopy("found", { count: 2 }, "en-US"),
    "2 items found. Check every name and price before continuing.",
  );
  const rows = parseMenuImport(marketingImportCopy("text27", {}, "en-US"));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].name, "Bacon burger");
  assert.equal(parseImportPrice(rows[0].price), 2990);
});
