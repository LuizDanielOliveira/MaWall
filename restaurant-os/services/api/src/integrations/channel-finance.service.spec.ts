import { BadRequestException } from '@nestjs/common';
import { gzipSync } from 'node:zlib';
import {
  ChannelFinanceService,
  assertFinanceRange,
  decimalToCents,
  decodeReconciliationBuffer,
  parseReconciliationCsv,
  salesReportToCsv,
  SALES_CSV_SIGN_NOTE,
  RECONCILIATION_MAX_INFLATED_BYTES,
  isInflateTooLarge,
  summarizeReconciliation,
} from './channel-finance.service';
import type { JwtPayload } from '../auth/auth.types';
import type { IfoodSale } from './adapters/ifood.adapter';
import * as publicDownloads from '../security/public-https-download';

/**
 * Financeiro do canal lido do parceiro (homologacao Financial).
 *
 * O que estes testes prendem: a janela e recusada ANTES da rede com codigo
 * proprio; o CSV de conciliacao (cabecalho REAL da sonda de 22/08/2026) e
 * lido com `impacto_no_repasse`; a venda do parceiro e cruzada com o NOSSO
 * vinculo e a divergencia de comissao compara custo com custo; o modulo
 * ausente degrada com motivo, nunca 500; o cache segura o martelo.
 */

const CSV_HEADER =
  'competencia;data_fato_gerador;fato_gerador;tipo_lancamento;descricao_lancamento;valor;base_calculo;percentual_taxa;pedido_associado_ifood;pedido_associado_ifood_curto;pedido_associado_externo;motivo_cancelamento;descricao_ocorrencia;data_criacao_pedido_associado;data_repasse_esperada;valor_transacao;loja_id;loja_id_curto;loja_id_externo;cnpj;titulo;data_faturamento;data_apuracao_inicio;data_apuracao_fim;valor_cesta_inicial;valor_cesta_final;responsavel_transacao;canal_vendas;impacto_no_repasse;parcela_pagamento;pedido_detalhes;id_saldo';

const CSV_ROWS = [
  '2025-08;2025-07-31T00:00:00.000Z;Ocorrencia Avulsa;Ocorrência;Pacote de anúncios;-9.66;;;;;;;;;2025-08-27;122.01;loja-1;XXXXXXX;;99999999999999;186781539;2025-07-31T21:00:00.000Z;2025-08-01;2025-08-03;;;LOJA;;SIM;;;190190415',
  '2025-08;2025-08-01T15:23:33.832Z;Pedido Concluído;Comissão;PARTIAL_AREA_MARKETPLACE_COMMISSION;-7.18;59.8;12;f892eb0b;0686;;;;2025-08-01T15:23:33.832Z;2025-08-27;59.8;loja-1;XXXXXXX;;99999999999999;186781539;2025-08-01T16:06:48.454Z;2025-08-01;2025-08-03;59.8;49.8;IFOOD;IFOOD;SIM;;;190190415',
  '2025-08;2025-08-01T15:23:33.832Z;Pedido Concluído;Pagamento;IN_APP_PAYMENT_CREDIT;50.79;50.79;;f892eb0b;0686;;;;2025-08-01T15:23:33.832Z;2025-08-27;50.79;loja-1;XXXXXXX;;99999999999999;186781539;2025-08-01T16:06:48.454Z;2025-08-01;2025-08-03;59.8;49.8;IFOOD;IFOOD;SIM;;;190190415',
  '2025-08;2025-08-02T10:00:00.000Z;Pedido Concluído;Pagamento;OFFLINE;30.00;30.00;;outro-pedido;0700;;;;2025-08-02T10:00:00.000Z;;30.00;loja-1;XXXXXXX;;99999999999999;186781539;2025-08-02T10:30:00.000Z;2025-08-01;2025-08-03;30;30;LOJA;IFOOD;NAO;;;190190415',
];

describe('assertFinanceRange', () => {
  it('recusa formato, ordem e janela acima do teto com codigos proprios (400, nao o 400 cru do parceiro)', () => {
    expect(() =>
      assertFinanceRange({ beginDate: '2026/08/01', endDate: '2026-08-02' }, 8),
    ).toThrow(BadRequestException);
    expect(() =>
      assertFinanceRange({ beginDate: '2026-08-05', endDate: '2026-08-01' }, 8),
    ).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({
          code: 'CHANNEL_FINANCE_RANGE_INVALID',
        }),
      }),
    );
    expect(() =>
      assertFinanceRange({ beginDate: '2026-08-01', endDate: '2026-08-09' }, 8),
    ).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({
          code: 'CHANNEL_FINANCE_RANGE_TOO_LONG',
          maxDays: 8,
          days: 9,
        }),
      }),
    );
    // 8 dias inclusivos cabem.
    expect(
      assertFinanceRange({ beginDate: '2026-08-01', endDate: '2026-08-08' }, 8),
    ).toEqual({
      beginDate: '2026-08-01',
      endDate: '2026-08-08',
    });
  });
});

describe('decimalToCents', () => {
  it('preserva o sinal e aceita virgula; vazio e null, nunca zero', () => {
    expect(decimalToCents('-7.18')).toBe(-718);
    expect(decimalToCents('50,79')).toBe(5079);
    expect(decimalToCents(10)).toBe(1000);
    expect(decimalToCents('')).toBeNull();
    expect(decimalToCents(null)).toBeNull();
    expect(decimalToCents('abc')).toBeNull();
  });
});

