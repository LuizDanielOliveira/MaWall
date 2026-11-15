import {
  buildLoadSnapshot,
  computeRiskLevel,
  extractPrepDurations,
  isOverloaded,
  percentile,
} from './load-metrics';

describe('percentile', () => {
  it('calcula p50/p95 (pior caso visível na cauda)', () => {
    const v = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    expect(percentile(v, 50)).toBe(5.5);
    expect(percentile(v, 90)).toBeGreaterThan(percentile(v, 50)!);
  });
  it('lista vazia → null', () => {
    expect(percentile([], 95)).toBeNull();
  });
});

describe('computeRiskLevel', () => {
  it('sem pressão → NORMAL', () => {
    expect(
      computeRiskLevel({ pendingItems: 2, lateItems: 0, breachedDeadlines: 0 }),
    ).toBe('NORMAL');
  });
  it('1 atrasado → ATTENTION', () => {
    expect(
      computeRiskLevel({ pendingItems: 3, lateItems: 1, breachedDeadlines: 0 }),
    ).toBe('ATTENTION');
  });
  it('1 prazo estourado → OVERLOAD', () => {
    expect(
      computeRiskLevel({ pendingItems: 5, lateItems: 2, breachedDeadlines: 1 }),
    ).toBe('OVERLOAD');
  });
  it('muitos atrasos/estouros → CRITICAL', () => {
    expect(
      computeRiskLevel({
        pendingItems: 25,
        lateItems: 9,
        breachedDeadlines: 3,
      }),
    ).toBe('CRITICAL');
  });
  it('isOverloaded dispara em OVERLOAD/CRITICAL', () => {
    expect(isOverloaded('OVERLOAD')).toBe(true);
    expect(isOverloaded('CRITICAL')).toBe(true);
    expect(isOverloaded('ATTENTION')).toBe(false);
  });
});

describe('buildLoadSnapshot', () => {
  it('agrega contagens + percentis + risco', () => {
    const snap = buildLoadSnapshot({
      pendingItems: 12,
      lateItems: 4,
      breachedDeadlines: 1,
      prepDurations: [5, 8, 10, 12, 30],
    });
    expect(snap.riskLevel).toBe('OVERLOAD');
    expect(snap.prepP50).toBe(10);
    expect(snap.prepP99).toBeGreaterThan(snap.prepP50!);
    expect(snap.sampleSize).toBe(5);
  });
});

describe('extractPrepDurations', () => {
  const t0 = new Date('2026-06-29T20:00:00.000Z');
  const at = (m: number) => new Date(t0.getTime() + m * 60000);
  it('casa sent→ready por item em minutos', () => {
    const durations = extractPrepDurations([
      {
        eventType: 'order.sent',
        occurredAt: at(0),
        payload: { items: [{ orderItemId: 'a', status: 'IN_PREPARATION' }] },
      },
      {
        eventType: 'order.item.ready',
        occurredAt: at(12),
        payload: { orderItemIds: ['a'] },
      },
    ]);
    expect(durations).toEqual([12]);
  });

  // Pronto pelo tempo (15/11/2026): o `order.item.ready` leva `readyHow`. So
  // o pronto da cozinha (`KITCHEN`) e o de antes do campo (ausente) viram
  // duracao; o confirmado pelo tempo e o marcado antes fecham o item sem
  // duracao, e um evento repetido depois deles tambem nao gera.
  it('pronto pelo tempo: conta o pronto sem readyHow (legado) e o KITCHEN; o EARLY e o TIME_CONFIRMED nao geram duracao', () => {
    const durations = extractPrepDurations([
      {
        eventType: 'order.sent',
        occurredAt: at(0),
        payload: {
          items: [
            { orderItemId: 'legado', status: 'IN_PREPARATION' },
            { orderItemId: 'cozinha', status: 'IN_PREPARATION' },
            { orderItemId: 'antes', status: 'IN_PREPARATION' },
            { orderItemId: 'tempo', status: 'IN_PREPARATION' },
          ],
        },
      },
      {
        eventType: 'order.item.ready',
        occurredAt: at(3),
        payload: { orderItemIds: ['antes'], readyHow: 'EARLY' },
      },
      {
        eventType: 'order.item.ready',
        occurredAt: at(12),
        payload: { orderItemIds: ['legado'] },
      },
      {
        eventType: 'order.item.ready',
        occurredAt: at(15),
        payload: { orderItemIds: ['cozinha'], readyHow: 'KITCHEN' },
      },
      {
        eventType: 'order.item.ready',
        occurredAt: at(40),
        payload: { orderItemIds: ['tempo'], readyHow: 'TIME_CONFIRMED' },
      },
      // Repeticao do item que saiu antes do tempo: o `sentAt` ja saiu.
      {
        eventType: 'order.item.ready',
        occurredAt: at(41),
        payload: { orderItemIds: ['antes'], readyHow: 'KITCHEN' },
      },
    ]);
    expect(durations).toEqual([12, 15]);
  });
});
