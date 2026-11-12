import {
  OrderChannel,
  OrderOrigin,
  PaymentChargeRail,
  PublicOrderPaymentIntent,
} from '@prisma/client';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  REFUND_ATTEMPT_PREFIX,
  REFUND_UNSETTLED_PREFIX,
} from '../payments/payment-attention.query';
import {
  LEGACY_REFUND_ATTEMPT_PREFIX,
  LEGACY_REFUND_UNSETTLED_PREFIX,
  linkPaymentOf,
  loadOnlinePaid,
  loadOrderLinkPayments,
  loadTicketOnlinePaid,
  onlineRailOf,
} from './order-link-payment';

/**
 * O PAGAMENTO DO LINK NA LISTA, NO DETALHE E NA FILA (Onda 2, PR S2), sem
 * banco: a forma e o "paga com" saem do ticket, "pago online" so com cobranca
 * do trilho certo PAID/SETTLED que cobre o total, e a pagina custa um numero
 * FIXO de consultas, escopadas. A prova com Postgres esta em
 * `public-store/pagamento-do-link-no-pedido.integration.spec.ts`.
 */

const scope = { tenantId: 'tenant-1', branchId: 'branch-1' };

/** Um no do `where` (so o que as provas leem). */
type WhereNode = {
  OR?: WhereNode[];
  AND?: WhereNode[];
  [key: string]: unknown;
};

/** O 1o argumento da chamada `call` de um jest.fn, tipado (`mock.calls` e any). */
function whereOf(mock: jest.Mock, call = 0): WhereNode {
  return (mock.mock.calls as unknown as Array<[{ where: WhereNode }]>)[call][0]
    .where;
}

function charge(
  target: { ticket?: string; bill?: string },
  rail: PaymentChargeRail,
  amountCents: number,
) {
  return {
    publicOrderTicketId: target.ticket ?? null,
    billId: target.bill ?? null,
    rail,
    amountCents,
  };
}

function ticket(
  id: string,
  paymentIntent: PublicOrderPaymentIntent,
  extra: {
    orderId?: string | null;
    cashTenderedCents?: number | null;
    totalCents?: number;
  } = {},
) {
  return {
    id,
    orderId: extra.orderId ?? null,
    paymentIntent,
    cashTenderedCents: extra.cashTenderedCents ?? null,
    totalCents: extra.totalCents ?? 6490,
  };
}

describe('linkPaymentOf e onlineRailOf (puros)', () => {
  it('dinheiro leva o "paga com"; online diz pago ou nao; porta tem onlinePaid null', () => {
    expect(
      linkPaymentOf(
        {
          paymentIntent: PublicOrderPaymentIntent.CASH_ON_DELIVERY,
          cashTenderedCents: 10000,
        },
        false,
      ),
    ).toEqual({
      paymentIntent: 'CASH_ON_DELIVERY',
      cashTenderedCents: 10000,
      onlinePaid: null,
    });
    expect(
      linkPaymentOf(
        {
          paymentIntent: PublicOrderPaymentIntent.CASH_ON_DELIVERY,
          cashTenderedCents: null,
        },
        true,
      ),
    ).toEqual({
      paymentIntent: 'CASH_ON_DELIVERY',
      cashTenderedCents: null,
      onlinePaid: null,
    });
    // "Paga com" fora do dinheiro nunca sai (a tela nao calcula troco disso).
    expect(
      linkPaymentOf(
        {
          paymentIntent: PublicOrderPaymentIntent.CARD_ON_DELIVERY,
          cashTenderedCents: 5000,
        },
        false,
      ),
    ).toEqual({
      paymentIntent: 'CARD_ON_DELIVERY',
      cashTenderedCents: null,
      onlinePaid: null,
    });
    expect(
      linkPaymentOf(
        {
          paymentIntent: PublicOrderPaymentIntent.PIX_ONLINE,
          cashTenderedCents: null,
        },
        true,
      ).onlinePaid,
    ).toBe(true);
    expect(
      linkPaymentOf(
        {
          paymentIntent: PublicOrderPaymentIntent.CARD_ONLINE,
          cashTenderedCents: null,
        },
        false,
      ).onlinePaid,
    ).toBe(false);
  });

  it('so Pix e cartao no link tem trilho online', () => {
    expect(onlineRailOf(PublicOrderPaymentIntent.PIX_ONLINE)).toBe('PIX');
    expect(onlineRailOf(PublicOrderPaymentIntent.CARD_ONLINE)).toBe('CARD');
    for (const intent of [
      PublicOrderPaymentIntent.CASH_ON_DELIVERY,
      PublicOrderPaymentIntent.CARD_ON_DELIVERY,
      PublicOrderPaymentIntent.PIX_ON_DELIVERY,
      PublicOrderPaymentIntent.VOUCHER_ON_DELIVERY,
    ]) {
      expect(onlineRailOf(intent)).toBeNull();
    }
  });
});