describe('CSV de conciliacao do parceiro', () => {
  it('le o cabecalho real (32 colunas) e resume impacto_no_repasse, tipos e pedidos', () => {
    const parsed = parseReconciliationCsv([CSV_HEADER, ...CSV_ROWS].join('\n'));
    expect(parsed.columns).toHaveLength(32);
    expect(parsed.columns[0]).toBe('competencia');
    expect(parsed.columns[28]).toBe('impacto_no_repasse');
    expect(parsed.rows).toHaveLength(4);
    expect(parsed.rows[1].pedido_associado_ifood).toBe('f892eb0b');

    const summary = summarizeReconciliation(parsed);
    expect(summary.rows).toBe(4);
    // Liquido conciliado = soma das linhas com impacto SIM: -9.66 -7.18 +50.79.
    expect(summary.transferImpactRows).toBe(3);
    expect(summary.transferImpactCents).toBe(-966 - 718 + 5079);
    expect(summary.orders).toBe(2);
    expect(summary.byType).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'Pagamento',
          count: 2,
          valueCents: 5079 + 3000,
        }),
        expect.objectContaining({
          type: 'Comissão',
          count: 1,
          valueCents: -718,
        }),
      ]),
    );
    // CNPJ nunca sai para a tela: nem nas colunas, nem na amostra.
    expect(summary.columns).not.toContain('cnpj');
    expect(JSON.stringify(summary.sample)).not.toContain('99999999999999');
    expect(summary.sample[1]).toMatchObject({
      valor: '-7.18',
      impacto_no_repasse: 'SIM',
    });
  });

  it('campo entre aspas com ponto-e-virgula dentro nao quebra a coluna', () => {
    const parsed = parseReconciliationCsv('a;b;c\n1;"x;y";3');
    expect(parsed.rows[0]).toEqual({ a: '1', b: 'x;y', c: '3' });
  });

  it('gzip (magic 1f 8b) e texto puro sao lidos do mesmo jeito', () => {
    const text = `${CSV_HEADER}\n${CSV_ROWS[0]}`;
    expect(
      decodeReconciliationBuffer(gzipSync(Buffer.from(text, 'utf8'))),
    ).toBe(text);
    expect(decodeReconciliationBuffer(Buffer.from(text, 'utf8'))).toBe(text);
  });
});

type AnyRecord = Record<string, any>;

/** O Prisma ignora `undefined` no update; o duble precisa fazer o mesmo. */
function definedOnly(data: AnyRecord): AnyRecord {
  return Object.fromEntries(
    Object.entries(data).filter(([, value]) => value !== undefined),
  );
}

const SALE: IfoodSale = {
  id: 'sale-1',
  shortId: '0686',
  createdAt: '2025-08-01T15:23:33.832Z',
  type: 'ORDER',
  category: 'FOOD',
  salesChannel: 'IFOOD',
  currentStatus: 'CONCLUDED',
  merchantId: 'merchant-1',
  gross: { bagCents: 5980, deliveryFeeCents: 0, serviceFeeCents: -99 },
  benefits: { totalCents: 1000, entries: [] },
  delivery: {
    type: 'DELIVERY',
    logisticProvider: 'MERCHANT',
    deliveryProduct: null,
    schedulingType: 'IMMEDIATE',
    grossCents: 0,
    discountCents: 0,
    netCents: 0,
  },
  payments: [
    {
      method: 'PIX',
      type: 'ONLINE',
      valueCents: 5079,
      liability: 'IFOOD',
      currency: 'BRL',
    },
  ],
  statusHistory: [],
  billing: {
    saleBalanceCents: 5071,
    entries: [
      { name: 'PAYMENT_TRANSACTION_FEE', valueCents: -191 },
      { name: 'ORDER_PAYMENT', valueCents: 5079 },
      { name: 'SERVICE_FEE', valueCents: -99 },
      { name: 'ORDER_COMMISSION', valueCents: -718 },
      { name: 'IFOOD_SUBSIDY', valueCents: 1000 },
    ],
  },
};

const USER = {
  sub: 'user-1',
  tenantId: 'tenant-1',
  branchId: 'branch-1',
} as unknown as JwtPayload;

