import {
  ChannelFinanceReconciliationService,
  parseSignedAmountCents,
  reconciledNetCents,
  summarizeFinancialEvents,
  type IfoodFinancialEvent,
} from './channel-finance-reconciliation.service';

/**
 * A conciliacao transforma o extrato REAL do parceiro em verdade do vinculo.
 * O que os testes protegem: sinal do dinheiro (custo positivo no nosso
 * modelo), liquido do VINCULO = o que sobra para a casa (bruto - taxas reais,
 * nunca a soma do repasse — pedido pago na entrega nao passa pelo repasse),
 * janela que cobre a vida financeira inteira do pedido (fatia parcial nunca
 * sobrescreve total), sandbox 404 pulado sem barulho, idempotencia (mesmo
 * extrato nao gera escrita) e PARTNER como estado final.
 */

describe('parseSignedAmountCents', () => {
  it('converte a string COM SINAL do parceiro em centavos', () => {
    expect(parseSignedAmountCents('-11.52')).toBe(-1_152);
    expect(parseSignedAmountCents('96.00')).toBe(9_600);
    expect(parseSignedAmountCents('+2.5')).toBe(250);
    expect(parseSignedAmountCents('0')).toBe(0);
  });

  it('recusa lixo: interpretar errado e pior que pular o evento', () => {
    expect(parseSignedAmountCents('R$ 11,52')).toBeNull();
    expect(parseSignedAmountCents('')).toBeNull();
    expect(parseSignedAmountCents(undefined)).toBeNull();
    expect(parseSignedAmountCents({})).toBeNull();
    expect(parseSignedAmountCents('1e5')).toBeNull();
  });
});

describe('summarizeFinancialEvents', () => {
  const event = (over: Partial<IfoodFinancialEvent>): IfoodFinancialEvent => ({
    name: 'ORDER_COMMISSION',
    amount: { value: '-11.52' },
    reference: { type: 'ORDER', id: 'pedido-1' },
    hasTransferImpact: true,
    ...over,
  });

  it('agrupa por pedido com custo POSITIVO e liquido = soma do que impacta repasse', () => {
    const summary = summarizeFinancialEvents([
      event({ name: 'ORDER_PAYMENT', amount: { value: '96.00' } }),
      event({ name: 'ORDER_COMMISSION', amount: { value: '-11.52' } }),
      event({ name: 'PAYMENT_TRANSACTION_FEE', amount: { value: '-3.07' } }),
      event({ name: 'DELIVERY_FEE_IFOOD', amount: { value: '-8.00' } }),
    ]);
    expect(summary.get('pedido-1')).toEqual({
      commissionCents: 1_152,
      paymentFeeCents: 307,
      deliveryFeeCents: 800,
      // 9600 - 1152 - 307 - 800.
      netCents: 7_341,
    });
  });

  it('evento sem impacto de repasse fica FORA do liquido', () => {
    const summary = summarizeFinancialEvents([
      event({ name: 'ORDER_PAYMENT', amount: { value: '50.00' } }),
      event({
        name: 'ORDER_COMMISSION',
        amount: { value: '-6.00' },
        hasTransferImpact: false,
      }),
    ]);
    expect(summary.get('pedido-1')).toEqual({
      commissionCents: 600,
      paymentFeeCents: null,
      deliveryFeeCents: null,
      netCents: 5_000,
    });
  });

  it('ignora referencia que nao e ORDER e valores ilegiveis', () => {
    const summary = summarizeFinancialEvents([
      event({ reference: { type: 'OCCURRENCE', id: 'x' } }),
      event({ amount: { value: 'nao-numero' } }),
      event({ reference: { type: 'ORDER', id: '  ' } }),
    ]);
    expect(summary.size).toBe(0);
  });

  it('categoria sem evento fica null — quem consome preserva a estimativa', () => {
    const summary = summarizeFinancialEvents([
      event({ name: 'ORDER_COMMISSION', amount: { value: '-5.00' } }),
    ]);
    expect(summary.get('pedido-1')).toEqual({
      commissionCents: 500,
      paymentFeeCents: null,
      deliveryFeeCents: null,
      netCents: -500,
    });
  });
});

