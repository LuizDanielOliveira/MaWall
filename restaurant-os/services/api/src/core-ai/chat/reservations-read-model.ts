import { ReservationStatus } from '@prisma/client';
import { resolveBranchDateRange } from '@restaurant-os/money-core';
import type { PrismaService } from '../../database/prisma.service';
import {
  daysBetween,
  localClock,
  shiftDateKey,
  type ToolDateRange,
} from './business-read-model';

/**
 * AS RESERVAS PARA A SINAPSE, SEM NOME NEM TELEFONE.
 *
 * "Quantas reservas tenho no sabado?", "qual horario lota?", "quanta gente
 * nao aparece?". Sai daqui a agenda em numeros: por dia, por horario, por
 * status, o tamanho dos grupos, o nao comparecimento e as proximas, com a
 * mesa quando ha. Nome, telefone e observacao da reserva nunca sao lidos.
 */

/** Uma reserva ocupa a agenda enquanto esta pendente, confirmada ou sentada. */
const ACTIVE: readonly ReservationStatus[] = [
  ReservationStatus.PENDING,
  ReservationStatus.CONFIRMED,
  ReservationStatus.SEATED,
];

const STATUS_LABEL: Readonly<Record<ReservationStatus, string>> = {
  PENDING: 'pendente',
  CONFIRMED: 'confirmada',
  SEATED: 'sentada',
  CANCELLED: 'cancelada',
  NO_SHOW: 'não compareceu',
};

const WEEKDAY_SHORT = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];

/** Dias de agenda numa leitura (dois meses). */
export const MAX_RESERVATION_DAYS = 62;
const UPCOMING_LIMIT = 10;

type ReservationRow = {
  startsAt: Date;
  partySize: number;
  status: ReservationStatus;
  table: { name: string | null; code: string } | null;
};

export async function readReservations(
  prisma: Pick<PrismaService, 'reservation'>,
  input: Readonly<{
    tenantId: string;
    branchId: string;
    timeZone: string;
    now: Date;
    /** Intervalo ja conferido; null = hoje e os proximos 6 dias. */
    range: ToolDateRange | null;
  }>,
) {
  const todayKey = localClock(input.now, input.timeZone).dateKey;
  const from = input.range?.from ?? todayKey;
  const to = input.range?.to ?? shiftDateKey(todayKey, 6);
  const window = resolveBranchDateRange({
    from,
    to,
    timeZone: input.timeZone,
  });
  const rows = (await prisma.reservation.findMany({
    where: {
      tenantId: input.tenantId,
      branchId: input.branchId,
      startsAt: { gte: window.startAt, lt: window.endExclusiveAt },
    },
    // Sem nome, telefone, cliente nem observacao: so a agenda.
    select: {
      startsAt: true,
      partySize: true,
      status: true,
      table: { select: { name: true, code: true } },
    },
    orderBy: { startsAt: 'asc' },
    take: 5_000,
  })) as ReservationRow[];

  const active = rows.filter((row) => ACTIVE.includes(row.status));
  const count = (status: ReservationStatus) =>
    rows.filter((row) => row.status === status).length;

  const byDay = new Map<string, { reservas: number; pessoas: number }>();
  for (let key = from; key <= to; key = shiftDateKey(key, 1)) {
    byDay.set(key, { reservas: 0, pessoas: 0 });
  }
  const byHour = new Map<number, { reservas: number; pessoas: number }>();
  for (const row of active) {
    const clock = localClock(row.startsAt, input.timeZone);
    const day = byDay.get(clock.dateKey);
    if (day) {
      day.reservas += 1;
      day.pessoas += row.partySize;
    }
    const hour = byHour.get(clock.hour) ?? { reservas: 0, pessoas: 0 };
    hour.reservas += 1;
    hour.pessoas += row.partySize;
    byHour.set(clock.hour, hour);
  }

  const seated = count(ReservationStatus.SEATED);
  const noShow = count(ReservationStatus.NO_SHOW);
  const sizes = active.map((row) => row.partySize);
  return {
    ref: `reservations:${input.branchId}:${from}:${to}`,
    periodo: {
      de: from,
      ate: to,
      dias: daysBetween(from, to),
      ...(input.range ? {} : { descricao: 'hoje e os próximos 6 dias' }),
    },
    reservas: rows.length,
    ativas: active.length,
    pessoas: active.reduce((total, row) => total + row.partySize, 0),
    porStatus: {
      pendentes: count(ReservationStatus.PENDING),
      confirmadas: count(ReservationStatus.CONFIRMED),
      sentadas: seated,
      canceladas: count(ReservationStatus.CANCELLED),
      naoCompareceram: noShow,
    },
    porDia: [...byDay.entries()].map(([key, value]) => ({
      dia: dayLabel(key),
      ...value,
    })),
    porHorario: [...byHour.entries()]
      .sort(([left], [right]) => left - right)
      .map(([hour, value]) => ({ horario: `${hour}h`, ...value })),
    tamanhoDosGrupos: {
      ate2: sizes.filter((size) => size <= 2).length,
      de3a4: sizes.filter((size) => size >= 3 && size <= 4).length,
      de5a8: sizes.filter((size) => size >= 5 && size <= 8).length,
      acimaDe8: sizes.filter((size) => size > 8).length,
    },
    maiorGrupo: sizes.length > 0 ? Math.max(...sizes) : null,
    ...(seated + noShow > 0
      ? {
          naoComparecimentoPct:
            Math.round((noShow / (seated + noShow)) * 1000) / 10,
        }
      : {}),
    proximas: active
      .filter((row) => row.startsAt >= input.now)
      .slice(0, UPCOMING_LIMIT)
      .map((row) => {
        const clock = localClock(row.startsAt, input.timeZone);
        return {
          quando: `${dayLabel(clock.dateKey)} ${hhmm(clock)}`,
          pessoas: row.partySize,
          status: STATUS_LABEL[row.status],
          mesa: row.table ? (row.table.name ?? `Mesa ${row.table.code}`) : null,
        };
      }),
    ...(rows.length >= 5_000
      ? {
          dadosIncompletos:
            'Mais de 5.000 reservas no período: a contagem parou nas 5.000 primeiras.',
        }
      : {}),
  };
}

function dayLabel(key: string): string {
  const weekday = new Date(`${key}T12:00:00Z`).getUTCDay();
  return `${WEEKDAY_SHORT[weekday]} ${key.slice(8, 10)}/${key.slice(5, 7)}`;
}

function hhmm(clock: { hour: number; minuteOfDay: number }): string {
  return `${String(clock.hour).padStart(2, '0')}:${String(clock.minuteOfDay % 60).padStart(2, '0')}`;
}
