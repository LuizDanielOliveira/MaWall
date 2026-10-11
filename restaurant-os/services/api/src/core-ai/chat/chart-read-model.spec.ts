import type { Prisma } from '@prisma/client';
import { resolveTenantRawSqlIntent } from '../../database/tenant-guard.extension';
import {
  chartRef,
  readChartData,
  type ChartData,
  type ChartInput,
} from './chart-read-model';

// Domingo, 11/10/2026, 19:42 em Sao Paulo.
const NOW = new Date('2026-10-11T22:42:00.000Z');

type Row = { bucket: string; total: bigint; count: bigint };

function harness(
  options: {
    rows?: Row[] | ((sql: Prisma.Sql) => Row[]);
    firstSale?: Date | null;
    branchCreated?: Date | null;
    items?: unknown[];
    payments?: Record<string, number>;
  } = {},
) {
  const queryRaw = jest.fn((sql: Prisma.Sql) =>
    Promise.resolve(
      typeof options.rows === 'function'
        ? options.rows(sql)
        : (options.rows ?? []),
    ),
  );
  const prisma = {
    $queryRaw: queryRaw,
    bill: {
      findFirst: jest
        .fn()
        .mockResolvedValue(
          options.firstSale === null
            ? null
            : { closedAt: options.firstSale ?? new Date('2026-08-03T22:00Z') },
        ),
    },
    branch: {
      findFirst: jest.fn().mockResolvedValue(
        options.branchCreated === null
          ? null
          : {
              createdAt: options.branchCreated ?? new Date('2026-06-15T12:00Z'),
            },
      ),
    },
    orderItem: { findMany: jest.fn().mockResolvedValue(options.items ?? []) },
  };
  const reports = {
    overview: jest.fn().mockResolvedValue({
      payments: {
        cashCents: 0,
        creditMachineCents: 0,
        debitMachineCents: 0,
        pixExternalCents: 0,
        pixOnlineCents: 0,
        cardOnlineCents: 0,
        cardTerminalCreditCents: 0,
        cardTerminalDebitCents: 0,
        voucherCents: 0,
        courtesyCents: 0,
        channelPrepaidCents: 0,
        pendingCents: 0,
        totalCents: 0,
        ...options.payments,
      },
    }),
  };
  return { prisma, reports, queryRaw };
}

function input(overrides: Partial<ChartInput> = {}): ChartInput {
  return {
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    timeZone: 'America/Sao_Paulo',
    currency: 'BRL',
    now: NOW,
    metrica: 'faturamento',
    agrupar: 'mes',
    de: null,
    ate: null,
    ...overrides,
  };
}

async function chart(
  h: ReturnType<typeof harness>,
  overrides: Partial<ChartInput> = {},
): Promise<ChartData> {
  const result = await readChartData(
    { prisma: h.prisma as never, reports: h.reports },
    input(overrides),
  );
  if (!result.ok) throw new Error(result.problem.mensagem);
  return result.data;
}

