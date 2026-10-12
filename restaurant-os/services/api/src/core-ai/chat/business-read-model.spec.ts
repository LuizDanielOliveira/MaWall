import {
  comparison,
  customFinancePeriods,
  financePeriods,
  readFinance,
  resolveToolRange,
  shiftDateKey,
  summarizeMovement,
} from './business-read-model';

const TZ = 'America/Sao_Paulo';
/** Sexta-feira, 09/10/2026, 20:30 em Sao Paulo (UTC-3). */
const NOW = new Date('2026-10-09T23:30:00Z');
const at = (localIso: string) => new Date(`${localIso}-03:00`);

describe('periodos do financeiro', () => {
  it('compara hoje com o mesmo dia da semana passada', () => {
    const { atual, anterior } = financePeriods('today', '2026-10-09');
    expect(atual).toMatchObject({ from: '2026-10-09', to: '2026-10-09' });
    expect(anterior).toMatchObject({ from: '2026-10-02', to: '2026-10-02' });
  });

  it('janelas de dias terminam ontem e comparam com a janela anterior', () => {
    expect(financePeriods('last_7_days', '2026-10-09')).toMatchObject({
      atual: { from: '2026-10-02', to: '2026-10-08' },
      anterior: { from: '2026-09-25', to: '2026-10-01' },
    });
  });

  it('o mes corrente compara com o mesmo trecho do mes passado', () => {
    expect(financePeriods('this_month', '2026-10-09')).toMatchObject({
      atual: { from: '2026-10-01', to: '2026-10-09' },
      anterior: { from: '2026-09-01', to: '2026-09-09' },
    });
    // 31 de marco nao vira 31 de fevereiro.
    expect(financePeriods('this_month', '2026-03-31').anterior).toMatchObject({
      from: '2026-02-01',
      to: '2026-02-28',
    });
    expect(financePeriods('last_month', '2026-01-15')).toMatchObject({
      atual: { from: '2025-12-01', to: '2025-12-31' },
      anterior: { from: '2025-11-01', to: '2025-11-30' },
    });
  });

  it('desloca datas sem cair em horario de verao', () => {
    expect(shiftDateKey('2026-03-01', -1)).toBe('2026-02-28');
    expect(shiftDateKey('2026-12-31', 1)).toBe('2027-01-01');
  });
});

describe('intervalo por data pedido a uma ferramenta', () => {
  const today = '2026-10-09';

  it('sem "de" vale o periodo padrao da ferramenta', () => {
    expect(resolveToolRange(null, null, today)).toBeNull();
    // O esquema estrito manda texto vazio (sem uniao com null).
    expect(resolveToolRange('', '', today)).toBeNull();
    expect(resolveToolRange('', null, today)).toBeNull();
  });

  it('aceita o intervalo e nunca passa de hoje', () => {
    expect(resolveToolRange('2026-09-01', '2026-09-30', today)).toEqual({
      from: '2026-09-01',
      to: '2026-09-30',
    });
    expect(resolveToolRange('2026-10-01', '', today)).toEqual({
      from: '2026-10-01',
      to: today,
    });
    expect(resolveToolRange('2026-10-01', null, today)).toEqual({
      from: '2026-10-01',
      to: today,
    });
    expect(resolveToolRange('2026-10-01', '2026-12-31', today)).toEqual({
      from: '2026-10-01',
      to: today,
    });
  });

  it('formato, ordem e tamanho errados voltam como problema', () => {
    for (const [de, ate] of [
      ['01/09/2026', null],
      ['2026-02-30', null],
      ['2026-10-05', '2026-10-01'],
      ['2025-01-01', '2026-10-09'],
      [null, '2026-10-01'],
      ['2026-11-01', null],
    ]) {
      expect(resolveToolRange(de, ate, today)).toHaveProperty('problem');
    }
  });

  it('a comparacao e o mesmo numero de dias logo antes', () => {
    expect(
      customFinancePeriods({ from: '2026-10-01', to: today }, today),
    ).toMatchObject({
      atual: {
        from: '2026-10-01',
        to: today,
        descricao: 'de 01/10/2026 a 09/10/2026 (hoje até agora)',
      },
      anterior: { from: '2026-09-22', to: '2026-09-30' },
    });
    expect(
      customFinancePeriods({ from: '2026-10-04', to: '2026-10-04' }, today),
    ).toMatchObject({
      atual: { descricao: 'o dia 04/10/2026' },
      anterior: { from: '2026-10-03', to: '2026-10-03' },
    });
  });
});

describe('comparacao pronta para citar', () => {
  it('traz diferenca, variacao com sinal e o valor absoluto da queda', () => {
    expect(comparison(87_500, 100_000, true)).toEqual({
      atualCents: 87_500,
      anteriorCents: 100_000,
      diferencaCents: -12_500,
      diferencaAbsCents: 12_500,
      variacaoPct: -12.5,
      variacaoAbsPct: 12.5,
      direcao: 'caiu',
    });
  });

  it('sem base nao inventa percentual', () => {
    expect(comparison(3, 0, false)).toMatchObject({
      variacaoPct: null,
      variacaoAbsPct: null,
      direcao: 'subiu',
    });
  });
});

