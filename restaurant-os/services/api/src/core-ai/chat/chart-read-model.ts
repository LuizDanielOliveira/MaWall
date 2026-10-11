import { BillStatus, Prisma } from '@prisma/client';
import {
  checkedAddCents,
  checkedMultiplyCents,
  localDateKey,
  resolveBranchDateRange,
} from '@restaurant-os/money-core';
import type { PrismaService } from '../../database/prisma.service';
import type { ReportsService } from '../../reports/reports.service';
import {
  CHANNEL_LABELS,
  PAYMENT_LABELS,
  reportScope,
  shiftDateKey,
} from './business-read-model';

/**
 * A SERIE DE UM GRAFICO, TIRADA DO SISTEMA.
 *
 * Em 11/10/2026 o dono pediu "me mande um grafico desde que a conta existe" e
 * a Sinapse respondeu que nao desenhava graficos e mandou montar uma
 * planilha. Daqui sai a serie pronta (rotulo e valor), com os periodos sem
 * venda valendo zero, e o servidor desenha o grafico a partir dela: o modelo
 * escolhe QUAL serie mostrar, nunca os numeros (ver `chat-charts.ts`).
 *
 * Os numeros sao os mesmos dos relatorios: faturamento e a soma das contas
 * FECHADAS pela data de fechamento no fuso da filial (como `get_finance`);
 * pedidos sao os pedidos lancados (sem rascunho nem cancelados); por forma de
 * pagamento sai do mesmo `ReportsService.overview` da tela de Relatorios.
 *
 * Os agrupamentos pesados (meses, semanas, dias, horas, canais) somam no
 * banco, com o predicado de tenant que o guard de SQL cru exige: anos de
 * contas nao atravessam a rede linha a linha.
 */

export const CHART_METRICS = [
  'faturamento',
  'pedidos',
  'ticket_medio',
  'contas',
] as const;
export type ChartMetric = (typeof CHART_METRICS)[number];

export const CHART_GROUPINGS = [
  'mes',
  'semana',
  'dia',
  'dia_da_semana',
  'hora',
  'canal',
  'forma_pagamento',
  'produto',
] as const;
export type ChartGrouping = (typeof CHART_GROUPINGS)[number];

export type ChartUnit = 'currency_minor' | 'count' | 'percent';

export type ChartPoint = Readonly<{ rotulo: string; valor: number }>;

export type ChartSummary = Readonly<{
  /** Soma da serie (nao existe para ticket medio nem para medias). */
  total?: number;
  /** Ticket medio do periodo inteiro (faturamento / contas). */
  ticketMedioNoPeriodo?: number;
  /** Maior e menor ponto, sem o periodo ainda em andamento. */
  maior?: ChartPoint;
  menor?: ChartPoint;
}>;

/** O que a ferramenta devolve ao modelo (e o que o servidor desenha). */
export type ChartData = Readonly<{
  ref: string;
  titulo: string;
  unidade: ChartUnit;
  moeda?: string;
  serie: readonly ChartPoint[];
  observacao?: string;
  periodo: Readonly<{ de: string; ate: string }>;
  resumo: ChartSummary;
  /** So no agrupamento por mes: de onde a serie comecou. */
  primeiraVendaEm?: string | null;
  unidadeCriadaEm?: string | null;
}>;

export type ChartProblem = Readonly<{
  status: 'parametros_invalidos';
  mensagem: string;
}>;

export type ChartResult =
  | Readonly<{
      ok: true;
      data: ChartData;
      metrica: ChartMetric;
      agrupar: ChartGrouping;
    }>
  | Readonly<{ ok: false; problem: ChartProblem }>;

type ChartPrisma = Pick<
  PrismaService,
  'bill' | 'branch' | 'orderItem' | '$queryRaw'
>;

type ReportsReader = Pick<ReportsService, 'overview'>;

export type ChartInput = Readonly<{
  tenantId: string;
  branchId: string;
  timeZone: string;
  currency: string;
  now: Date;
  metrica: unknown;
  agrupar: unknown;
  de: unknown;
  ate: unknown;
}>;