describe('serie de grafico da Sinapse', () => {
  it('"desde que a conta existe": todos os meses desde a criacao, sem venda valendo zero', async () => {
    const h = harness({
      rows: [
        { bucket: '2026-08-01', total: 9_800_000n, count: 410n },
        { bucket: '2026-10-01', total: 482_350n, count: 41n },
      ],
    });
    const data = await chart(h);

    // A unidade nasceu em junho; a primeira venda foi em agosto.
    expect(data.periodo).toEqual({ de: '2026-06-01', ate: '2026-10-11' });
    expect(data.ref).toBe('chart:faturamento:mes:2026-06-01:2026-10-11');
    expect(data.titulo).toBe('Faturamento por mês');
    expect(data.unidade).toBe('currency_minor');
    expect(data.moeda).toBe('BRL');
    expect(data.serie).toEqual([
      { rotulo: 'jun/26', valor: 0 },
      { rotulo: 'jul/26', valor: 0 },
      { rotulo: 'ago/26', valor: 9_800_000 },
      { rotulo: 'set/26', valor: 0 },
      { rotulo: 'out/26', valor: 482_350 },
    ]);
    expect(data.observacao).toBe('outubro ainda em andamento');
    expect(data.primeiraVendaEm).toBe('2026-08-03');
    expect(data.unidadeCriadaEm).toBe('2026-06-15');
    // Maior e menor desde a primeira venda, sem o mes em andamento.
    expect(data.resumo).toEqual({
      total: 10_282_350,
      maior: { rotulo: 'ago/26', valor: 9_800_000 },
      menor: { rotulo: 'set/26', valor: 0 },
    });
  });

  it('soma no banco, no fuso da filial, com o predicado de tenant que o guard exige', async () => {
    const h = harness();
    await chart(h);

    const sql = h.queryRaw.mock.calls[0][0];
    expect(sql.sql).toContain(`date_trunc('month'`);
    expect(sql.text).toContain(`AT TIME ZONE 'UTC') AT TIME ZONE $1)`);
    expect(sql.sql).toContain(`"status" = 'CLOSED'`);
    expect(sql.values).toEqual(
      expect.arrayContaining(['tenant-1', 'branch-1', 'America/Sao_Paulo']),
    );
    expect(resolveTenantRawSqlIntent('$queryRaw', [sql], 'tenant-1')).toBe(
      'tenant-predicate',
    );
    expect(
      resolveTenantRawSqlIntent('$queryRaw', [sql], 'tenant-2'),
    ).toBeNull();
  });

  it('pedidos saem dos pedidos lancados, sem rascunho nem cancelados', async () => {
    const h = harness({
      rows: [{ bucket: '2026-10-11', total: 0n, count: 37n }],
    });
    const data = await chart(h, { metrica: 'pedidos', agrupar: 'dia' });

    const sql = h.queryRaw.mock.calls[0][0];
    expect(sql.sql).toContain('FROM "Order"');
    expect(sql.sql).toContain(`NOT IN ('DRAFT', 'CANCELLED')`);
    expect(resolveTenantRawSqlIntent('$queryRaw', [sql], 'tenant-1')).toBe(
      'tenant-predicate',
    );
    expect(data.unidade).toBe('count');
    expect(data.serie).toHaveLength(30);
    expect(data.serie[0]).toEqual({ rotulo: '12/09', valor: 0 });
    expect(data.serie[29]).toEqual({ rotulo: '11/10', valor: 37 });
    expect(data.observacao).toContain('hoje ainda está em andamento');
  });

  it('mais de 36 meses: mostra os ultimos 36 e diz isso', async () => {
    const h = harness({ branchCreated: new Date('2021-02-01T12:00Z') });
    const data = await chart(h);
    expect(data.serie).toHaveLength(36);
    expect(data.serie[0].rotulo).toBe('nov/23');
    expect(data.observacao).toContain('mostrando os últimos 36 meses');
  });

  it('dia da semana e a media por dia, sem o dia de hoje pela metade', async () => {
    // 28/09 a 10/10: duas segundas (28/09 e 05/10), uma com venda.
    const h = harness({
      rows: [
        { bucket: '2026-10-05', total: 300_000n, count: 10n },
        { bucket: '2026-10-10', total: 900_000n, count: 30n },
      ],
    });
    const data = await chart(h, {
      agrupar: 'dia_da_semana',
      de: '2026-09-28',
      ate: '2026-10-11',
    });
    expect(data.titulo).toBe('Faturamento médio por dia da semana');
    expect(data.serie.map((point) => point.rotulo)).toEqual([
      'seg',
      'ter',
      'qua',
      'qui',
      'sex',
      'sáb',
      'dom',
    ]);
    expect(data.serie[0]).toEqual({ rotulo: 'seg', valor: 150_000 });
    expect(data.serie[5]).toEqual({ rotulo: 'sáb', valor: 450_000 });
    expect(data.observacao).toContain('média por dia no período');
    expect(data.observacao).toContain('sem o dia de hoje');
    expect(data.resumo).not.toHaveProperty('total');
  });

  it('hora vai do primeiro ao ultimo movimento, com rotulo "18h"', async () => {
    const h = harness({
      rows: [
        { bucket: '12', total: 50_000n, count: 4n },
        { bucket: '14', total: 20_000n, count: 1n },
      ],
    });
    const data = await chart(h, { metrica: 'ticket_medio', agrupar: 'hora' });
    expect(data.serie).toEqual([
      { rotulo: '12h', valor: 12_500 },
      { rotulo: '13h', valor: 0 },
      { rotulo: '14h', valor: 20_000 },
    ]);
    expect(data.resumo.ticketMedioNoPeriodo).toBe(14_000);
  });

  it('canal usa os nomes da tela e so os canais com venda', async () => {
    const h = harness({
      rows: [
        { bucket: 'DINE_IN', total: 700_000n, count: 20n },
        { bucket: 'DELIVERY', total: 300_000n, count: 15n },
      ],
    });
    const data = await chart(h, { metrica: 'contas', agrupar: 'canal' });
    expect(data.serie).toEqual([
      { rotulo: 'Salão', valor: 20 },
      { rotulo: 'Delivery', valor: 15 },
    ]);
  });

  it('forma de pagamento vem do mesmo calculo dos relatorios', async () => {
    const h = harness({
      payments: { cashCents: 120_000, pixExternalCents: 380_000 },
    });
    const data = await chart(h, { agrupar: 'forma_pagamento' });
    expect(h.reports.overview).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: 'tenant-1', branchId: 'branch-1' }),
      { from: '2026-09-12', to: '2026-10-11' },
    );
    expect(data.titulo).toBe('Recebido por forma de pagamento');
    expect(data.serie).toEqual([
      { rotulo: 'Pix na conta da casa', valor: 380_000 },
      { rotulo: 'Dinheiro', valor: 120_000 },
    ]);
  });

  it('produto: os mais vendidos, com o nome do prato e o valor do pedido', async () => {
    const items = [
      ...Array.from({ length: 14 }, (_, index) => ({
        productId: `p${index}`,
        quantity: 1,
        unitPriceCents: 1_000 * (index + 1),
        product: { name: `Prato ${String.fromCharCode(65 + index)}` },
      })),
      {
        productId: 'p0',
        quantity: 2,
        unitPriceCents: 1_000,
        product: { name: 'Prato A' },
      },
    ];
    const h = harness({ items });
    const data = await chart(h, { agrupar: 'produto' });
    expect(data.serie).toHaveLength(12);
    expect(data.serie[0]).toEqual({ rotulo: 'Prato N', valor: 14_000 });
    expect(data.observacao).toContain('os 12 primeiros de 14 produtos');
    // Total so dos doze enganaria.
    expect(data.resumo).not.toHaveProperty('total');
  });

  it('combinacao sem sentido e data invalida voltam como problema, sem consulta', async () => {
    const h = harness();
    const ask = (overrides: Partial<ChartInput>) =>
      readChartData(
        { prisma: h.prisma as never, reports: h.reports },
        input(overrides),
      );
    await expect(
      ask({ metrica: 'pedidos', agrupar: 'forma_pagamento' }),
    ).resolves.toMatchObject({
      ok: false,
      problem: { status: 'parametros_invalidos' },
    });
    await expect(ask({ metrica: 'lucro' })).resolves.toMatchObject({
      ok: false,
    });
    await expect(ask({ de: '11/10/2026' })).resolves.toMatchObject({
      ok: false,
    });
    await expect(
      ask({ agrupar: 'dia', de: '2026-10-11', ate: '2026-10-01' }),
    ).resolves.toMatchObject({ ok: false });
    expect(h.queryRaw).not.toHaveBeenCalled();
  });

  it('a ref nao tem sublinhado (o padrao de citacao nao o aceita)', () => {
    expect(
      chartRef('ticket_medio', 'dia_da_semana', '2026-09-12', '2026-10-11'),
    ).toBe('chart:ticket-medio:dia-da-semana:2026-09-12:2026-10-11');
  });
});