describe('financeiro com o calculo dos relatorios', () => {
  const overview = (netSalesCents: number, billsClosed: number) => ({
    period: { from: '', to: '' },
    sales: {
      grossSalesCents: netSalesCents,
      netSalesCents,
      serviceFeeCents: 0,
      discountCents: 500,
      billsClosed,
      itemsSold: billsClosed * 3,
      averageTicketCents:
        billsClosed > 0 ? Math.round(netSalesCents / billsClosed) : 0,
    },
    payments: {
      cashCents: 20_000,
      creditMachineCents: 60_000,
      debitMachineCents: 0,
      pixExternalCents: 20_000,
      pixOnlineCents: 0,
      cardOnlineCents: 0,
      cardTerminalCreditCents: 0,
      cardTerminalDebitCents: 0,
      voucherCents: 0,
      courtesyCents: 0,
      channelPrepaidCents: 0,
      pendingCents: 0,
      totalCents: 100_000,
    },
    operations: {
      sessionsCount: 10,
      averageSessionMinutes: 55,
      ticketsDelivered: 30,
      tablesServed: 8,
      reservationsCount: 2,
      noShowCount: 0,
    },
    inventory: {
      cmvCents: 30_000,
      cmvPercent: 30,
      marginCents: 70_000,
      wasteCostCents: 1_000,
      purchasesCents: 5_000,
      lowStockCount: 1,
    },
    indicators: {
      paymentCoveragePercent: 100,
      grossMarginPercent: 70,
      reversedPaymentsCents: 0,
      reversedPaymentsCount: 0,
    },
  });

  function deps() {
    const reports = {
      overview: jest
        .fn()
        .mockResolvedValueOnce(overview(100_000, 20))
        .mockResolvedValueOnce(overview(80_000, 16)),
    };
    const prisma = {
      orderItem: {
        findMany: jest
          .fn()
          .mockResolvedValue([{ quantity: 2, unitPriceCents: 1_500 }]),
      },
      bill: {
        aggregate: jest.fn().mockResolvedValue({
          _sum: { totalCents: 50_000 },
          _count: { _all: 10 },
        }),
        findMany: jest
          .fn()
          .mockResolvedValue([{ totalCents: 9_000, paidCents: 4_000 }]),
      },
      cashRegister: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'register-1',
          openedAt: at('2026-10-09T17:00:00'),
          openingAmountCents: 10_000,
        }),
      },
      externalPaymentRecord: {
        findMany: jest.fn().mockResolvedValue([
          { method: 'CASH', amountCents: 20_000, reversals: [] },
          { method: 'PIX_EXTERNAL', amountCents: 5_000, reversals: [] },
        ]),
      },
      cashMovement: {
        findMany: jest
          .fn()
          .mockResolvedValue([{ type: 'WITHDRAWAL', amountCents: 3_000 }]),
      },
    };
    return { reports, prisma };
  }

  it('usa o relatorio para o periodo e para a comparacao', async () => {
    const { reports, prisma } = deps();
    const finance = await readFinance(
      { prisma: prisma as never, reports },
      {
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        timeZone: TZ,
        now: NOW,
        period: 'last_7_days',
      },
    );

    expect(reports.overview).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ tenantId: 'tenant-1', branchId: 'branch-1' }),
      { from: '2026-10-02', to: '2026-10-08' },
    );
    expect(finance.ref).toBe('finance:branch-1:2026-10-02:2026-10-08');
    expect(finance.comparacao.faturamento).toMatchObject({
      atualCents: 100_000,
      anteriorCents: 80_000,
      variacaoPct: 25,
      direcao: 'subiu',
    });
    expect(finance.recebimentos.porForma).toEqual([
      {
        forma: 'Crédito na maquininha',
        valorCents: 60_000,
        participacaoPct: 60,
      },
      { forma: 'Dinheiro', valorCents: 20_000, participacaoPct: 20 },
      {
        forma: 'Pix na conta da casa',
        valorCents: 20_000,
        participacaoPct: 20,
      },
    ]);
    expect(finance.cancelamentos).toEqual({
      itensCancelados: 2,
      valorCanceladoCents: 3_000,
    });
    // Caixa aberto so interessa a hoje e ao mes corrente.
    expect(finance).not.toHaveProperty('agora');
  });

  it('intervalo por data compara com o mesmo numero de dias logo antes', async () => {
    const { reports, prisma } = deps();
    const finance = await readFinance(
      { prisma: prisma as never, reports },
      {
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        timeZone: TZ,
        now: NOW,
        period: 'today',
        range: { from: '2026-09-01', to: '2026-09-30' },
      },
    );

    expect(reports.overview).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ tenantId: 'tenant-1' }),
      { from: '2026-09-01', to: '2026-09-30' },
    );
    expect(reports.overview).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ tenantId: 'tenant-1' }),
      { from: '2026-08-02', to: '2026-08-31' },
    );
    expect(finance.ref).toBe('finance:branch-1:2026-09-01:2026-09-30');
    expect(finance.periodo.descricao).toBe('de 01/09/2026 a 30/09/2026');
    expect(finance.comparacao.periodo.descricao).toBe('os 30 dias logo antes');
    // O intervalo nao chega a hoje: sem caixa aberto.
    expect(finance).not.toHaveProperty('agora');
  });

  it('hoje compara ate o mesmo horario e mostra o caixa aberto', async () => {
    const { reports, prisma } = deps();
    const finance = await readFinance(
      { prisma: prisma as never, reports },
      {
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        timeZone: TZ,
        now: NOW,
        period: 'today',
      },
    );

    // Uma chamada so ao relatorio: o dia de comparacao e cortado no horario.
    expect(reports.overview).toHaveBeenCalledTimes(1);
    const [[cut]] = prisma.bill.aggregate.mock.calls as Array<
      [{ where: { closedAt: { gte: Date; lt: Date } } }]
    >;
    expect(cut.where.closedAt.gte).toEqual(at('2026-10-02T00:00:00'));
    expect(cut.where.closedAt.lt).toEqual(at('2026-10-02T20:30:00'));
    expect(finance.comparacao.faturamento).toMatchObject({
      atualCents: 100_000,
      anteriorCents: 50_000,
      variacaoPct: 100,
    });
    expect(finance.agora).toEqual({
      caixaAberto: true,
      caixaAbertoDesde: '17:00',
      aberturaCents: 10_000,
      // abertura + dinheiro recebido - sangria; Pix nao entra na gaveta.
      dinheiroEsperadoNaGavetaCents: 27_000,
      contasAbertas: 1,
      valorEmAbertoCents: 5_000,
    });
  });
});

