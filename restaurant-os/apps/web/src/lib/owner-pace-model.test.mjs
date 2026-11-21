import assert from "node:assert/strict";
import { test } from "node:test";
import {
  curveGeometry,
  curveTicks,
  curveWindow,
  hourlyByWallClock,
  localWallMinute,
  paceCurve,
  referenceDayKey,
  stopIndexAt,
} from "./owner-pace-model.js";

const SP = "America/Sao_Paulo";
const NY = "America/New_York";

/** Inicio da hora LOCAL `hour` de um dia de Sao Paulo (UTC-3, sem horario de verao em 2026). */
const sp = (day, hour) => new Date(Date.UTC(...day.split("-").map((v, i) => (i === 1 ? Number(v) - 1 : Number(v))), hour + 3)).toISOString();
const bucket = (start, revenueCents) => ({ start, revenueCents, orders: revenueCents > 0 ? 1 : 0 });

/** Dia comparado INTEIRO (24 baldes, como o servidor manda), com `sales` por hora local. */
const fullDay = (day, sales) => Array.from({ length: 24 }, (_, hour) => bucket(sp(day, hour), sales[hour] ?? 0));
/** Hoje da hora `from` ate `to` (inclusive), com zeros no meio. */
const todayRange = (day, from, to, sales) =>
  Array.from({ length: to - from + 1 }, (_, i) => bucket(sp(day, from + i), sales[from + i] ?? 0));

const sum = (values) => values.reduce((a, b) => a + b, 0);

function pace({ asOf = "2026-11-20T23:14:05.000Z", today, previous, cut, total, timeZone = SP, period = "today" }) {
  return {
    asOf,
    timeZone,
    period,
    bucket: "hour",
    current: { buckets: today, totalCents: total ?? sum(today.map((b) => b.revenueCents)), orders: 0 },
    previous: {
      buckets: previous,
      totalCents: sum(previous.map((b) => b.revenueCents)),
      orders: 0,
      totalUntilSameTimeCents: cut,
      ordersUntilSameTime: 0,
    },
  };
}

test("a hora e a da FILIAL (fuso da resposta), nunca a do aparelho", () => {
  assert.ok(localWallMinute("2026-11-20T23:14:05.000Z", SP) === 20 * 60 + 14);
  assert.ok(localWallMinute("2026-11-20T23:14:05.000Z", "UTC") === 23 * 60 + 14);
  // Meia-noite local e 0, nao 24 (o Intl pode escrever "24").
  assert.ok(localWallMinute("2026-11-21T03:00:00.000Z", SP) === 0);
  assert.ok(localWallMinute("nao e data", SP) === null);
  assert.ok(localWallMinute(null, SP) === null);
  assert.ok(localWallMinute("2026-11-20T23:14:05.000Z", "Fuso/Inexistente") === null);
});

test("alinha os dois dias pela HORA LOCAL, nao pela posicao no vetor (hoje comeca na 1a venda, o anterior a meia-noite)", () => {
  const curve = paceCurve(
    pace({
      today: todayRange("2026-11-20", 18, 20, { 18: 1000, 19: 2000, 20: 500 }),
      previous: fullDay("2026-11-13", { 18: 800, 19: 1500, 20: 1200, 21: 900 }),
      cut: 800 + 1500 + 280,
    }),
  );
  assert.ok(curve.start === 18 * 60 && curve.end === 22 * 60, `${curve.start}-${curve.end}`);
  assert.deepEqual(curve.stops.map((s) => s.minute), [1080, 1140, 1200, 1214]);
  assert.deepEqual(curve.stops.map((s) => s.todayCents), [0, 1000, 3000, 3500]);
  // Se alinhasse pela posicao, as 19h de hoje leriam a 1h do dia comparado (zero).
  assert.deepEqual(curve.stops.map((s) => s.previousCents), [0, 800, 2300, 2580]);
  assert.ok(curve.stops.at(-1).now === true && curve.stops.slice(0, -1).every((s) => !s.now));
  assert.ok(curve.yMax === 800 + 1500 + 1200 + 900, String(curve.yMax));
  assert.ok(!curve.empty);
});