const MAX_MONTHS = 36;
const MAX_DAYS = 366;
const MAX_PRODUCT_DAYS = 90;
const DEFAULT_DAYS = 30;
const DEFAULT_WEEKS = 12;
const TOP_PRODUCTS = 12;

const MONTH_SHORT = [
  'jan',
  'fev',
  'mar',
  'abr',
  'mai',
  'jun',
  'jul',
  'ago',
  'set',
  'out',
  'nov',
  'dez',
] as const;

const MONTH_LONG = [
  'janeiro',
  'fevereiro',
  'março',
  'abril',
  'maio',
  'junho',
  'julho',
  'agosto',
  'setembro',
  'outubro',
  'novembro',
  'dezembro',
] as const;

/** Segunda primeiro: a semana do restaurante, como nos relatorios. */
const WEEKDAY_SHORT = ['seg', 'ter', 'qua', 'qui', 'sex', 'sáb', 'dom'];

const METRIC_TITLE: Readonly<Record<ChartMetric, string>> = {
  faturamento: 'Faturamento',
  pedidos: 'Pedidos',
  ticket_medio: 'Ticket médio',
  contas: 'Contas fechadas',
};

const GROUPING_TITLE: Readonly<Record<ChartGrouping, string>> = {
  mes: 'por mês',
  semana: 'por semana',
  dia: 'por dia',
  dia_da_semana: 'por dia da semana',
  hora: 'por hora',
  canal: 'por canal',
  forma_pagamento: 'por forma de pagamento',
  produto: 'por produto',
};

const WEEKDAY_AVERAGE_TITLE: Readonly<Record<ChartMetric, string>> = {
  faturamento: 'Faturamento médio por dia da semana',
  pedidos: 'Média de pedidos por dia da semana',
  ticket_medio: 'Ticket médio por dia da semana',
  contas: 'Média de contas fechadas por dia da semana',
};

