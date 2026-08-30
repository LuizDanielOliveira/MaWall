import {
  ChannelFinanceReconciliationService,
  decideFinanceDivergence,
  KNOWN_FINANCIAL_EVENT_NAMES,
  merchantBenefitsFromLink,
  parseSignedAmountCents,
  planReconcileWindows,
  RECONCILE_CURSOR_STREAM,
  reconciledNetCents,
  summarizeFinancialEvents,
  type IfoodFinancialEvent,
} from './channel-finance-reconciliation.service';

/**
 * A conciliacao transforma o extrato REAL do parceiro em verdade do vinculo.
 * O que os testes protegem: sinal do dinheiro (custo positivo no nosso
 * modelo), liquido do VINCULO = o que sobra para a casa (SACOLA - taxas
 * reais, nunca a soma do repasse — pedido pago na entrega nao passa pelo
 * repasse), janelas de 7 dias com cursor persistido (fatia parcial nunca
 * sobrescreve total; loja grande nao trunca para sempre), sandbox 404 pulado
 * sem barulho, idempotencia (mesmo extrato nao gera escrita) e PARTNER como
 * estado final.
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
      event({
        name: 'ORDER_COMMISSION',
        amount: { value: '-11.52' },
        billing: { baseValue: '96.00', feePercentage: '12' },
      }),
      event({ name: 'PAYMENT_TRANSACTION_FEE', amount: { value: '-3.07' } }),
      event({ name: 'DELIVERY_FEE_IFOOD', amount: { value: '-8.00' } }),
    ]);
    expect(summary.get('pedido-1')).toEqual({
      commissionCents: 1_152,
      paymentFeeCents: 307,
      deliveryFeeCents: 800,
      baseCents: 9_600,
      subsidyCents: null,
      serviceFeeCents: null,
      refundCents: null,
      // 9600 - 1152 - 307 - 800.
      netCents: 7_341,
      unknownEventNames: [],
    });
  });

  it('a sonda do Financial v3: subsidio do iFood soma, taxa de servico e passagem, a base e a sacola', () => {
    // Extrato REAL (sandbox, 22/08/2026): sacola 59,80; cupom 10 do iFood;
    // taxa de servico 0,99; Pix 50,79; saleBalance publicado 50,71.
    const summary = summarizeFinancialEvents([
      event({ name: 'ORDER_PAYMENT', amount: { value: '50.79' } }),
      event({
        name: 'ORDER_COMMISSION',
        amount: { value: '-7.18' },
        billing: { baseValue: '59.80', feePercentage: '12' },
      }),
      event({ name: 'PAYMENT_TRANSACTION_FEE', amount: { value: '-1.91' } }),
      event({ name: 'SERVICE_FEE', amount: { value: '-0.99' } }),
      event({ name: 'IFOOD_SUBSIDY', amount: { value: '10.00' } }),
    ]);
    const order = summary.get('pedido-1');
    expect(order).toMatchObject({
      commissionCents: 718,
      paymentFeeCents: 191,
      baseCents: 5_980,
      subsidyCents: 1_000,
      serviceFeeCents: 99,
      refundCents: null,
      // Repasse: 50,79 + 10,00 - 7,18 - 1,91 - 0,99 = 50,71.
      netCents: 5_071,
      unknownEventNames: [],
    });
    // E o liquido DA CASA pela sacola da o mesmo 50,71 — a taxa de servico
    // nao entra (passagem) e o cupom e do iFood (nao e desconto da loja).
    expect(
      reconciledNetCents({
        grossCents: 5_079,
        baseCents: order?.baseCents ?? null,
        merchantBenefitsCents: 0,
        commissionCents: order?.commissionCents ?? null,
        paymentFeeCents: order?.paymentFeeCents ?? null,
        deliveryFeeCents: 0,
        deliveredBy: 'MERCHANT',
      }),
    ).toBe(5_071);
  });

  it('estornos entram com sinal e nomes desconhecidos sao listados, nunca somados em silencio', () => {
    const summary = summarizeFinancialEvents([
      event({ name: 'ORDER_PAYMENT', amount: { value: '50.00' } }),
      event({ name: 'ORDER_COMMISSION', amount: { value: '-6.00' } }),
      event({ name: 'REFUND_ORDER_PARTIAL', amount: { value: '-5.00' } }),
      event({ name: 'CHARGEBACK_CARD', amount: { value: '-2.00' } }),
      event({ name: 'NEW_PARTNER_FEE_2027', amount: { value: '-1.00' } }),
      event({ name: undefined, amount: { value: '-0.10' } }),
    ]);
    expect(summary.get('pedido-1')).toMatchObject({
      commissionCents: 600,
      refundCents: -700,
      // O repasse soma tudo que o parceiro marcou como impacto — inclusive o
      // desconhecido, que e o que o parceiro vai transferir de fato.
      netCents: 5_000 - 600 - 700 - 100 - 10,
      unknownEventNames: ['(sem nome)', 'NEW_PARTNER_FEE_2027'],
    });
    for (const name of ['ORDER_COMMISSION', 'IFOOD_SUBSIDY', 'SERVICE_FEE']) {
      expect(KNOWN_FINANCIAL_EVENT_NAMES.has(name)).toBe(true);
    }
  });

  it('hasTransferImpact=false exclui o evento de TODAS as parcelas, nao so do liquido', () => {
    // Uma comissao que o parceiro marca "sem impacto no repasse" e lancamento
    // informativo/estornado: soma-la gravaria como PARTNER uma cobranca que
    // nunca vai sair do repasse.
    const summary = summarizeFinancialEvents([
      event({ name: 'ORDER_PAYMENT', amount: { value: '50.00' } }),
      event({
        name: 'ORDER_COMMISSION',
        amount: { value: '-6.00' },
        hasTransferImpact: false,
      }),
      event({
        name: 'PAYMENT_TRANSACTION_FEE',
        amount: { value: '-1.60' },
        hasTransferImpact: false,
      }),
    ]);
    expect(summary.get('pedido-1')).toMatchObject({
      commissionCents: null,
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
    expect(summary.get('pedido-1')).toMatchObject({
      commissionCents: 500,
      paymentFeeCents: null,
      deliveryFeeCents: null,
      baseCents: null,
      netCents: -500,
    });
  });
});

describe('reconciledNetCents', () => {
  it('liquido da casa = base - taxas reais, com a entrega descontada so quando o parceiro entrega', () => {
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

  it('a sacola (baseCents) vence o total pago; cupom da loja e estorno entram; subsidio/taxa de servico nao', () => {
    // Sacola 59,80 com cupom de 5,00 da LOJA: o cliente pagou 54,80 + 0,99 de
    // taxa de servico. Comissao e taxa sobre a sacola; liquido = 59,80 - 5,00
    // - 7,18 - 1,91 = 45,71. Um estorno de 2,00 desconta.
    expect(
      reconciledNetCents({
        grossCents: 5_579,
        baseCents: 5_980,
        merchantBenefitsCents: 500,
        refundCents: -200,
        commissionCents: 718,
        paymentFeeCents: 191,
        deliveryFeeCents: 0,
        deliveredBy: 'MERCHANT',
      }),
    ).toBe(5_980 - 500 - 718 - 191 - 200);
  });

  it('null propaga: sem base, comissao ou taxa de pagamento nao ha liquido', () => {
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

describe('merchantBenefitsFromLink', () => {
  it('soma so o cupom da LOJA gravado no vinculo; sem lista, null', () => {
    expect(
      merchantBenefitsFromLink([
        { valueCents: 500, sponsor: 'MERCHANT' },
        { valueCents: 1_000, sponsor: 'IFOOD' },
        { valueCents: 250, sponsor: 'loja' },
        { valueCents: -9, sponsor: 'MERCHANT' },
      ]),
    ).toBe(750);
    expect(merchantBenefitsFromLink(null)).toBeNull();
    expect(merchantBenefitsFromLink([])).toBe(0);
  });
});

describe('decideFinanceDivergence', () => {
  /** Estimativa (ESTIMATE) contra o extrato, com sacola de R$ 96,00. */
  const contra = (
    previousNet: number,
    nextNet: number,
    over: Partial<Parameters<typeof decideFinanceDivergence>[0]> = {},
  ) =>
    decideFinanceDivergence({
      previousFinanceSource: 'ESTIMATE',
      previous: {
        commissionCents: 1_000,
        paymentFeeCents: 320,
        deliveryFeeCents: 500,
        netCents: previousNet,
      },
      next: {
        commissionCents: 1_152,
        paymentFeeCents: 320,
        deliveryFeeCents: 500,
        netCents: nextNet,
      },
      grossCents: 9_600,
      ...over,
    });

  it('o limiar e 2% da sacola quando ele passa do piso de R$ 1,00', () => {
    // 2% de 96,00 = 1,92. No limiar, abre; um centavo abaixo, silencio.
    expect(contra(8_320, 8_128)).toMatchObject({
      kind: 'CHANNEL_FINANCE_DIVERGENCE',
      severity: 'WARNING',
      magnitudeCents: 192,
      thresholdCents: 192,
    });
    expect(contra(8_319, 8_128)).toEqual({
      kind: 'NONE',
      magnitudeCents: 191,
    });
  });

  it('pedido pequeno cai no piso de R$ 1,00, nunca em 2% de quase nada', () => {
    // Sacola de R$ 10,00: 2% seriam 20 centavos, e a estimativa erra isso
    // sozinha. O piso e o que impede o painel de virar ruido.
    const magro = (previousNet: number, nextNet: number) =>
      contra(previousNet, nextNet, { grossCents: 1_000 });
    expect(magro(8_128 + 99, 8_128)).toEqual({
      kind: 'NONE',
      magnitudeCents: 99,
    });
    expect(magro(8_128 + 100, 8_128)).toMatchObject({
      kind: 'CHANNEL_FINANCE_DIVERGENCE',
      thresholdCents: 100,
    });
  });

  it('5x o limiar deixa de ser erro de estimativa e vira CRITICAL', () => {
    expect(contra(8_128 + 959, 8_128)).toMatchObject({ severity: 'WARNING' });
    expect(contra(8_128 + 960, 8_128)).toMatchObject({ severity: 'CRITICAL' });
  });

  it('sem liquido dos dois lados, julga pela soma das TAXAS', () => {
    const decisao = decideFinanceDivergence({
      previousFinanceSource: 'ESTIMATE',
      previous: {
        commissionCents: 500,
        paymentFeeCents: 100,
        deliveryFeeCents: null,
        // Vinculo sem liquido: a estimativa nao fechou.
        netCents: null,
      },
      next: {
        commissionCents: 1_152,
        paymentFeeCents: 320,
        deliveryFeeCents: null,
        netCents: null,
      },
      grossCents: 9_600,
    });
    // (1152-500) + (320-100) = 872 de taxa a mais.
    expect(decisao).toMatchObject({
      kind: 'CHANNEL_FINANCE_DIVERGENCE',
      magnitudeCents: 872,
    });
  });

  it('null nao diverge de nada: sem os dois lados nao ha o que acusar', () => {
    expect(
      decideFinanceDivergence({
        previousFinanceSource: null,
        previous: {
          commissionCents: null,
          paymentFeeCents: null,
          deliveryFeeCents: null,
          netCents: null,
        },
        next: {
          commissionCents: 1_152,
          paymentFeeCents: 320,
          deliveryFeeCents: null,
          netCents: 8_128,
        },
        grossCents: 9_600,
      }),
    ).toEqual({ kind: 'NONE', magnitudeCents: null });
  });

  it('o parceiro reescrevendo o proprio numero nao passa por limiar', () => {
    const reescrita = (nextNet: number) =>
      decideFinanceDivergence({
        previousFinanceSource: 'PARTNER',
        previous: {
          commissionCents: 1_152,
          paymentFeeCents: 320,
          deliveryFeeCents: 500,
          netCents: 8_128,
        },
        next: {
          commissionCents: 1_152,
          paymentFeeCents: 320,
          deliveryFeeCents: 500,
          netCents: nextNet,
        },
        grossCents: 9_600,
      });
    expect(reescrita(8_127)).toMatchObject({
      kind: 'CHANNEL_FINANCE_RESTATED',
      severity: 'CRITICAL',
      magnitudeCents: 1,
    });
    // Igual continua sendo igual: repetir o extrato nao e reescrever.
    expect(reescrita(8_128)).toEqual({ kind: 'NONE', magnitudeCents: 0 });
  });
});

