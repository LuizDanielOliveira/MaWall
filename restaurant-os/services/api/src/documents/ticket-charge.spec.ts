import { OrderChannel, OrderOrigin } from '@prisma/client';
import { alignCourierWithCharge, loadTicketCharge } from './ticket-charge';
import type {
  CourierSlip,
  DocumentEnvelope,
  TicketChargeFull,
  TicketDocumentData,
} from './documents.types';
import { renderEnvelopeToEscPos } from '../printing/escpos-documents';
import { encodeCp860 } from '../printing/escpos-encoder';

/*
 * VALORES E PAGAMENTO NA COMANDA (06/11/2026). O dono da Caserita: "a comanda
 * de pedido balcao, ou retirada ou entrega ate feito manualmente, nao tem os
 * valores ... precisa ser bem elaborada".
 */

type Line = [string | null, string, number, number];
const bill = (
  lines: Line[],
  opts: { discount?: number; paid?: number; payments?: unknown[] } = {},
) => {
  const subtotal = lines.reduce((sum, line) => sum + line[3], 0);
  return {
    subtotalCents: subtotal,
    discountCents: opts.discount ?? 0,
    totalCents: subtotal - (opts.discount ?? 0),
    paidCents: opts.paid ?? 0,
    items: lines.map(([orderItemId, nameSnapshot, quantity, totalCents]) => ({
      orderItemId,
      nameSnapshot,
      quantity,
      totalCents,
    })),
    payments: opts.payments ?? [],
  };
};

function reader(
  db: {
    first?: { id: string; type: string } | null;
    bill?: unknown;
    link?: unknown;
    delivery?: unknown;
  } = {},
) {
  return {
    kitchenTicket: {
      findFirst: jest.fn(async () =>
        db.first === undefined
          ? { id: 'ticket-1', kitchenStation: { type: 'KITCHEN' } }
          : db.first === null
            ? null
            : { id: db.first.id, kitchenStation: { type: db.first.type } },
      ),
    },
    bill: { findFirst: jest.fn(async () => db.bill ?? null) },
    publicOrderTicket: { findFirst: jest.fn(async () => db.link ?? null) },
    deliveryOrder: { findFirst: jest.fn(async () => db.delivery ?? null) },
  };
}

const order = (
  origin: OrderOrigin,
  channel: OrderChannel,
  subtotalCents = 7000,
  totalCents = 7000,
) => ({ id: 'order-1', origin, channel, subtotalCents, totalCents });

async function charge(
  r: ReturnType<typeof reader>,
  o: ReturnType<typeof order>,
  extra: Partial<Parameters<typeof loadTicketCharge>[1]> = {},
) {
  return loadTicketCharge(r as never, {
    tenantId: 'tenant-1',
    ticketId: 'ticket-1',
    ticketItemCount: 1,
    order: o,
    ...extra,
  });
}

const full = (value: unknown) => value as TicketChargeFull;

