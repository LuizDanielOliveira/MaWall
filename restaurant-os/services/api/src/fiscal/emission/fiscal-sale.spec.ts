import {
  decideFiscalSale,
  fiscalLines,
  fiscalPayments,
  type FiscalBillFacts,
  type FiscalChargeFact,
  type FiscalPaymentFact,
  type FiscalSaleEmitter,
} from './fiscal-sale';

/**
 * A VENDA QUE VIRA NOTA (nota fiscal F3), sem banco: QUANDO a nota sai (mesa e
 * balcao no fechamento, delivery no despacho, iFood com prova) e COM QUE
 * pagamentos (a prova do cartao e do Pix pareada com a cobranca certa).
 */

const EMITTER: FiscalSaleEmitter = {
  cnpj: '11222333000181',
  taxRegime: 1,
  state: 'SP',
  sefazEnvironment: 'HOMOLOGACAO',
  serviceFeeMode: 'OTHER_EXPENSES',
  deliveryFeeMode: 'OTHER_EXPENSES',
  residualLineMode: 'OTHER_EXPENSES',
  nonProductLineCodes: null,
};

const CLOSED_AT = new Date('2026-10-16T20:00:00.000Z');
const DISPATCHED_AT = new Date('2026-10-16T21:00:00.000Z');
const E2E = 'E1823612020261016153012345abcdeF';
const CPF = '12345678909';

let sequence = 0;

function payment(
  method: FiscalPaymentFact['method'],
  amountCents: number,
  extra: Partial<FiscalPaymentFact> = {},
): FiscalPaymentFact {
  sequence += 1;
  return {
    id: `pagamento-${sequence}`,
    method,
    amountCents,
    changeCents: 0,
    reversedCents: 0,
    billSplitId: null,
    createdAt: new Date(CLOSED_AT.getTime() - 60_000 + sequence),
    receipt: null,
    ...extra,
  };
}

function charge(
  rail: FiscalChargeFact['rail'],
  amountCents: number,
  extra: Partial<FiscalChargeFact> = {},
): FiscalChargeFact {
  sequence += 1;
  return {
    id: `cobranca-${sequence}`,
    rail,
    status: 'SETTLED',
    provider: 'mercadopago',
    amountCents,
    billSplitId: null,
    terminalKind: null,
    cardBrand: null,
    cardPaymentType: null,
    authorizationCode: null,
    cardAcquirerReference: null,
    pixEndToEndId: null,
    createdAt: new Date(CLOSED_AT.getTime() - 120_000 + sequence),
    ...extra,
  };
}

function facts(overrides: Partial<FiscalBillFacts> = {}): FiscalBillFacts {
  return {
    bill: {
      id: 'conta-1',
      status: 'CLOSED',
      channel: 'COUNTER',
      serviceFeeCents: 0,
      discountCents: 0,
      totalCents: 2_500,
      closedAt: CLOSED_AT,
    },
    order: { origin: 'INTERNAL' },
    delivery: null,
    ticket: null,
    items: [
      {
        orderItemId: 'item-1',
        productId: 'produto-1',
        name: 'X-Burger',
        quantity: 1,
        totalCents: 2_500,
      },
    ],
    payments: [payment('CASH', 2_500)],
    charges: [],
    catalog: { taxRegime: 1, categories: [], products: [] },
    ...overrides,
  };
}

function deliveryFacts(
  delivery: NonNullable<FiscalBillFacts['delivery']>,
  overrides: Partial<FiscalBillFacts> = {},
): FiscalBillFacts {
  const base = facts();
  return facts({
    bill: {
      ...base.bill,
      channel: 'DELIVERY',
      status: 'PAID',
      closedAt: null,
      totalCents: 3_000,
    },
    order: { origin: 'PUBLIC_LINK' },
    delivery,
    ticket: {
      customerName: 'Maria Cliente',
      address: {
        street: 'Rua das Flores',
        number: '42',
        complement: null,
        district: 'Jardim',
        cityName: 'Sao Paulo',
        state: 'SP',
        postalCode: '01310100',
      },
    },
    payments: [],
    ...overrides,
  });
}

