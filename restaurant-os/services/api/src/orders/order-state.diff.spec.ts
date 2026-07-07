import {
  diffOrderState,
  summarizeConsistency,
  type OrderSourceRow,
  type OrderStateProjectionRow,
} from './order-state.diff';

const view = (
  over: Partial<OrderStateProjectionRow> = {},
): OrderStateProjectionRow => ({
  orderId: 'o1',
  status: 'SENT',
  itemCount: 2,
  cancelledItems: 1,
  ...over,
});

const source = (over: Partial<OrderSourceRow> = {}): OrderSourceRow => ({
  status: 'SENT',
  items: [
    { status: 'IN_PREPARATION' },
    { status: 'DELIVERED' },
    { status: 'CANCELLED' },
  ],
  ...over,
});

describe('diffOrderState', () => {
  it('não acusa drift quando projeção bate com a fonte', () => {
    expect(diffOrderState(view(), source())).toEqual([]);
  });

  it('acusa missing_in_source quando não há linha na tabela Order', () => {
    const drift = diffOrderState(view(), null);
    expect(drift).toHaveLength(1);
    expect(drift[0]).toMatchObject({
      kind: 'missing_in_source',
      knownGap: false,
    });
  });

  it('contagem de itens divergente é BUG (knownGap=false)', () => {
    const drift = diffOrderState(view({ itemCount: 5 }), source());
    const itemDrift = drift.find((d) => d.kind === 'item_count');
    expect(itemDrift).toMatchObject({
      expected: 2,
      actual: 5,
      knownGap: false,
    });
  });

  it('status pós-send (projeção SENT, fonte READY) é gap CONHECIDO', () => {
    const drift = diffOrderState(
      view({ status: 'SENT' }),
      source({ status: 'READY' }),
    );
    const statusDrift = drift.find((d) => d.kind === 'status');
    expect(statusDrift).toMatchObject({
      expected: 'READY',
      actual: 'SENT',
      knownGap: true,
    });
  });

  it('status divergente em DRAFT é BUG (não gap)', () => {
    const drift = diffOrderState(
      view({ status: 'DRAFT', itemCount: 0, cancelledItems: 0 }),
      source({ status: 'SENT', items: [] }),
    );
    const statusDrift = drift.find((d) => d.kind === 'status');
    expect(statusDrift).toMatchObject({ knownGap: false });
  });
});

describe('summarizeConsistency', () => {
  it('separa bug real de gap conhecido', () => {
    const report = summarizeConsistency([
      { view: view(), source: source() }, // ok
      { view: view({ orderId: 'o2', itemCount: 9 }), source: source() }, // bug
      {
        view: view({ orderId: 'o3', status: 'SENT' }),
        source: source({ status: 'PAID' }),
      }, // gap conhecido
    ]);

    expect(report.checked).toBe(3);
    expect(report.bugs).toHaveLength(1);
    expect(report.bugs[0].orderId).toBe('o2');
    expect(report.knownGaps).toHaveLength(1);
    expect(report.knownGaps[0].orderId).toBe('o3');
  });
});