describe('loadOnlinePaid: o que conta como pago online', () => {
  const target = (
    ticketId: string,
    paymentIntent: PublicOrderPaymentIntent,
    billId: string | null = null,
  ) => ({ ticketId, billId, paymentIntent, totalCents: 6490 });

  it('trilho certo, valor cheio, no ticket ou na conta do pedido', async () => {
    const findMany = jest
      .fn()
      .mockResolvedValue([
        charge({ ticket: 'pix-no-ticket' }, PaymentChargeRail.PIX, 6490),
        charge({ bill: 'conta-migrada' }, PaymentChargeRail.CARD, 6490),
        charge({ ticket: 'trilho-errado' }, PaymentChargeRail.CARD, 6490),
        charge({ bill: 'conta-parcial' }, PaymentChargeRail.PIX, 2000),
      ]);

    const prisma = { paymentCharge: { findMany } };
    const paid = await loadOnlinePaid(prisma, scope, [
      target('pix-no-ticket', PublicOrderPaymentIntent.PIX_ONLINE),
      target(
        'cartao-aceito',
        PublicOrderPaymentIntent.CARD_ONLINE,
        'conta-migrada',
      ),
      target('trilho-errado', PublicOrderPaymentIntent.PIX_ONLINE),
      target(
        'pix-parcial-no-painel',
        PublicOrderPaymentIntent.PIX_ONLINE,
        'conta-parcial',
      ),
      target('pix-pendente', PublicOrderPaymentIntent.PIX_ONLINE),
      target('dinheiro', PublicOrderPaymentIntent.CASH_ON_DELIVERY),
    ]);

    expect(Object.fromEntries(paid)).toEqual({
      'pix-no-ticket': true,
      'cartao-aceito': true,
      'trilho-errado': false,
      'pix-parcial-no-painel': false,
      'pix-pendente': false,
    });
    expect(findMany).toHaveBeenCalledTimes(1);
    const where = whereOf(findMany);
    expect(where).toMatchObject({
      ...scope,
      status: { in: ['PAID', 'SETTLED'] },
      rail: { in: ['PIX', 'CARD'] },
      refundIntent: { is: null },
    });
    expect(where.OR).toEqual([
      {
        publicOrderTicketId: {
          in: [
            'pix-no-ticket',
            'cartao-aceito',
            'trilho-errado',
            'pix-parcial-no-painel',
            'pix-pendente',
          ],
        },
      },
      { billId: { in: ['conta-migrada', 'conta-parcial'] } },
    ]);
  });

  it('o estorno antigo (marcador em settleError, sem RefundIntent) fica fora, e a linha limpa fica dentro', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const prisma = { paymentCharge: { findMany } };
    await loadOnlinePaid(prisma, scope, [
      target('pix', PublicOrderPaymentIntent.PIX_ONLINE),
    ]);

    // Os prefixos sao os de `payment-attention.query.ts` (cuja spec os confere
    // contra `payment-charges.service.ts`), e o nulo tem ramo proprio: sem
    // ele, NOT (null LIKE ...) tiraria a cobranca sem marcador.
    expect(whereOf(findMany).AND).toEqual([
      {
        OR: [
          { settleError: null },
          {
            NOT: [
              { settleError: { startsWith: REFUND_ATTEMPT_PREFIX } },
              { settleError: { startsWith: REFUND_UNSETTLED_PREFIX } },
            ],
          },
        ],
      },
    ]);
    expect(REFUND_ATTEMPT_PREFIX).toBe('REFUND_ATTEMPT:');
    expect(REFUND_UNSETTLED_PREFIX).toBe('REFUND_UNSETTLED:');
  });

  it('a copia dos marcadores e igual a original, e o modulo so importa do Prisma', () => {
    // A copia existe para o modulo nao importar de `payments/`: esse import
    // fecha um ciclo (cobrancas -> contas -> pedidos -> aqui -> cobrancas) e a
    // API nao sobe. As duas metades sao medidas: o valor e o import.
    expect(LEGACY_REFUND_ATTEMPT_PREFIX).toBe(REFUND_ATTEMPT_PREFIX);
    expect(LEGACY_REFUND_UNSETTLED_PREFIX).toBe(REFUND_UNSETTLED_PREFIX);

    const source = readFileSync(
      join(__dirname, 'order-link-payment.ts'),
      'utf8',
    );
    const imports = [...source.matchAll(/from\s+'([^']+)'/g)].map((m) => m[1]);
    expect(imports).toEqual(['@prisma/client']);
  });

  it('nenhum ticket online: nenhuma consulta', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const prisma = { paymentCharge: { findMany } };
    const paid = await loadOnlinePaid(prisma, scope, [
      target('dinheiro', PublicOrderPaymentIntent.CASH_ON_DELIVERY),
      target('vale', PublicOrderPaymentIntent.VOUCHER_ON_DELIVERY),
    ]);
    expect(paid.size).toBe(0);
    expect(findMany).not.toHaveBeenCalled();
  });
});

