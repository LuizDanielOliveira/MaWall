import {
  type ComparableProjectionRecord,
  reconcileProjectionRecords,
} from './projection-drift';

function row(
  id: string,
  fields: ComparableProjectionRecord['fields'],
): ComparableProjectionRecord {
  return { id, fields };
}

describe('reconcileProjectionRecords', () => {
  const base = {
    name: 'order_state',
    aggregateType: 'Order',
    openingEventType: 'order.created',
    checkpoint: 20n,
    latestRelevantGlobalSequence: 20n,
    eventsBehind: 0,
  };

  it('reports complete coverage and equal read models as consistent', () => {
    const canonical = [
      row('order-1', { status: 'SENT', itemCount: 2 }),
      row('order-2', { status: 'DRAFT', itemCount: 0 }),
    ];

    const result = reconcileProjectionRecords({
      ...base,
      canonical,
      projected: canonical,
      aggregateIdsWithOpeningEvent: new Set(['order-1', 'order-2']),
    });

    expect(result.status).toBe('CONSISTENT');
    expect(result.coverage.openingEventCoveragePercent).toBe(100);
    expect(result.drift.totalDriftRows).toBe(0);
    expect(result.checkpoint).toEqual({
      lastGlobalSequence: '20',
      latestRelevantGlobalSequence: '20',
      eventsBehind: 0,
      repairRequired: false,
      backfillPending: false,
    });
  });

  it('detects missing, orphan and field-level projection drift', () => {
    const result = reconcileProjectionRecords({
      ...base,
      canonical: [
        row('missing', { status: 'DRAFT' }),
        row('mismatch', { status: 'CANCELLED', itemCount: 0 }),
      ],
      projected: [
        row('mismatch', { status: 'DRAFT', itemCount: 1 }),
        row('orphan', { status: 'OPEN' }),
      ],
      aggregateIdsWithOpeningEvent: new Set(['missing', 'mismatch']),
    });

    expect(result.status).toBe('DRIFTED');
    expect(result.drift).toMatchObject({
      missingProjectionRows: 1,
      orphanProjectionRows: 1,
      mismatchedRows: 1,
      mismatchedFields: 2,
      totalDriftRows: 3,
      verifiedWhileCaughtUp: true,
    });
    expect(result.drift.samples).toEqual(
      expect.arrayContaining([
        { entityId: 'missing', kind: 'MISSING_PROJECTION' },
        { entityId: 'orphan', kind: 'ORPHAN_PROJECTION' },
        expect.objectContaining({
          entityId: 'mismatch',
          kind: 'FIELD_MISMATCH',
          differences: expect.arrayContaining([
            { field: 'status', expected: 'CANCELLED', actual: 'DRAFT' },
          ]) as unknown,
        }),
      ]),
    );
  });

  it('classifies a non-destructive mismatch as lag while events remain', () => {
    const result = reconcileProjectionRecords({
      ...base,
      latestRelevantGlobalSequence: 23n,
      eventsBehind: 3,
      canonical: [row('order-1', { status: 'SENT' })],
      projected: [row('order-1', { status: 'DRAFT' })],
      aggregateIdsWithOpeningEvent: new Set(['order-1']),
    });

    expect(result.status).toBe('LAGGING');
    expect(result.drift.mismatchedRows).toBe(1);
    expect(result.drift.verifiedWhileCaughtUp).toBe(false);
  });

  it('treats a missing opening event as drift even when the projection lags', () => {
    const result = reconcileProjectionRecords({
      ...base,
      eventsBehind: 1,
      canonical: [row('legacy-order', { status: 'DRAFT' })],
      projected: [],
      aggregateIdsWithOpeningEvent: new Set(),
    });

    expect(result.status).toBe('DRIFTED');
    expect(result.coverage).toMatchObject({
      canonicalRows: 1,
      rowsWithOpeningEvent: 0,
      missingOpeningEvents: 1,
      openingEventCoveragePercent: 0,
      missingOpeningEventIds: ['legacy-order'],
    });
  });

  it('caps samples without reducing totals', () => {
    const canonical = Array.from({ length: 5 }, (_, index) =>
      row(`order-${index}`, { status: 'DRAFT' }),
    );
    const result = reconcileProjectionRecords(
      {
        ...base,
        canonical,
        projected: [],
        aggregateIdsWithOpeningEvent: new Set(canonical.map((item) => item.id)),
      },
      2,
    );

    expect(result.drift.missingProjectionRows).toBe(5);
    expect(result.drift.samples).toHaveLength(2);
  });

  it('fails fast on duplicate ids instead of hiding an invalid contract', () => {
    expect(() =>
      reconcileProjectionRecords({
        ...base,
        canonical: [row('duplicate', {}), row('duplicate', {})],
        projected: [],
        aggregateIdsWithOpeningEvent: new Set(),
      }),
    ).toThrow('Duplicate canonical projection id: duplicate');
  });
});
