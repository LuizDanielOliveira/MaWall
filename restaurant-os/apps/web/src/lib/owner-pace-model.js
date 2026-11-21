/**
 * A CURVA DO DIA do app do dono (aba Hoje), em contas puras.
 *
 * Entra a resposta de `GET /reports/sales-pace?period=today`
 * (`owner/api/pace-api.ts`) e sai tudo o que o desenho precisa: o recorte de
 * horas, as duas linhas ACUMULADAS (hoje e o dia comparado), a escala, o ponto
 * de "agora", as paradas do arrasto e as horas marcadas no eixo. O componente
 * (`owner/ui/DayCurve.tsx`) so desenha.
 *
 * Regras:
 *  - A hora e a da FILIAL (`timeZone` da resposta), nunca a do aparelho. Os
 *    dois dias se alinham pela hora do relogio da parede: o balde das 19h de
 *    hoje fica em cima do balde das 19h do dia comparado.
 *  - Dia de 25 horas (o relogio volta): as duas horas iguais SOMAM. Dia de 23
 *    horas (o relogio pula) ou balde que falta no meio: a hora vale zero, a
 *    linha segue reta. O acumulado nunca desce.
 *  - A linha de hoje termina em AGORA (`asOf`), com o total de hoje. A do dia
 *    comparado vai ate o fim do dia dele (a ultima hora com venda), passando
 *    em "agora" pelo valor que o servidor cortou no mesmo horario
 *    (`totalUntilSameTimeCents`), o mesmo da frase de comparacao.
 *  - Pizzaria que vende depois da meia-noite: a cauda da madrugada (ate 5h)
 *    entra no ACUMULADO, mas o desenho comeca uma hora antes da abertura da
 *    noite. Sem isso, 18h-24h ocupariam um quarto da largura.
 *  - O arrasto para em horas cheias e em "agora"; nunca depois de agora (o
 *    futuro de hoje nao existe).
 */
import { localWeekday } from "./owner-compare-model.js";

const HOURS_IN_DAY = 24;
/** Ultima hora que ainda conta como "madrugada" da noite anterior. */
const EARLY_LAST_HOUR = 5;
/** Horas vazias entre a madrugada e a abertura para valer o recorte. */
const EARLY_GAP_HOURS = 4;
/** Menor janela desenhada, em horas. */
const MIN_SPAN_HOURS = 2;
const WEEKDAY_KEYS = Object.freeze(["sun", "mon", "tue", "wed", "thu", "fri", "sat"]);

const finite = (value) => (typeof value === "number" && Number.isFinite(value) ? value : null);

/**
 * Minutos desde a meia-noite LOCAL (0 a 1439) de um instante ISO, no fuso da
 * filial. `null` se o instante ou o fuso nao der para ler.
 */
export function localWallMinute(iso, timeZone) {
  if (typeof iso !== "string") return null;
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return null;
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(at);
    const hour = Number(parts.find((part) => part.type === "hour")?.value);
    const minute = Number(parts.find((part) => part.type === "minute")?.value);
    if (!Number.isFinite(hour) || !Number.isFinite(minute)) return null;
    return (hour % HOURS_IN_DAY) * 60 + minute;
  } catch {
    return null;
  }
}

/** Venda por hora LOCAL (24 posicoes); hora repetida soma, hora que falta e zero. */
export function hourlyByWallClock(buckets, timeZone) {
  const out = new Array(HOURS_IN_DAY).fill(0);
  for (const bucket of Array.isArray(buckets) ? buckets : []) {
    const minute = localWallMinute(bucket?.start, timeZone);
    const cents = finite(bucket?.revenueCents);
    if (minute === null || cents === null || cents <= 0) continue;
    out[Math.floor(minute / 60)] += cents;
  }
  return out;
}

/** Acumulado ate o inicio da hora `hour` (soma das horas antes dela). */
function cumulativeBefore(hourly, hour) {
  let sum = 0;
  for (let index = 0; index < Math.min(hour, HOURS_IN_DAY); index += 1) sum += hourly[index];
  return sum;
}

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

