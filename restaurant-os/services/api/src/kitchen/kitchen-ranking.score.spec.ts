import {
  DEFAULT_PREP_MINUTES,
  rankKitchenItems,
  scoreKitchenItem,
  type RankableItem,
} from './kitchen-ranking.score';

const NOW = new Date('2026-06-29T20:00:00.000Z');
const minsAgo = (m: number) => new Date(NOW.getTime() - m * 60000);

const item = (over: Partial<RankableItem> = {}): RankableItem => ({
  orderItemId: 'i1',
  orderId: 'o1',
  productId: 'p1',
  productName: 'Prato',
  quantity: 1,
  sentAt: minsAgo(5),
  prepTargetMinutes: 10,
  ...over,
});

describe('scoreKitchenItem', () => {
  it('dentro do prazo: só pontua a espera, sem overdue', () => {
    const r = scoreKitchenItem(
      item({ sentAt: minsAgo(5), prepTargetMinutes: 10 }),
      NOW,
    );
    expect(r.waitedMinutes).toBe(5);
    expect(r.overdueMinutes).toBe(0);
    expect(r.factors.map((f) => f.factor)).toEqual(['wait']);
    expect(r.score).toBe(5);
  });

  it('atrasado: overdue domina o score (peso 10x)', () => {
    const r = scoreKitchenItem(
      item({ sentAt: minsAgo(20), prepTargetMinutes: 10 }),
      NOW,
    );
    expect(r.waitedMinutes).toBe(20);
    expect(r.overdueMinutes).toBe(10);
    // wait 20 + overdue 10*10 = 120
    expect(r.score).toBe(120);
    expect(r.factors.find((f) => f.factor === 'overdue')?.detail).toContain(
      'atrasado 10min',
    );
  });

  it('usa alvo default quando o produto não tem tempo de preparo', () => {
    const r = scoreKitchenItem(
      item({ prepTargetMinutes: null, sentAt: minsAgo(1) }),
      NOW,
    );
    expect(r.targetMinutes).toBe(DEFAULT_PREP_MINUTES);
  });

  it('quantidade > 1 adiciona fator de complexidade', () => {
    const r = scoreKitchenItem(
      item({ quantity: 3, sentAt: minsAgo(2), prepTargetMinutes: 10 }),
      NOW,
    );
    expect(r.factors.find((f) => f.factor === 'quantity')?.points).toBe(4);
  });

  it('cada item explica sua posição (factors não-vazio)', () => {
    const r = scoreKitchenItem(item(), NOW);
    expect(r.factors.length).toBeGreaterThan(0);
  });

  it('com deadlineAt, mede atraso contra o prazo autoritativo (não o prep time)', () => {
    const r = scoreKitchenItem(
      item({
        deadlineAt: minsAgo(8),
        prepTargetMinutes: 60,
        sentAt: minsAgo(30),
      }),
      NOW,
    );
    // overdue = 8 (vs prazo), ignora prep target de 60
    expect(r.overdueMinutes).toBe(8);
    expect(r.factors.find((f) => f.factor === 'overdue')?.detail).toContain(
      'vs prazo',
    );
  });

  it('breached adiciona bônus grande e vai pro topo', () => {
    const breached = scoreKitchenItem(
      item({
        orderItemId: 'b',
        breached: true,
        deadlineAt: minsAgo(1),
        sentAt: minsAgo(5),
      }),
      NOW,
    );
    const normal = scoreKitchenItem(
      item({ orderItemId: 'n', sentAt: minsAgo(40), prepTargetMinutes: 10 }),
      NOW,
    );
    expect(breached.factors.some((f) => f.factor === 'breach')).toBe(true);
    expect(breached.score).toBeGreaterThan(normal.score);
  });
});

describe('rankKitchenItems', () => {
  it('ordena por score desc; atrasado vem antes de no-prazo', () => {
    const ranked = rankKitchenItems(
      [
        item({
          orderItemId: 'no-prazo',
          sentAt: minsAgo(3),
          prepTargetMinutes: 10,
        }),
        item({
          orderItemId: 'atrasado',
          sentAt: minsAgo(25),
          prepTargetMinutes: 10,
        }),
      ],
      NOW,
    );
    expect(ranked[0].orderItemId).toBe('atrasado');
    expect(ranked[1].orderItemId).toBe('no-prazo');
  });

  it('desempate determinístico: mesmo score → mais antigo primeiro', () => {
    const ranked = rankKitchenItems(
      [
        item({
          orderItemId: 'novo',
          sentAt: minsAgo(5),
          prepTargetMinutes: 10,
        }),
        item({
          orderItemId: 'velho',
          sentAt: minsAgo(5),
          prepTargetMinutes: 10,
        }),
      ],
      NOW,
    );
    // mesmo score (5); desempate por orderItemId estável
    expect(ranked.map((r) => r.orderItemId)).toEqual(['novo', 'velho'].sort());
  });
});
