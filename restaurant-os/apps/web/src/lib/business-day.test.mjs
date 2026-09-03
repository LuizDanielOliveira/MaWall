import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { periodRangeFrom, startOfDayInTimeZone } from "./business-day.js";

test("meia-noite de Sao Paulo e 03:00Z; a de Manaus, 04:00Z — o mesmo instante nao e o mesmo dia", () => {
  // 03/09/2026 02:30Z = 23:30 de 02/09 em Sao Paulo, 22:30 de 02/09 em Manaus.
  const now = new Date("2026-09-03T02:30:00Z");
  assert.equal(
    startOfDayInTimeZone(now, "America/Sao_Paulo").toISOString(),
    "2026-09-02T03:00:00.000Z",
  );
  assert.equal(
    startOfDayInTimeZone(now, "America/Manaus").toISOString(),
    "2026-09-02T04:00:00.000Z",
  );
  // Ja passou da meia-noite em Lisboa: o dia e 03/09.
  assert.equal(
    startOfDayInTimeZone(now, "Europe/Lisbon").toISOString(),
    "2026-09-02T23:00:00.000Z",
  );
});

test("virada de horario de verao: a meia-noite continua sendo 00:00 de parede", () => {
  // Nova York entra no horario de verao em 08/03/2026 as 02:00 local.
  const now = new Date("2026-03-08T12:00:00Z");
  const start = startOfDayInTimeZone(now, "America/New_York");
  assert.equal(start.toISOString(), "2026-03-08T05:00:00.000Z");
});

test("fuso invalido ou ausente cai no fuso do aparelho em vez de lancar numa tela de dinheiro", () => {
  const now = new Date("2026-09-03T15:00:00Z");
  const expected = new Date(now);
  expected.setHours(0, 0, 0, 0);
  assert.equal(startOfDayInTimeZone(now, undefined).getTime(), expected.getTime());
  assert.equal(startOfDayInTimeZone(now, "Nao/Existe").getTime(), expected.getTime());
});

test("24h e 7d sao janelas moveis; today e o dia da filial", () => {
  const now = new Date("2026-09-03T15:00:00Z");
  assert.equal(periodRangeFrom("24h", { now }).from, "2026-09-02T15:00:00.000Z");
  assert.equal(periodRangeFrom("7d", { now }).from, "2026-08-27T15:00:00.000Z");
  assert.equal(
    periodRangeFrom("today", { now, timeZone: "America/Sao_Paulo" }).from,
    "2026-09-03T03:00:00.000Z",
  );
});

test("Contas e Pedidos usam a mesma funcao, e nenhum dos dois define hoje com setHours", () => {
  const billing = readFileSync(new URL("../components/billing/billing.utils.ts", import.meta.url), "utf8");
  const orders = readFileSync(new URL("../components/orders/orders.utils.ts", import.meta.url), "utf8");
  for (const [name, source] of [["billing", billing], ["orders", orders]]) {
    assert.doesNotMatch(source, /setHours\(0, 0, 0, 0\)/, `${name} ainda define hoje no fuso do aparelho`);
    assert.match(source, /periodRangeFrom\(period, \{ timeZone: getActiveFormatting\(\)\.timeZone \}\)/, `${name} sem periodRangeFrom`);
  }
});