function buildHarness(
  options: {
    adapter?: AnyRecord | null;
    links?: AnyRecord[];
    registryThrows?: boolean;
    onDemandRows?: AnyRecord[];
  } = {},
) {
  const connection = {
    id: 'conn-1',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    provider: 'ifood',
    adapterVersion: 1,
    mode: 'READ_ONLY',
    secretRef: null,
    config: { merchantId: 'merchant-1' },
  };
  const onDemandRows: AnyRecord[] = options.onDemandRows ?? [];
  const prisma: AnyRecord = {
    channelOrderLink: {
      findMany: jest.fn(async () => options.links ?? []),
    },
    channelFinanceOnDemandRequest: {
      upsert: jest.fn(async (args: AnyRecord) => {
        const existing = onDemandRows.find(
          (row) =>
            row.requestId === args.where.connectionId_requestId.requestId,
        );
        if (existing) {
          Object.assign(existing, definedOnly(args.update));
          return existing;
        }
        const created = {
          id: `row-${onDemandRows.length + 1}`,
          ...args.create,
          createdAt: new Date(),
          updatedAt: new Date(),
          lastCheckedAt: null,
        };
        onDemandRows.push(created);
        return created;
      }),
      updateMany: jest.fn(async (args: AnyRecord) => {
        let count = 0;
        for (const row of onDemandRows) {
          if (row.requestId === args.where.requestId) {
            Object.assign(row, definedOnly(args.data));
            count += 1;
          }
        }
        return { count };
      }),
      findFirst: jest.fn(
        async (args: AnyRecord) =>
          [...onDemandRows]
            .reverse()
            .find(
              (row) =>
                row.beginDate === args.where.beginDate &&
                row.endDate === args.where.endDate,
            ) ?? null,
      ),
      findMany: jest.fn(async () => [...onDemandRows].reverse()),
    },
  };
  const connections: AnyRecord = {
    findScoped: jest.fn(async () => connection),
    context: jest.fn(() => ({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      connectionId: 'conn-1',
      secretRef: null,
      config: { merchantId: 'merchant-1' },
    })),
  };
  const adapter = options.adapter === undefined ? {} : options.adapter;
  const registry: AnyRecord = {
    get: jest.fn(() => {
      if (options.registryThrows) throw new Error('sem adapter');
      return adapter;
    }),
  };
  const service = new ChannelFinanceService(
    prisma as any,
    connections as any,
    registry as any,
  );
  return { service, prisma, adapter, connections, onDemandRows };
}

describe('ChannelFinanceService.sales', () => {
  it('cruza a venda do parceiro com o NOSSO vinculo e compara comissao custo com custo', async () => {
    const fetchSales = jest.fn(async () => ({
      page: 1,
      size: 1,
      total: 1,
      pageCount: 1,
      beginSalesDate: '2025-08-01',
      endSalesDate: '2025-08-08',
      sales: [SALE],
    }));
    const h = buildHarness({
      adapter: { fetchSales },
      links: [
        {
          externalId: 'sale-1',
          orderId: 'order-1',
          grossCents: 5980,
          commissionCents: 718,
          paymentFeeCents: 191,
          netCents: 5071,
          financeSource: 'ESTIMATE',
          order: { code: 'A-0042' },
        },
      ],
    });

    const report = await h.service.sales(USER, 'pub-1', {
      beginDate: '2025-08-01',
      endDate: '2025-08-08',
    });

    expect('unavailable' in report).toBe(false);
    if ('unavailable' in report) return;
    expect(report.pages).toEqual({ read: 1, announced: 1, truncated: false });
    expect(report.summary).toMatchObject({
      count: 1,
      concluded: 1,
      grossBagCents: 5980,
      commissionCents: -718,
      paymentFeeCents: -191,
      serviceFeeCents: -99,
      subsidyCents: 1000,
      balanceCents: 5071,
      unmatched: 0,
    });
    expect(report.rows[0].partner).toEqual({
      commissionCents: -718,
      paymentFeeCents: -191,
      serviceFeeCents: -99,
      subsidyCents: 1000,
      deliveryFeeCents: null,
      balanceCents: 5071,
    });
    // Nossa estimativa (718, custo) bateu com o parceiro (-718, debito).
    expect(report.rows[0].local).toMatchObject({
      orderCode: 'A-0042',
      commissionCents: 718,
      financeSource: 'ESTIMATE',
      commissionDivergenceCents: 0,
    });
    expect(h.prisma.channelOrderLink.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenantId: 'tenant-1',
          connectionId: 'conn-1',
          externalId: { in: ['sale-1'] },
        },
      }),
    );
  });

  it('venda sem vinculo nosso e legitima: local null e contada em unmatched', async () => {
    const h = buildHarness({
      adapter: {
        fetchSales: jest.fn(async () => ({
          page: 1,
          size: 1,
          total: 1,
          pageCount: 1,
          beginSalesDate: null,
          endSalesDate: null,
          sales: [SALE],
        })),
      },
      links: [],
    });
    const report = await h.service.sales(USER, 'pub-1', {
      beginDate: '2025-08-01',
      endDate: '2025-08-02',
    });
    if ('unavailable' in report) throw new Error('indisponivel');
    expect(report.rows[0].local).toBeNull();
    expect(report.summary.unmatched).toBe(1);
  });

  it('le todas as paginas anunciadas e marca truncated quando bate no teto', async () => {
    const fetchSales = jest.fn(
      async (_context: unknown, range: { page?: number }) => ({
        page: range.page ?? 1,
        size: 1,
        total: 3,
        pageCount: 3,
        beginSalesDate: null,
        endSalesDate: null,
        sales: [{ ...SALE, id: `sale-${range.page}` }],
      }),
    );
    const h = buildHarness({ adapter: { fetchSales } });
    const report = await h.service.sales(USER, 'pub-1', {
      beginDate: '2025-08-01',
      endDate: '2025-08-02',
    });
    if ('unavailable' in report) throw new Error('indisponivel');
    expect(fetchSales).toHaveBeenCalledTimes(3);
    expect(report.rows.map((row) => row.sale.id)).toEqual([
      'sale-1',
      'sale-2',
      'sale-3',
    ]);
    expect(report.pages).toEqual({ read: 3, announced: 3, truncated: false });

    const endless = buildHarness({
      adapter: {
        fetchSales: jest.fn(async (_c: unknown, range: { page?: number }) => ({
          page: range.page ?? 1,
          size: 1,
          total: 999,
          pageCount: 999,
          beginSalesDate: null,
          endSalesDate: null,
          sales: [{ ...SALE, id: `sale-${range.page}` }],
        })),
      },
    });
    const truncated = await endless.service.sales(USER, 'pub-1', {
      beginDate: '2025-08-01',
      endDate: '2025-08-02',
    });
    if ('unavailable' in truncated) throw new Error('indisponivel');
    expect(truncated.pages).toEqual({
      read: 20,
      announced: 999,
      truncated: true,
    });
  });

  it('janela acima de 8 dias e 400 com codigo proprio, sem tocar o parceiro', async () => {
    const fetchSales = jest.fn();
    const h = buildHarness({ adapter: { fetchSales } });
    await expect(
      h.service.sales(USER, 'pub-1', {
        beginDate: '2025-08-01',
        endDate: '2025-08-20',
      }),
    ).rejects.toMatchObject({
      response: { code: 'CHANNEL_FINANCE_RANGE_TOO_LONG', maxDays: 8 },
    });
    expect(fetchSales).not.toHaveBeenCalled();
  });

  it('credencial sem o modulo degrada com motivo (nunca 500) e o cache da falha e curto', async () => {
    const error = Object.assign(new Error('HTTP 404'), {
      code: 'FINANCIAL_UNAVAILABLE',
    });
    const fetchSales = jest.fn(async () => {
      throw error;
    });
    const h = buildHarness({ adapter: { fetchSales } });
    const report = await h.service.sales(USER, 'pub-1', {
      beginDate: '2025-08-01',
      endDate: '2025-08-02',
    });
    expect(report).toEqual({
      unavailable: true,
      reason: 'FINANCIAL_UNAVAILABLE',
      detail: 'HTTP 404',
    });
    // Mesma consulta dentro do TTL: cache, sem segunda chamada.
    await h.service.sales(USER, 'pub-1', {
      beginDate: '2025-08-01',
      endDate: '2025-08-02',
    });
    expect(fetchSales).toHaveBeenCalledTimes(1);
  });

  it('adapter sem o modulo financeiro: ADAPTER_UNSUPPORTED', async () => {
    const h = buildHarness({ adapter: {} });
    expect(
      await h.service.sales(USER, 'pub-1', {
        beginDate: '2025-08-01',
        endDate: '2025-08-02',
      }),
    ).toEqual({
      unavailable: true,
      reason: 'ADAPTER_UNSUPPORTED',
      detail: null,
    });
  });

  it('refresh forcado atravessa o cache, com piso de 5s entre forcados', async () => {
    const fetchSales = jest.fn(async () => ({
      page: 1,
      size: 0,
      total: 0,
      pageCount: 1,
      beginSalesDate: null,
      endSalesDate: null,
      sales: [],
    }));
    const h = buildHarness({ adapter: { fetchSales } });
    const input = { beginDate: '2025-08-01', endDate: '2025-08-02' };
    await h.service.sales(USER, 'pub-1', input);
    await h.service.sales(USER, 'pub-1', input);
    expect(fetchSales).toHaveBeenCalledTimes(1);
    await h.service.sales(USER, 'pub-1', { ...input, refresh: true });
    expect(fetchSales).toHaveBeenCalledTimes(2);
    // Segundo refresh imediato: piso de 5s segura o martelo.
    await h.service.sales(USER, 'pub-1', { ...input, refresh: true });
    expect(fetchSales).toHaveBeenCalledTimes(2);
  });
});