describe('loadTicketCharge', () => {
  it('a mesa nao tem valores na comanda (a conta da mesa e outro papel)', async () => {
    const r = reader({ bill: bill([['i1', 'X', 1, 1000]]) });
    expect(
      await charge(r, order(OrderOrigin.INTERNAL, OrderChannel.DINE_IN)),
    ).toBeNull();
    expect(r.bill.findFirst).not.toHaveBeenCalled();
  });

  it('balcao pago no caixa: PAGO, com a forma registrada e o subtotal sem as taxas', async () => {
    const c = full(
      await charge(
        reader({
          bill: bill(
            [
              ['i1', 'X-Salada', 1, 2890],
              ['i2', 'Onion Rings', 1, 900],
            ],
            {
              paid: 3790,
              payments: [
                {
                  method: 'CASH',
                  amountCents: 3790,
                  tenderedCents: 5000,
                  changeCents: 1210,
                },
              ],
            },
          ),
        }),
        order(OrderOrigin.INTERNAL, OrderChannel.COUNTER, 3790, 3790),
        { ticketItemCount: 2 },
      ),
    );
    expect(c).toMatchObject({
      kind: 'FULL',
      orderItemCount: 2,
      otherTicketItems: 0,
      subtotalCents: 3790,
      extras: [],
      totalCents: 3790,
      dueCents: 0,
      status: 'PAID',
      paidLabel: null,
      paidMethods: ['CASH'],
    });
  });

  it('retirada a cobrar sem forma registrada: COBRAR o total, forma desconhecida', async () => {
    const c = full(
      await charge(
        reader({ bill: bill([['i1', 'Pizza', 1, 7000]]) }),
        order(OrderOrigin.INTERNAL, OrderChannel.TAKEAWAY),
      ),
    );
    expect(c).toMatchObject({
      status: 'TO_CHARGE',
      dueCents: 7000,
      method: 'UNKNOWN',
      cashTenderedCents: null,
      cashChangeCents: null,
    });
  });

  /*
   * A FORMA ESCOLHIDA NO PAINEL (07/11/2026). O dono: "em criar pedidos, tanto
   * balcao, retirada e principalmente entrega, nao tem como colocar opcao de
   * pagamento, dai nao sai opcao de pagamento em lugar nenhum, principalmente
   * na comanda". O pedido do painel agora guarda a forma no proprio pedido.
   */
  it('balcao e retirada do painel: a forma escolhida sai na comanda', async () => {
    for (const [intent, method] of [
      ['CARD_ON_DELIVERY', 'CARD'],
      ['PIX_ON_DELIVERY', 'PIX'],
      ['VOUCHER_ON_DELIVERY', 'VOUCHER'],
    ] as const) {
      const c = full(
        await charge(reader({ bill: bill([['i1', 'Pizza', 1, 7000]]) }), {
          ...order(OrderOrigin.INTERNAL, OrderChannel.TAKEAWAY),
          paymentIntent: intent,
          cashTenderedCents: null,
        } as never),
      );
      expect(c).toMatchObject({
        status: 'TO_CHARGE',
        dueCents: 7000,
        method,
        cashTenderedCents: null,
        cashChangeCents: null,
      });
    }
  });

  it('entrega do painel em dinheiro escolhida na criacao: "paga com" e troco sobre o total com a taxa', async () => {
    const c = full(
      await charge(
        reader({
          bill: bill([
            ['i1', 'Pizza', 1, 7000],
            [null, 'Taxa de entrega', 1, 1000],
          ]),
          // A corrida grava CASH pela mesma regra do link, sem valor recebido.
          delivery: {
            deliveryFeeCents: 1000,
            totalCents: 8000,
            paymentStatus: 'PENDING',
            paymentMethod: 'CASH',
            amountReceivedCents: null,
            changeCents: 0,
          },
        }),
        {
          ...order(OrderOrigin.INTERNAL, OrderChannel.DELIVERY, 7000, 8000),
          paymentIntent: 'CASH_ON_DELIVERY',
          cashTenderedCents: 10000,
        } as never,
      ),
    );
    expect(c).toMatchObject({
      totalCents: 8000,
      status: 'TO_CHARGE',
      method: 'CASH',
      cashTenderedCents: 10000,
      cashChangeCents: 2000,
    });
  });

  it('entrega do painel no cartao: a comanda diz cartao, nao "confirmar com a loja"', async () => {
    const c = full(
      await charge(
        reader({
          bill: bill([['i1', 'Pizza', 1, 7000]]),
          // Cartao nao vai para a corrida: so o comprovante diz credito/debito.
          delivery: {
            deliveryFeeCents: 0,
            totalCents: 7000,
            paymentStatus: 'PENDING',
            paymentMethod: null,
            amountReceivedCents: null,
            changeCents: 0,
          },
        }),
        {
          ...order(OrderOrigin.INTERNAL, OrderChannel.DELIVERY),
          paymentIntent: 'CARD_ON_DELIVERY',
          cashTenderedCents: null,
        } as never,
      ),
    );
    expect(c).toMatchObject({ status: 'TO_CHARGE', method: 'CARD' });
  });

  it('dinheiro "leva contado": sem paga-com nem troco; nota menor que o que falta tambem nao inventa troco', async () => {
    const contado = full(
      await charge(reader({ bill: bill([['i1', 'Pizza', 1, 7000]]) }), {
        ...order(OrderOrigin.INTERNAL, OrderChannel.COUNTER),
        paymentIntent: 'CASH_ON_DELIVERY',
        cashTenderedCents: null,
      } as never),
    );
    expect(contado).toMatchObject({
      method: 'CASH',
      cashTenderedCents: null,
      cashChangeCents: null,
    });
    // O pedido foi editado e ficou maior que a nota combinada.
    const curta = full(
      await charge(reader({ bill: bill([['i1', 'Pizza', 1, 12000]]) }), {
        ...order(OrderOrigin.INTERNAL, OrderChannel.COUNTER, 12000, 12000),
        paymentIntent: 'CASH_ON_DELIVERY',
        cashTenderedCents: 10000,
      } as never),
    );
    expect(curta).toMatchObject({
      method: 'CASH',
      cashTenderedCents: null,
      cashChangeCents: null,
    });
  });

  it('a forma do painel nao vale para pedido do link nem do iFood', async () => {
    const c = full(
      await charge(
        reader({
          bill: bill([['i1', 'Pizza', 1, 7000]]),
          link: {
            paymentIntent: 'PIX_ON_DELIVERY',
            cashTenderedCents: null,
            cashChangeCents: null,
            subtotalCents: 7000,
            deliveryFeeCents: 0,
            discountCents: 0,
            totalCents: 7000,
            coupon: null,
          },
        }),
        {
          ...order(OrderOrigin.PUBLIC_LINK, OrderChannel.TAKEAWAY),
          paymentIntent: 'CASH_ON_DELIVERY',
          cashTenderedCents: 10000,
        } as never,
      ),
    );
    expect(c).toMatchObject({ method: 'PIX', cashTenderedCents: null });
  });

  it('entrega do painel em dinheiro: taxa como linha propria e troco sobre o que falta', async () => {
    const c = full(
      await charge(
        reader({
          bill: bill([
            ['i1', 'Pizza', 1, 7000],
            ['i2', 'Coca', 1, 1400],
            [null, 'Taxa de entrega', 1, 1000],
          ]),
          delivery: {
            deliveryFeeCents: 1000,
            totalCents: 9400,
            paymentStatus: 'PENDING',
            paymentMethod: 'CASH',
            amountReceivedCents: 10000,
            changeCents: 0,
          },
        }),
        order(OrderOrigin.INTERNAL, OrderChannel.DELIVERY, 8400, 9400),
      ),
    );
    expect(c).toMatchObject({
      subtotalCents: 8400,
      extras: [{ label: 'Taxa de entrega', cents: 1000 }],
      totalCents: 9400,
      orderItemCount: 2,
      otherTicketItems: 1,
      status: 'TO_CHARGE',
      method: 'CASH',
      cashTenderedCents: 10000,
      cashChangeCents: 600,
    });
  });

  it('taxa trocada para Gratis: TAXA DE ENTREGA (CORTESIA) 0,00 e quem aprovou, no papel', async () => {
    const c = full(
      await charge(
        reader({
          bill: bill([
            ['i1', 'Pizza', 1, 7000],
            ['i2', 'Coca', 1, 1400],
          ]),
          delivery: {
            deliveryFeeCents: 0,
            totalCents: 8400,
            paymentStatus: 'PENDING',
            paymentMethod: 'CASH',
            amountReceivedCents: null,
            changeCents: 0,
            feeOverrideReason: 'CORTESIA',
            feeOverrideNote: null,
            feeApprovedByName: 'Marcos',
          },
        }),
        order(OrderOrigin.INTERNAL, OrderChannel.DELIVERY, 8400, 8400),
      ),
    );
    expect(c).toMatchObject({
      subtotalCents: 8400,
      extras: [{ label: 'TAXA DE ENTREGA (CORTESIA)', cents: 0 }],
      totalCents: 8400,
      approvedBy: ['MARCOS'],
    });
  });

  it('taxa trocada para Metade: a linha da taxa com o motivo, sem linha extra', async () => {
    const c = full(
      await charge(
        reader({
          bill: bill([
            ['i1', 'Pizza', 1, 7000],
            [null, 'Taxa de entrega', 1, 400],
          ]),
          delivery: {
            deliveryFeeCents: 400,
            totalCents: 7400,
            paymentStatus: 'PENDING',
            paymentMethod: 'CASH',
            amountReceivedCents: null,
            changeCents: 0,
            feeOverrideReason: 'CLIENTE_FREQUENTE',
            feeOverrideNote: null,
            feeApprovedByName: null,
          },
        }),
        order(OrderOrigin.INTERNAL, OrderChannel.DELIVERY, 7000, 7400),
      ),
    );
    expect(c.extras).toEqual([
      { label: 'TAXA DE ENTREGA (CLIENTE FREQUENTE)', cents: 400 },
    ]);
  });

  it('link com Pix online: PAGO mesmo antes de a cobranca cair na conta, e cupom pelo codigo', async () => {
    const c = full(
      await charge(
        reader({
          bill: bill(
            [
              ['i1', 'Pizza', 1, 5200],
              [null, 'Taxa de entrega', 1, 1000],
            ],
            { discount: 520 },
          ),
          link: {
            paymentIntent: 'PIX_ONLINE',
            cashTenderedCents: null,
            cashChangeCents: null,
            subtotalCents: 5200,
            deliveryFeeCents: 1000,
            discountCents: 520,
            totalCents: 5680,
            coupon: { code: 'BEMVINDO10' },
          },
        }),
        order(OrderOrigin.PUBLIC_LINK, OrderChannel.DELIVERY, 5200, 5680),
      ),
    );
    expect(c).toMatchObject({
      discountCents: 520,
      discountLabel: 'cupom BEMVINDO10',
      totalCents: 5680,
      dueCents: 0,
      status: 'PAID',
      paidLabel: 'Pago online no cardápio digital',
    });
  });

  it('link em dinheiro: o troco e recalculado sobre o que falta, nao copiado', async () => {
    const c = full(
      await charge(
        reader({
          bill: bill([['i1', 'Pizza', 1, 6600]], {
            paid: 1000,
            payments: [
              {
                method: 'PIX_EXTERNAL',
                amountCents: 1000,
                tenderedCents: 0,
                changeCents: 0,
              },
            ],
          }),
          link: {
            paymentIntent: 'CASH_ON_DELIVERY',
            cashTenderedCents: 10000,
            cashChangeCents: 3400,
            subtotalCents: 6600,
            deliveryFeeCents: 0,
            discountCents: 0,
            totalCents: 6600,
            coupon: null,
          },
        }),
        order(OrderOrigin.PUBLIC_LINK, OrderChannel.TAKEAWAY, 6600, 6600),
      ),
    );
    expect(c).toMatchObject({
      paidCents: 1000,
      dueCents: 5600,
      status: 'TO_CHARGE',
      method: 'CASH',
      cashTenderedCents: 10000,
      cashChangeCents: 4400,
    });
  });

  it('iFood pre-pago: PAGO no app; iFood em dinheiro: troco a partir do "troco para"', async () => {
    const r = reader({ bill: bill([['i1', 'Pizza', 1, 6200]]) });
    const o = order(OrderOrigin.IFOOD, OrderChannel.DELIVERY, 6200, 6200);
    expect(
      full(
        await charge(r, o, {
          channelPayment: [
            {
              method: 'CREDIT',
              brand: 'VISA',
              prepaid: true,
              changeForCents: null,
            },
          ],
        }),
      ),
    ).toMatchObject({ status: 'PAID', paidLabel: 'Pago no app do iFood' });
    expect(
      full(
        await charge(r, o, {
          channelPayment: [
            {
              method: 'CASH',
              brand: null,
              prepaid: false,
              changeForCents: 10000,
            },
          ],
          channelBenefits: [
            { valueCents: 0, sponsor: 'IFOOD', description: null },
          ],
        }),
      ),
    ).toMatchObject({
      status: 'TO_CHARGE',
      method: 'CASH',
      cashTenderedCents: 10000,
      cashChangeCents: 3800,
      discountLabel: 'cupom iFood',
    });
  });

  it('so a PRIMEIRA comanda leva os valores; a outra diz em qual papel estao', async () => {
    const r = reader({ first: { id: 'abcdef12-bar', type: 'BAR' } });
    expect(
      await charge(r, order(OrderOrigin.INTERNAL, OrderChannel.TAKEAWAY)),
    ).toEqual({ kind: 'ELSEWHERE', ticketCode: 'B-ABCDEF' });
    expect(r.bill.findFirst).not.toHaveBeenCalled();
  });

  it('sem conta: usa os totais do proprio pedido', async () => {
    expect(
      full(
        await charge(
          reader(),
          order(OrderOrigin.INTERNAL, OrderChannel.COUNTER, 4000, 4000),
        ),
      ),
    ).toMatchObject({
      subtotalCents: 4000,
      totalCents: 4000,
      status: 'TO_CHARGE',
      dueCents: 4000,
    });
  });

  it('nunca lanca: erro de leitura vira comanda sem valores', async () => {
    const r = reader();
    r.bill.findFirst.mockRejectedValueOnce(new Error('db'));
    await expect(
      charge(r, order(OrderOrigin.INTERNAL, OrderChannel.TAKEAWAY)),
    ).resolves.toBeNull();
  });
});

