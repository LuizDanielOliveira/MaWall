import { BadRequestException } from '@nestjs/common';
import {
  localDateKey,
  resolveBranchDateRange,
  type BranchDateRange,
} from '@restaurant-os/money-core';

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
  let current: BranchDateRange;
  try {
    current = resolveBranchDateRange({
      from: input.from,
      to: input.to,
      timeZone: input.timezone,
      now,
      maxDays: MAX_WINDOW_DAYS,
    });
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    if (error.message.includes('maximum')) {
      throw new BadRequestException(
        `O Cockpit de Impacto aceita no máximo ${MAX_WINDOW_DAYS} dias por consulta.`,
      );
    }
    if (error.message.includes('after')) {
      throw new BadRequestException(
        'A data inicial não pode ser posterior à data final.',
      );
    }
    if (error.message.includes('time zone')) {
      throw new BadRequestException('Timezone da filial inválido.');
    }
    throw new BadRequestException(
      error.message.includes('YYYY-MM-DD')
        ? 'Datas devem usar o formato YYYY-MM-DD.'
        : 'Data de calendário inválida.',
    );
  }
  const today = localDateKey(now, input.timezone);

  if (current.to > today) {
    throw new BadRequestException(
      'O Cockpit de Impacto não aceita datas futuras.',
    );
  }

  const baselineFrom = shiftCalendarDate(current.from, -current.days);
  const baselineTo = shiftCalendarDate(current.from, -1);
  const baseline = resolveBranchDateRange({
    from: baselineFrom,
    to: baselineTo,
    timeZone: input.timezone,
  });

  return {
    current: asImpactWindow(current),
    baseline: asImpactWindow(baseline),
  };
}

export function localDate(value: Date, timezone: string): string {
  try {
    return localDateKey(value, timezone);
  } catch (error) {
    if (
      error instanceof RangeError &&
      error.message.toLowerCase().includes('time zone')
    ) {
      throw new BadRequestException('Timezone da filial inválido.');
    }
    throw error;
  }
}

function asImpactWindow(range: BranchDateRange): ImpactWindow {
  return {
    from: range.from,
    to: range.to,
    timezone: range.timeZone,
    startAt: range.startAt,
    endExclusiveAt: range.endExclusiveAt,
    days: range.days,
  };
}

function shiftCalendarDate(value: string, amount: number): string {
  const copy = new Date(`${value}T00:00:00.000Z`);
  copy.setUTCDate(copy.getUTCDate() + amount);
  return copy.toISOString().slice(0, 10);
}