/** O recorte de horas [inicio, fim) que o desenho mostra. */
export function curveWindow(todayHourly, previousHourly, nowHour) {
  const saleHours = [];
  for (let hour = 0; hour < HOURS_IN_DAY; hour += 1) {
    if (todayHourly[hour] > 0 || previousHourly[hour] > 0) saleHours.push(hour);
  }
  let start;
  let end;
  if (saleHours.length === 0) {
    end = Math.min(HOURS_IN_DAY, nowHour + 1);
    start = Math.max(0, end - 3);
  } else {
    start = saleHours[0];
    const early = saleHours.filter((hour) => hour <= EARLY_LAST_HOUR);
    const later = saleHours.filter((hour) => hour > EARLY_LAST_HOUR);
    if (early.length > 0 && later.length > 0) {
      const gap = later[0] - early[early.length - 1] - 1;
      if (gap >= EARLY_GAP_HOURS) start = later[0] - 1;
    }
    let lastPrevious = -1;
    for (let hour = HOURS_IN_DAY - 1; hour >= 0; hour -= 1) {
      if (previousHourly[hour] > 0) {
        lastPrevious = hour;
        break;
      }
    }
    end = Math.min(HOURS_IN_DAY, Math.max(lastPrevious + 1, nowHour + 1));
  }
  // "Agora" esta sempre dentro do desenho.
  start = Math.min(start, nowHour);
  if (end - start < MIN_SPAN_HOURS) {
    start = Math.max(0, end - MIN_SPAN_HOURS);
    end = Math.min(HOURS_IN_DAY, start + MIN_SPAN_HOURS);
  }
  return { start, end };
}

/** Horas marcadas no eixo: poucas, em multiplos redondos. Em minutos. */
export function curveTicks(start, end) {
  const span = end - start;
  const step = span <= 4 ? 1 : span <= 8 ? 2 : span <= 12 ? 3 : 4;
  const ticks = [];
  for (let hour = Math.ceil(start / step) * step; hour <= end; hour += step) ticks.push(hour * 60);
  return ticks;
}

/**
 * O modelo da curva. `null` quando a resposta nao e de hoje ou nao da para
 * ler a hora de agora (a tela mostra o estado "ainda nao disponivel").
 *
 * @param {any} pace  resposta de `sales-pace` com `period: "today"`
 */
export function paceCurve(pace) {
  if (!pace || pace.period !== "today" || !pace.current || !pace.previous) return null;
  const timeZone = pace.timeZone;
  const now = localWallMinute(pace.asOf, timeZone);
  if (now === null) return null;
  const nowHour = Math.floor(now / 60);

  const today = hourlyByWallClock(pace.current.buckets, timeZone);
  // Balde de hoje depois de agora nao existe; se vier, nao entra no desenho.
  for (let hour = nowHour + 1; hour < HOURS_IN_DAY; hour += 1) today[hour] = 0;
  const previous = hourlyByWallClock(pace.previous.buckets, timeZone);
  const { start, end } = curveWindow(today, previous, nowHour);

  const todayBeforeNow = cumulativeBefore(today, nowHour);
  const todayTotal = finite(pace.current.totalCents) ?? cumulativeBefore(today, HOURS_IN_DAY);
  const todayNow = Math.max(todayBeforeNow, todayTotal);

  const previousLow = cumulativeBefore(previous, nowHour);
  const previousHigh = cumulativeBefore(previous, nowHour + 1);
  const cut = finite(pace.previous.totalUntilSameTimeCents);
  const previousNow =
    cut === null
      ? previousLow + ((previousHigh - previousLow) * (now % 60)) / 60
      : clamp(cut, previousLow, previousHigh);

  // Paradas do arrasto (e os pontos da linha de hoje): horas cheias ate agora.
  const stops = [];
  for (let hour = start; hour * 60 < now; hour += 1) {
    stops.push({
      minute: hour * 60,
      now: false,
      todayCents: cumulativeBefore(today, hour),
      previousCents: cumulativeBefore(previous, hour),
    });
  }
  stops.push({ minute: now, now: true, todayCents: todayNow, previousCents: previousNow });

  const previousPoints = [];
  for (let hour = start; hour <= end; hour += 1) {
    const minute = hour * 60;
    if (minute === now) continue;
    if (minute > now && !previousPoints.some((point) => point.now)) {
      previousPoints.push({ minute: now, cents: previousNow, now: true });
    }
    previousPoints.push({ minute, cents: cumulativeBefore(previous, hour), now: false });
  }
  if (!previousPoints.some((point) => point.now)) {
    previousPoints.push({ minute: now, cents: previousNow, now: true });
    previousPoints.sort((a, b) => a.minute - b.minute);
  }

  const previousEnd = cumulativeBefore(previous, end);
  return {
    timeZone,
    now,
    start: start * 60,
    end: end * 60,
    yMax: Math.max(todayNow, previousEnd, previousNow),
    stops,
    previous: previousPoints,
    ticks: curveTicks(start, end),
    empty: todayNow <= 0 && previousEnd <= 0,
  };
}

