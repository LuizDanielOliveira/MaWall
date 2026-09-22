import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

/**
 * Familia 4 da varredura: texto cru que o portao de i18n nao via, perda de
 * estoque sem motivo, e o preco previo do candidato de endereco sem dizer que
 * e estimativa.
 */
const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const reservations = read("../components/reservations/ReservationsCenter.tsx");
const inventory = read("../components/inventory/InventoryDialogs.tsx");
const picker = read("../components/delivery/AddressPicker.tsx");
const gate = read("../../../../scripts/check-i18n-adoption.mjs");
const baseline = JSON.parse(read("../../../../scripts/baselines/i18n-adoption.json"));
const deliveryService = read("../../../../services/api/src/delivery/delivery.service.ts");
const ptBR = read("../i18n/locales/pt-BR.ts");
const enUS = read("../i18n/locales/en-US.ts");
const ptBRReservations = read("../i18n/locales/parts/pt-BR.reservations.ts");
const enUSReservations = read("../i18n/locales/parts/en-US.reservations.ts");

function slice(source, startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  assert.notEqual(start, -1, `marcador nao encontrado: ${startMarker}`);
  const end = source.indexOf(endMarker, start);
  return source.slice(start, end === -1 ? undefined : end);
}

test("as acoes operacionais das reservas nascem em t(), com plural, e a funcao recebe o tradutor", () => {
  const fn = slice(reservations, "function buildOperationalActions(", "\nfunction ");
  assert.match(fn, /t: \(key: string, values\?: Record<string, unknown>\) => string,/);
  assert.equal((fn.match(/title: "/g) ?? []).length, 0, "titulo cru");
  assert.equal((fn.match(/description: "/g) ?? []).length, 0, "descricao crua");
  assert.equal((fn.match(/title: `/g) ?? []).length, 0, "titulo em template literal cru");
  for (const key of [
    "overdueTitle_one",
    "overdueTitle_other",
    "waitlistFreeTitle_other",
    "arrivingTitle_other",
    "waitingTooLongTitle_other",
    "pendingTitle_other",
    "allClearTitle",
    "allClearDescription",
    "freeTablesFor_one",
    "searching",
  ]) {
    assert.match(ptBRReservations, new RegExp(`^\\s+${key}:`, "m"), `pt-BR sem ${key}`);
    assert.match(enUSReservations, new RegExp(`^\\s+${key}:`, "m"), `en-US sem ${key}`);
  }
  assert.doesNotMatch(reservations, /pessoa\(s\)\./);
  assert.doesNotMatch(reservations, /Buscando mesas\.\.\.</);
});

test("o portao de i18n conta texto JSX alem de acento, e a baseline registra o estoque", () => {
  assert.match(gate, /const JSX_TEXT = /);
  assert.match(gate, /jsxText: \{ total: jsxTotal, files: jsxFiles \}/);
  assert.match(gate, /baseline sem `jsxText`/);
  assert.ok(baseline.jsxText && typeof baseline.jsxText.total === "number");
  const soma = Object.values(baseline.jsxText.files).reduce((a, b) => a + b, 0);
  assert.equal(soma, baseline.jsxText.total, "total de texto JSX inconsistente com os arquivos");
});

test("perda de estoque exige motivo como a saida manual", () => {
  assert.match(inventory, /if \(mode !== "in" && reason\.trim\(\)\.length < 3\) \{/);
  assert.doesNotMatch(inventory, /mode !== "waste" && reason/);
});

test("o preco previo do candidato e marcado como estimativa; o ponto escolhido e cotado por rota", () => {
  assert.match(deliveryService, /feeEstimated: true as const,/);
  assert.match(picker, /candidate\.feeEstimated/);
  assert.match(picker, /delivery\.address\.feeEstimatedHint/);
  for (const key of ["feeEstimated", "feeEstimatedHint"]) {
    assert.match(ptBR, new RegExp(`^\\s+${key}:`, "m"), `pt-BR sem ${key}`);
    assert.match(enUS, new RegExp(`^\\s+${key}:`, "m"), `en-US sem ${key}`);
  }
});