export async function readChartData(
  deps: Readonly<{ prisma: ChartPrisma; reports?: ReportsReader | null }>,
  input: ChartInput,
): Promise<ChartResult> {
  const metrica = CHART_METRICS.find((value) => value === input.metrica);
  const agrupar = CHART_GROUPINGS.find((value) => value === input.agrupar);
  if (!metrica || !agrupar) {
    return problem(
      `Use metrica entre ${CHART_METRICS.join(', ')} e agrupar entre ${CHART_GROUPINGS.join(', ')}.`,
    );
  }
  if (agrupar === 'forma_pagamento' && metrica !== 'faturamento') {
    return problem(
      'Por forma de pagamento só existe o valor recebido: use metrica "faturamento".',
    );
  }
  if (
    agrupar === 'produto' &&
    metrica !== 'faturamento' &&
    metrica !== 'pedidos'
  ) {
    return problem(
      'Por produto use metrica "faturamento" (valor vendido) ou "pedidos" (itens vendidos).',
    );
  }

  const todayKey = localDateKey(input.now, input.timeZone);
  const requestedFrom = parseDateKey(input.de);
  const requestedTo = parseDateKey(input.ate);
  if (requestedFrom === INVALID_DATE || requestedTo === INVALID_DATE) {
    return problem(
      'Datas vão como AAAA-MM-DD (ex.: 2026-01-01), ou vazias ("").',
    );
  }
  const notes: string[] = [];
  let to = requestedTo ?? todayKey;
  if (to > todayKey) to = todayKey;

  let origin: { firstSale: string | null; created: string | null } | null =
    null;
  let from: string;
  if (requestedFrom) {
    from = requestedFrom;
  } else if (agrupar === 'mes') {
    origin = await readOrigin(deps.prisma, input);
    const candidates = [origin.firstSale, origin.created].filter(
      (key): key is string => Boolean(key),
    );
    from = candidates.length > 0 ? candidates.sort()[0] : todayKey;
  } else if (agrupar === 'semana') {
    from = shiftDateKey(mondayOf(to), -7 * (DEFAULT_WEEKS - 1));
  } else {
    from = shiftDateKey(to, -(DEFAULT_DAYS - 1));
  }
  if (agrupar === 'mes') from = monthStart(from);
  if (agrupar === 'semana') from = mondayOf(from);
  if (from > to) {
    return problem('A data inicial vem depois da final.');
  }

  // Tetos: anos demais nao cabem num grafico de conversa nem numa consulta.
  if (agrupar === 'mes') {
    const earliest = addMonths(monthStart(to), -(MAX_MONTHS - 1));
    if (from < earliest) {
      from = earliest;
      notes.push(`mostrando os últimos ${MAX_MONTHS} meses`);
    }
  } else {
    const maxDays = agrupar === 'produto' ? MAX_PRODUCT_DAYS : MAX_DAYS;
    if (daysBetween(from, to) > maxDays) {
      from = shiftDateKey(to, -(maxDays - 1));
      if (agrupar === 'semana') from = mondayOf(shiftDateKey(from, 7));
      notes.push(`mostrando os últimos ${maxDays} dias`);
    }
  }

  const range = resolveBranchDateRange({
    from,
    to,
    timeZone: input.timeZone,
  });
  const includesToday = to === todayKey;
  const scope = {
    tenantId: input.tenantId,
    branchId: input.branchId,
    timeZone: input.timeZone,
  };

  let serie: ChartPoint[];
  let summary: ChartSummary;
  switch (agrupar) {
    case 'mes':
    case 'semana':
    case 'dia': {
      const buckets = await readBuckets(deps.prisma, {
        ...scope,
        source: metrica === 'pedidos' ? 'orders' : 'bills',
        bucket:
          agrupar === 'mes' ? 'month' : agrupar === 'semana' ? 'week' : 'day',
        startAt: range.startAt,
        endAt: range.endExclusiveAt,
      });
      const keys = timeKeys(agrupar, from, to);
      serie = keys.map((key) => ({
        rotulo: timeLabel(agrupar, key),
        valor: metricValue(metrica, buckets.get(key)),
      }));
      const inProgress = includesToday && keys.length > 0;
      if (inProgress) notes.unshift(inProgressNote(agrupar, todayKey));
      summary = summarize(serie, metrica, buckets, {
        excludeLast: inProgress,
        skipLeadingZeros: true,
      });
      break;
    }
    case 'dia_da_semana': {
      // Media por dia da semana: um periodo de 30 dias tem quatro ou cinco de
      // cada dia, e a soma favoreceria quem apareceu mais vezes. Hoje fica de
      // fora porque ainda esta pela metade.
      const last = includesToday && from < to ? shiftDateKey(to, -1) : to;
      const lastRange = resolveBranchDateRange({
        from,
        to: last,
        timeZone: input.timeZone,
      });
      const buckets = await readBuckets(deps.prisma, {
        ...scope,
        source: metrica === 'pedidos' ? 'orders' : 'bills',
        bucket: 'day',
        startAt: range.startAt,
        endAt: lastRange.endExclusiveAt,
      });
      serie = weekdaySerie(metrica, buckets, from, last);
      notes.push('média por dia no período');
      if (last !== to) {
        notes.push('sem o dia de hoje, que ainda está em andamento');
      }
      summary = summarize(serie, metrica, buckets, {
        excludeLast: false,
        skipLeadingZeros: false,
        noTotal: true,
      });
      break;
    }
    case 'hora': {
      const buckets = await readBuckets(deps.prisma, {
        ...scope,
        source: metrica === 'pedidos' ? 'orders' : 'bills',
        bucket: 'hour',
        startAt: range.startAt,
        endAt: range.endExclusiveAt,
      });
      serie = hourSerie(metrica, buckets);
      notes.push('soma do período por hora do dia');
      if (includesToday) notes.push('inclui hoje até agora');
      summary = summarize(serie, metrica, buckets, {
        excludeLast: false,
        skipLeadingZeros: false,
      });
      break;
    }
    case 'canal': {
      const buckets = await readBuckets(deps.prisma, {
        ...scope,
        source: metrica === 'pedidos' ? 'orders' : 'bills',
        bucket: 'channel',
        startAt: range.startAt,
        endAt: range.endExclusiveAt,
      });
      serie = Object.entries(CHANNEL_LABELS)
        .filter(([channel]) => (buckets.get(channel)?.count ?? 0) > 0)
        .map(([channel, label]) => ({
          rotulo: label,
          valor: metricValue(metrica, buckets.get(channel)),
        }))
        .sort((left, right) => right.valor - left.valor);
      if (includesToday) notes.push('inclui hoje até agora');
      summary = summarize(serie, metrica, buckets, {
        excludeLast: false,
        skipLeadingZeros: false,
      });
      break;
    }
    case 'forma_pagamento': {
      if (!deps.reports) {
        return problem('A leitura de pagamentos não está disponível agora.');
      }
      const overview = await deps.reports.overview(
        reportScope(input.tenantId, input.branchId),
        { from, to },
      );
      serie = PAYMENT_LABELS.map(([key, label]) => ({
        rotulo: label,
        valor: overview.payments[key],
      }))
        .filter((point) => point.valor !== 0)
        .sort((left, right) => right.valor - left.valor);
      notes.push('valor recebido em pagamentos registrados no período');
      if (includesToday) notes.push('inclui hoje até agora');
      summary = summarize(serie, metrica, null, {
        excludeLast: false,
        skipLeadingZeros: false,
      });
      break;
    }
    case 'produto': {
      const products = await readProductSales(deps.prisma, {
        ...scope,
        startAt: range.startAt,
        endAt: range.endExclusiveAt,
      });
      const ranked = [...products]
        .map((product) => ({
          rotulo: product.name,
          valor: metrica === 'pedidos' ? product.qty : product.revenueCents,
        }))
        .filter((point) => point.valor > 0)
        .sort(
          (left, right) =>
            right.valor - left.valor || left.rotulo.localeCompare(right.rotulo),
        );
      serie = ranked.slice(0, TOP_PRODUCTS);
      if (ranked.length > TOP_PRODUCTS) {
        notes.push(
          `os ${TOP_PRODUCTS} primeiros de ${ranked.length} produtos vendidos no período`,
        );
      }
      if (includesToday) notes.push('inclui hoje até agora');
      // Total so dos primeiros enganaria: o total vendido fica de fora.
      summary = summarize(serie, metrica, null, {
        excludeLast: false,
        skipLeadingZeros: false,
        noTotal: true,
      });
      break;
    }
  }

  if (serie.every((point) => point.valor === 0)) {
    notes.push('não há venda registrada no período');
  }
  if (metrica === 'pedidos' && agrupar !== 'produto') {
    notes.push('pedidos lançados, sem cancelados');
  }

  const unidade: ChartUnit =
    metrica === 'faturamento' || metrica === 'ticket_medio'
      ? 'currency_minor'
      : 'count';
  const data: ChartData = {
    ref: chartRef(metrica, agrupar, from, to),
    titulo: chartTitle(metrica, agrupar),
    unidade,
    ...(unidade === 'currency_minor' ? { moeda: input.currency } : {}),
    serie,
    ...(notes.length > 0 ? { observacao: notes.join('; ') } : {}),
    periodo: { de: from, ate: to },
    resumo: summary,
    ...(origin
      ? {
          primeiraVendaEm: origin.firstSale,
          unidadeCriadaEm: origin.created,
        }
      : {}),
  };
  return { ok: true, data, metrica, agrupar };
}

