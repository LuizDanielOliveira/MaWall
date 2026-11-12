import {
  OrderChannel,
  OrderOrigin,
  OrderStatus,
  PaymentChargeRail,
  PublicOrderPaymentIntent,
} from '@prisma/client';
import { OrdersService } from './orders.service';

/**
 * `linkPayment` NA LISTA (pagina e cursor) E NO DETALHE (Onda 2, PR S2): o
 * servico anota toda linha a partir do ticket ligado, com conta e filial, e a
 * pagina sem pedido do link nao consulta nada a mais. As regras do pago
 * online estao em `order-link-payment.spec.ts`.
 */

const user = { sub: 'u', tenantId: 'tenant-1', branchId: 'branch-1' };

/** Um no do `where` (so o que as provas leem). */
type WhereNode = { [key: string]: unknown };

/** O 1o argumento da chamada `call` de um jest.fn, tipado (`mock.calls` e any). */
function whereOf(mock: jest.Mock, call = 0): WhereNode {
  return (mock.mock.calls as unknown as Array<[{ where: WhereNode }]>)[call][0]
    .where;
}

type Row = { id: string; linkPayment?: unknown };

function row(
  id: string,
  origin: OrderOrigin,
  channel: OrderChannel = OrderChannel.DELIVERY,
) {
  return {
    id,
    status: OrderStatus.SENT,
    origin,
    channel,
    channelLink: null,
    bill: { id: `conta-${id}` },
    session: null,
  };
}

const tickets = [
  {
    id: 't-dinheiro',
    orderId: 'link-dinheiro',
    paymentIntent: PublicOrderPaymentIntent.CASH_ON_DELIVERY,
    cashTenderedCents: 10000,
    totalCents: 6490,
  },
  {
    id: 't-pix',
    orderId: 'link-pix',
    paymentIntent: PublicOrderPaymentIntent.PIX_ONLINE,
    cashTenderedCents: null,
    totalCents: 6490,
  },
];

function servico(rows: unknown[]) {
  const ticketFindMany = jest.fn().mockResolvedValue(tickets);
  const chargeFindMany = jest.fn().mockResolvedValue([
    {
      publicOrderTicketId: null,
      billId: 'conta-link-pix',
      rail: PaymentChargeRail.PIX,
      amountCents: 6490,
    },
  ]);
  const prisma = {
    order: {
      findMany: jest.fn().mockResolvedValue(rows),
      findFirst: jest.fn().mockResolvedValue(rows[0] ?? null),
      count: jest.fn().mockResolvedValue(rows.length),
    },
    publicOrderTicket: { findMany: ticketFindMany },
    paymentCharge: { findMany: chargeFindMany },
    $transaction: jest
      .fn()
      .mockImplementation((operations: Array<Promise<unknown>>) =>
        Promise.all(operations),
      ),
  };
  const service = new OrdersService(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  return { service, ticketFindMany, chargeFindMany };
}

const pagina = [
  row('link-dinheiro', OrderOrigin.PUBLIC_LINK),
  row('link-pix', OrderOrigin.PUBLIC_LINK, OrderChannel.TAKEAWAY),
  row('link-mesa', OrderOrigin.PUBLIC_LINK, OrderChannel.DINE_IN),
  row('balcao', OrderOrigin.INTERNAL, OrderChannel.COUNTER),
  row('ifood', OrderOrigin.IFOOD),
];

function linkPaymentById(rows: readonly Row[]) {
  return Object.fromEntries(rows.map((item) => [item.id, item.linkPayment]));
}

const esperado = {
  'link-dinheiro': {
    paymentIntent: 'CASH_ON_DELIVERY',
    cashTenderedCents: 10000,
    onlinePaid: null,
  },
  'link-pix': {
    paymentIntent: 'PIX_ONLINE',
    cashTenderedCents: null,
    onlinePaid: true,
  },
  'link-mesa': null,
  balcao: null,
  ifood: null,
};

describe('OrdersService anota linkPayment', () => {
  it('findAll: toda linha ganha o campo, so os pedidos do link vao a consulta, escopada', async () => {
    const { service, ticketFindMany, chargeFindMany } = servico(pagina);

    const result = await service.findAll(user as never, {} as never);

    expect(linkPaymentById(result.data)).toEqual(esperado);
    expect(ticketFindMany).toHaveBeenCalledTimes(1);
    expect(whereOf(ticketFindMany)).toEqual({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      orderId: { in: ['link-dinheiro', 'link-pix'] },
    });
    expect(chargeFindMany).toHaveBeenCalledTimes(1);
    expect(whereOf(chargeFindMany)).toMatchObject({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
    });
    // Ordem e total intactos.
    expect(result.data.map((item) => item.id)).toEqual(
      pagina.map((item) => item.id),
    );
    expect(result.total).toBe(pagina.length);
  });

  it('findCursorPage: a mesma anotacao', async () => {
    const { service, ticketFindMany } = servico(pagina);
    const asOf = new Date('2026-11-12T12:00:00.000Z');

    const rows = await service.findCursorPage(
      user as never,
      { pagination: 'cursor', limit: 25 } as never,
      {
        limit: 25,
        asOf,
        after: null,
        scope: 'a'.repeat(64),
        expiresAt: asOf.getTime() + 60_000,
      },
    );

    expect(linkPaymentById(rows)).toEqual(esperado);
    expect(ticketFindMany).toHaveBeenCalledTimes(1);
  });

  it('findOne: o detalhe do pedido do link traz forma, troco e pago', async () => {
    const { service, ticketFindMany } = servico([
      row('link-dinheiro', OrderOrigin.PUBLIC_LINK),
    ]);

    const detail = await service.findOne(user as never, 'link-dinheiro');

    expect(detail.linkPayment).toEqual(esperado['link-dinheiro']);
    expect(whereOf(ticketFindMany)).toEqual({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      orderId: { in: ['link-dinheiro'] },
    });
  });

  it('pagina sem pedido do link: linkPayment nulo e nenhuma consulta a mais', async () => {
    const { service, ticketFindMany, chargeFindMany } = servico([
      row('balcao', OrderOrigin.INTERNAL, OrderChannel.COUNTER),
      row('link-mesa', OrderOrigin.PUBLIC_LINK, OrderChannel.DINE_IN),
    ]);

    const result = await service.findAll(user as never, {} as never);

    expect(linkPaymentById(result.data)).toEqual({
      balcao: null,
      'link-mesa': null,
    });
    expect(ticketFindMany).not.toHaveBeenCalled();
    expect(chargeFindMany).not.toHaveBeenCalled();
  });
});