test("a linha de hoje termina em AGORA com o total do servidor; a do dia comparado vai ate o fim do dia dela", () => {
  const curve = paceCurve(
    pace({
      today: todayRange("2026-11-20", 18, 20, { 18: 1000, 19: 2000, 20: 500 }),
      previous: fullDay("2026-11-13", { 18: 800, 19: 1500, 20: 1200, 21: 900, 23: 100 }),
      cut: 2580,
    }),
  );
  const last = curve.stops.at(-1);
  assert.ok(last.minute === 1214 && last.todayCents === 3500);
  assert.ok(curve.end === 24 * 60, "ultima venda as 23h: o desenho vai ate meia-noite");
  assert.ok(curve.previous.at(-1).minute === 24 * 60 && curve.previous.at(-1).cents === 4500);
  // O ponto de agora do dia comparado e o CORTE do servidor, o mesmo da frase.
  const nowPoint = curve.previous.find((p) => p.now);
  assert.ok(nowPoint.minute === 1214 && nowPoint.cents === 2580);
  // E a linha nunca desce.
  for (let i = 1; i < curve.previous.length; i += 1) {
    assert.ok(curve.previous[i].minute > curve.previous[i - 1].minute);
    assert.ok(curve.previous[i].cents >= curve.previous[i - 1].cents);
  }
});

test("balde de hoje DEPOIS de agora nao entra (o futuro de hoje nao existe)", () => {
  const curve = paceCurve(
    pace({
      today: todayRange("2026-11-20", 18, 22, { 18: 1000, 19: 2000, 20: 500, 22: 9999 }),
      previous: fullDay("2026-11-13", { 18: 800 }),
      cut: 800,
      total: 3500,
    }),
  );
  assert.ok(curve.stops.at(-1).todayCents === 3500);
  assert.ok(curve.stops.every((s) => s.minute <= 1214));
});

test("corte do servidor fora da hora corrente e limitado (a linha comparada nao volta nem salta)", () => {
  const base = {
    today: todayRange("2026-11-20", 18, 20, { 18: 1000 }),
    previous: fullDay("2026-11-13", { 18: 800, 19: 1500, 20: 1200 }),
  };
  const high = paceCurve(pace({ ...base, cut: 99_999 })).stops.at(-1).previousCents;
  assert.ok(high === 800 + 1500 + 1200, String(high));
  const low = paceCurve(pace({ ...base, cut: 10 })).stops.at(-1).previousCents;
  assert.ok(low === 800 + 1500, String(low));
  // Sem o corte (campo ausente), interpola dentro da hora: 14 de 60 minutos.
  const none = paceCurve(pace({ ...base, cut: undefined })).stops.at(-1).previousCents;
  assert.ok(none === 2300 + (1200 * 14) / 60, String(none));
});

test("pizzaria com cauda depois da meia-noite: a madrugada entra no acumulado e o desenho comeca 1h antes da noite", () => {
  const curve = paceCurve(
    pace({
      today: todayRange("2026-11-20", 0, 20, { 0: 300, 1: 100, 18: 1000, 19: 2000, 20: 500 }),
      previous: fullDay("2026-11-13", { 0: 200, 18: 800, 19: 1500, 20: 1200, 21: 900, 22: 600, 23: 300 }),
      cut: 2780,
    }),
  );
  assert.ok(curve.start === 17 * 60, `comeca as ${curve.start / 60}h`);
  assert.ok(curve.end === 24 * 60);
  assert.ok(curve.stops[0].minute === 17 * 60 && curve.stops[0].todayCents === 400 && curve.stops[0].previousCents === 200);
  assert.ok(curve.stops.at(-1).todayCents === 3900);
  assert.deepEqual(curve.ticks, [18 * 60, 20 * 60, 22 * 60, 24 * 60]);
});