describe('movimento por hora, dia e canal', () => {
  const bill = (localIso: string, totalCents: number, channel = 'DINE_IN') => ({
    closedAt: at(localIso),
    totalCents,
    channel,
  });

  // Janela de 14 dias completos (25/09 a 08/10): duas sextas, 25/09 e 02/10.
  const movement = () =>
    summarizeMovement({
      bills: [
        bill('2026-09-25T12:30:00', 10_000),
        bill('2026-09-25T21:10:00', 30_000),
        bill('2026-10-02T19:00:00', 20_000, 'DELIVERY'),
        bill('2026-10-02T21:40:00', 40_000),
        bill('2026-10-05T20:00:00', 5_000, 'COUNTER'),
        // Hoje: fica fora das medias.
        bill('2026-10-09T12:00:00', 15_000),
        bill('2026-10-09T19:30:00', 25_000),
      ],
      sessions: [
        {
          openedAt: at('2026-09-25T20:00:00'),
          closedAt: at('2026-09-25T21:00:00'),
          partySize: 4,
        },
        {
          openedAt: at('2026-10-09T19:00:00'),
          closedAt: null,
          partySize: 2,
        },
      ],
      tables: 10,
      days: 14,
      timeZone: TZ,
      now: NOW,
      todayKey: '2026-10-09',
      windowFrom: '2026-09-25',
      windowTo: '2026-10-08',
      todayStart: at('2026-10-09T00:00:00'),
      branchId: 'branch-1',
    });

  it('soma a janela sem o dia de hoje e acha o pico', () => {
    const result = movement();
    expect(result.totais).toMatchObject({
      faturamentoCents: 105_000,
      contasFechadas: 5,
      faturamentoMedioPorDiaCents: 7_500,
      atendimentosDeMesa: 1,
      clientes: 4,
      permanenciaMediaMin: 60,
    });
    expect(result.destaques).toMatchObject({
      melhorDia: 'sexta-feira',
      melhorDiaFaturamentoMedioCents: 50_000,
      piorDia: 'segunda-feira',
      horaDePico: '21h',
    });
    expect(result.porCanal[0]).toMatchObject({
      canal: 'Salão',
      contas: 3,
      faturamentoCents: 80_000,
    });
  });

  it('compara hoje com a media das sextas ate este horario e projeta o dia', () => {
    const { hoje } = movement();
    expect(hoje.dia).toBe('sexta-feira');
    expect(hoje.agora).toBe('20:30');
    expect(hoje.ateAgora).toEqual({
      faturamentoCents: 40_000,
      contasFechadas: 2,
      clientes: 2,
    });
    // Sextas ate 20:30: 10.000 (25/09) + 20.000 (02/10), media 15.000.
    expect(hoje.mediaDoMesmoDiaAteEsteHorario).toEqual({
      diasComparados: 2,
      faturamentoCents: 15_000,
      contasFechadas: 1,
    });
    expect(hoje.ritmo).toMatchObject({ direcao: 'subiu', variacaoPct: 166.7 });
    // Restante medio (50.000 - 15.000) escalado pelo ritmo limitado a 1,5.
    expect(hoje.projecaoDoFechamento.faturamentoCents).toBe(40_000 + 52_500);
    expect(hoje.proximasHoras.map((row) => row.hora)).toEqual([
      '21h',
      '22h',
      '23h',
    ]);
    expect(hoje.proximasHoras[0]).toMatchObject({
      contasMedias: 1,
      faturamentoMedioCents: 35_000,
    });
  });
});
