import {
  billRealtimeRef,
  orderRealtimeRef,
  sessionRealtimeRef,
  ticketRealtimeRef,
} from './realtime-refs';

describe('realtime refs', () => {
  it('reduz o pedido ao que identifica a mudanca, sem itens nem dado do cliente', () => {
    const ref = orderRealtimeRef({
      id: 'order-1',
      code: 'A12',
      status: 'SENT',
      origin: 'INTERNAL',
      channel: 'DINE_IN',
      tableSessionId: 'session-1',
      updatedAt: new Date('2026-10-19T03:00:00.000Z'),
      customerPhone: '+5511999999999',
      items: [{ id: 'item-1' }],
      session: { bill: { items: [{ id: 'bill-item-1' }] } },
    } as Parameters<typeof orderRealtimeRef>[0]);

    expect(ref).toEqual({
      id: 'order-1',
      code: 'A12',
      status: 'SENT',
      origin: 'INTERNAL',
      channel: 'DINE_IN',
      tableSessionId: 'session-1',
      updatedAt: new Date('2026-10-19T03:00:00.000Z'),
    });
  });

  it('reduz a conta aos totais e aceita conta ausente', () => {
    expect(
      billRealtimeRef({
        id: 'bill-1',
        status: 'OPEN',
        tableSessionId: 'session-1',
        totalCents: 4200,
        paidCents: 1000,
        items: [{ id: 'bill-item-1' }],
        payments: [{ id: 'payment-1' }],
      } as Parameters<typeof billRealtimeRef>[0]),
    ).toEqual({
      id: 'bill-1',
      status: 'OPEN',
      tableSessionId: 'session-1',
      totalCents: 4200,
      paidCents: 1000,
      updatedAt: null,
    });
    expect(billRealtimeRef(null)).toBeNull();
    expect(billRealtimeRef(undefined)).toBeNull();
  });

  it('reduz a sessao da mesa a identidade e estado, sem conta nem pedidos', () => {
    expect(
      sessionRealtimeRef({
        id: 'session-1',
        tableId: 'table-1',
        status: 'CLOSED',
        closedAt: new Date('2026-10-19T03:00:00.000Z'),
        updatedAt: new Date('2026-10-19T03:00:00.000Z'),
        bill: { items: [{ id: 'bill-item-1' }] },
        orders: [{ id: 'order-1', customerPhone: '+5511999999999' }],
      } as Parameters<typeof sessionRealtimeRef>[0]),
    ).toEqual({
      id: 'session-1',
      tableId: 'table-1',
      status: 'CLOSED',
      closedAt: new Date('2026-10-19T03:00:00.000Z'),
      updatedAt: new Date('2026-10-19T03:00:00.000Z'),
    });
  });

  it('reduz a comanda a identidade e estado, sem itens nem nome do cliente', () => {
    expect(
      ticketRealtimeRef({
        id: 'ticket-1',
        orderId: 'order-1',
        kitchenStationId: 'station-1',
        status: 'READY',
        priority: 2,
        items: [{ id: 'ticket-item-1' }],
        order: { customerName: 'Maria' },
      } as Parameters<typeof ticketRealtimeRef>[0]),
    ).toEqual({
      id: 'ticket-1',
      orderId: 'order-1',
      kitchenStationId: 'station-1',
      status: 'READY',
      priority: 2,
      updatedAt: null,
    });
  });
});
