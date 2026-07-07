import {
  applyCounterfactual,
  computeOrderMetrics,
  simulateWhatIf,
  type SimEvent,
} from './order-metrics';

const t0 = new Date('2026-06-29T20:00:00.000Z');
const at = (min: number) => new Date(t0.getTime() + min * 60000);

// Stream: 2 itens enviados (alvo 10min); item-1 pronto em 20min (atrasado),
// item-2 pronto em 5min; ambos entregues.
const stream: SimEvent[] = [
  {
    eventType: 'order.sent',
    occurredAt: at(0),
    payload: {
      orderId: 'o1',
      items: [
        { orderItemId: 'item-1', status: 'IN_PREPARATION', prepMinutes: 10 },
        { orderItemId: 'item-2', status: 'IN_PREPARATION', prepMinutes: 10 },
      ],
    },
  },
  {
    eventType: 'order.item.ready',
    occurredAt: at(5),
    payload: { orderItemIds: ['item-2'] },
  },
  {
    eventType: 'order.item.ready',
    occurredAt: at(20),
    payload: { orderItemIds: ['item-1'] },
  },
  {
    eventType: 'order.item.delivered',
    occurredAt: at(22),
    payload: { orderItemIds: ['item-1', 'item-2'] },
  },
];

describe('computeOrderMetrics (replay)', () => {
  it('dobra o stream em métricas operacionais', () => {
    const m = computeOrderMetrics(stream);
    expect(m.itemsSent).toBe(2);
    expect(m.itemsReady).toBe(2);
    expect(m.itemsDelivered).toBe(2);
    // preparos: item-1 20min, item-2 5min → média 12.5
    expect(m.avgPrepMinutes).toBe(12.5);
    // item-1 (20 > 10) atrasou; item-2 (5 <= 10) não
    expect(m.lateItems).toBe(1);
  });

  it('replay é determinístico independente da ordem de entrada', () => {
    const shuffled = [stream[2], stream[0], stream[3], stream[1]];
    expect(computeOrderMetrics(shuffled)).toEqual(computeOrderMetrics(stream));
  });
});

describe('simulateWhatIf (fork + contrafactual + diff)', () => {
  it('"e se a cozinha fosse 12min mais rápida": menos atraso, prep menor', () => {
    const result = simulateWhatIf(stream, { shiftReadyEarlierMinutes: 12 });
    // item-1 cai de 20→8min (<=10) → deixa de atrasar
    expect(result.baseline.lateItems).toBe(1);
    expect(result.counterfactual.lateItems).toBe(0);
    expect(result.diff.lateItems).toBe(-1);
    expect(result.diff.avgPrepMinutes).toBeLessThan(0);
  });

  it('injeção de evento contrafactual entra no fork sem mutar o baseline', () => {
    const inject: SimEvent[] = [
      {
        eventType: 'order.item.cancelled',
        occurredAt: at(1),
        payload: { orderItemId: 'item-1' },
      },
    ];
    const forked = applyCounterfactual(stream, { inject });
    expect(forked.length).toBe(stream.length + 1);
    // baseline intacto
    expect(computeOrderMetrics(stream).itemsCancelled).toBe(0);
    expect(computeOrderMetrics(forked).itemsCancelled).toBe(1);
  });
});