test("o recorte da madrugada NAO engole o cafe da manha (venda as 7h e outra coisa)", () => {
  const hourly = (sales) => Array.from({ length: 24 }, (_, h) => sales[h] ?? 0);
  assert.deepEqual(curveWindow(hourly({ 7: 1, 8: 1, 18: 1, 21: 1 }), hourly({ 22: 1 }), 20), { start: 7, end: 23 });
  // Madrugada colada na abertura (gap curto) nao recorta.
  assert.deepEqual(curveWindow(hourly({ 1: 1, 4: 1 }), hourly({ 5: 1 }), 5), { start: 1, end: 6 });
  // Agora antes da abertura: o desenho comeca em agora.
  assert.deepEqual(curveWindow(hourly({}), hourly({ 18: 1, 23: 1 }), 10), { start: 10, end: 24 });
  // Nada vendido nos dois dias: uma janela curta ate agora, nunca vazia.
  const empty = curveWindow(hourly({}), hourly({}), 9);
  assert.ok(empty.start < empty.end && empty.end === 10);
  // Meia-noite e dez sem venda nenhuma: janela minima de 2h, dentro do dia.
  assert.deepEqual(curveWindow(hourly({}), hourly({}), 0), { start: 0, end: 2 });
});

test("dia de 25 horas (relogio volta): as duas 1h SOMAM; dia de 23 horas: a hora que nao existe vale zero", () => {
  // Nova York, 01/11/2026: 1h EDT (05:00Z) e 1h EST (06:00Z).
  const back = hourlyByWallClock(
    [bucket("2026-11-01T04:00:00.000Z", 50), bucket("2026-11-01T05:00:00.000Z", 100), bucket("2026-11-01T06:00:00.000Z", 70), bucket("2026-11-01T07:00:00.000Z", 10)],
    NY,
  );
  assert.deepEqual(back.slice(0, 3), [50, 170, 10]);
  // 08/03/2026: da 1h59 EST pula para 3h EDT; nao ha balde das 2h.
  const forward = hourlyByWallClock(
    [bucket("2026-03-08T06:00:00.000Z", 40), bucket("2026-03-08T07:00:00.000Z", 60)],
    NY,
  );
  assert.deepEqual(forward.slice(0, 4), [0, 40, 0, 60]);
});

test("balde faltando no meio: a hora vale zero e o acumulado segue reto", () => {
  const curve = paceCurve(
    pace({
      today: [bucket(sp("2026-11-20", 18), 1000), bucket(sp("2026-11-20", 20), 500)],
      previous: [bucket(sp("2026-11-13", 18), 800), bucket(sp("2026-11-13", 21), 100)],
      cut: 800,
    }),
  );
  assert.deepEqual(curve.stops.map((s) => s.todayCents), [0, 1000, 1000, 1500]);
  assert.deepEqual(curve.stops.map((s) => s.previousCents), [0, 800, 800, 800]);
});