describe('a venda que vira nota (decideFiscalSale)', () => {
  it('balcao fechado e devido no fechamento, sem destinatario quando ninguem deu CPF', () => {
    const decision = decideFiscalSale(facts(), EMITTER, null);
    if (decision.kind !== 'DUE') throw new Error(decision.kind);
    expect(decision.saleAt).toEqual(CLOSED_AT);
    expect(decision.sale.channel).toBe('COUNTER');
    expect(decision.sale.recipient).toBeNull();
    expect(decision.sale.payments).toEqual([
      { method: 'CASH', amountCents: 2_500 },
    ]);
  });

  it('conta aberta (mesa ou balcao) ainda nao e a hora', () => {
    for (const status of ['OPEN', 'PARTIALLY_PAID', 'PAID'] as const) {
      const base = facts();
      expect(
        decideFiscalSale(
          facts({ bill: { ...base.bill, status, closedAt: null } }),
          EMITTER,
          null,
        ),
      ).toEqual({ kind: 'NOT_DUE', reason: 'BILL_OPEN' });
    }
  });

  it('iFood sem snapshot bloqueia; repasse sem origem e conta cancelada ficam fora', () => {
    expect(
      decideFiscalSale(facts({ order: { origin: 'IFOOD' } }), EMITTER, null),
    ).toEqual({ kind: 'BLOCKED', reason: 'IFOOD_FISCAL_SNAPSHOT_MISSING' });
    expect(
      decideFiscalSale(
        facts({ payments: [payment('CHANNEL_PREPAID', 2_500)] }),
        EMITTER,
        null,
      ),
    ).toEqual({ kind: 'OUT_OF_SCOPE', reason: 'MARKETPLACE' });
    const base = facts();
    expect(
      decideFiscalSale(
        facts({ bill: { ...base.bill, status: 'CANCELLED' } }),
        EMITTER,
        null,
      ),
    ).toEqual({ kind: 'OUT_OF_SCOPE', reason: 'CANCELLED' });
  });

  it('conta fechada sem valor (cortesia) nao tem venda a declarar', () => {
    const base = facts();
    expect(
      decideFiscalSale(
        facts({ bill: { ...base.bill, totalCents: 0 }, payments: [] }),
        EMITTER,
        null,
      ),
    ).toEqual({ kind: 'NOTHING_TO_ISSUE' });
  });

  it('delivery na loja nao sai; despachado e pago pelo link sai no despacho, com CPF e endereco', () => {
    const pix = [payment('PIX_ONLINE', 3_000)];
    const charges = [charge('PIX', 3_000, { pixEndToEndId: E2E })];
    expect(
      decideFiscalSale(
        deliveryFacts(
          { status: 'ASSIGNED', dispatchedAt: null, paymentMethod: null },
          { payments: pix, charges },
        ),
        EMITTER,
        CPF,
      ),
    ).toEqual({ kind: 'NOT_DUE', reason: 'NOT_DISPATCHED' });

    const decision = decideFiscalSale(
      deliveryFacts(
        {
          status: 'DISPATCHED',
          dispatchedAt: DISPATCHED_AT,
          paymentMethod: null,
        },
        { payments: pix, charges },
      ),
      EMITTER,
      CPF,
    );
    if (decision.kind !== 'DUE') throw new Error(decision.kind);
    expect(decision.saleAt).toEqual(DISPATCHED_AT);
    expect(decision.sale.recipient).toEqual({
      taxId: CPF,
      name: 'Maria Cliente',
      address: {
        street: 'Rua das Flores',
        number: '42',
        complement: null,
        district: 'Jardim',
        cityName: 'Sao Paulo',
        state: 'SP',
        postalCode: '01310100',
      },
    });
    expect(decision.sale.payments).toEqual([
      {
        method: 'PIX_ONLINE',
        amountCents: 3_000,
        pix: { provider: 'mercadopago', endToEndId: E2E },
      },
    ]);
  });

  it('delivery a pagar na porta: o metodo declarado entra no despacho; cartao na porta espera a baixa', () => {
    const declarado = decideFiscalSale(
      deliveryFacts({
        status: 'DISPATCHED',
        dispatchedAt: DISPATCHED_AT,
        paymentMethod: 'CASH',
      }),
      EMITTER,
      CPF,
    );
    if (declarado.kind !== 'DUE') throw new Error(declarado.kind);
    expect(declarado.sale.payments).toEqual([
      { method: 'CASH', amountCents: 3_000 },
    ]);

    for (const paymentMethod of [null, 'CREDIT_MACHINE'] as const) {
      expect(
        decideFiscalSale(
          deliveryFacts({
            status: 'DISPATCHED',
            dispatchedAt: DISPATCHED_AT,
            paymentMethod,
          }),
          EMITTER,
          CPF,
        ),
      ).toEqual({ kind: 'NOT_DUE', reason: 'AWAITS_DOOR' });
    }
  });

  it('entrega despachada sem CPF ESPERA (AWAITS_RECIPIENT), sem venda montada para o montador recusar', () => {
    const pix = [payment('PIX_ONLINE', 3_000)];
    const despachada = {
      status: 'DISPATCHED' as const,
      dispatchedAt: DISPATCHED_AT,
      paymentMethod: null,
    };
    expect(
      decideFiscalSale(
        deliveryFacts(despachada, {
          payments: pix,
          charges: [charge('PIX', 3_000, { pixEndToEndId: E2E })],
        }),
        EMITTER,
        null,
      ),
    ).toEqual({ kind: 'NOT_DUE', reason: 'AWAITS_RECIPIENT' });
    // Fechada na porta sem CPF: espera do mesmo jeito.
    const base = deliveryFacts(despachada);
    expect(
      decideFiscalSale(
        deliveryFacts(despachada, {
          bill: { ...base.bill, status: 'CLOSED', closedAt: CLOSED_AT },
          payments: [payment('CASH', 3_000)],
        }),
        EMITTER,
        null,
      ),
    ).toEqual({ kind: 'NOT_DUE', reason: 'AWAITS_RECIPIENT' });
    // A mesa sem CPF sai normalmente: o CPF so e exigido na entrega.
    expect(decideFiscalSale(facts(), EMITTER, null).kind).toBe('DUE');
  });

  it('dinheiro declarado para a porta leva o troco combinado no pedido; Pix na chave nao tem troco', () => {
    const base = deliveryFacts({
      status: 'DISPATCHED',
      dispatchedAt: DISPATCHED_AT,
      paymentMethod: 'CASH',
    });
    const comTroco = decideFiscalSale(
      deliveryFacts(
        {
          status: 'DISPATCHED',
          dispatchedAt: DISPATCHED_AT,
          paymentMethod: 'CASH',
        },
        {
          ticket: {
            ...(base.ticket as NonNullable<FiscalBillFacts['ticket']>),
            cashChangeCents: 2_000,
          },
        },
      ),
      EMITTER,
      CPF,
    );
    if (comTroco.kind !== 'DUE') throw new Error(comTroco.kind);
    expect(comTroco.sale.payments).toEqual([
      { method: 'CASH', amountCents: 3_000, changeCents: 2_000 },
    ]);

    const pixNaChave = decideFiscalSale(
      deliveryFacts(
        {
          status: 'DISPATCHED',
          dispatchedAt: DISPATCHED_AT,
          paymentMethod: 'PIX_EXTERNAL',
        },
        {
          ticket: {
            ...(base.ticket as NonNullable<FiscalBillFacts['ticket']>),
            cashChangeCents: 2_000,
          },
        },
      ),
      EMITTER,
      CPF,
    );
    if (pixNaChave.kind !== 'DUE') throw new Error(pixNaChave.kind);
    expect(pixNaChave.sale.payments).toEqual([
      { method: 'PIX_EXTERNAL', amountCents: 3_000 },
    ]);
  });

  it('o CPF na mesa vai sem endereco (endereco so na entrega)', () => {
    const decision = decideFiscalSale(
      facts({
        ticket: deliveryFacts({
          status: 'DISPATCHED',
          dispatchedAt: DISPATCHED_AT,
          paymentMethod: null,
        }).ticket,
      }),
      EMITTER,
      CPF,
    );
    if (decision.kind !== 'DUE') throw new Error(decision.kind);
    expect(decision.sale.recipient).toEqual({
      taxId: CPF,
      name: 'Maria Cliente',
      address: null,
    });
  });
});

