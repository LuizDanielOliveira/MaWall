import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

/**
 * Conferencia CEGA do fechamento de caixa.
 *
 * O esperado e a diferenca so aparecem depois que o contado foi confirmado, e
 * a partir dai o contado nao muda. Este contrato le o componente e os locales:
 * se alguem voltar a desenhar o esperado acima do campo, ou destravar o campo
 * depois de revelar, ele reprova pelo nome.
 */
const dialogs = readFileSync(
  new URL("../components/cash/CashDialogs.tsx", import.meta.url),
  "utf8",
);
const styles = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
// `cash` e uma PARTE lazy desde 03/09/2026 (ver LOCALE_PARTS em i18n/index.ts):
// o texto do caixa mora em `parts/*.cash.ts`, nao mais no nucleo.
const ptBR = readFileSync(
  new URL("../i18n/locales/parts/pt-BR.cash.ts", import.meta.url),
  "utf8",
);
const enUS = readFileSync(
  new URL("../i18n/locales/parts/en-US.cash.ts", import.meta.url),
  "utf8",
);

function closeShiftDialog() {
  const start = dialogs.indexOf("export function CloseCashDialog(");
  assert.notEqual(start, -1, "CloseCashDialog nao encontrado");
  const end = dialogs.indexOf("\nfunction ", start + 1);
  return dialogs.slice(start, end === -1 ? undefined : end);
}

test("o esperado da gaveta so e desenhado depois de revelar", () => {
  const source = closeShiftDialog();
  const expected = source.indexOf("summary.cash.expectedCashCents)}</strong>");
  assert.notEqual(expected, -1, "esperado nao renderizado");
  const guard = source.lastIndexOf("{revealed && (", expected);
  assert.notEqual(guard, -1, "esperado fora do bloco `revealed &&`");
  const between = source.slice(guard, expected);
  assert.equal(
    (between.match(/\{revealed \? \(/g) ?? []).length,
    0,
    "esperado deve estar diretamente sob `revealed &&`",
  );
});

test("a pre-visualizacao da diferenca e o estado revelado; antes dela ha o botao de confirmar", () => {
  const source = closeShiftDialog();
  const preview = source.indexOf("<DifferencePreview difference={difference} />");
  assert.notEqual(preview, -1);
  const ternary = source.lastIndexOf("{revealed ? (", preview);
  assert.notEqual(ternary, -1, "DifferencePreview fora do ramo revelado");
  assert.match(source, /className="cash-difference-preview is-blind"/);
  assert.match(source, /onClick=\{confirmCount\}/);
  assert.match(
    source,
    /disabled=\{countedCents === null\}/,
    "confirmar sem valor valido nao pode existir",
  );
});

test("depois de revelar, o contado fica travado e o fechamento so abre com a contagem confirmada", () => {
  const source = closeShiftDialog();
  assert.match(source, /readOnly=\{revealed\}/);
  assert.match(
    source,
    /disabled=\{\s*saving \|\| !revealed \|\| summary\.totals\.pendingBillsCount > 0\s*\}/,
  );
  assert.match(source, /if \(!revealed\) \{\s*confirmCount\(\);\s*return;\s*\}/);
});

test("as quatro chaves novas existem nos dois locales, e o estilo cego existe", () => {
  for (const key of ["blindTitle", "blindHint", "confirmCount", "countedLocked"]) {
    assert.match(ptBR, new RegExp(`^\\s+${key}:`, "m"), `pt-BR sem ${key}`);
    assert.match(enUS, new RegExp(`^\\s+${key}:`, "m"), `en-US sem ${key}`);
  }
  assert.match(styles, /\.cash-difference-preview\.is-blind \{/);
  assert.match(styles, /\.cash-difference-preview\.is-blind button \{[^}]*min-height: 44px/);
});
