import { BillStatus, CashRegisterStatus } from '@prisma/client';
import {
  resolveBranchDateRange,
  localDateKey,
} from '@restaurant-os/money-core';
import type { JwtPayload } from '../../auth/auth.types';
import type { PrismaService } from '../../database/prisma.service';
import { caixaEsperadoCents } from '../../reports/caixa-esperado';
import type { ReportsService } from '../../reports/reports.service';

/**
 * DINHEIRO E MOVIMENTO PARA A SINAPSE.
 *
 * O dinheiro sai de `ReportsService.overview`, o MESMO calculo da tela de
 * Relatorios: se a Sinapse disser um faturamento, e o numero que o gestor ve
 * la. O que o relatorio nao tem e a IA precisa vem daqui: a comparacao ja
 * calculada (o modelo so pode citar numero que esta no dado, entao variacao,
 * diferenca e direcao chegam prontas), o movimento por hora e por dia da
 * semana, e a projecao do dia.
 *
 * Os nomes dos campos sao em portugues para o modelo e terminam em `Cents` e
 * `Pct` porque e assim que o resumo do truth guard formata dinheiro e
 * percentual.
 */

export const FINANCE_PERIODS = [
  'today',
  'yesterday',
  'last_7_days',
  'last_30_days',
  'this_month',
  'last_month',
] as const;
export type FinancePeriod = (typeof FINANCE_PERIODS)[number];

export type DayRange = Readonly<{
  from: string;
  to: string;
  descricao: string;
}>;

type ReportsReader = Pick<ReportsService, 'overview'>;
type Overview = Awaited<ReturnType<ReportsService['overview']>>;

export const PAYMENT_LABELS: ReadonlyArray<
  readonly [keyof Overview['payments'], string]
> = [
  ['cashCents', 'Dinheiro'],
  ['creditMachineCents', 'Crédito na maquininha'],
  ['debitMachineCents', 'Débito na maquininha'],
  ['pixExternalCents', 'Pix na conta da casa'],
  ['pixOnlineCents', 'Pix online'],
  ['cardOnlineCents', 'Cartão online'],
  ['cardTerminalCreditCents', 'Crédito no terminal integrado'],
  ['cardTerminalDebitCents', 'Débito no terminal integrado'],
  ['voucherCents', 'Vale-refeição'],
  ['courtesyCents', 'Cortesia'],
  ['channelPrepaidCents', 'Pago no aplicativo de delivery'],
];

export const CHANNEL_LABELS: Readonly<Record<string, string>> = {
  DINE_IN: 'Salão',
  COUNTER: 'Balcão',
  TAKEAWAY: 'Retirada',
  DELIVERY: 'Delivery',
};

const WEEKDAY_LABELS = [
  'domingo',
  'segunda-feira',
  'terça-feira',
  'quarta-feira',
  'quinta-feira',
  'sexta-feira',
  'sábado',
] as const;

const OPEN_BILL_STATUSES = [
  BillStatus.OPEN,
  BillStatus.PAYMENT_REQUESTED,
  BillStatus.PARTIALLY_PAID,
];