describe('planReconcileWindows', () => {
  it('sem cursor: 4 janelas de 7 dias cobrindo os ultimos 28, a consulta 3 dias mais larga no inicio', () => {
    const windows = planReconcileWindows(null, '2026-07-31');
    expect(
      windows.map((w) => [w.begin, w.end, w.fetchBegin, w.closed]),
    ).toEqual([
      ['2026-07-04', '2026-07-10', '2026-07-01', true],
      ['2026-07-11', '2026-07-17', '2026-07-08', true],
      ['2026-07-18', '2026-07-24', '2026-07-15', true],
      // A janela que contem hoje fica ABERTA: o parceiro ainda pode publicar
      // a comissao de ontem amanha. Relida a cada rodada, cursor parado.
      ['2026-07-25', '2026-07-31', '2026-07-22', false],
    ]);
  });

  it('com cursor: comeca no dia seguinte ao fim da ultima janela fechada e nao passa de hoje', () => {
    const windows = planReconcileWindows('2026-07-24', '2026-07-31');
    expect(windows.map((w) => [w.begin, w.end, w.closed])).toEqual([
      ['2026-07-25', '2026-07-31', false],
    ]);
    // Cursor em dia: nada a ler.
    expect(planReconcileWindows('2026-07-31', '2026-07-31')).toEqual([]);
  });

  it('atraso grande: no maximo 4 janelas por rodada, o resto fica para a proxima', () => {
    const windows = planReconcileWindows('2026-05-01', '2026-07-31');
    expect(windows).toHaveLength(4);
    expect(windows[0].begin).toBe('2026-05-02');
    expect(windows[3].end).toBe('2026-05-29');
    expect(windows.every((w) => w.closed)).toBe(true);
  });

  /**
   * A MARGEM DO FIM tem que aparecer NA CONSULTA, nao so na decisao de fechar.
   *
   * A janela fechada existe para dar ao parceiro alguns dias de folga: ele
   * publica a comissao na CONCLUSAO do pedido, que cai depois do dia do
   * pedido. A releitura ate o fechamento so serve para alguma coisa se a
   * consulta alcancar os dias em que esse evento atrasado foi publicado — o
   * `beginDate`/`endDate` do Financial v3 filtra pela data do EVENTO.
   *
   * Com `fetchEnd = end`, a janela ja completa (`end` no passado, ainda
   * aberta) era relida 3 vezes pedindo exatamente os mesmos dias, e o evento
   * de D+1..D+3 nunca entrava em consulta nenhuma: quando o cursor avancava,
   * aquele dinheiro tinha deixado de existir para nos.
   */
  it('a consulta alcanca a margem DEPOIS do fim: releitura que nao ve o evento atrasado nao concilia nada', () => {
    // Hoje = 27/07: a janela 18-24/07 esta COMPLETA (o fim ja passou) e ainda
    // ABERTA — e esta e a ULTIMA rodada antes de o cursor passar por ela.
    const windows = planReconcileWindows('2026-07-17', '2026-07-27');
    const [primeira] = windows;
    expect([primeira.begin, primeira.end, primeira.closed]).toEqual([
      '2026-07-18',
      '2026-07-24',
      false,
    ]);
    // A comissao de um pedido de 24/07 concluido em 25/07 tem data de EVENTO
    // 25/07: a consulta precisa passar de `end`, senao a releitura pede tres
    // vezes exatamente os mesmos dias e o dinheiro atrasado nunca aparece.
    expect(primeira.fetchEnd).toBe('2026-07-27');
    expect(primeira.fetchBegin).toBe('2026-07-15');
  });

  it('a margem do fim nunca pede o futuro: a janela que contem hoje para em hoje', () => {
    const windows = planReconcileWindows('2026-07-24', '2026-07-31');
    expect(windows).toHaveLength(1);
    expect(windows[0].end).toBe('2026-07-31');
    expect(windows[0].fetchEnd).toBe('2026-07-31');
  });

  /**
   * D+1 E CONSEQUENCIA DAS JANELAS, e nao de um relogio proprio: a rodada de
   * hoje sempre le uma janela que CONTEM ontem e hoje. Pinado porque uma
   * "otimizacao" do cursor que parasse de reler a janela aberta tiraria a
   * conciliacao diaria sem quebrar nenhum outro teste.
   */
  it('toda rodada cobre ontem e hoje, com ou sem cursor em dia', () => {
    // O cursor so guarda fim de janela FECHADA, entao ele nunca chega a menos
    // de 4 dias de hoje: estes sao os estados alcancaveis de verdade.
    for (const cursor of [null, '2026-07-26', '2026-07-20', '2026-07-05']) {
      const windows = planReconcileWindows(cursor, '2026-07-30');
      const cobre = (dia: string) =>
        windows.some((w) => w.begin <= dia && dia <= w.end);
      expect(cobre('2026-07-29')).toBe(true);
      expect(cobre('2026-07-30')).toBe(true);
    }
    // Conexao MUITO atrasada: a rodada anda 28 dias e a proxima continua — o
    // dia de hoje so entra quando o cursor alcanca.
    expect(planReconcileWindows('2026-05-01', '2026-07-30')).toHaveLength(4);
  });

  it('a consulta nunca estoura a janela maxima do Financial v3 (33 dias)', () => {
    for (const cursor of [null, '2026-07-17', '2026-07-24', '2026-05-01']) {
      for (const window of planReconcileWindows(cursor, '2026-07-30')) {
        const span =
          (Date.parse(`${window.fetchEnd}T00:00:00.000Z`) -
            Date.parse(`${window.fetchBegin}T00:00:00.000Z`)) /
          86_400_000;
        expect(span).toBeGreaterThanOrEqual(0);
        expect(span).toBeLessThan(33);
      }
    }
  });
});

