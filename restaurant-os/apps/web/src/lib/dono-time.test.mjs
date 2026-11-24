import assert from "node:assert/strict";
import test from "node:test";

import {
  agoParts,
  agoShort,
  calendarDayDiff,
  clockAt,
  clockSkewMs,
  dayKeyAt,
  dayKeyDiff,
  endAfterMinutes,
  formatterCount,
  minutesUntil,
  msOf,
  serverNowMs,
  shortDateAt,
  weekdayOfDayKey,
  whenOf,
} from "./dono-time.js";

const SP = { timeZone: "America/Sao_Paulo", locale: "pt-BR" };
// Sexta, 27/11/2026, 20:14 em Sao Paulo (UTC-3).
const NOW = Date.parse("2026-11-27T23:14:00Z");

test("hora e dia no fuso da loja, nao no do aparelho", () => {
  assert.equal(clockAt(NOW, SP), "20:14");
  assert.equal(clockAt(NOW, { timeZone: "Asia/Tokyo", locale: "pt-BR" }), "08:14");
  assert.equal(dayKeyAt(NOW, SP.timeZone), "2026-11-27");
  // 23:30 em SP ja e o dia seguinte em UTC: o dia da loja continua 27.
  assert.equal(dayKeyAt(Date.parse("2026-11-28T02:30:00Z"), SP.timeZone), "2026-11-27");
  assert.equal(shortDateAt(NOW, SP), "27/11");
  assert.equal(clockAt("nao e data", SP), "");
  assert.equal(clockAt(null, SP), "");
});

test("formatador em cache: laco de mil chamadas nao cria formatador novo", () => {
  clockAt(NOW, SP);
  const before = formatterCount();
  for (let i = 0; i < 1000; i += 1) clockAt(NOW + i * 60_000, SP);
  assert.equal(formatterCount(), before);
});

test("diferenca de dias de calendario no fuso da loja", () => {
  assert.equal(dayKeyDiff("2026-11-27", "2026-11-28"), 1);
  assert.equal(dayKeyDiff("2026-12-31", "2027-01-01"), 1);
  assert.equal(dayKeyDiff("x", "2026-11-28"), null);
  assert.equal(calendarDayDiff(NOW, NOW + 3 * 3_600_000, SP.timeZone), 0);
  assert.equal(calendarDayDiff(NOW, NOW + 4 * 3_600_000, SP.timeZone), 1);
});

test("dia da semana de uma chave, com deslocamento", () => {
  assert.equal(weekdayOfDayKey("2026-11-27"), 5);
  assert.equal(weekdayOfDayKey("2026-11-27", -1), 4);
  assert.equal(weekdayOfDayKey("2026-11-29"), 0);
  assert.equal(weekdayOfDayKey(""), null);
});

test("prazo: hoje, amanha (virada da meia-noite) e outra data", () => {
  assert.deepEqual(whenOf(NOW + 60 * 60_000, NOW, SP), { kind: "today", time: "21:14", date: "" });
  assert.deepEqual(whenOf(NOW + 4 * 3_600_000, NOW, SP), { kind: "tomorrow", time: "00:14", date: "" });
  assert.deepEqual(whenOf(NOW + 3 * 86_400_000, NOW, SP), { kind: "date", time: "20:14", date: "30/11" });
  assert.equal(whenOf(null, NOW, SP), null);
});

test("relogio do aparelho errado: a diferenca corrige o agora", () => {
  // Aparelho 10 min atrasado: recebeu a resposta marcando 20:04 quando o servidor dizia 20:14.
  const skew = clockSkewMs("2026-11-27T23:14:00.000Z", NOW - 10 * 60_000);
  assert.equal(skew, 10 * 60_000);
  assert.equal(serverNowMs(NOW - 10 * 60_000, skew), NOW);
  // Aparelho adiantado 2 h.
  assert.equal(clockSkewMs("2026-11-27T23:14:00.000Z", NOW + 2 * 3_600_000), -2 * 3_600_000);
  // Ruido de rede (menos de 5 s) nao conta.
  assert.equal(clockSkewMs("2026-11-27T23:14:00.000Z", NOW + 3_000), 0);
  assert.equal(clockSkewMs(null, NOW), 0);
  assert.equal(serverNowMs(NOW, Number.NaN), NOW);
});

test("ha quanto tempo", () => {
  assert.deepEqual(agoParts(NOW - 30_000, NOW), { unit: "now", n: 0 });
  assert.deepEqual(agoParts(NOW + 5 * 60_000, NOW), { unit: "now", n: 0 });
  assert.deepEqual(agoParts(NOW - 12 * 60_000, NOW), { unit: "min", n: 12 });
  assert.deepEqual(agoParts(NOW - 125 * 60_000, NOW), { unit: "h", n: 2 });
  assert.deepEqual(agoParts(NOW - 3 * 86_400_000, NOW), { unit: "d", n: 3 });
  assert.equal(agoParts(null, NOW), null);
  assert.equal(agoShort({ unit: "min", n: 12 }), "12 min");
  assert.equal(agoShort({ unit: "h", n: 2 }), "2 h");
  assert.equal(agoShort({ unit: "d", n: 1 }), "1 dia");
  assert.equal(agoShort({ unit: "now", n: 0 }), "");
});

test("minutos ate e fim depois de minutos", () => {
  assert.equal(endAfterMinutes(NOW, 60), NOW + 3_600_000);
  assert.equal(minutesUntil(NOW + 61_000, NOW), 2);
  assert.equal(minutesUntil(NOW - 1, NOW), 0);
  assert.equal(msOf(""), null);
  assert.equal(msOf(Number.NaN), null);
});