describe('alignCourierWithCharge — a via diz o mesmo que a comanda', () => {
  const courier: CourierSlip = {
    orderCode: '#D-1',
    itemCount: 2,
    source: 'STORE',
    customerName: 'Mariana',
    customerPhone: null,
    address: {
      line: 'Rua X, 1',
      complement: null,
      district: null,
      city: null,
      reference: null,
    },
    latitude: null,
    longitude: null,
    distanceMeters: null,
    customerNote: null,
    payment: {
      kind: 'UNKNOWN',
      totalCents: 9400,
      cashTenderedCents: null,
      cashChangeCents: null,
    },
  };
  const base: TicketChargeFull = {
    kind: 'FULL',
    orderItemCount: 2,
    otherTicketItems: 0,
    subtotalCents: 8400,
    extras: [{ label: 'Taxa de entrega', cents: 1000 }],
    discountCents: 0,
    discountLabel: null,
    totalCents: 9400,
    paidCents: 0,
    dueCents: 9400,
    status: 'TO_CHARGE',
    paidLabel: null,
    paidMethods: [],
    method: 'CASH',
    cashTenderedCents: 10000,
    cashChangeCents: 600,
  };

  it('entrega paga no caixa antes de sair: a via diz JA ESTA PAGO, pago na loja', () => {
    const aligned = alignCourierWithCharge(courier, {
      ...base,
      paidCents: 9400,
      dueCents: 0,
      status: 'PAID',
      paidMethods: ['PIX_EXTERNAL'],
      method: null,
      cashTenderedCents: null,
      cashChangeCents: null,
    });
    expect(aligned.payment.kind).toBe('PREPAID');
    expect(aligned.paidLabel).toBe('Pago na loja');
  });

  it('a cobrar: a via cobra o que falta, com a mesma forma e o mesmo troco', () => {
    expect(alignCourierWithCharge(courier, base).payment).toEqual({
      kind: 'CASH',
      totalCents: 9400,
      cashTenderedCents: 10000,
      cashChangeCents: 600,
    });
  });

  it('sem valores (ou outra comanda), a via fica como veio', () => {
    expect(alignCourierWithCharge(courier, null)).toBe(courier);
    expect(
      alignCourierWithCharge(courier, { kind: 'ELSEWHERE', ticketCode: 'K-1' }),
    ).toBe(courier);
  });
});