describe('ChannelFinanceService.events / settlements / reconciliation', () => {
  it('eventos: soma so o que tem impacto no repasse e lista as datas esperadas', async () => {
    const event = (
      name: string,
      value: string,
      impact: boolean,
      date: string | null,
    ) => ({
      name,
      description: null,
      product: 'IFOOD',
      trigger: 'ORDER_CONCLUDED',
      competence: '2025-08',
      period: { beginDate: null, endDate: null, balanceId: null },
      amount: { value },
      billing: { baseValue: null, feePercentage: null },
      reference: { type: 'ORDER', id: 'o1', date: null },
      hasTransferImpact: impact,
      settlement: { expectedDate: date },
      payment: { method: null, liability: 'MERCHANT' },
    });
    const fetchFinancialEvents = jest.fn(async () => ({
      page: 1,
      size: 100,
      hasNextPage: false,
      financialEvents: [
        event('ORDER_PAYMENT', '50.79', true, '2025-08-27'),
        event('ORDER_COMMISSION', '-7.18', true, '2025-08-27'),
        event('ORDER_PAYMENT', '30.00', false, null),
      ],
    }));
    const h = buildHarness({ adapter: { fetchFinancialEvents } });
    const report = await h.service.events(USER, 'pub-1', {
      beginDate: '2025-08-01',
      endDate: '2025-08-31',
    });
    if ('unavailable' in report) throw new Error('indisponivel');
    expect(report.summary.count).toBe(3);
    expect(report.summary.transferImpactCents).toBe(5079 - 718);
    expect(report.summary.expectedSettlementDates).toEqual(['2025-08-27']);
    expect(report.summary.byName[0]).toEqual({
      name: 'ORDER_PAYMENT',
      count: 2,
      valueCents: 8079,
      transferImpact: true,
    });
  });

  it('eventos: janela acima de 33 dias e recusada antes da rede', async () => {
    const fetchFinancialEvents = jest.fn();
    const h = buildHarness({ adapter: { fetchFinancialEvents } });
    await expect(
      h.service.events(USER, 'pub-1', {
        beginDate: '2025-07-01',
        endDate: '2025-08-31',
      }),
    ).rejects.toMatchObject({
      response: { code: 'CHANNEL_FINANCE_RANGE_TOO_LONG', maxDays: 33 },
    });
    expect(fetchFinancialEvents).not.toHaveBeenCalled();
  });

  it('liquidacoes e antecipacoes passam o periodo ao adapter e devolvem o envelope com fetchedAt', async () => {
    const page = {
      beginDate: '2025-08-01',
      endDate: '2025-09-30',
      balanceCents: 0,
      merchantId: 'merchant-1',
      settlements: [],
    };
    const fetchSettlements = jest.fn(async () => page);
    const fetchAnticipations = jest.fn(async () => page);
    const h = buildHarness({
      adapter: { fetchSettlements, fetchAnticipations },
    });
    const settlements = await h.service.settlements(USER, 'pub-1', {
      beginDate: '2025-08-01',
      endDate: '2025-09-30',
    });
    const anticipations = await h.service.anticipations(USER, 'pub-1', {
      beginDate: '2025-08-01',
      endDate: '2025-09-30',
    });
    expect(settlements).toMatchObject({
      settlements: [],
      range: { beginDate: '2025-08-01', endDate: '2025-09-30' },
    });
    expect(anticipations).toMatchObject({ settlements: [] });
    expect(fetchSettlements).toHaveBeenCalledWith(expect.anything(), {
      beginDate: '2025-08-01',
      endDate: '2025-09-30',
    });
    expect(fetchAnticipations).toHaveBeenCalledTimes(1);
  });

  /**
   * A CONCILIACAO SEPARA REPASSE NORMAL DE REPASSE ANTECIPADO — 03/09/2026.
   *
   * O parceiro entrega os dois no MESMO envelope. Ate aqui o relatorio saia
   * como uma lista unica: o dono via "entrou X" e nao sabia quanto daquilo
   * era dinheiro antecipado nem quanto a antecipacao lhe custou. A carga
   * deste teste tem OS DOIS casos, com os numeros do exemplo da doc
   * "API Antecipation" (7780.48 original, 1.49%, 115.93 de taxa,
   * 7664.55 antecipado).
   */
  it('o relatorio separa repasse normal de ANTECIPADO e mostra a taxa', async () => {
    const page = {
      beginDate: '2025-01-01',
      endDate: '2025-01-16',
      balanceCents: 2318590,
      merchantId: 'merchant-1',
      settlements: [
        {
          id: null,
          type: 'REPASSE_SEMANAL',
          product: 'IFOOD',
          status: 'SUCCEED',
          amountCents: 8464009,
          paymentDate: '2024-07-10',
          account: null,
          calculationStartDate: null,
          calculationEndDate: null,
          originalAmountCents: null,
          feeCents: null,
          feePercentage: null,
          originalPaymentDate: null,
        },
        {
          id: null,
          type: 'REPASSE_ANTECIPADO_SEMANAL',
          product: 'IFOOD',
          status: 'SUCCEED',
          amountCents: 766455,
          paymentDate: '2025-01-08',
          account: null,
          calculationStartDate: null,
          calculationEndDate: null,
          originalAmountCents: 778048,
          feeCents: 11593,
          feePercentage: 1.49,
          originalPaymentDate: '2025-01-29',
        },
      ],
    };
    const h = buildHarness({
      adapter: { fetchAnticipations: jest.fn(() => Promise.resolve(page)) },
    });

    const report = await h.service.anticipations(USER, 'pub-1', {
      beginDate: '2025-01-01',
      endDate: '2025-01-16',
    });
    if ('unavailable' in report) throw new Error('indisponivel');

    expect(report.split.regular).toEqual({
      count: 1,
      amountCents: 8464009,
      unreadable: 0,
    });
    expect(report.split.anticipated).toEqual({
      count: 1,
      amountCents: 766455,
      unreadable: 0,
      originalAmountCents: 778048,
      feeCents: 11593,
    });
    // Os tres numeros fecham (778048 - 11593 = 766455): nada a reclamar.
    expect(report.split.mismatches).toEqual([]);
  });

  it('conciliacao mensal: competencia invalida e 400; mes sem arquivo degrada com o codigo do adapter', async () => {
    const fetchReconciliationFile = jest.fn(async () => {
      throw Object.assign(new Error('sem arquivo'), {
        code: 'IFOOD_RECONCILIATION_FILE_NOT_FOUND',
      });
    });
    const h = buildHarness({ adapter: { fetchReconciliationFile } });
    await expect(
      h.service.reconciliation(USER, 'pub-1', { competence: '2026-13' }),
    ).rejects.toMatchObject({
      response: { code: 'CHANNEL_FINANCE_COMPETENCE_INVALID' },
    });
    expect(
      await h.service.reconciliation(USER, 'pub-1', { competence: '2026-08' }),
    ).toEqual({
      unavailable: true,
      reason: 'IFOOD_RECONCILIATION_FILE_NOT_FOUND',
      detail: 'sem arquivo',
    });
  });

  it('conciliacao sob demanda: requestId invalido e 400; POST devolve o pedido com fetchedAt', async () => {
    const requestOnDemandReconciliation = jest.fn(async () => ({
      requestId: 'req-1',
      status: 'created',
      competence: '2026-08',
      downloadPath: null,
    }));
    const h = buildHarness({ adapter: { requestOnDemandReconciliation } });
    const request = await h.service.requestOnDemand(USER, 'pub-1', {
      beginDate: '2026-08-15',
      endDate: '2026-08-22',
    });
    expect(request).toMatchObject({
      requestId: 'req-1',
      status: 'created',
      summary: null,
    });
    await expect(
      h.service.onDemandStatus(USER, 'pub-1', 'nao vale!'),
    ).rejects.toMatchObject({
      response: { code: 'CHANNEL_FINANCE_REQUEST_ID_INVALID' },
    });
  });

  it('sob demanda PERSISTE o pedido (tenant, filial, periodo, requestId) e o 409 com id cai na mesma linha', async () => {
    const requestOnDemandReconciliation = jest
      .fn()
      .mockResolvedValueOnce({
        requestId: 'req-1',
        status: 'created',
        competence: '2026-08',
        downloadPath: null,
      })
      .mockResolvedValueOnce({
        requestId: 'req-1',
        status: 'existing',
        competence: '2026-08',
        downloadPath: null,
      });
    const h = buildHarness({ adapter: { requestOnDemandReconciliation } });
    const range = { beginDate: '2026-08-15', endDate: '2026-08-22' };
    await h.service.requestOnDemand(USER, 'pub-1', range);
    await h.service.requestOnDemand(USER, 'pub-1', range);
    expect(h.prisma.channelFinanceOnDemandRequest.upsert).toHaveBeenCalledTimes(
      2,
    );
    expect(
      h.prisma.channelFinanceOnDemandRequest.upsert.mock.calls[0][0],
    ).toMatchObject({
      where: {
        connectionId_requestId: { connectionId: 'conn-1', requestId: 'req-1' },
      },
      create: {
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        connectionId: 'conn-1',
        beginDate: '2026-08-15',
        endDate: '2026-08-22',
        competence: '2026-08',
        requestId: 'req-1',
        status: 'created',
        requestedById: 'user-1',
      },
    });
    // Uma linha, nao duas: o 409 reaproveitou o id.
    expect(h.onDemandRows).toHaveLength(1);
    expect(h.onDemandRows[0].status).toBe('existing');

    const list = await h.service.listOnDemand(USER, 'pub-1');
    expect(list.items).toHaveLength(1);
    expect(list.items[0]).toMatchObject({
      requestId: 'req-1',
      beginDate: '2026-08-15',
      endDate: '2026-08-22',
      downloadPath: null,
    });
    expect(
      h.prisma.channelFinanceOnDemandRequest.findMany,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenantId: 'tenant-1',
          branchId: 'branch-1',
          connectionId: 'conn-1',
        },
        orderBy: { createdAt: 'desc' },
        take: 20,
      }),
    );
  });

  it('409 SEM requestId reaproveita a ultima linha do mesmo periodo em vez de MALFORMED', async () => {
    const existing = Object.assign(new Error('409'), {
      code: 'IFOOD_RECONCILIATION_ON_DEMAND_EXISTING',
    });
    const requestOnDemandReconciliation = jest.fn(async () => {
      throw existing;
    });
    const range = { beginDate: '2026-08-15', endDate: '2026-08-22' };
    const h = buildHarness({
      adapter: { requestOnDemandReconciliation },
      onDemandRows: [
        {
          id: 'row-old',
          tenantId: 'tenant-1',
          connectionId: 'conn-1',
          requestId: 'req-old',
          beginDate: '2026-08-15',
          endDate: '2026-08-22',
          competence: '2026-08',
          status: 'processing',
          downloadPath: null,
          requestedById: 'user-1',
          createdAt: new Date('2026-08-22T10:00:00Z'),
          updatedAt: new Date(),
          lastCheckedAt: null,
        },
      ],
    });
    const reused = await h.service.requestOnDemand(USER, 'pub-1', range);
    expect(reused).toMatchObject({
      requestId: 'req-old',
      status: 'processing',
      competence: '2026-08',
    });
    expect(
      h.prisma.channelFinanceOnDemandRequest.findFirst,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenantId: 'tenant-1',
          connectionId: 'conn-1',
          beginDate: '2026-08-15',
          endDate: '2026-08-22',
        },
      }),
    );

    // Sem linha do periodo: a verdade e "existe la e nao temos o id".
    const bare = buildHarness({ adapter: { requestOnDemandReconciliation } });
    expect(await bare.service.requestOnDemand(USER, 'pub-1', range)).toEqual({
      unavailable: true,
      reason: 'IFOOD_RECONCILIATION_ON_DEMAND_EXISTING',
      detail: '409',
    });
  });

  it('consultar o status atualiza a linha (status, downloadPath, lastCheckedAt) sem apagar um downloadPath ja conhecido', async () => {
    const fetchOnDemandReconciliation = jest
      .fn()
      .mockResolvedValueOnce({
        requestId: 'req-1',
        status: 'done',
        competence: '2026-08',
        downloadPath: 'http://insecure.example/x.csv.gz',
      })
      .mockResolvedValueOnce({
        requestId: 'req-1',
        status: 'done',
        competence: '2026-08',
        downloadPath: null,
      });
    const h = buildHarness({
      adapter: { fetchOnDemandReconciliation },
      onDemandRows: [
        {
          id: 'row-1',
          tenantId: 'tenant-1',
          connectionId: 'conn-1',
          requestId: 'req-1',
          beginDate: '2026-08-15',
          endDate: '2026-08-22',
          competence: null,
          status: 'created',
          downloadPath: null,
          requestedById: 'user-1',
          createdAt: new Date(),
          updatedAt: new Date(),
          lastCheckedAt: null,
        },
      ],
    });
    const first = await h.service.onDemandStatus(USER, 'pub-1', 'req-1');
    expect(first).toMatchObject({
      status: 'done',
      summaryReason: 'DOWNLOAD_URL_NOT_HTTPS',
    });
    expect(h.onDemandRows[0]).toMatchObject({
      status: 'done',
      competence: '2026-08',
      downloadPath: 'http://insecure.example/x.csv.gz',
    });
    expect(h.onDemandRows[0].lastCheckedAt).toBeInstanceOf(Date);
    expect(
      h.prisma.channelFinanceOnDemandRequest.updateMany.mock.calls[0][0].where,
    ).toEqual({
      tenantId: 'tenant-1',
      connectionId: 'conn-1',
      requestId: 'req-1',
    });

    await h.service.onDemandStatus(USER, 'pub-1', 'req-1');
    // Leitura sem downloadPath NAO apaga o link ja persistido.
    expect(h.onDemandRows[0].downloadPath).toBe(
      'http://insecure.example/x.csv.gz',
    );
  });
});