describe('loadOrderLinkPayments: a pagina de pedidos', () => {
  function fakePrisma(
    tickets: Array<ReturnType<typeof ticket>>,
    charges: Array<ReturnType<typeof charge>> = [],
  ) {
    return {
      publicOrderTicket: { findMany: jest.fn().mockResolvedValue(tickets) },
      paymentCharge: { findMany: jest.fn().mockResolvedValue(charges) },
    };
  }

  const order = (
    id: string,
    origin: OrderOrigin,
    channel: OrderChannel = OrderChannel.DELIVERY,
  ) => ({ id, origin, channel, bill: { id: `conta-${id}` } });

  it('so os pedidos do link fora da mesa vao a consulta, escopada; forma, troco e pago', async () => {
    const prisma = fakePrisma(
      [
        ticket('t-dinheiro', PublicOrderPaymentIntent.CASH_ON_DELIVERY, {
          orderId: 'dinheiro',
          cashTenderedCents: 10000,
        }),
        ticket('t-pix', PublicOrderPaymentIntent.PIX_ONLINE, {
          orderId: 'pix-pago',
        }),
        ticket('t-pix-pendente', PublicOrderPaymentIntent.PIX_ONLINE, {
          orderId: 'pix-pendente',
        }),
      ],
      [charge({ bill: 'conta-pix-pago' }, PaymentChargeRail.PIX, 6490)],
    );

    const result = await loadOrderLinkPayments(prisma, scope, [
      order('dinheiro', OrderOrigin.PUBLIC_LINK),
      order('pix-pago', OrderOrigin.PUBLIC_LINK, OrderChannel.TAKEAWAY),
      order('pix-pendente', OrderOrigin.PUBLIC_LINK),
      order('mesa-do-link', OrderOrigin.PUBLIC_LINK, OrderChannel.DINE_IN),
      order('balcao', OrderOrigin.INTERNAL, OrderChannel.COUNTER),
      order('ifood', OrderOrigin.IFOOD),
      order('sem-ticket', OrderOrigin.PUBLIC_LINK),
    ]);

    expect(Object.fromEntries(result)).toEqual({
      dinheiro: {
        paymentIntent: 'CASH_ON_DELIVERY',
        cashTenderedCents: 10000,
        onlinePaid: null,
      },
      'pix-pago': {
        paymentIntent: 'PIX_ONLINE',
        cashTenderedCents: null,
        onlinePaid: true,
      },
      'pix-pendente': {
        paymentIntent: 'PIX_ONLINE',
        cashTenderedCents: null,
        onlinePaid: false,
      },
    });
    expect(prisma.publicOrderTicket.findMany).toHaveBeenCalledTimes(1);
    expect(whereOf(prisma.publicOrderTicket.findMany)).toEqual({
      ...scope,
      orderId: { in: ['dinheiro', 'pix-pago', 'pix-pendente', 'sem-ticket'] },
    });
    expect(prisma.paymentCharge.findMany).toHaveBeenCalledTimes(1);
    expect(whereOf(prisma.paymentCharge.findMany)).toMatchObject(scope);
    // A conta do pedido entra no alvo: e para la que o aceite migra o pago.
    expect(whereOf(prisma.paymentCharge.findMany).OR).toContainEqual({
      billId: { in: ['conta-pix-pago', 'conta-pix-pendente'] },
    });
  });

  it('pagina sem pedido do link: nenhuma consulta; so da porta: so a dos tickets', async () => {
    const nada = fakePrisma([]);
    const vazio = await loadOrderLinkPayments(nada, scope, [
      order('balcao', OrderOrigin.INTERNAL, OrderChannel.COUNTER),
      order('mesa-do-link', OrderOrigin.PUBLIC_LINK, OrderChannel.DINE_IN),
    ]);
    expect(vazio.size).toBe(0);
    expect(nada.publicOrderTicket.findMany).not.toHaveBeenCalled();
    expect(nada.paymentCharge.findMany).not.toHaveBeenCalled();

    const porta = fakePrisma([
      ticket('t-1', PublicOrderPaymentIntent.CARD_ON_DELIVERY, {
        orderId: 'cartao',
      }),
    ]);
    await loadOrderLinkPayments(porta, scope, [
      order('cartao', OrderOrigin.PUBLIC_LINK),
    ]);
    expect(porta.publicOrderTicket.findMany).toHaveBeenCalledTimes(1);
    expect(porta.paymentCharge.findMany).not.toHaveBeenCalled();
  });

  it('a pagina custa no maximo duas consultas, qualquer que seja o tamanho', async () => {
    const ids = Array.from({ length: 40 }, (_, index) => `pedido-${index}`);
    const prisma = fakePrisma(
      ids.map((id) =>
        ticket(`t-${id}`, PublicOrderPaymentIntent.PIX_ONLINE, { orderId: id }),
      ),
    );

    const result = await loadOrderLinkPayments(
      prisma,
      scope,
      ids.map((id) => order(id, OrderOrigin.PUBLIC_LINK)),
    );

    expect(result.size).toBe(40);
    expect(prisma.publicOrderTicket.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.paymentCharge.findMany).toHaveBeenCalledTimes(1);
  });
});