describe('reconciledNetCents', () => {
  it('liquido da casa = bruto - taxas reais, com a entrega descontada so quando o parceiro entrega', () => {
    const base = {
      grossCents: 9_600,
      commissionCents: 1_152,
      paymentFeeCents: 307,
      deliveryFeeCents: 800,
    };
    expect(reconciledNetCents({ ...base, deliveredBy: 'IFOOD' })).toBe(7_341);
    // Entrega propria: a taxa de entrega e receita da casa, nao desconto.
    expect(reconciledNetCents({ ...base, deliveredBy: 'MERCHANT' })).toBe(
      8_141,
    );
    expect(reconciledNetCents({ ...base, deliveredBy: null })).toBe(8_141);
  });

  it('null propaga: sem bruto, comissao ou taxa de pagamento nao ha liquido', () => {
    expect(
      reconciledNetCents({
        grossCents: null,
        commissionCents: 1_152,
        paymentFeeCents: 0,
        deliveryFeeCents: null,
        deliveredBy: null,
      }),
    ).toBeNull();
    expect(
      reconciledNetCents({
        grossCents: 9_600,
        commissionCents: null,
        paymentFeeCents: 0,
        deliveryFeeCents: null,
        deliveredBy: null,
      }),
    ).toBeNull();
  });

  it('taxa de entrega DESCONHECIDA com entrega do parceiro derruba o liquido: null nunca vira entrega gratis', () => {
    // O `DELIVERY_FEE_IFOOD` so sai como ajuste em D+5, fora da janela, e o
    // payload de origem veio sem `total.deliveryFee`. Tratar isso como 0
    // gravaria o liquido inflado pela taxa inteira com o carimbo PARTNER.
    expect(
      reconciledNetCents({
        grossCents: 12_000,
        commissionCents: 1_440,
        paymentFeeCents: 384,
        deliveryFeeCents: null,
        deliveredBy: 'IFOOD',
      }),
    ).toBeNull();

    // Zero e valor REAL (entrega gratis) e continua produzindo liquido.
    expect(
      reconciledNetCents({
        grossCents: 12_000,
        commissionCents: 1_440,
        paymentFeeCents: 384,
        deliveryFeeCents: 0,
        deliveredBy: 'IFOOD',
      }),
    ).toBe(10_176);

    // Entrega PROPRIA nao desconta taxa nenhuma: desconhecida nao atrapalha.
    expect(
      reconciledNetCents({
        grossCents: 12_000,
        commissionCents: 1_440,
        paymentFeeCents: 384,
        deliveryFeeCents: null,
        deliveredBy: 'MERCHANT',
      }),
    ).toBe(10_176);
  });
});

type AnyRecord = Record<string, any>;

function buildHarness(options: {
  events?: IfoodFinancialEvent[];
  link?: AnyRecord | null;
  fetchError?: Error & { code?: string };
  adapterWithoutMethod?: boolean;
}) {
  const connectionRow = {
    id: 'conn-1',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    provider: 'ifood',
    adapterVersion: 1,
    mode: 'READ_ONLY',
    secretRef: null,
    config: { merchantId: 'merchant-1' },
  };
  const updates: AnyRecord[] = [];
  const prisma: AnyRecord = {
    $queryRaw: jest.fn(async () => [connectionRow]),
    channelOrderLink: {
      findFirst: jest.fn(async () => options.link ?? null),
      update: jest.fn(async (args: AnyRecord) => {
        updates.push(args);
        return args;
      }),
    },
  };
  const fetchFinancialEvents = options.fetchError
    ? jest.fn(async () => {
        throw options.fetchError;
      })
    : jest.fn(async () => ({
        page: 1,
        hasNextPage: false,
        financialEvents: options.events ?? [],
      }));
  const adapter = options.adapterWithoutMethod ? {} : { fetchFinancialEvents };
  const registry: AnyRecord = { get: jest.fn(() => adapter) };
  const connections: AnyRecord = {
    context: jest.fn(() => ({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      connectionId: 'conn-1',
      secretRef: null,
      config: { merchantId: 'merchant-1' },
    })),
  };
  const service = new ChannelFinanceReconciliationService(
    prisma as any,
    connections as any,
    registry as any,
  );
  return { service, prisma, updates, fetchFinancialEvents };
}

