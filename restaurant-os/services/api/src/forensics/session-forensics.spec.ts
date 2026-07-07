import { buildSessionForensics, type ForensicEvent } from './session-forensics';

const t0 = new Date('2026-06-29T19:00:00.000Z');
const at = (min: number) => new Date(t0.getTime() + min * 60000);

const events: ForensicEvent[] = [
  {
    aggregateType: 'TableSession',
    eventType: 'table_session.opened',
    occurredAt: at(0),
    payload: {},
  },
  {
    aggregateType: 'Order',
    eventType: 'order.sent',
    occurredAt: at(5),
    payload: {
      items: [
        { orderItemId: 'i1', status: 'IN_PREPARATION', prepMinutes: 10 },
        { orderItemId: 'i2', status: 'IN_PREPARATION', prepMinutes: 10 },
      ],
    },
  },
  {
    aggregateType: 'Order',
    eventType: 'order.item.ready',
    occurredAt: at(13),
    payload: { orderItemIds: ['i2'] },
  }, // 8min ok
  {
    aggregateType: 'Order',
    eventType: 'order.item.ready',
    occurredAt: at(40),
    payload: { orderItemIds: ['i1'] },
  }, // 35min, atrasado
  {
    aggregateType: 'Bill',
    eventType: 'bill.payment_requested',
    occurredAt: at(45),
    payload: {},
  },
  {
    aggregateType: 'Bill',
    eventType: 'bill.payment_registered',
    occurredAt: at(58),
    payload: {},
  },
  {
    aggregateType: 'TableSession',
    eventType: 'table_session.closed',
    occurredAt: at(60),
    payload: {},
  },
];

describe('buildSessionForensics', () => {
  it('reconstrói duração e atribui os atrasos', () => {
    const f = buildSessionForensics('s1', events);
    expect(f.durationMinutes).toBe(60);
    // i1 atrasou (35 > 10 → overshoot 25); i2 não aparece (8 <= 10)
    const prep = f.findings.find((x) => x.kind === 'item_prep_late');
    expect(prep?.detail).toContain('i1');
    expect(prep?.minutes).toBe(25);
    // latência de pagamento: 13min
    const pay = f.findings.find((x) => x.kind === 'payment_latency');
    expect(pay?.minutes).toBe(13);
  });

  it('ordena achados por impacto (maior atraso primeiro)', () => {
    const f = buildSessionForensics('s1', events);
    expect(f.findings[0].minutes).toBeGreaterThanOrEqual(f.findings[1].minutes);
    // o maior contribuinte é o preparo do i1 (25min) acima do pagamento (13min)
    expect(f.findings[0].kind).toBe('item_prep_late');
  });

  it('sem atrasos relevantes → poucos/nenhum achado', () => {
    const fast: ForensicEvent[] = [
      {
        aggregateType: 'TableSession',
        eventType: 'table_session.opened',
        occurredAt: at(0),
        payload: {},
      },
      {
        aggregateType: 'Order',
        eventType: 'order.sent',
        occurredAt: at(1),
        payload: {
          items: [
            { orderItemId: 'x', status: 'IN_PREPARATION', prepMinutes: 10 },
          ],
        },
      },
      {
        aggregateType: 'Order',
        eventType: 'order.item.ready',
        occurredAt: at(6),
        payload: { orderItemIds: ['x'] },
      },
    ];
    const f = buildSessionForensics('s2', fast);
    expect(f.findings.filter((x) => x.kind === 'item_prep_late')).toHaveLength(
      0,
    );
  });
});
