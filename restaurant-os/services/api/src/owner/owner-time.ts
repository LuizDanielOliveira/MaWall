import {
  localDateKey,
  resolveBranchDateRange,
} from '@restaurant-os/money-core';

/**
 * Relogio da loja para o app do dono: o dia (fuso da filial), as horas do dia
 * e a hora curta das frases. Os formatadores `Intl` ficam em cache por chave:
 * criar um por chamada, em laco, foi um dos custos medidos na v1.
 */

const HOUR_MS = 3_600_000;

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(
  key: string,
  build: () => Intl.DateTimeFormat,
): Intl.DateTimeFormat {
  const cached = formatters.get(key);
  if (cached) return cached;
  const created = build();
  formatters.set(key, created);
  return created;
}

/** "21:14" na hora da loja. */
export function clockOf(at: Date, timeZone: string): string {
  return formatter(
    `clock:${timeZone}`,
    () =>
      new Intl.DateTimeFormat('pt-BR', {
        timeZone,
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      }),
  ).format(at);
}

/** "27/11" na data da loja. */
export function dateOf(at: Date, timeZone: string): string {
  return formatter(
    `date:${timeZone}`,
    () =>
      new Intl.DateTimeFormat('pt-BR', {
        timeZone,
        day: '2-digit',
        month: '2-digit',
      }),
  ).format(at);
}

/** A hora local (0 a 23) do instante. */
export function localHourOf(at: Date, timeZone: string): number {
  const parts = formatter(
    `hour:${timeZone}`,
    () =>
      new Intl.DateTimeFormat('en-US', {
        timeZone,
        hour: '2-digit',
        hourCycle: 'h23',
      }),
  ).formatToParts(at);
  return Number(parts.find((part) => part.type === 'hour')?.value ?? '0');
}

/** Soma dias a uma chave AAAA-MM-DD no calendario puro (sem fuso). */
export function shiftDateKey(key: string, days: number): string {
  const [year, month, day] = key.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + days))
    .toISOString()
    .slice(0, 10);
}

/** Dia da semana (0 = domingo) de uma chave AAAA-MM-DD. */
export function weekdayOfKey(key: string): number {
  const [year, month, day] = key.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

export type StoreDay = { key: string; start: Date; end: Date };

/** O dia da loja (meia-noite local a meia-noite local), como `salesPace`. */
export function storeDay(key: string, timeZone: string): StoreDay {
  const range = resolveBranchDateRange({ from: key, timeZone });
  return { key, start: range.startAt, end: range.endExclusiveAt };
}

export function todayKeyOf(now: Date, timeZone: string): string {
  return localDateKey(now, timeZone);
}

export type HourBucket = {
  start: Date;
  end: Date;
  hour: number;
  cents: number;
  orders: number;
};

/**
 * As horas do dia da loja, de hora em hora desde a meia-noite local. No dia
 * de 23 h falta uma hora; no de 25 h a hora repetida vira um balde so (a
 * mesma regra de `hourBuckets` em `reports.service.ts`).
 */
export function hourBucketsOf(day: StoreDay, timeZone: string): HourBucket[] {
  const buckets: HourBucket[] = [];
  for (let at = day.start.getTime(); at < day.end.getTime(); at += HOUR_MS) {
    const end = new Date(Math.min(at + HOUR_MS, day.end.getTime()));
    const hour = localHourOf(new Date(at), timeZone);
    const last = buckets[buckets.length - 1];
    if (last && last.hour === hour) {
      last.end = end;
      continue;
    }
    buckets.push({ start: new Date(at), end, hour, cents: 0, orders: 0 });
  }
  return buckets;
}

/**
 * O instante, no dia `day`, em que o relogio da loja marca o mesmo horario de
 * agora (o corte da comparacao "ate agora"), preso dentro do dia.
 */
export function sameLocalTimeOn(
  now: Date,
  todayStart: Date,
  day: StoreDay,
): Date {
  const elapsed = now.getTime() - todayStart.getTime();
  return new Date(
    Math.min(
      Math.max(day.start.getTime() + elapsed, day.start.getTime()),
      day.end.getTime() - 1,
    ),
  );
}

const WEEKDAY_PAST = [
  'domingo passado',
  'segunda passada',
  'terça passada',
  'quarta passada',
  'quinta passada',
  'sexta passada',
  'sábado passado',
];

/** "sexta passada": o mesmo dia da semana, 7 dias antes. */
export function lastWeekLabel(todayKey: string): string {
  return WEEKDAY_PAST[weekdayOfKey(todayKey)];
}