/** Ref sem sublinhado: o padrao de ref das citacoes nao aceita `_`. */
export function chartRef(
  metrica: ChartMetric,
  agrupar: ChartGrouping,
  from: string,
  to: string,
): string {
  return `chart:${metrica.replace(/_/g, '-')}:${agrupar.replace(/_/g, '-')}:${from}:${to}`;
}

export function chartTitle(
  metrica: ChartMetric,
  agrupar: ChartGrouping,
): string {
  if (agrupar === 'forma_pagamento') return 'Recebido por forma de pagamento';
  if (agrupar === 'produto') {
    return metrica === 'pedidos'
      ? 'Itens vendidos por produto'
      : 'Faturamento por produto';
  }
  if (agrupar === 'dia_da_semana') return WEEKDAY_AVERAGE_TITLE[metrica];
  return `${METRIC_TITLE[metrica]} ${GROUPING_TITLE[agrupar]}`;
}

/* -------------------------------------------------------------------------- */
/* Leituras                                                                    */
/* -------------------------------------------------------------------------- */

type Bucket = Readonly<{ total: number; count: number }>;

type BucketRow = {
  bucket: string | null;
  total: bigint | number | null;
  count: bigint | number | null;
};

/**
 * Soma no banco por periodo local (mes, semana, dia ou hora no fuso da
 * filial) ou por canal. As colunas sao `timestamp` em UTC: a conversao passa
 * por UTC e depois pelo fuso da filial antes de cortar o periodo.
 */