/**
 * A geometria em pixels para uma caixa `width` x `height`. `top` e `bottom`
 * sao as folgas para o ponto de agora nao encostar na borda.
 */
export function curveGeometry(curve, width, height, { top = 6, bottom = 2 } = {}) {
  const span = Math.max(1, curve.end - curve.start);
  const x = (minute) => ((clamp(minute, curve.start, curve.end) - curve.start) / span) * width;
  const usable = Math.max(1, height - top - bottom);
  const y = (cents) =>
    curve.yMax > 0 ? top + (1 - clamp(cents, 0, curve.yMax) / curve.yMax) * usable : height - bottom;
  const fixed = (value) => Math.round(value * 10) / 10;
  const line = (points) =>
    points.map((point, index) => `${index === 0 ? "M" : "L"}${fixed(point[0])} ${fixed(point[1])}`).join(" ");

  const todayPoints = curve.stops.map((stop) => [x(stop.minute), y(stop.todayCents)]);
  const previousPoints = curve.previous.map((point) => [x(point.minute), y(point.cents)]);
  const first = todayPoints[0];
  const lastPoint = todayPoints[todayPoints.length - 1];
  const floor = fixed(height - bottom);
  return {
    width,
    height,
    today: line(todayPoints),
    area: `${line(todayPoints)} L${fixed(lastPoint[0])} ${floor} L${fixed(first[0])} ${floor} Z`,
    previous: line(previousPoints),
    stops: curve.stops.map((stop) => ({
      x: fixed(x(stop.minute)),
      today: fixed(y(stop.todayCents)),
      previous: fixed(y(stop.previousCents)),
    })),
    ticks: curve.ticks.map((minute) => ({ minute, percent: (x(minute) / width) * 100 })),
  };
}

/** A parada mais perto de um x (em pixels) na caixa de largura `width`. */
export function stopIndexAt(curve, x, width) {
  if (!curve || curve.stops.length === 0) return 0;
  const span = Math.max(1, curve.end - curve.start);
  const minute = curve.start + (clamp(x, 0, width) / Math.max(1, width)) * span;
  let best = 0;
  for (let index = 1; index < curve.stops.length; index += 1) {
    if (Math.abs(curve.stops[index].minute - minute) < Math.abs(curve.stops[best].minute - minute)) {
      best = index;
    }
  }
  return best;
}

/** O dia comparado para a legenda: `fri` ("Sexta passada"), ou `lastWeek`. */
export function referenceDayKey(pace) {
  const first = Array.isArray(pace?.previous?.buckets) ? pace.previous.buckets[0] : null;
  const weekday = localWeekday(first?.start ?? null, pace?.timeZone);
  return weekday === null ? "lastWeek" : WEEKDAY_KEYS[weekday];
}