describe('salesReportToCsv', () => {
  it.each([
    '=1+1',
    '+SUM(1)',
    '-1+2',
    '@SUM(1)',
    ' \t=1',
    '\r\n=1',
    '\uFEFF=1',
    '\u000b=1',
    '\u0000\t=1',
    '\u001f \u0000+1',
    '="x;y"',
    'texto;"aspas"\r\nlinha',
    'retorno\risolado',
  ])(
    'keeps text inert and round-trippable without changing signed money: %j',
    async (value) => {
      const h = buildHarness({
        adapter: {
          fetchSales: () =>
            Promise.resolve({
              page: 1,
              size: 1,
              total: 1,
              pageCount: 1,
              beginSalesDate: '2025-08-01',
              endSalesDate: '2025-08-08',
              sales: [structuredClone(SALE)],
            }),
        },
      });
      const report = await h.service.sales(USER, 'pub-1', {
        beginDate: '2025-08-01',
        endDate: '2025-08-08',
      });
      if ('unavailable' in report) throw new Error('Expected sales fixture');
      const row = report.rows[0];
      Object.assign(row.sale, {
        id: value,
        shortId: value,
        createdAt: value,
        currentStatus: value,
        salesChannel: value,
      });
      row.sale.delivery.logisticProvider = value;
      row.partner.commissionCents = -1;
      row.partner.paymentFeeCents = 0;
      row.partner.subsidyCents = 1;
      const csv = salesReportToCsv(report);
      const expected =
        value.startsWith('texto') || value.startsWith('retorno')
          ? value
          : `'${value}`;
      const expectedCsv: Record<string, string> = {
        '\r\n=1': '"\'\r\n=1"',
        '="x;y"': '"\'=""x;y"""',
        'texto;"aspas"\r\nlinha': '"texto;""aspas""\r\nlinha"',
        'retorno\risolado': '"retorno\risolado"',
      };
      const fields = Array<string>(6).fill(expectedCsv[value] ?? expected);
      expect(
        csv.endsWith(
          `${fields.join(';')};59.80;0.00;-0.99;-0.01;0.00;0.01;50.71;;;;;\r\n`,
        ),
      ).toBe(true);
    },
  );

  it('uma linha por venda, com a nossa conta ao lado e divergencia; valores em reais com ponto', () => {
    const csv = salesReportToCsv({
      range: { beginDate: '2025-08-01', endDate: '2025-08-08' },
      fetchedAt: '2026-08-22T12:00:00.000Z',
      pages: { read: 1, announced: 1, truncated: false },
      summary: {
        count: 1,
        concluded: 1,
        cancelled: 0,
        grossBagCents: 5980,
        commissionCents: -718,
        paymentFeeCents: -191,
        serviceFeeCents: -99,
        subsidyCents: 1000,
        deliveryFeeCents: 0,
        balanceCents: 5071,
        unmatched: 0,
      },
      rows: [
        {
          sale: SALE,
          partner: {
            commissionCents: -718,
            paymentFeeCents: -191,
            serviceFeeCents: -99,
            subsidyCents: 1000,
            deliveryFeeCents: null,
            balanceCents: 5071,
          },
          local: {
            orderId: 'order-1',
            orderCode: 'A-0042',
            grossCents: 5980,
            commissionCents: 718,
            paymentFeeCents: 191,
            netCents: 5071,
            financeSource: 'ESTIMATE',
            commissionDivergenceCents: 0,
          },
        },
      ],
    });
    const lines = csv.trim().split('\r\n');
    // Primeira linha: a convencao de sinal, para quem abre no Excel.
    expect(lines[0].replace(/^\uFEFF/u, '')).toBe(SALES_CSV_SIGN_NOTE);
    expect(lines[0]).toMatch(/debito negativo/);
    expect(lines[1]).toBe(
      'pedido_ifood;pedido_curto;criado_em;status;canal;entrega;bruto_sacola;taxa_entrega;taxa_servico;comissao_ifood;taxa_pagamento;subsidio_ifood;saldo_venda;nosso_pedido;nossa_comissao_estimada;nosso_liquido;fonte_nossa;divergencia_comissao',
    );
    // UMA convencao: a nossa comissao sai como debito (-7.18), igual a do
    // parceiro ao lado, e a divergencia no mesmo sinal.
    expect(lines[2]).toBe(
      'sale-1;0686;2025-08-01T15:23:33.832Z;CONCLUDED;IFOOD;MERCHANT;59.80;0.00;-0.99;-7.18;-1.91;10.00;50.71;A-0042;-7.18;50.71;ESTIMATE;0.00',
    );
  });

  it('divergencia: negativa quando o iFood cobrou MAIS que a estimativa (parceiro - nossa, em debito)', () => {
    const csv = salesReportToCsv({
      range: { beginDate: '2025-08-01', endDate: '2025-08-08' },
      fetchedAt: '2026-08-22T12:00:00.000Z',
      pages: { read: 1, announced: 1, truncated: false },
      summary: {
        count: 1,
        concluded: 1,
        cancelled: 0,
        grossBagCents: 5980,
        commissionCents: -718,
        paymentFeeCents: -191,
        serviceFeeCents: -99,
        subsidyCents: 1000,
        deliveryFeeCents: 0,
        balanceCents: 5071,
        unmatched: 0,
      },
      rows: [
        {
          sale: SALE,
          partner: {
            commissionCents: -718,
            paymentFeeCents: -191,
            serviceFeeCents: -99,
            subsidyCents: 1000,
            deliveryFeeCents: null,
            balanceCents: 5071,
          },
          // Estimativa antiga sobre o total pago: 6,09. O parceiro cobrou 7,18.
          // No relatorio a divergencia (nossa - parceiro, em custo) e -109; no
          // arquivo, em debito, tambem -1.09: "o iFood cobrou 1,09 a mais".
          local: {
            orderId: 'order-1',
            orderCode: 'A-0042',
            grossCents: 5079,
            commissionCents: 609,
            paymentFeeCents: 163,
            netCents: 4307,
            financeSource: 'ESTIMATE',
            commissionDivergenceCents: 609 - 718,
          },
        },
      ],
    });
    const row = csv.trim().split('\r\n')[2].split(';');
    expect(row[14]).toBe('-6.09');
    expect(row[17]).toBe('-1.09');
  });
});

