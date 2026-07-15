import { BadRequestException } from '@nestjs/common';

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;
const MAX_WINDOW_DAYS = 93;

export interface ImpactWindow {
  from: string;
  to: string;
  timezone: string;
  startAt: Date;
  endExclusiveAt: Date;
  days: number;
}

export interface ImpactWindows {
  current: ImpactWindow;
  baseline: ImpactWindow;
}

export function resolveImpactWindows(input: {
  from?: string;
  to?: string;
  timezone: string;
  now?: Date;
}): ImpactWindows {
  const now = input.now ?? new Date();
  assertTimeZone(input.timezone);
  const today = localDate(now, input.timezone);
  const from = input.from ?? today;
  const to = input.to ?? from;
  const startDay = parseDateOnly(from);
  const endDay = parseDateOnly(to);
  const todayDay = parseDateOnly(today);

  if (endDay.getTime() > todayDay.getTime()) {
    throw new BadRequestException(
      'O Cockpit de Impacto não aceita datas futuras.',
    );
  }

  if (startDay.getTime() > endDay.getTime()) {
    throw new BadRequestException(
      'A data inicial não pode ser posterior à data final.',
    );
  }

  const days = calendarDaysBetween(startDay, endDay) + 1;
  if (days > MAX_WINDOW_DAYS) {
    throw new BadRequestException(
      `O Cockpit de Impacto aceita no máximo ${MAX_WINDOW_DAYS} dias por consulta.`,
    );
  }

  const baselineEndDay = addCalendarDays(startDay, -1);
  const baselineStartDay = addCalendarDays(startDay, -days);

  return {
    current: buildWindow(from, to, input.timezone, days),
    baseline: buildWindow(
      formatCalendarDate(baselineStartDay),
      formatCalendarDate(baselineEndDay),
      input.timezone,
      days,
    ),
  };
}

export function localDate(value: Date, timezone: string): string {
  const parts = dateTimeParts(value, timezone);
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)}`;
}

function buildWindow(
  from: string,
  to: string,
  timezone: string,
  days: number,
): ImpactWindow {
  const startDay = parseDateOnly(from);
  const endExclusiveDay = addCalendarDays(parseDateOnly(to), 1);
  return {
    from,
    to,
    timezone,
    startAt: zonedMidnightToUtc(startDay, timezone),
    endExclusiveAt: zonedMidnightToUtc(endExclusiveDay, timezone),
    days,
  };
}

function parseDateOnly(value: string): Date {
  const match = DATE_ONLY.exec(value);
  if (!match) {
    throw new BadRequestException('Datas devem usar o formato YYYY-MM-DD.');
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    throw new BadRequestException('Data de calendário inválida.');
  }
  return parsed;
}

function zonedMidnightToUtc(day: Date, timezone: string): Date {
  const desired = Date.UTC(
    day.getUTCFullYear(),
    day.getUTCMonth(),
    day.getUTCDate(),
  );
  let candidate = desired;

  // Duas iterações resolvem offsets inteiros e transições de horário de verão
  // sem depender do timezone do processo Node.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const parts = dateTimeParts(new Date(candidate), timezone);
    const representedAsUtc = Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
      parts.second,
    );
    const correction = desired - representedAsUtc;
    candidate += correction;
    if (correction === 0) break;
  }

  return new Date(candidate);
}

function dateTimeParts(value: Date, timezone: string) {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const parts = Object.fromEntries(
    formatter
      .formatToParts(value)
      .filter((part) => part.type !== 'literal')
      .map((part) => [part.type, Number(part.value)]),
  );
  return {
    year: parts.year,
    month: parts.month,
    day: parts.day,
    hour: parts.hour,
    minute: parts.minute,
    second: parts.second,
  };
}

function assertTimeZone(timezone: string): void {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone }).format();
  } catch {
    throw new BadRequestException('Timezone da filial inválido.');
  }
}

function addCalendarDays(value: Date, amount: number): Date {
  const copy = new Date(value);
  copy.setUTCDate(copy.getUTCDate() + amount);
  return copy;
}

function calendarDaysBetween(start: Date, end: Date): number {
  return Math.round((end.getTime() - start.getTime()) / 86_400_000);
}

function formatCalendarDate(value: Date): string {
  return `${value.getUTCFullYear()}-${pad(value.getUTCMonth() + 1)}-${pad(value.getUTCDate())}`;
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}