const PARTNER_EVENTS: IfoodFinancialEvent[] = [
  {
    name: 'ORDER_PAYMENT',
    amount: { value: '96.00' },
    reference: { type: 'ORDER', id: 'pedido-1' },
    hasTransferImpact: true,
  },
  {
    name: 'ORDER_COMMISSION',
    amount: { value: '-11.52' },
    reference: { type: 'ORDER', id: 'pedido-1' },
    hasTransferImpact: true,
  },
];

/** Vinculo dentro da janela de cobertura, com os campos que a conciliacao le. */
function coveredLink(overrides: Record<string, any> = {}) {
  return {
    id: 'link-1',
    tenantId: 'tenant-1',
    createdAt: new Date(),
    grossCents: 9_600,
    deliveredBy: 'MERCHANT',
    commissionCents: 1_000, // estimativa antiga
    paymentFeeCents: 320,
    deliveryFeeCents: 500,
    netCents: 8_180,
    financeSource: 'ESTIMATE',
    ...overrides,
  };
}

describe('ChannelFinanceReconciliationService', () => {
  it('sobrescreve o vinculo com os valores REAIS e marca PARTNER', async () => {
    const h = buildHarness({
      events: PARTNER_EVENTS,
      link: coveredLink(),
    });
    const summary = await h.service.reconcileDueConnections(new Date());
    expect(summary.updated).toBe(1);
    expect(h.updates).toHaveLength(1);
    expect(h.updates[0].where).toEqual({ id: 'link-1', tenantId: 'tenant-1' });
    expect(h.updates[0].data).toEqual({
      commissionCents: 1_152,
      // Sem evento de taxa de pagamento/entrega: a estimativa e preservada,
      // nunca apagada com null.
      paymentFeeCents: 320,
      deliveryFeeCents: 500,
      // Liquido DA CASA com as taxas reais: 9600 - 1152 - 320 (entrega
      // propria nao desconta a taxa de entrega). NUNCA a soma do repasse.
      netCents: 8_128,
      financeSource: 'PARTNER',
    });
  });

  it('pedido pago na ENTREGA: o liquido nunca colapsa para "-comissao"', async () => {
    // O bruto de um pedido em dinheiro nao passa pelo repasse: o extrato so
    // traz a comissao. Somar o repasse escreveria netCents = -1200 num pedido
    // que deixou R$ 88,00 na casa.
    const h = buildHarness({
      events: [
        {
          name: 'ORDER_COMMISSION',
          amount: { value: '-12.00' },
          reference: { type: 'ORDER', id: 'pedido-1' },
          hasTransferImpact: true,
        },
      ],
      link: coveredLink({
        grossCents: 10_000,
        commissionCents: null,
        paymentFeeCents: 0, // prepaid=false na estimativa: taxa zero REAL
        deliveryFeeCents: null,
        netCents: null,
      }),
    });
    await h.service.reconcileDueConnections(new Date());
    expect(h.updates).toHaveLength(1);
    expect(h.updates[0].data).toEqual({
      commissionCents: 1_200,
      paymentFeeCents: 0,
      deliveryFeeCents: null,
      netCents: 8_800,
      financeSource: 'PARTNER',
    });
  });

  it('vinculo mais velho que a janela fica INTACTO: fatia parcial nao vira total', async () => {
    // Dia D+40: o iFood publica um ajuste de +2.00 para um pedido antigo. A
    // janela so ve o ajuste — escrever a soma da fatia (-200) por cima do
    // total ja conciliado (1152) corromperia um numero PARTNER que nada mais
    // pode corrigir.
    const now = new Date('2026-07-31T12:00:00Z');
    const h = buildHarness({
      events: [
        {
          name: 'ORDER_COMMISSION',
          amount: { value: '+2.00' },
          reference: { type: 'ORDER', id: 'pedido-1' },
          hasTransferImpact: true,
        },
      ],
      link: coveredLink({
        createdAt: new Date('2026-06-01T00:00:00Z'),
        commissionCents: 1_152,
        netCents: 8_128,
        financeSource: 'PARTNER',
      }),
    });
    const summary = await h.service.reconcileDueConnections(now);
    expect(h.updates).toHaveLength(0);
    expect(summary.updated).toBe(0);
    // E a consulta cobre a vida financeira do pedido (30 dias), nao 24h —
    // ajuste e evento original entram na MESMA soma.
    expect(h.fetchFinancialEvents.mock.calls[0][1]).toMatchObject({
      beginDate: '2026-07-01',
      endDate: '2026-07-31',
    });
  });

  it('e idempotente: extrato identico em link ja PARTNER nao gera escrita', async () => {
    const h = buildHarness({
      events: PARTNER_EVENTS,
      link: coveredLink({
        commissionCents: 1_152,
        netCents: 8_128,
        financeSource: 'PARTNER',
      }),
    });
    const summary = await h.service.reconcileDueConnections(new Date());
    expect(summary.updated).toBe(0);
    expect(summary.unchanged).toBe(1);
    expect(h.updates).toHaveLength(0);
  });

  it('sandbox/credencial sem o modulo (FINANCIAL_UNAVAILABLE): pulado com motivo, sem erro', async () => {
    const error = Object.assign(new Error('404'), {
      code: 'IFOOD_FINANCIAL_UNAVAILABLE',
    });
    const h = buildHarness({ fetchError: error });
    const summary = await h.service.reconcileDueConnections(new Date());
    expect(summary.skipped).toEqual([
      { connectionId: 'conn-1', reason: 'FINANCIAL_UNAVAILABLE' },
    ]);
    expect(h.updates).toHaveLength(0);
  });

  it('paginacao que nao acaba dentro do teto: pulado com FINANCIAL_EVENTS_TRUNCATED, sem gravar total pela metade', async () => {
    // Uma loja grande num mes cheio pode passar de 20 paginas de 100. Somar
    // so o que coube e carimbar PARTNER seria um total truncado com cara de
    // conciliado; pular preserva a estimativa ate uma leitura completa.
    const h = buildHarness({ events: PARTNER_EVENTS, link: coveredLink() });
    h.fetchFinancialEvents.mockImplementation(async () => ({
      page: 1,
      hasNextPage: true,
      financialEvents: PARTNER_EVENTS,
    }));
    const summary = await h.service.reconcileDueConnections(new Date());
    expect(summary.skipped).toEqual([
      { connectionId: 'conn-1', reason: 'FINANCIAL_EVENTS_TRUNCATED' },
    ]);
    expect(h.fetchFinancialEvents).toHaveBeenCalledTimes(20);
    expect(h.updates).toHaveLength(0);
  });

  it('adapter ainda sem fetchFinancialEvents: pulado com nome proprio', async () => {
    const h = buildHarness({ adapterWithoutMethod: true });
    const summary = await h.service.reconcileDueConnections(new Date());
    expect(summary.skipped).toEqual([
      { connectionId: 'conn-1', reason: 'ADAPTER_WITHOUT_FINANCIAL_EVENTS' },
    ]);
  });

  it('respeita o intervalo por conexao: duas rodadas seguidas so consultam uma vez', async () => {
    const h = buildHarness({ events: [] });
    const now = new Date('2026-07-31T12:00:00Z');
    await h.service.reconcileDueConnections(now);
    await h.service.reconcileDueConnections(
      new Date(now.getTime() + 60_000), // 1 min depois, intervalo padrao 1h
    );
    expect(h.fetchFinancialEvents).toHaveBeenCalledTimes(1);
  });

  it('pedido sem vinculo espelhado e ignorado sem escrita', async () => {
    const h = buildHarness({ events: PARTNER_EVENTS, link: null });
    const summary = await h.service.reconcileDueConnections(new Date());
    expect(summary.updated).toBe(0);
    expect(h.updates).toHaveLength(0);
  });
});