async function readBuckets(
  prisma: ChartPrisma,
  input: {
    tenantId: string;
    branchId: string;
    timeZone: string;
    source: 'bills' | 'orders';
    bucket: 'month' | 'week' | 'day' | 'hour' | 'channel';
    startAt: Date;
    endAt: Date;
  },
): Promise<Map<string, Bucket>> {
  const column = Prisma.raw(
    input.source === 'bills' ? '"closedAt"' : '"createdAt"',
  );
  const local = Prisma.sql`((${column} AT TIME ZONE 'UTC') AT TIME ZONE ${input.timeZone})`;
  const bucket = {
    month: Prisma.sql`to_char(date_trunc('month', ${local}), 'YYYY-MM-DD')`,
    week: Prisma.sql`to_char(date_trunc('week', ${local}), 'YYYY-MM-DD')`,
    day: Prisma.sql`to_char(${local}, 'YYYY-MM-DD')`,
    hour: Prisma.sql`to_char(${local}, 'HH24')`,
    channel: Prisma.sql`"channel"::text`,
  }[input.bucket];
  const from = Prisma.sql`(${input.startAt.toISOString()}::timestamptz AT TIME ZONE 'UTC')`;
  const to = Prisma.sql`(${input.endAt.toISOString()}::timestamptz AT TIME ZONE 'UTC')`;
  const rows =
    input.source === 'bills'
      ? await prisma.$queryRaw<BucketRow[]>(Prisma.sql`
          SELECT ${bucket} AS "bucket",
                 COALESCE(SUM("totalCents"), 0)::bigint AS "total",
                 COUNT(*)::bigint AS "count"
          FROM "Bill"
          WHERE "tenantId" = ${input.tenantId}
            AND "branchId" = ${input.branchId}
            AND "status" = 'CLOSED'
            AND "closedAt" >= ${from}
            AND "closedAt" < ${to}
          GROUP BY 1`)
      : await prisma.$queryRaw<BucketRow[]>(Prisma.sql`
          SELECT ${bucket} AS "bucket",
                 0::bigint AS "total",
                 COUNT(*)::bigint AS "count"
          FROM "Order"
          WHERE "tenantId" = ${input.tenantId}
            AND "branchId" = ${input.branchId}
            AND "status" NOT IN ('DRAFT', 'CANCELLED')
            AND "createdAt" >= ${from}
            AND "createdAt" < ${to}
          GROUP BY 1`);
  const buckets = new Map<string, Bucket>();
  for (const row of rows) {
    if (typeof row.bucket !== 'string') continue;
    buckets.set(row.bucket, {
      total: Number(row.total ?? 0),
      count: Number(row.count ?? 0),
    });
  }
  return buckets;
}

/** A primeira venda e a criacao da unidade: o "desde o comeco". */
async function readOrigin(
  prisma: ChartPrisma,
  input: ChartInput,
): Promise<{ firstSale: string | null; created: string | null }> {
  const [firstSale, branch] = await Promise.all([
    prisma.bill.findFirst({
      where: {
        tenantId: input.tenantId,
        branchId: input.branchId,
        status: BillStatus.CLOSED,
        closedAt: { not: null },
      },
      orderBy: { closedAt: 'asc' },
      select: { closedAt: true },
    }),
    prisma.branch.findFirst({
      where: { id: input.branchId, tenantId: input.tenantId },
      select: { createdAt: true },
    }),
  ]);
  return {
    firstSale: firstSale?.closedAt
      ? localDateKey(firstSale.closedAt, input.timeZone)
      : null,
    created: branch?.createdAt
      ? localDateKey(branch.createdAt, input.timeZone)
      : null,
  };
}

