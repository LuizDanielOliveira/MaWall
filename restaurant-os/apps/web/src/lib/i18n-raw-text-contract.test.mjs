import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

/**
 * Familia 4 da varredura: texto cru que o portao de i18n nao via, perda de
 * estoque sem motivo, e o preco previo do candidato de endereco sem dizer que
 * e estimativa.
 *
 * Auditoria de testes (item 12, fase 2, continuacao): a perda com motivo e a
 * taxa estimada viraram comportamento executado —
 * `estoque-perda-com-motivo.behavior` (o dialogo real nao grava perda, saida
 * ou ajuste sem motivo de 3 letras), `address-precision.behavior` (a lista
 * diz "estimativa" com a explicacao; so o ponto escolhido e cotado) e
 * `services/api/src/delivery/address-candidates-estimated-fee.spec.ts` (o
 * servico real marca `feeEstimated`). As chaves existem nos dois idiomas pelo
 * `i18n-static-keys.contract`. Ficam as reservas (a funcao das acoes nao e
 * exportada; prova-la pede montar a central inteira) e o portao de i18n, que
 * e governanca do gate.
 */
const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const reservations = read("../components/reservations/ReservationsCenter.tsx");
const gate = read("../../../../scripts/check-i18n-adoption.mjs");
const baseline = JSON.parse(read("../../../../scripts/baselines/i18n-adoption.json"));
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