describe('loadTicketOnlinePaid: a fila do link', () => {
  function fakePrisma(
    bills: Array<{ id: string; orderId: string | null }>,
    charges: Array<ReturnType<typeof charge>> = [],
  ) {
    return {
      bill: { findMany: jest.fn().mockResolvedValue(bills) },
      paymentCharge: { findMany: jest.fn().mockResolvedValue(charges) },
    };
  }

  it('fila padrao: so a consulta das cobrancas, escopada; da porta fica fora', async () => {
    const prisma = fakePrisma(
      [],
      [charge({ ticket: 't-pago' }, PaymentChargeRail.PIX, 6490)],
    );

    const paid = await loadTicketOnlinePaid(prisma, scope, [
      ticket('t-pago', PublicOrderPaymentIntent.PIX_ONLINE),
      ticket('t-pendente', PublicOrderPaymentIntent.PIX_ONLINE),
      ticket('t-dinheiro', PublicOrderPaymentIntent.CASH_ON_DELIVERY),
    ]);

    expect(Object.fromEntries(paid)).toEqual({
      't-pago': true,
      't-pendente': false,
    });
    expect(prisma.bill.findMany).not.toHaveBeenCalled();
    expect(prisma.paymentCharge.findMany).toHaveBeenCalledTimes(1);
    expect(whereOf(prisma.paymentCharge.findMany)).toMatchObject(scope);
  });

  it('ticket ja aceito: o pago migrou para a conta do pedido, e conta', async () => {
    const prisma = fakePrisma(
      [{ id: 'conta-1', orderId: 'pedido-1' }],
      [charge({ bill: 'conta-1' }, PaymentChargeRail.CARD, 6490)],
    );

    const paid = await loadTicketOnlinePaid(prisma, scope, [
      ticket('t-aceito', PublicOrderPaymentIntent.CARD_ONLINE, {
        orderId: 'pedido-1',
      }),
    ]);

    expect(paid.get('t-aceito')).toBe(true);
    expect(whereOf(prisma.bill.findMany)).toEqual({
      ...scope,
      orderId: { in: ['pedido-1'] },
    });
  });

  it('nenhum ticket online: nenhuma consulta', async () => {
    const prisma = fakePrisma([]);
    const paid = await loadTicketOnlinePaid(prisma, scope, [
      ticket('t-1', PublicOrderPaymentIntent.PIX_ON_DELIVERY),
    ]);
    expect(paid.size).toBe(0);
    expect(prisma.bill.findMany).not.toHaveBeenCalled();
    expect(prisma.paymentCharge.findMany).not.toHaveBeenCalled();
  });
});