describe('valores no papel', () => {
  const { decodeEscPos } =
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require('../../../../apps/desktop/src/security.cjs') as {
      decodeEscPos: (base64: string, role: string) => Buffer;
    };
  const latin = (value: string) =>
    Buffer.from(encodeCp860(value)).toString('latin1');

  function envelope(
    chargeValue: TicketDocumentData['charge'],
  ): DocumentEnvelope {
    const data: TicketDocumentData = {
      ticketCode: 'K-6D6DE2',
      station: 'Cozinha',
      table: '#D-6D6DE2',
      orderCode: '#D-6D6DE2',
      attendant: 'Caique',
      origin: 'INTERNAL',
      channelType: 'DELIVERY',
      customerName: 'Mariana Lopes',
      sentAt: '2026-11-06T22:40:00.000Z',
      itemCount: 2,
      items: [
        {
          quantity: 1,
          name: 'Pizza Tradicional Grande (8 pedaços)',
          notes: null,
          totalCents: 7000,
          modifiers: [
            {
              group: 'Massa e borda',
              name: 'Borda de catupiry',
              priceCents: 800,
            },
          ],
          flavors: [
            { portion: '1/2', name: 'Calabresa' },
            { portion: '1/2', name: 'Portuguesa' },
          ],
        },
        {
          quantity: 1,
          name: 'Coca-Cola 2 litros',
          notes: null,
          totalCents: 1400,
          modifiers: [],
        },
      ],
      ...(chargeValue ? { charge: chargeValue } : {}),
    };
    return {
      type: 'KITCHEN_TICKET',
      title: 'Comanda Cozinha',
      issuedAt: '2026-11-06T22:41:00.000Z',
      layout: 'thermal-80mm',
      branch: {
        name: 'Dom Vitorio',
        timezone: 'America/Sao_Paulo',
        currency: 'BRL',
        locale: 'pt-BR',
      },
      footer: [],
      data,
    };
  }

  /** Colunas que cada linha ocupa no papel (letra dupla conta em dobro). */
  function widths(bytes: Uint8Array): number[] {
    const out: number[] = [];
    let big = false;
    let cols = 0;
    for (let i = 0; i < bytes.length; i++) {
      const b = bytes[i];
      if (b === 0x1b) {
        const c = bytes[++i];
        if (c !== 0x40) i++;
        continue;
      }
      if (b === 0x1d) {
        const c = bytes[++i];
        const p = bytes[++i];
        if (c === 0x21) big = p === 0x11;
        if (c === 0x56) i++;
        continue;
      }
      if (b === 0x0a) {
        out.push(cols);
        cols = 0;
        continue;
      }
      cols += big ? 2 : 1;
    }
    return out;
  }

  const sample: TicketChargeFull = {
    kind: 'FULL',
    orderItemCount: 2,
    otherTicketItems: 0,
    subtotalCents: 8400,
    extras: [{ label: 'Taxa de entrega', cents: 1000 }],
    discountCents: 0,
    discountLabel: null,
    totalCents: 9400,
    paidCents: 0,
    dueCents: 9400,
    status: 'TO_CHARGE',
    paidLabel: null,
    paidMethods: [],
    method: 'CASH',
    cashTenderedCents: 10000,
    cashChangeCents: 600,
  };

  it('preco em cada item, adicional da borda, subtotal, taxa, TOTAL e o troco', () => {
    const bytes = renderEnvelopeToEscPos(envelope(sample));
    const text = Buffer.from(bytes).toString('latin1');
    expect(text).toMatch(/1x Pizza Tradicional Grande \(8\s+R\$ 70,00/);
    expect(text).toMatch(/Borda de\s+\+R\$ 8,00/);
    expect(text).toMatch(/1x Coca-Cola 2 litros\s+R\$ 14,00/);
    expect(text).toContain('VALORES E PAGAMENTO');
    expect(text).toMatch(/Subtotal \(2 itens\)\s+R\$ 84,00/);
    expect(text).toMatch(/Taxa de entrega\s+R\$ 10,00/);
    expect(text).toMatch(/TOTAL\s+R\$ 94,00/);
    expect(text).toContain('COBRAR R$ 94,00');
    expect(text).toMatch(/Cliente paga com\s+R\$ 100,00/);
    expect(text).toMatch(/LEVAR TROCO DE\s+R\$ 6,00/);
    // A contagem ja esta no titulo e no subtotal.
    expect(text).not.toContain('Total de itens');
    expect(Math.max(...widths(bytes))).toBeLessThanOrEqual(42);
  });

  it('pago: PAGO e NAO COBRAR, com de onde veio o pago', () => {
    const text = Buffer.from(
      renderEnvelopeToEscPos(
        envelope({
          ...sample,
          status: 'PAID',
          paidCents: 9400,
          dueCents: 0,
          paidMethods: ['CASH', 'PIX_EXTERNAL'],
          method: null,
          cashTenderedCents: null,
          cashChangeCents: null,
        }),
      ),
    ).toString('latin1');
    expect(text).toContain('PAGO');
    expect(text).toContain(latin('NÃO COBRAR NADA DO CLIENTE'));
    expect(text).toContain('Pago na loja: Dinheiro + Pix externo');
    expect(text).not.toContain('COBRAR R$');
  });

  it('outra comanda do pedido: so diz onde estao os valores, sem precos de pedido', () => {
    const text = Buffer.from(
      renderEnvelopeToEscPos(
        envelope({ kind: 'ELSEWHERE', ticketCode: 'K-D9E4A6' }),
      ),
    ).toString('latin1');
    expect(text).toContain('Valores e pagamento na comanda K-D9E4A6');
    expect(text).not.toContain('TOTAL');
    expect(text).not.toContain('COBRAR');
  });

  it('a mesa (sem valores) continua sem preco e com "Total de itens"', () => {
    const text = Buffer.from(
      renderEnvelopeToEscPos(envelope(undefined)),
    ).toString('latin1');
    expect(text).not.toContain('R$');
    expect(text).toContain('Total de itens');
  });

  it.each(['kitchen', 'bar'])(
    'passa no validador do MaWall Desktop instalado (%s)',
    (role) => {
      for (const value of [
        sample,
        { ...sample, status: 'PAID' as const, dueCents: 0 },
        { kind: 'ELSEWHERE' as const, ticketCode: 'K-1' },
      ]) {
        const bytes = renderEnvelopeToEscPos(envelope(value));
        expect(() =>
          decodeEscPos(Buffer.from(bytes).toString('base64'), role),
        ).not.toThrow();
      }
    },
  );
});