test("a geometria cabe na caixa: hoje para em agora, o anterior chega na borda direita, sem NaN", () => {
  const curve = paceCurve(
    pace({
      today: todayRange("2026-11-20", 18, 20, { 18: 1000, 19: 2000, 20: 500 }),
      previous: fullDay("2026-11-13", { 18: 800, 19: 1500, 20: 1200, 21: 900 }),
      cut: 2580,
    }),
  );
  const g = curveGeometry(curve, 328, 58);
  const numbers = (d) => [...d.matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])]);
  for (const d of [g.today, g.previous, g.area]) {
    const points = numbers(d);
    assert.ok(points.length >= 2);
    for (const [x, y] of points) {
      assert.ok(x >= 0 && x <= 328 && y >= 0 && y <= 58, `${x},${y} fora da caixa`);
    }
  }
  const today = numbers(g.today);
  const span = curve.end - curve.start;
  assert.ok(Math.abs(today.at(-1)[0] - ((1214 - curve.start) / span) * 328) < 0.1, "hoje termina em agora");
  assert.ok(numbers(g.previous).at(-1)[0] === 328, "o anterior chega no fim do recorte");
  // O maior valor encosta na folga de cima; zero no chao.
  assert.ok(Math.min(...numbers(g.previous).map((p) => p[1])) === 6);
  assert.ok(today[0][1] === 56);
  assert.ok(g.area.endsWith("Z"));
  assert.ok(g.stops.length === curve.stops.length);

  // Tudo zero: linhas no chao, sem divisao por zero.
  const flat = curveGeometry(
    paceCurve(pace({ today: [], previous: fullDay("2026-11-13", {}), cut: 0, total: 0 })),
    300,
    58,
  );
  assert.ok(!/NaN|Infinity/.test(flat.today + flat.previous + flat.area));
});

test("o arrasto acha a hora pelo x, para em horas cheias e nunca passa de agora", () => {
  const curve = paceCurve(
    pace({
      today: todayRange("2026-11-20", 0, 20, { 0: 300, 18: 1000, 19: 2000, 20: 500 }),
      previous: fullDay("2026-11-13", { 0: 200, 18: 800, 19: 1500, 20: 1200, 21: 900, 23: 300 }),
      cut: 2780,
    }),
  );
  const width = 300;
  const xOf = (minute) => ((minute - curve.start) / (curve.end - curve.start)) * width;
  assert.ok(curve.stops[stopIndexAt(curve, xOf(19 * 60), width)].minute === 19 * 60);
  assert.ok(curve.stops[stopIndexAt(curve, xOf(19 * 60 + 25), width)].minute === 19 * 60);
  assert.ok(curve.stops[stopIndexAt(curve, xOf(19 * 60 + 35), width)].minute === 20 * 60);
  // Depois de agora (22h) e fora da caixa: agora; antes da caixa: a primeira hora.
  assert.ok(curve.stops[stopIndexAt(curve, xOf(22 * 60), width)].now);
  assert.ok(curve.stops[stopIndexAt(curve, width + 80, width)].now);
  assert.ok(stopIndexAt(curve, -40, width) === 0);
  assert.ok(stopIndexAt(null, 10, width) === 0);
});

test("eixo com poucas horas redondas", () => {
  assert.deepEqual(curveTicks(17, 24), [1080, 1200, 1320, 1440]);
  assert.deepEqual(curveTicks(20, 22), [1200, 1260, 1320]);
  assert.ok(curveTicks(0, 24).length <= 7);
  assert.ok(curveTicks(7, 23).every((m) => m >= 7 * 60 && m <= 23 * 60));
});

test("so le hoje e so com hora valida (7 dias ou asOf quebrado viram estado honesto)", () => {
  const base = { today: [], previous: fullDay("2026-11-13", {}), cut: 0 };
  assert.ok(paceCurve(pace({ ...base, period: "7d" })) === null);
  assert.ok(paceCurve(pace({ ...base, asOf: "quebrado" })) === null);
  assert.ok(paceCurve(null) === null);
  assert.ok(paceCurve(pace(base)).empty === true);
});

test("o dia comparado da legenda sai do fuso da filial", () => {
  assert.ok(referenceDayKey({ timeZone: SP, previous: { buckets: [{ start: "2026-11-13T03:00:00.000Z" }] } }) === "fri");
  assert.ok(referenceDayKey({ timeZone: "UTC", previous: { buckets: [{ start: "2026-11-14T02:00:00.000Z" }] } }) === "sat");
  assert.ok(referenceDayKey({ timeZone: SP, previous: { buckets: [] } }) === "lastWeek");
  assert.ok(referenceDayKey(null) === "lastWeek");
});