type AnyRecord = Record<string, any>;

function buildHarness(options: {
  events?: IfoodFinancialEvent[];
  link?: AnyRecord | null;
  fetchError?: Error & { code?: string };
  adapterWithoutMethod?: boolean;
  cursor?: { id: string; cursor: string | null; version: number } | null;
  /** Quantas linhas o livro ja tem para este vinculo (a proxima e n+1). */
  ledgerEntries?: number;
}) {
  const connectionRow = {
    id: 'conn-1',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    provider: 'ifood',
    adapterVersion: 1,
    executionRevision: 4,
    mode: 'READ_ONLY',
    secretRef: null,
    config: { merchantId: 'merchant-1' },
  };
  const updates: AnyRecord[] = [];
  const cursorWrites: AnyRecord[] = [];
  const ledgerWrites: AnyRecord[] = [];
  const issueResolves: AnyRecord[] = [];
  /** Cada `Prisma.Sql` que passou pelo `$executeRaw` (as pendencias). */
  const rawStatements: AnyRecord[] = [];
  const prisma: AnyRecord = {
    $queryRaw: jest.fn(async () => [connectionRow]),
    $executeRaw: jest.fn((statement: AnyRecord) => {
      rawStatements.push(statement);
      return Promise.resolve(1);
    }),
    integrationReconciliationIssue: {
      // `resolveOpenReconciliationIssues`: a rodada fecha as SUAS pendencias
      // antes de reinserir as que ainda valem.
      updateMany: jest.fn((args: AnyRecord) => {
        issueResolves.push(args);
        return Promise.resolve({ count: 0 });
      }),
    },
    channelFinanceLedgerEntry: {
      count: jest.fn(() => Promise.resolve(options.ledgerEntries ?? 0)),
      create: jest.fn((args: AnyRecord) => {
        ledgerWrites.push(args);
        return Promise.resolve({ id: `ledger-${ledgerWrites.length}` });
      }),
    },
    channelOrderLink: {
      findFirst: jest.fn(async () => options.link ?? null),
      update: jest.fn(async (args: AnyRecord) => {
        updates.push(args);
        return args;
      }),
    },
    integrationSyncCursor: {
      findFirst: jest.fn(async () => options.cursor ?? null),
      create: jest.fn(async (args: AnyRecord) => {
        cursorWrites.push({ op: 'create', ...args });
        return { id: 'cursor-new', version: 1 };
      }),
      updateMany: jest.fn(async (args: AnyRecord) => {
        cursorWrites.push({ op: 'updateMany', ...args });
        return { count: 1 };
      }),
    },
  };
  // O erro sai da opcao ANTES do closure. Lido de dentro dele, o tipo volta a
  // ser `Error | undefined` (o `if` de fora nao estreita a propriedade la
  // dentro) e `only-throw-error` acusa o `throw` de um possivel `undefined` —
  // que tambem seria um duble mentiroso: `throw undefined` nao e falha de
  // rede nenhuma.
  const erroDeBusca = options.fetchError;
  const fetchFinancialEvents = erroDeBusca
    ? jest.fn(async () => {
        throw erroDeBusca;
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
  // A escrita do vinculo, a linha do livro e a pendencia moram na MESMA
  // transacao: o duble a executa direto, como o Prisma faz com a callback.
  prisma.$transaction = jest.fn((run: (tx: AnyRecord) => unknown) =>
    Promise.resolve(run(prisma)),
  );
  const service = new ChannelFinanceReconciliationService(
    prisma as any,
    connections as any,
    registry as any,
  );
  return {
    service,
    prisma,
    updates,
    cursorWrites,
    ledgerWrites,
    issueResolves,
    rawStatements,
    fetchFinancialEvents,
  };
}

/**
 * As pendencias que um `$executeRaw` gravou.
 *
 * `upsertReconciliationIssues` materializa tudo num INSERT ... SELECT
 * `jsonb_to_recordset`, entao o conteudo viaja como UM parametro JSON — e e
 * dele que sai a lista. Ler o parametro (e nao espionar a funcao) e o que faz
 * este teste provar que a pendencia chega ao banco, e nao so que alguem
 * chamou um metodo.
 */
function issuesFrom(rawStatements: AnyRecord[]): AnyRecord[] {
  const findings: AnyRecord[] = [];
  for (const statement of rawStatements) {
    for (const value of (statement.values ?? []) as unknown[]) {
      if (typeof value !== 'string' || !value.startsWith('[{')) continue;
      const parsed: unknown = JSON.parse(value);
      if (Array.isArray(parsed)) findings.push(...(parsed as AnyRecord[]));
    }
  }
  return findings;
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
    benefits: null,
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
      // Sem `billing.baseValue` no evento, a base e o total pago do vinculo.
      netCents: 8_128,
      financeSource: 'PARTNER',
    });
  });

  it('sonda do Financial v3: o vinculo do pedido real termina com liquido PARTNER = 5071', async () => {
    // Sacola 59,80; cupom 10 do IFOOD (no vinculo como benefits); taxa de
    // servico 0,99 (passagem); Pix 50,79. O parceiro publicou 7,18 + 1,91 e
    // saleBalance 50,71 — o liquido conciliado bate com ele.
    const h = buildHarness({
      events: [
        {
          name: 'ORDER_PAYMENT',
          amount: { value: '50.79' },
          reference: { type: 'ORDER', id: 'pedido-sonda' },
          hasTransferImpact: true,
        },
        {
          name: 'ORDER_COMMISSION',
          amount: { value: '-7.18' },
          billing: { baseValue: '59.80', feePercentage: '12' },
          reference: { type: 'ORDER', id: 'pedido-sonda' },
          hasTransferImpact: true,
        },
        {
          name: 'PAYMENT_TRANSACTION_FEE',
          amount: { value: '-1.91' },
          reference: { type: 'ORDER', id: 'pedido-sonda' },
          hasTransferImpact: true,
        },
        {
          name: 'SERVICE_FEE',
          amount: { value: '-0.99' },
          reference: { type: 'ORDER', id: 'pedido-sonda' },
          hasTransferImpact: true,
        },
        {
          name: 'IFOOD_SUBSIDY',
          amount: { value: '10.00' },
          reference: { type: 'ORDER', id: 'pedido-sonda' },
          hasTransferImpact: true,
        },
      ],
      link: coveredLink({
        grossCents: 5_079,
        benefits: [
          { valueCents: 1_000, sponsor: 'IFOOD', description: 'cupom' },
        ],
        commissionCents: 609, // estimativa antiga sobre o total pago
        paymentFeeCents: 163,
        deliveryFeeCents: 0,
        netCents: 4_307,
      }),
    });
    await h.service.reconcileDueConnections(new Date());
    expect(h.updates).toHaveLength(1);
    expect(h.updates[0].data).toEqual({
      commissionCents: 718,
      paymentFeeCents: 191,
      deliveryFeeCents: 0,
      netCents: 5_071,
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

  it('vinculo fora da janela fica INTATO: fatia parcial nao vira total', async () => {
    // Dia D+60: o iFood publica um ajuste de +2.00 para um pedido antigo. As
    // janelas desta rodada (ultimos 28 dias) so veem o ajuste — escrever a
    // soma da fatia (-200) por cima do total ja conciliado (1152) corromperia
    // um numero PARTNER que nada mais pode corrigir.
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
    // Janelas de 7 dias, cada consulta 3 dias mais larga nos DOIS lados: no
    // inicio para pegar o evento publicado antes de o vinculo existir, no fim
    // para pegar a comissao publicada DEPOIS do ultimo dia da janela (o
    // filtro do parceiro e pela data do EVENTO). O fim nunca passa de hoje.
    expect(
      h.fetchFinancialEvents.mock.calls.map((call: any[]) => call[1]),
    ).toEqual([
      expect.objectContaining({
        beginDate: '2026-07-01',
        endDate: '2026-07-13',
      }),
      expect.objectContaining({
        beginDate: '2026-07-08',
        endDate: '2026-07-20',
      }),
      expect.objectContaining({
        beginDate: '2026-07-15',
        endDate: '2026-07-27',
      }),
      expect.objectContaining({
        beginDate: '2026-07-22',
        endDate: '2026-07-31',
      }),
    ]);
    expect(summary.windows).toBe(4);
  });

  /**
   * O LIVRO. Sobrescrever o vinculo apaga o que o parceiro disse ontem, e e
   * exatamente isso que alguem precisa quando o repasse nao bate. Cada
   * escrita da conciliacao deixa UMA linha imutavel com o antes e o depois.
   */
  it('toda escrita da conciliacao deixa linha no livro, com o ANTES e o DEPOIS', async () => {
    const h = buildHarness({ events: PARTNER_EVENTS, link: coveredLink() });
    await h.service.reconcileDueConnections(new Date());
    expect(h.updates).toHaveLength(1);
    expect(h.ledgerWrites).toHaveLength(1);
    expect(h.ledgerWrites[0].data).toMatchObject({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      connectionId: 'conn-1',
      executionRevision: 4,
      channelOrderLinkId: 'link-1',
      externalId: 'pedido-1',
      source: 'PARTNER',
      // A linha nasce com o numero de sequencia seguinte ao que ja existe:
      // gap no livro e visivel, e duas rodadas simultaneas colidem na chave
      // unica em vez de inventarem duas versoes da mesma verdade.
      revision: 1,
      previousFinanceSource: 'ESTIMATE',
      previousCommissionCents: 1_000,
      previousNetCents: 8_180,
      commissionCents: 1_152,
      netCents: 8_128,
    });
    // A janela que produziu o numero fica gravada: sem ela ninguem sabe QUAL
    // extrato do parceiro esta sendo citado.
    expect(h.ledgerWrites[0]).toMatchObject({
      data: {
        windowBegin: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) as unknown,
        windowEnd: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) as unknown,
      },
    });
  });

  it('o livro continua de onde parou: com 2 linhas gravadas, a proxima e a 3', async () => {
    const h = buildHarness({
      events: PARTNER_EVENTS,
      link: coveredLink(),
      ledgerEntries: 2,
    });
    await h.service.reconcileDueConnections(new Date());
    expect(h.ledgerWrites[0]).toMatchObject({ data: { revision: 3 } });
  });

  it('extrato identico nao escreve nada — nem no vinculo, nem no livro', async () => {
    const h = buildHarness({
      events: PARTNER_EVENTS,
      link: coveredLink({
        commissionCents: 1_152,
        paymentFeeCents: 320,
        deliveryFeeCents: 500,
        netCents: 8_128,
        financeSource: 'PARTNER',
      }),
    });
    const summary = await h.service.reconcileDueConnections(new Date());
    expect(summary.updated).toBe(0);
    expect(h.updates).toHaveLength(0);
    expect(h.ledgerWrites).toHaveLength(0);
  });

  /**
   * A VOZ. Achar diferenca e nao abrir ocorrencia e achar e esquecer: ate
   * aqui a divergencia so existia na tela de quem por acaso a abrisse.
   */
  it('divergencia MATERIAL entre a estimativa e o parceiro abre pendencia', async () => {
    // A estimativa dizia comissao 5,00 e liquido 87,80; o extrato diz 11,52 e
    // 81,28. Diferenca de 6,52 no liquido, contra um limiar de
    // max(R$ 1,00, 2% da sacola de 96,00 = R$ 1,92).
    const h = buildHarness({
      events: PARTNER_EVENTS,
      link: coveredLink({ commissionCents: 500, netCents: 8_780 }),
    });
    const summary = await h.service.reconcileDueConnections(new Date());
    expect(summary.issues).toBe(1);
    const issues = issuesFrom(h.rawStatements);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({
      issueType: 'CHANNEL_FINANCE_DIVERGENCE',
      severity: 'WARNING',
      entityType: 'ORDER',
      // A pendencia e da CONEXAO: a sentinela nomeia a fonte, e o pedido
      // aparece dentro dela. Uma pendencia por pedido nao teria como fechar.
      externalId: 'financial-events',
    });
    expect(issues[0].expected).toMatchObject({
      financeSource: 'ESTIMATE',
      orders: 1,
      commissionCents: 500,
      netCents: 8_780,
    });
    expect(issues[0].actual).toMatchObject({
      financeSource: 'PARTNER',
      orders: 1,
      commissionCents: 1_152,
      netCents: 8_128,
      netDeltaCents: -652,
      worstOrderExternalId: 'pedido-1',
      worstMagnitudeCents: 652,
      sampleExternalIds: ['pedido-1'],
    });
    // E a rodada FECHA as suas pendencias antes de reinserir: e o que faz
    // "convergiu -> resolvida" acontecer sem ninguem escrever essa regra.
    expect(h.issueResolves).toHaveLength(1);
    expect(h.issueResolves[0]).toMatchObject({
      where: {
        tenantId: 'tenant-1',
        connectionId: 'conn-1',
        executionRevision: 4,
        issueType: {
          in: ['CHANNEL_FINANCE_DIVERGENCE', 'CHANNEL_FINANCE_RESTATED'],
        },
      },
    });
  });

  it('rodada que converge RESOLVE a pendencia e nao reinsere nada', async () => {
    const h = buildHarness({
      events: PARTNER_EVENTS,
      link: coveredLink({
        commissionCents: 1_151,
        paymentFeeCents: 320,
        deliveryFeeCents: 500,
        netCents: 8_129,
      }),
    });
    const summary = await h.service.reconcileDueConnections(new Date());
    expect(summary.issues).toBe(0);
    expect(h.issueResolves).toHaveLength(1);
    expect(issuesFrom(h.rawStatements)).toHaveLength(0);
  });

  /**
   * ABRIR pede evidencia; RESOLVER pede a AUSENCIA dela em toda a faixa. Uma
   * rodada interrompida tem a primeira e nao tem a segunda — engolir o achado
   * por causa de uma pagina que faltou perderia dinheiro visto de verdade.
   */
  it('rodada TRUNCADA ainda abre a pendencia do que ja tinha lido — mas nao resolve', async () => {
    const now = new Date('2026-07-31T12:00:00Z');
    const h = buildHarness({
      // Vinculo da PRIMEIRA janela [04..10/07], que fecha antes de truncar.
      link: coveredLink({
        createdAt: new Date('2026-07-06T10:00:00Z'),
        commissionCents: 500,
        netCents: 8_780,
      }),
    });
    let chamada = 0;
    h.fetchFinancialEvents.mockImplementation(() => {
      chamada += 1;
      // 1a janela inteira; da 2a em diante o parceiro sempre anuncia mais.
      return Promise.resolve({
        page: chamada,
        hasNextPage: chamada > 1,
        financialEvents: chamada === 1 ? PARTNER_EVENTS : [],
      });
    });
    const summary = await h.service.reconcileDueConnections(now);
    expect(summary.skipped).toEqual([
      { connectionId: 'conn-1', reason: 'FINANCIAL_EVENTS_TRUNCATED' },
    ]);
    expect(summary.updated).toBe(1);
    expect(summary.issues).toBe(1);
    expect(issuesFrom(h.rawStatements)).toHaveLength(1);
    // Abriu, mas NAO fechou nada: a faixa nao foi lida ate o fim.
    expect(h.issueResolves).toHaveLength(0);
  });

  it('rodada PULADA nao resolve nada: ausencia de evidencia nao e prova', async () => {
    // Sandbox sem o modulo Financial: ninguem olhou o extrato. Fechar a
    // pendencia aqui faria a tela dizer "esta tudo certo" sem ter olhado.
    const h = buildHarness({
      fetchError: Object.assign(new Error('nao habilitado'), {
        code: 'IFOOD_FINANCIAL_UNAVAILABLE',
      }),
      link: coveredLink(),
    });
    const summary = await h.service.reconcileDueConnections(new Date());
    expect(summary.skipped).toEqual([
      { connectionId: 'conn-1', reason: 'FINANCIAL_UNAVAILABLE' },
    ]);
    expect(h.issueResolves).toHaveLength(0);
    expect(issuesFrom(h.rawStatements)).toHaveLength(0);
  });

  it('diferenca de arredondamento NAO abre pendencia: o painel nao pode virar ruido', async () => {
    // Estimativa a 1 centavo do que o parceiro cobrou.
    const h = buildHarness({
      events: PARTNER_EVENTS,
      link: coveredLink({
        commissionCents: 1_151,
        paymentFeeCents: 320,
        deliveryFeeCents: 500,
        netCents: 8_129,
      }),
    });
    await h.service.reconcileDueConnections(new Date());
    expect(h.updates).toHaveLength(1);
    // Escreveu (a verdade do parceiro vale mais), mas nao gritou.
    expect(h.ledgerWrites).toHaveLength(1);
    expect(issuesFrom(h.rawStatements)).toHaveLength(0);
  });

  it('parceiro que MUDA um numero ja conciliado abre pendencia CRITICA, sem limiar', async () => {
    // O vinculo ja era PARTNER com 11,52; o extrato de agora diz outra coisa.
    // Um centavo basta: ele esta reescrevendo o que ja publicou.
    const h = buildHarness({
      events: [
        {
          name: 'ORDER_PAYMENT',
          amount: { value: '96.00' },
          reference: { type: 'ORDER', id: 'pedido-1' },
          hasTransferImpact: true,
        },
        {
          name: 'ORDER_COMMISSION',
          amount: { value: '-11.53' },
          reference: { type: 'ORDER', id: 'pedido-1' },
          hasTransferImpact: true,
        },
      ],
      link: coveredLink({
        commissionCents: 1_152,
        paymentFeeCents: 320,
        deliveryFeeCents: 500,
        netCents: 8_128,
        financeSource: 'PARTNER',
      }),
    });
    await h.service.reconcileDueConnections(new Date());
    const issues = issuesFrom(h.rawStatements);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({
      issueType: 'CHANNEL_FINANCE_RESTATED',
      severity: 'CRITICAL',
      externalId: 'financial-events',
    });
    expect(issues[0].actual).toMatchObject({
      orders: 1,
      worstOrderExternalId: 'pedido-1',
      worstMagnitudeCents: 1,
    });
    // E o livro guarda as DUAS versoes: a linha nova cita a anterior.
    expect(h.ledgerWrites[0].data).toMatchObject({
      previousCommissionCents: 1_152,
      commissionCents: 1_153,
      previousFinanceSource: 'PARTNER',
    });
  });

  it('so a janela que CONTEM o vinculo grava — um pedido de 12 dias atras nao recebe a soma de hoje', async () => {
    const now = new Date('2026-07-31T12:00:00Z');
    const h = buildHarness({
      events: PARTNER_EVENTS,
      link: coveredLink({ createdAt: new Date('2026-07-19T10:00:00Z') }),
    });
    await h.service.reconcileDueConnections(now);
    // Quatro janelas leem o mesmo extrato (stub), mas so [07-18..07-24]
    // cobre o vinculo: UMA escrita, nao quatro.
    expect(h.updates).toHaveLength(1);
  });

  it('persiste o cursor so das janelas FECHADAS (create na primeira, updateMany com version depois)', async () => {
    const now = new Date('2026-07-31T12:00:00Z');
    const h = buildHarness({ events: [] });
    await h.service.reconcileDueConnections(now);
    // 3 janelas fechadas (07-10, 07-17, 07-24); a de 07-31 fica aberta.
    expect(h.cursorWrites.map((w) => [w.op, w.data.cursor])).toEqual([
      ['create', '2026-07-10'],
      ['updateMany', '2026-07-17'],
      ['updateMany', '2026-07-24'],
    ]);
    expect(h.cursorWrites[0].data).toMatchObject({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      connectionId: 'conn-1',
      stream: RECONCILE_CURSOR_STREAM,
      version: 1,
    });
    // O updateMany e condicionado ao tenant e a versao lida: a segunda
    // escrita usa a versao que a primeira deixou.
    expect(h.cursorWrites[1].where).toEqual({
      id: 'cursor-new',
      tenantId: 'tenant-1',
      version: 1,
    });
    expect(h.cursorWrites[2].where).toEqual({
      id: 'cursor-new',
      tenantId: 'tenant-1',
      version: 2,
    });
    expect(h.prisma.integrationSyncCursor.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenantId: 'tenant-1',
          connectionId: 'conn-1',
          stream: RECONCILE_CURSOR_STREAM,
        },
      }),
    );
  });

  it('com cursor persistido, a rodada comeca depois dele em vez de reler 28 dias', async () => {
    const now = new Date('2026-07-31T12:00:00Z');
    const h = buildHarness({
      events: [],
      cursor: { id: 'cursor-1', cursor: '2026-07-24', version: 5 },
    });
    await h.service.reconcileDueConnections(now);
    expect(h.fetchFinancialEvents).toHaveBeenCalledTimes(1);
    expect(h.fetchFinancialEvents.mock.calls[0][1]).toMatchObject({
      beginDate: '2026-07-22',
      endDate: '2026-07-31',
    });
    // Janela aberta: o cursor NAO avanca.
    expect(h.cursorWrites).toHaveLength(0);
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
    expect(h.cursorWrites).toHaveLength(0);
  });

  it('janela que nao acaba dentro do teto: FINANCIAL_EVENTS_TRUNCATED, cursor parado, sem gravar total pela metade', async () => {
    // Uma semana de loja grande pode passar de 20 paginas de 100. Somar so o
    // que coube e carimbar PARTNER seria um total truncado com cara de
    // conciliado; a janela fica aberta e a rodada para — a proxima tenta a
    // MESMA semana de novo, em vez de pular 30 dias para sempre.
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
    expect(h.cursorWrites).toHaveLength(0);
  });

  it('nomes de evento desconhecidos sobem no resumo da rodada', async () => {
    const h = buildHarness({
      events: [
        {
          name: 'MYSTERY_FEE',
          amount: { value: '-1.00' },
          reference: { type: 'ORDER', id: 'pedido-1' },
          hasTransferImpact: true,
        },
      ],
      link: coveredLink(),
    });
    const summary = await h.service.reconcileDueConnections(new Date());
    expect(summary.unknownEventNames).toEqual([
      { connectionId: 'conn-1', names: ['MYSTERY_FEE'] },
    ]);
  });

  it('adapter ainda sem fetchFinancialEvents: pulado com nome proprio', async () => {
    const h = buildHarness({ adapterWithoutMethod: true });
    const summary = await h.service.reconcileDueConnections(new Date());
    expect(summary.skipped).toEqual([
      { connectionId: 'conn-1', reason: 'ADAPTER_WITHOUT_FINANCIAL_EVENTS' },
    ]);
  });

  it('respeita o intervalo por conexao: duas rodadas seguidas leem uma rodada so', async () => {
    const h = buildHarness({ events: [] });
    const now = new Date('2026-07-31T12:00:00Z');
    await h.service.reconcileDueConnections(now);
    await h.service.reconcileDueConnections(
      new Date(now.getTime() + 60_000), // 1 min depois, intervalo padrao 1h
    );
    // 4 janelas da primeira rodada; a segunda nao consulta nada.
    expect(h.fetchFinancialEvents).toHaveBeenCalledTimes(4);
  });

  it('pedido sem vinculo espelhado e ignorado sem escrita', async () => {
    const h = buildHarness({ events: PARTNER_EVENTS, link: null });
    const summary = await h.service.reconcileDueConnections(new Date());
    expect(summary.updated).toBe(0);
    expect(h.updates).toHaveLength(0);
  });
});