/**
 * Vendas por produto das contas fechadas no periodo (a mesma regra de
 * `get_sales`: o valor e o do item no pedido, nao o preco de hoje).
 */
async function readProductSales(
  prisma: ChartPrisma,
  input: { tenantId: string; branchId: string; startAt: Date; endAt: Date },
) {
  const closedInRange = {
    status: BillStatus.CLOSED,
    closedAt: { gte: input.startAt, lt: input.endAt },
  };
  const items = await prisma.orderItem.findMany({
    where: {
      tenantId: input.tenantId,
      branchId: input.branchId,
      cancelledAt: null,
      order: {
        OR: [{ bill: closedInRange }, { session: { bill: closedInRange } }],
      },
    },
    select: {
      productId: true,
      quantity: true,
      unitPriceCents: true,
      product: { select: { name: true } },
    },
    take: 100_000,
  });
  const byProduct = new Map<
    string,
    { name: string; qty: number; revenueCents: number }
  >();
  for (const item of items) {
    const row = byProduct.get(item.productId) ?? {
      name: item.product.name,
      qty: 0,
      revenueCents: 0,
    };
    row.qty += item.quantity;
    row.revenueCents = checkedAddCents([
      row.revenueCents,
      checkedMultiplyCents(item.unitPriceCents, item.quantity),
    ]);
    byProduct.set(item.productId, row);
  }
  return [...byProduct.values()];
}

/* -------------------------------------------------------------------------- */
/* Series                                                                      */
/* -------------------------------------------------------------------------- */

function metricValue(metrica: ChartMetric, bucket: Bucket | undefined): number {
  if (!bucket) return 0;
  switch (metrica) {
    case 'faturamento':
      return bucket.total;
    case 'ticket_medio':
      return bucket.count > 0 ? Math.round(bucket.total / bucket.count) : 0;
    case 'pedidos':
    case 'contas':
      return bucket.count;
  }
}

function timeKeys(
  agrupar: 'mes' | 'semana' | 'dia',
  from: string,
  to: string,
): string[] {
  const keys: string[] = [];
  if (agrupar === 'mes') {
    for (let key = monthStart(from); key <= to; key = addMonths(key, 1)) {
      keys.push(key);
    }
    return keys;
  }
  const step = agrupar === 'semana' ? 7 : 1;
  const first = agrupar === 'semana' ? mondayOf(from) : from;
  for (let key = first; key <= to; key = shiftDateKey(key, step)) {
    keys.push(key);
  }
  return keys;
}

function timeLabel(agrupar: 'mes' | 'semana' | 'dia', key: string): string {
  if (agrupar === 'mes') {
    return `${MONTH_SHORT[Number(key.slice(5, 7)) - 1]}/${key.slice(2, 4)}`;
  }
  return `${key.slice(8, 10)}/${key.slice(5, 7)}`;
}

function inProgressNote(
  agrupar: 'mes' | 'semana' | 'dia',
  todayKey: string,
): string {
  if (agrupar === 'mes') {
    return `${MONTH_LONG[Number(todayKey.slice(5, 7)) - 1]} ainda em andamento`;
  }
  return agrupar === 'semana'
    ? 'a semana atual ainda está em andamento'
    : 'hoje ainda está em andamento';
}

function weekdaySerie(
  metrica: ChartMetric,
  byDay: ReadonlyMap<string, Bucket>,
  from: string,
  to: string,
): ChartPoint[] {
  const totals = Array.from({ length: 7 }, () => ({
    total: 0,
    count: 0,
    days: 0,
  }));
  for (let key = from; key <= to; key = shiftDateKey(key, 1)) {
    // 0 = segunda ... 6 = domingo.
    const slot = totals[(weekdayOf(key) + 6) % 7];
    slot.days += 1;
    const bucket = byDay.get(key);
    if (bucket) {
      slot.total += bucket.total;
      slot.count += bucket.count;
    }
  }
  return totals.map((slot, index) => {
    let valor = 0;
    if (metrica === 'ticket_medio') {
      valor = slot.count > 0 ? Math.round(slot.total / slot.count) : 0;
    } else if (slot.days > 0) {
      const sum = metrica === 'faturamento' ? slot.total : slot.count;
      valor =
        metrica === 'faturamento'
          ? Math.round(sum / slot.days)
          : Math.round((sum / slot.days) * 10) / 10;
    }
    return { rotulo: WEEKDAY_SHORT[index], valor };
  });
}