export function shiftDateKey(key: string, days: number): string {
  const date = new Date(`${key}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function monthStart(key: string): string {
  return `${key.slice(0, 7)}-01`;
}

/** Primeiro e ultimo dia do mes anterior ao de `key`. */
function previousMonth(key: string): { start: string; end: string } {
  const end = shiftDateKey(monthStart(key), -1);
  return { start: monthStart(end), end };
}

/**
 * O periodo pedido e o periodo que serve de comparacao justa. Janelas de dias
 * terminam ONTEM: um dia pela metade puxaria qualquer media para baixo. Hoje
 * compara com o mesmo dia da semana passada, porque restaurante tem semana.
 */
export function financePeriods(
  period: FinancePeriod,
  todayKey: string,
): { atual: DayRange; anterior: DayRange } {
  const day = (offset: number) => shiftDateKey(todayKey, offset);
  switch (period) {
    case 'today':
      return {
        atual: { from: todayKey, to: todayKey, descricao: 'hoje até agora' },
        anterior: {
          from: day(-7),
          to: day(-7),
          descricao: 'mesmo dia da semana passada, até este mesmo horário',
        },
      };
    case 'yesterday':
      return {
        atual: { from: day(-1), to: day(-1), descricao: 'ontem' },
        anterior: {
          from: day(-8),
          to: day(-8),
          descricao: 'mesmo dia da semana anterior',
        },
      };
    case 'last_7_days':
      return {
        atual: {
          from: day(-7),
          to: day(-1),
          descricao: 'últimos 7 dias completos',
        },
        anterior: {
          from: day(-14),
          to: day(-8),
          descricao: '7 dias anteriores',
        },
      };
    case 'last_30_days':
      return {
        atual: {
          from: day(-30),
          to: day(-1),
          descricao: 'últimos 30 dias completos',
        },
        anterior: {
          from: day(-60),
          to: day(-31),
          descricao: '30 dias anteriores',
        },
      };
    case 'this_month': {
      const previous = previousMonth(todayKey);
      const dayOfMonth = Number(todayKey.slice(8, 10));
      const sameDay = shiftDateKey(previous.start, dayOfMonth - 1);
      return {
        atual: {
          from: monthStart(todayKey),
          to: todayKey,
          descricao: 'este mês até hoje',
        },
        anterior: {
          from: previous.start,
          to: sameDay < previous.end ? sameDay : previous.end,
          descricao: 'mesmo trecho do mês passado',
        },
      };
    }
    case 'last_month': {
      const previous = previousMonth(todayKey);
      const before = previousMonth(previous.start);
      return {
        atual: {
          from: previous.start,
          to: previous.end,
          descricao: 'mês passado',
        },
        anterior: {
          from: before.start,
          to: before.end,
          descricao: 'mês retrasado',
        },
      };
    }
  }
}

/** Teto de um intervalo pedido por data (um ano e um dia). */
export const MAX_TOOL_RANGE_DAYS = 366;

export type ToolDateRange = Readonly<{ from: string; to: string }>;

/**
 * O intervalo `de`/`ate` que o modelo pediu a uma ferramenta, conferido:
 * `null` quando nao pediu (vale o periodo padrao da ferramenta), o intervalo
 * quando e valido (o fim nunca passa de hoje) ou a frase do problema.
 */
export function resolveToolRange(
  de: unknown,
  ate: unknown,
  todayKey: string,
  maxDays = MAX_TOOL_RANGE_DAYS,
  /**
   * Agenda (reservas) olha para a frente: o fim pode passar de hoje e, sem
   * "ate", o intervalo cobre uma semana a partir de "de".
   */
  future = false,
): ToolDateRange | { problem: string } | null {
  const from = dateKeyOrNull(de);
  const to = dateKeyOrNull(ate);
  if (from === undefined || to === undefined) {
    return {
      problem: 'Datas vão como AAAA-MM-DD (ex.: 2026-09-01), ou vazias ("").',
    };
  }
  if (!from) {
    return to ? { problem: 'Com "ate", diga também "de".' } : null;
  }
  const end = future
    ? (to ?? shiftDateKey(from, 6))
    : !to || to > todayKey
      ? todayKey
      : to;
  if (from > end) {
    return {
      problem: 'A data inicial vem depois da final (ou depois de hoje).',
    };
  }
  if (daysBetween(from, end) > maxDays) {
    return {
      problem: `O intervalo pode ter no máximo ${maxDays} dias; divida em partes.`,
    };
  }
  return { from, to: end };
}

/** `undefined` = formato invalido; `null` = nao pediu. */
function dateKeyOrNull(value: unknown): string | null | undefined {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') return undefined;
  const key = value.trim();
  if (!key) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return undefined;
  const date = new Date(`${key}T12:00:00Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== key
    ? undefined
    : key;
}

export function daysBetween(from: string, to: string): number {
  return (
    Math.round(
      (Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) /
        86_400_000,
    ) + 1
  );
}

function dayMonthYear(key: string): string {
  return `${key.slice(8, 10)}/${key.slice(5, 7)}/${key.slice(0, 4)}`;
}

/**
 * Periodo pedido por data: compara com o mesmo numero de dias logo antes.
 * Se o intervalo chega a hoje, a descricao diz que hoje esta pela metade.
 */
export function customFinancePeriods(
  range: ToolDateRange,
  todayKey: string,
): { atual: DayRange; anterior: DayRange } {
  const days = daysBetween(range.from, range.to);
  const today = range.to === todayKey ? ' (hoje até agora)' : '';
  return {
    atual: {
      from: range.from,
      to: range.to,
      descricao:
        range.from === range.to
          ? `o dia ${dayMonthYear(range.from)}${today}`
          : `de ${dayMonthYear(range.from)} a ${dayMonthYear(range.to)}${today}`,
    },
    anterior: {
      from: shiftDateKey(range.from, -days),
      to: shiftDateKey(range.from, -1),
      descricao: days === 1 ? 'o dia anterior' : `os ${days} dias logo antes`,
    },
  };
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function pct(part: number, whole: number): number | null {
  return whole > 0 ? round1((part / whole) * 100) : null;
}

/**
 * Comparacao pronta para o modelo citar sem fazer conta: a frase "caiu 12,5%"
 * precisa do valor absoluto, e "subiu R$ 300,00" da diferenca.
 */
export function comparison(atual: number, anterior: number, money: boolean) {
  const diferenca = atual - anterior;
  const variacao = anterior > 0 ? round1((diferenca / anterior) * 100) : null;
  const direcao =
    diferenca > 0 ? 'subiu' : diferenca < 0 ? 'caiu' : 'ficou igual';
  if (money) {
    return {
      atualCents: atual,
      anteriorCents: anterior,
      diferencaCents: diferenca,
      diferencaAbsCents: Math.abs(diferenca),
      variacaoPct: variacao,
      variacaoAbsPct: variacao === null ? null : Math.abs(variacao),
      direcao,
    };
  }
  return {
    atual,
    anterior,
    diferenca,
    diferencaAbs: Math.abs(diferenca),
    variacaoPct: variacao,
    variacaoAbsPct: variacao === null ? null : Math.abs(variacao),
    direcao,
  };
}

/** Os relatorios so leem tenant e filial do usuario. */
export function reportScope(tenantId: string, branchId: string): JwtPayload {
  return {
    sub: 'sinapse',
    tenantId,
    branchId,
    email: '',
  };
}

export async function readFinance(
  deps: { prisma: PrismaService; reports: ReportsReader },
  input: {
    tenantId: string;
    branchId: string;
    timeZone: string;
    now: Date;
    period: FinancePeriod;
    /** Intervalo por data (ja conferido); quando vem, vale no lugar de `period`. */
    range?: ToolDateRange | null;
  },
) {
  const { prisma, reports } = deps;
  const { tenantId, branchId, timeZone, now, period } = input;
  const todayKey = localDateKey(now, timeZone);
  const { atual, anterior } = input.range
    ? customFinancePeriods(input.range, todayKey)
    : financePeriods(period, todayKey);
  const scope = reportScope(tenantId, branchId);
  const currentRange = resolveBranchDateRange({
    from: atual.from,
    to: atual.to,
    timeZone,
  });

  // Comparacao ate o mesmo horario so no "hoje" padrao; um intervalo por
  // data compara dias inteiros (e a descricao avisa se hoje esta no meio).
  const partialDay = !input.range && period === 'today';
  const [current, previous, cancelled, previousPartial, agora] =
    await Promise.all([
      reports.overview(scope, { from: atual.from, to: atual.to }),
      partialDay
        ? null
        : reports.overview(scope, { from: anterior.from, to: anterior.to }),
      prisma.orderItem.findMany({
        where: {
          tenantId,
          branchId,
          cancelledAt: {
            gte: currentRange.startAt,
            lt: currentRange.endExclusiveAt,
          },
        },
        select: { quantity: true, unitPriceCents: true },
        take: 5_000,
      }),
      partialDay
        ? readClosedBillsUntil(prisma, {
            tenantId,
            branchId,
            timeZone,
            dayKey: anterior.from,
            elapsedMs: now.getTime() - currentRange.startAt.getTime(),
          })
        : null,
      (input.range ? input.range.to === todayKey : false) ||
      (!input.range && (period === 'today' || period === 'this_month'))
        ? readCashNow(prisma, { tenantId, branchId, timeZone })
        : null,
    ]);

  const sales = current.sales;
  const before = previous
    ? {
        netSalesCents: previous.sales.netSalesCents,
        billsClosed: previous.sales.billsClosed,
        averageTicketCents: previous.sales.averageTicketCents,
      }
    : (previousPartial ?? {
        netSalesCents: 0,
        billsClosed: 0,
        averageTicketCents: 0,
      });

  const totalReceived = current.payments.totalCents;
  const porForma = PAYMENT_LABELS.map(([key, forma]) => ({
    forma,
    valorCents: current.payments[key],
  }))
    .filter((row) => row.valorCents !== 0)
    .sort((a, b) => b.valorCents - a.valorCents)
    .map((row) => ({
      ...row,
      participacaoPct: pct(row.valorCents, totalReceived),
    }));

  const cancelledValue = cancelled.reduce(
    (total, item) => total + item.quantity * item.unitPriceCents,
    0,
  );

  return {
    ref: `finance:${branchId}:${atual.from}:${atual.to}`,
    periodo: atual,
    vendas: {
      faturamentoLiquidoCents: sales.netSalesCents,
      faturamentoBrutoCents: sales.grossSalesCents,
      taxaDeServicoCents: sales.serviceFeeCents,
      descontosCents: sales.discountCents,
      contasFechadas: sales.billsClosed,
      itensVendidos: sales.itemsSold,
      ticketMedioCents: sales.averageTicketCents,
    },
    comparacao: {
      periodo: anterior,
      faturamento: comparison(sales.netSalesCents, before.netSalesCents, true),
      contas: comparison(sales.billsClosed, before.billsClosed, false),
      ticketMedio: comparison(
        sales.averageTicketCents,
        before.averageTicketCents,
        true,
      ),
    },
    recebimentos: {
      totalCents: totalReceived,
      porForma,
      estornadoCents: current.indicators.reversedPaymentsCents,
      estornos: current.indicators.reversedPaymentsCount,
      coberturaDasVendasPct: current.indicators.paymentCoveragePercent,
    },
    custos: {
      cmvCents: current.inventory.cmvCents,
      cmvPct: current.inventory.cmvPercent,
      margemBrutaCents: current.inventory.marginCents,
      margemBrutaPct: current.indicators.grossMarginPercent,
      desperdicioCents: current.inventory.wasteCostCents,
      comprasCents: current.inventory.purchasesCents,
      insumosAbaixoDoMinimo: current.inventory.lowStockCount,
    },
    cancelamentos: {
      itensCancelados: cancelled.reduce(
        (total, item) => total + item.quantity,
        0,
      ),
      valorCanceladoCents: cancelledValue,
    },
    operacao: {
      atendimentosDeMesa: current.operations.sessionsCount,
      permanenciaMediaMin: current.operations.averageSessionMinutes,
      mesasAtendidas: current.operations.tablesServed,
      reservas: current.operations.reservationsCount,
      naoComparecimentos: current.operations.noShowCount,
    },
    ...(agora ? { agora } : {}),
  };
}

/** Contas fechadas de um dia ate o mesmo tempo decorrido de hoje. */
async function readClosedBillsUntil(
  prisma: PrismaService,
  input: {
    tenantId: string;
    branchId: string;
    timeZone: string;
    dayKey: string;
    elapsedMs: number;
  },
) {
  const range = resolveBranchDateRange({
    from: input.dayKey,
    to: input.dayKey,
    timeZone: input.timeZone,
  });
  const until = new Date(
    range.startAt.getTime() + Math.max(0, input.elapsedMs),
  );
  const bills = await prisma.bill.aggregate({
    where: {
      tenantId: input.tenantId,
      branchId: input.branchId,
      status: BillStatus.CLOSED,
      closedAt: { gte: range.startAt, lt: until },
    },
    _sum: { totalCents: true },
    _count: { _all: true },
  });
  const netSalesCents = bills._sum.totalCents ?? 0;
  const billsClosed = bills._count._all;
  return {
    netSalesCents,
    billsClosed,
    averageTicketCents:
      billsClosed > 0 ? Math.round(netSalesCents / billsClosed) : 0,
  };
}

/** O caixa aberto e o que ainda esta para receber, como a tela de Caixa mostra. */
async function readCashNow(
  prisma: PrismaService,
  input: { tenantId: string; branchId: string; timeZone: string },
) {
  const { tenantId, branchId } = input;
  const [register, openBills] = await Promise.all([
    prisma.cashRegister.findFirst({
      where: { tenantId, branchId, status: CashRegisterStatus.OPEN },
      select: { id: true, openedAt: true, openingAmountCents: true },
      orderBy: { openedAt: 'desc' },
    }),
    prisma.bill.findMany({
      where: { tenantId, branchId, status: { in: OPEN_BILL_STATUSES } },
      select: { totalCents: true, paidCents: true },
      take: 500,
    }),
  ]);
  const emAbertoCents = openBills.reduce(
    (total, bill) => total + Math.max(0, bill.totalCents - bill.paidCents),
    0,
  );
  if (!register) {
    return {
      caixaAberto: false,
      contasAbertas: openBills.length,
      valorEmAbertoCents: emAbertoCents,
    };
  }
  const [payments, movements] = await Promise.all([
    prisma.externalPaymentRecord.findMany({
      where: { tenantId, branchId, cashRegisterId: register.id },
      select: {
        method: true,
        amountCents: true,
        reversals: { select: { amountCents: true, createdAt: true } },
      },
    }),
    prisma.cashMovement.findMany({
      where: { tenantId, branchId, cashRegisterId: register.id },
      select: { type: true, amountCents: true },
    }),
  ]);
  return {
    caixaAberto: true,
    caixaAbertoDesde: register.openedAt
      ? localTime(register.openedAt, input.timeZone)
      : null,
    aberturaCents: register.openingAmountCents,
    dinheiroEsperadoNaGavetaCents: caixaEsperadoCents({
      openingAmountCents: register.openingAmountCents,
      closedAt: null,
      paymentRecords: payments,
      movements,
    }),
    contasAbertas: openBills.length,
    valorEmAbertoCents: emAbertoCents,
  };
}

/* -------------------------------------------------------------------------- */
/* Movimento                                                                   */
/* -------------------------------------------------------------------------- */

const clockFormatters = new Map<string, Intl.DateTimeFormat>();

/** `branchClock` com minuto e formatter reaproveitado: aqui sao milhares de linhas. */
export function localClock(date: Date, timeZone: string) {
  let formatter = clockFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    clockFormatters.set(timeZone, formatter);
  }
  const parts: Record<string, string> = {};
  for (const part of formatter.formatToParts(date))
    parts[part.type] = part.value;
  const dateKey = `${parts.year}-${parts.month}-${parts.day}`;
  const hour = Number(parts.hour);
  return {
    dateKey,
    weekday: new Date(`${dateKey}T12:00:00Z`).getUTCDay(),
    hour,
    minuteOfDay: hour * 60 + Number(parts.minute),
  };
}

function localTime(date: Date, timeZone: string): string {
  const clock = localClock(date, timeZone);
  const minute = clock.minuteOfDay % 60;
  return `${String(clock.hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

function hourLabel(hour: number): string {
  return `${hour}h`;
}

type BillRow = { closedAt: Date | null; totalCents: number; channel: string };
type SessionRow = {
  openedAt: Date;
  closedAt: Date | null;
  partySize: number;
};

export async function readMovement(
  prisma: PrismaService,
  input: {
    tenantId: string;
    branchId: string;
    timeZone: string;
    now: Date;
    days: number;
  },
) {
  const { tenantId, branchId, timeZone, now } = input;
  const days = Math.max(7, Math.min(90, Math.round(input.days)));
  const todayKey = localDateKey(now, timeZone);
  const window = resolveBranchDateRange({
    from: shiftDateKey(todayKey, -days),
    to: shiftDateKey(todayKey, -1),
    timeZone,
    maxDays: 90,
  });
  const today = resolveBranchDateRange({
    from: todayKey,
    to: todayKey,
    timeZone,
  });
  const [bills, sessions, tables] = await Promise.all([
    prisma.bill.findMany({
      where: {
        tenantId,
        branchId,
        status: BillStatus.CLOSED,
        closedAt: { gte: window.startAt, lt: now },
      },
      select: { closedAt: true, totalCents: true, channel: true },
      take: 30_000,
    }) as Promise<BillRow[]>,
    prisma.tableSession.findMany({
      where: { tenantId, branchId, openedAt: { gte: window.startAt, lt: now } },
      select: { openedAt: true, closedAt: true, partySize: true },
      take: 30_000,
    }) as Promise<SessionRow[]>,
    prisma.restaurantTable.count({ where: { tenantId, branchId } }),
  ]);

  return summarizeMovement({
    bills,
    sessions,
    tables,
    days,
    timeZone,
    now,
    todayKey,
    windowFrom: window.from,
    windowTo: window.to,
    todayStart: today.startAt,
    branchId,
  });
}

/** Puro: recebe as linhas e devolve o movimento. Testavel sem banco. */
export function summarizeMovement(input: {
  bills: readonly BillRow[];
  sessions: readonly SessionRow[];
  tables: number;
  days: number;
  timeZone: string;
  now: Date;
  todayKey: string;
  windowFrom: string;
  windowTo: string;
  todayStart: Date;
  branchId: string;
}) {
  const { timeZone, now, todayKey, days } = input;
  const nowClock = localClock(now, timeZone);

  // Quantas vezes cada dia da semana aparece na janela (para a media).
  const weekdayOccurrences = Array.from({ length: 7 }, () => 0);
  for (let offset = 1; offset <= days; offset += 1) {
    const key = shiftDateKey(todayKey, -offset);
    weekdayOccurrences[new Date(`${key}T12:00:00Z`).getUTCDay()] += 1;
  }

  const byWeekday = Array.from({ length: 7 }, () => ({
    cents: 0,
    bills: 0,
    guests: 0,
  }));
  const byHour = Array.from({ length: 24 }, () => ({ cents: 0, bills: 0 }));
  const sameWeekdayByHour = Array.from({ length: 24 }, () => ({
    cents: 0,
    bills: 0,
  }));
  const channels = new Map<string, { cents: number; bills: number }>();
  let sameWeekdaySoFar = { cents: 0, bills: 0 };
  let sameWeekdayFull = { cents: 0, bills: 0 };
  let todaySoFar = { cents: 0, bills: 0, guests: 0 };
  let windowCents = 0;
  let windowBills = 0;

  for (const bill of input.bills) {
    if (!bill.closedAt) continue;
    const clock = localClock(bill.closedAt, timeZone);
    if (clock.dateKey === todayKey) {
      todaySoFar = {
        ...todaySoFar,
        cents: todaySoFar.cents + bill.totalCents,
        bills: todaySoFar.bills + 1,
      };
      continue;
    }
    windowCents += bill.totalCents;
    windowBills += 1;
    byWeekday[clock.weekday].cents += bill.totalCents;
    byWeekday[clock.weekday].bills += 1;
    byHour[clock.hour].cents += bill.totalCents;
    byHour[clock.hour].bills += 1;
    const channel = channels.get(bill.channel) ?? { cents: 0, bills: 0 };
    channels.set(bill.channel, {
      cents: channel.cents + bill.totalCents,
      bills: channel.bills + 1,
    });
    if (clock.weekday === nowClock.weekday) {
      sameWeekdayFull = {
        cents: sameWeekdayFull.cents + bill.totalCents,
        bills: sameWeekdayFull.bills + 1,
      };
      sameWeekdayByHour[clock.hour].cents += bill.totalCents;
      sameWeekdayByHour[clock.hour].bills += 1;
      if (clock.minuteOfDay <= nowClock.minuteOfDay) {
        sameWeekdaySoFar = {
          cents: sameWeekdaySoFar.cents + bill.totalCents,
          bills: sameWeekdaySoFar.bills + 1,
        };
      }
    }
  }

  let stayMinutes = 0;
  let stayCount = 0;
  let windowSessions = 0;
  let windowGuests = 0;
  for (const session of input.sessions) {
    const clock = localClock(session.openedAt, timeZone);
    if (clock.dateKey === todayKey) {
      todaySoFar = {
        ...todaySoFar,
        guests: todaySoFar.guests + session.partySize,
      };
      continue;
    }
    windowSessions += 1;
    windowGuests += session.partySize;
    byWeekday[clock.weekday].guests += session.partySize;
    if (session.closedAt) {
      stayMinutes +=
        (session.closedAt.getTime() - session.openedAt.getTime()) / 60_000;
      stayCount += 1;
    }
  }

  const perDay = (total: number, occurrences: number) =>
    occurrences > 0 ? Math.round(total / occurrences) : 0;
  const perDay1 = (total: number, occurrences: number) =>
    occurrences > 0 ? round1(total / occurrences) : 0;

  const porDiaDaSemana = WEEKDAY_LABELS.map((dia, weekday) => ({
    dia,
    diasNaJanela: weekdayOccurrences[weekday],
    faturamentoMedioCents: perDay(
      byWeekday[weekday].cents,
      weekdayOccurrences[weekday],
    ),
    contasMedias: perDay1(
      byWeekday[weekday].bills,
      weekdayOccurrences[weekday],
    ),
    clientesMedios: perDay1(
      byWeekday[weekday].guests,
      weekdayOccurrences[weekday],
    ),
  }));
  const weekdaysWithSales = porDiaDaSemana.filter(
    (row) => row.contasMedias > 0,
  );
  const best = [...weekdaysWithSales].sort(
    (a, b) => b.faturamentoMedioCents - a.faturamentoMedioCents,
  );

  const porHora = byHour
    .map((row, hour) => ({
      hora: hourLabel(hour),
      contasMediasPorDia: perDay1(row.bills, days),
      faturamentoMedioPorDiaCents: perDay(row.cents, days),
      participacaoNoFaturamentoPct: pct(row.cents, windowCents),
    }))
    .filter((row) => row.contasMediasPorDia > 0);
  const peakHour = [...porHora].sort(
    (a, b) => b.faturamentoMedioPorDiaCents - a.faturamentoMedioPorDiaCents,
  )[0];

  const porCanal = [...channels.entries()]
    .map(([channel, row]) => ({
      canal: CHANNEL_LABELS[channel] ?? channel,
      contas: row.bills,
      faturamentoCents: row.cents,
      participacaoPct: pct(row.cents, windowCents),
      ticketMedioCents: row.bills > 0 ? Math.round(row.cents / row.bills) : 0,
    }))
    .sort((a, b) => b.faturamentoCents - a.faturamentoCents);

  const sameDays = weekdayOccurrences[nowClock.weekday];
  const avgSoFarCents = perDay(sameWeekdaySoFar.cents, sameDays);
  const avgFullCents = perDay(sameWeekdayFull.cents, sameDays);
  const avgSoFarBills = perDay1(sameWeekdaySoFar.bills, sameDays);
  const avgFullBills = perDay1(sameWeekdayFull.bills, sameDays);
  // O restante medio do dia, escalado pelo ritmo de hoje (limitado para um
  // comeco de dia atipico nao projetar o dobro ou a metade do normal).
  const pace =
    avgSoFarCents > 0
      ? Math.max(0.5, Math.min(1.5, todaySoFar.cents / avgSoFarCents))
      : 1;
  const projectionCents =
    todaySoFar.cents +
    Math.round(Math.max(0, avgFullCents - avgSoFarCents) * pace);
  const billPace =
    avgSoFarBills > 0
      ? Math.max(0.5, Math.min(1.5, todaySoFar.bills / avgSoFarBills))
      : 1;
  const projectionBills = Math.round(
    todaySoFar.bills + Math.max(0, avgFullBills - avgSoFarBills) * billPace,
  );

  const proximasHoras = [1, 2, 3]
    .map((offset) => (nowClock.hour + offset) % 24)
    .filter((hour) => hour > nowClock.hour)
    .map((hour) => ({
      hora: hourLabel(hour),
      contasMedias: perDay1(sameWeekdayByHour[hour].bills, sameDays),
      faturamentoMedioCents: perDay(sameWeekdayByHour[hour].cents, sameDays),
    }));

  return {
    ref: `movement:${input.branchId}:${input.windowFrom}:${input.windowTo}`,
    janela: {
      de: input.windowFrom,
      ate: input.windowTo,
      dias: days,
      descricao: `últimos ${days} dias completos (hoje fica de fora das médias)`,
    },
    totais: {
      faturamentoCents: windowCents,
      contasFechadas: windowBills,
      faturamentoMedioPorDiaCents: perDay(windowCents, days),
      contasMediasPorDia: perDay1(windowBills, days),
      atendimentosDeMesa: windowSessions,
      clientes: windowGuests,
      pessoasPorMesa:
        windowSessions > 0 ? round1(windowGuests / windowSessions) : 0,
      permanenciaMediaMin:
        stayCount > 0 ? Math.round(stayMinutes / stayCount) : 0,
      mesasCadastradas: input.tables,
      giroPorMesaPorDia:
        input.tables > 0 ? round1(windowSessions / (input.tables * days)) : 0,
    },
    destaques: {
      melhorDia: best[0]?.dia ?? null,
      melhorDiaFaturamentoMedioCents: best[0]?.faturamentoMedioCents ?? null,
      piorDia: best.length > 1 ? best[best.length - 1].dia : null,
      piorDiaFaturamentoMedioCents:
        best.length > 1 ? best[best.length - 1].faturamentoMedioCents : null,
      horaDePico: peakHour?.hora ?? null,
      horaDePicoFaturamentoMedioCents:
        peakHour?.faturamentoMedioPorDiaCents ?? null,
    },
    porDiaDaSemana,
    porHora,
    porCanal,
    hoje: {
      dia: WEEKDAY_LABELS[nowClock.weekday],
      agora: localTime(now, timeZone),
      ateAgora: {
        faturamentoCents: todaySoFar.cents,
        contasFechadas: todaySoFar.bills,
        clientes: todaySoFar.guests,
      },
      mediaDoMesmoDiaAteEsteHorario: {
        diasComparados: sameDays,
        faturamentoCents: avgSoFarCents,
        contasFechadas: avgSoFarBills,
      },
      ritmo: comparison(todaySoFar.cents, avgSoFarCents, true),
      mediaDoMesmoDiaInteiro: {
        faturamentoCents: avgFullCents,
        contasFechadas: avgFullBills,
      },
      projecaoDoFechamento: {
        faturamentoCents: projectionCents,
        contasFechadas: projectionBills,
        metodo:
          'o restante médio deste dia da semana, ajustado pelo ritmo de hoje',
      },
      proximasHoras,
    },
  };
}