describe('reconciliation download boundary', () => {
  afterEach(() => jest.restoreAllMocks());

  function target() {
    return buildHarness({}).service as unknown as {
      downloadSummary: (
        url: string,
      ) => Promise<{ summary: unknown; summaryReason: string | null }>;
    };
  }

  it('blocks a private HTTPS provider URL before making a request', async () => {
    expect(
      await target().downloadSummary('https://169.254.169.254/file.csv'),
    ).toEqual({ summary: null, summaryReason: 'DOWNLOAD_URL_BLOCKED' });
  });

  it('reads signed public gzip files with byte and total time limits', async () => {
    const download = jest
      .spyOn(publicDownloads, 'downloadPublicHttps')
      .mockResolvedValue({
        bytes: gzipSync(Buffer.from(CSV_HEADER + '\n')),
        contentType: 'application/gzip',
      });
    const url = 'https://storage.example/file.csv.gz?signature=synthetic';
    const result = await target().downloadSummary(url);
    expect(result.summaryReason).toBeNull();
    expect(result.summary).not.toBeNull();
    expect(download).toHaveBeenCalledWith(url, {
      maxBytes: 20 * 1024 * 1024,
      timeoutMs: 20_000,
    });
  });

  it.each(['DOWNLOAD_TOO_LARGE', 'DOWNLOAD_TIMEOUT'] as const)(
    'returns %s without a misleading summary',
    async (code) => {
      jest
        .spyOn(publicDownloads, 'downloadPublicHttps')
        .mockRejectedValue(new publicDownloads.PublicDownloadError(code));
      expect(
        await target().downloadSummary('https://storage.example/file.csv'),
      ).toEqual({ summary: null, summaryReason: code });
    },
  );
});

describe('decodeReconciliationBuffer com teto do inflado', () => {
  it('gzip que estoura RECONCILIATION_MAX_INFLATED_BYTES lanca ERR_BUFFER_TOO_LARGE, que vira FILE_TOO_LARGE', () => {
    // 65 MB de zeros comprimem para ~64 KB: passa no teto do download e
    // estouraria a memoria no inflado sem `maxOutputLength`.
    const bomb = gzipSync(
      Buffer.alloc(RECONCILIATION_MAX_INFLATED_BYTES + 1024 * 1024, 0x30),
    );
    expect(bomb.byteLength).toBeLessThan(1024 * 1024);
    let thrown: unknown = null;
    try {
      decodeReconciliationBuffer(bomb);
    } catch (error) {
      thrown = error;
    }
    expect(isInflateTooLarge(thrown)).toBe(true);
    expect(isInflateTooLarge(new Error('outra coisa'))).toBe(false);
  });
});