describe('os pagamentos da nota (fiscalPayments)', () => {
  it('cada cobranca liquidada pareia UMA vez pelo trilho, valor e divisao, na ordem de criacao', () => {
    const primeiro = charge('CARD', 1_000, {
      cardBrand: 'visa',
      cardPaymentType: 'credit_card',
      authorizationCode: 'AUT001',
    });
    const segundo = charge('CARD', 1_000, {
      cardBrand: 'master',
      cardPaymentType: 'debit_card',
      authorizationCode: 'AUT002',
    });
    const result = fiscalPayments(
      [payment('CARD_ONLINE', 1_000), payment('CARD_ONLINE', 1_000)],
      [segundo, primeiro],
    );
    expect(result.map((row) => row.card?.authorizationCode)).toEqual([
      'AUT001',
      'AUT002',
    ]);
    expect(result.map((row) => row.card?.cardType)).toEqual([
      'credit_card',
      'debit',
    ]);
  });

  it('cobranca nao liquidada, de outro trilho, outro valor ou outra divisao nao vira prova', () => {
    const result = fiscalPayments(
      [payment('PIX_ONLINE', 1_000, { billSplitId: 'divisao-a' })],
      [
        charge('PIX', 1_000, {
          status: 'PENDING',
          pixEndToEndId: E2E,
          billSplitId: 'divisao-a',
        }),
        charge('CARD', 1_000, { billSplitId: 'divisao-a' }),
        charge('PIX', 999, { pixEndToEndId: E2E, billSplitId: 'divisao-a' }),
        charge('PIX', 1_000, { pixEndToEndId: E2E, billSplitId: 'divisao-b' }),
      ],
    );
    expect(result).toEqual([{ method: 'PIX_ONLINE', amountCents: 1_000 }]);
  });

  it('a Smart (TERMINAL) leva o tipo do aparelho; a Mini leva o comprovante vinculado', () => {
    const result = fiscalPayments(
      [
        payment('CARD_TERMINAL_DEBIT', 1_500),
        payment('CREDIT_MACHINE', 1_000, {
          receipt: {
            provider: 'mercadopago',
            cardType: 'credit',
            cardBrand: 'master',
            authorizationCode: 'A1B2C3',
            acquirerReference: null,
          },
        }),
      ],
      [
        charge('TERMINAL', 1_500, {
          terminalKind: 'debit',
          cardBrand: 'debvisa',
          authorizationCode: '654321',
        }),
      ],
    );
    expect(result).toEqual([
      {
        method: 'CARD_TERMINAL_DEBIT',
        amountCents: 1_500,
        card: {
          provider: 'mercadopago',
          brand: 'debvisa',
          cardType: 'debit',
          authorizationCode: '654321',
          acquirerReference: null,
        },
      },
      {
        method: 'CREDIT_MACHINE',
        amountCents: 1_000,
        card: {
          provider: 'mercadopago',
          brand: 'master',
          cardType: 'credit',
          authorizationCode: 'A1B2C3',
          acquirerReference: null,
        },
      },
    ]);
  });

  it('o estorno sai do valor; o troco so no dinheiro que ficou com valor', () => {
    const result = fiscalPayments(
      [
        payment('CASH', 2_000, { changeCents: 500, reversedCents: 500 }),
        payment('CASH', 1_000, { changeCents: 200, reversedCents: 1_000 }),
        payment('PIX_EXTERNAL', 800, { changeCents: 100 }),
      ],
      [],
    );
    expect(result).toEqual([
      { method: 'CASH', amountCents: 1_500, changeCents: 500 },
      { method: 'CASH', amountCents: 0 },
      { method: 'PIX_EXTERNAL', amountCents: 800 },
    ]);
  });
});

describe('as linhas sem item na nota (fiscalLines)', () => {
  const catalog = { taxRegime: 1, categories: [], products: [] };
  const line = (name: string) => ({
    orderItemId: null,
    productId: null,
    name,
    quantity: 1,
    totalCents: 300,
  });

  it('so a taxa de entrega e taxa; o acrescimo do painel vai como outros valores', () => {
    expect(
      fiscalLines(
        [
          line('Taxa de entrega'),
          line('Embalagem'),
          line('Outros valores do canal'),
        ],
        catalog,
      ).map((row) => row.kind),
    ).toEqual(['DELIVERY_FEE', 'RESIDUAL', 'RESIDUAL']);
  });
});