/** As horas do primeiro ao ultimo movimento; as vazias no meio valem zero. */
function hourSerie(
  metrica: ChartMetric,
  byHour: ReadonlyMap<string, Bucket>,
): ChartPoint[] {
  const hours = [...byHour.keys()]
    .map(Number)
    .filter((hour) => Number.isInteger(hour) && hour >= 0 && hour <= 23)
    .sort((left, right) => left - right);
  if (hours.length === 0) return [];
  const points: ChartPoint[] = [];
  for (let hour = hours[0]; hour <= hours[hours.length - 1]; hour += 1) {
    points.push({
      rotulo: `${hour}h`,
      valor: metricValue(metrica, byHour.get(String(hour).padStart(2, '0'))),
    });
  }
  return points;
}

function summarize(
  serie: readonly ChartPoint[],
  metrica: ChartMetric,
  buckets: ReadonlyMap<string, Bucket> | null,
  options: {
    excludeLast: boolean;
    skipLeadingZeros: boolean;
    noTotal?: boolean;
  },
): ChartSummary {
  let candidates = options.excludeLast ? serie.slice(0, -1) : [...serie];
  if (options.skipLeadingZeros) {
    const first = candidates.findIndex((point) => point.valor !== 0);
    candidates = first < 0 ? [] : candidates.slice(first);
  }
  const extremes =
    candidates.length > 0
      ? {
          maior: candidates.reduce((best, point) =>
            point.valor > best.valor ? point : best,
          ),
          ...(candidates.length > 1
            ? {
                menor: candidates.reduce((worst, point) =>
                  point.valor < worst.valor ? point : worst,
                ),
              }
            : {}),
        }
      : {};
  if (metrica === 'ticket_medio') {
    let total = 0;
    let count = 0;
    for (const bucket of buckets?.values() ?? []) {
      total += bucket.total;
      count += bucket.count;
    }
    return {
      ...(count > 0 ? { ticketMedioNoPeriodo: Math.round(total / count) } : {}),
      ...extremes,
    };
  }
  return {
    ...(options.noTotal
      ? {}
      : { total: serie.reduce((sum, point) => sum + point.valor, 0) }),
    ...extremes,
  };
}

/* -------------------------------------------------------------------------- */
/* Datas                                                                       */
/* -------------------------------------------------------------------------- */

function problem(mensagem: string): ChartResult {
  return { ok: false, problem: { status: 'parametros_invalidos', mensagem } };
}

/** Data fora do formato: diferente de `null`, que e "use o padrao". */
const INVALID_DATE = Symbol('data-invalida');

function parseDateKey(value: unknown): string | null | typeof INVALID_DATE {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') return INVALID_DATE;
  const key = value.trim();
  if (!key) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return INVALID_DATE;
  const date = new Date(`${key}T12:00:00Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== key
    ? INVALID_DATE
    : key;
}

function weekdayOf(key: string): number {
  return new Date(`${key}T12:00:00Z`).getUTCDay();
}

function mondayOf(key: string): string {
  return shiftDateKey(key, -((weekdayOf(key) + 6) % 7));
}

function monthStart(key: string): string {
  return `${key.slice(0, 7)}-01`;
}

function addMonths(key: string, months: number): string {
  const total = Number(key.slice(0, 4)) * 12 + Number(key.slice(5, 7)) - 1;
  const next = total + months;
  const year = Math.floor(next / 12);
  const month = (next % 12) + 1;
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-01`;
}

function daysBetween(from: string, to: string): number {
  return (
    Math.round(
      (Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) /
        86_400_000,
    ) + 1
  );
}
