import {
  classifyMenu,
  menuEvidence,
  menuSummary,
  type MenuItemInput,
} from './menu-intel';

const NOW = new Date('2026-07-04T20:00:00Z');
const REGION = {
  locale: 'pt-BR',
  currency: 'BRL',
  timeZone: 'America/Sao_Paulo',
};

function item(
  over: Partial<MenuItemInput> & { productId: string },
): MenuItemInput {
  return {
    name: over.productId,
    categoryId: null,
    priceCents: 1000,
    costCents: 300,
    unitsSold: 10,
    ...over,
  };
}

describe('menu-intel (núcleo puro)', () => {
  it('classifica a matriz de Kasavana-Smith (estrela/cavalo/quebra-cabeça/abacaxi)', () => {
    // avgMargin será a média das contribuições unitárias dos 4 com custo.
    const inputs: MenuItemInput[] = [
      // margem alta (700) + muito vendido → estrela
      item({
        productId: 'star',
        priceCents: 1000,
        costCents: 300,
        unitsSold: 100,
      }),
      // margem baixa (100) + muito vendido → cavalo-de-carga
      item({
        productId: 'plow',
        priceCents: 1000,
        costCents: 900,
        unitsSold: 100,
      }),
      // margem alta (700) + pouco vendido → quebra-cabeça
      item({
        productId: 'puzzle',
        priceCents: 1000,
        costCents: 300,
        unitsSold: 1,
      }),
      // margem baixa (100) + pouco vendido → abacaxi
      item({
        productId: 'dog',
        priceCents: 1000,
        costCents: 900,
        unitsSold: 1,
      }),
    ];
    const m = classifyMenu(inputs, 30, NOW);
    const cls = (id: string) =>
      m.items.find((i) => i.productId === id)!.classification;
    expect(cls('star')).toBe('star');
    expect(cls('plow')).toBe('plowhorse');
    expect(cls('puzzle')).toBe('puzzle');
    expect(cls('dog')).toBe('dog');
    expect(m.withCost).toBe(4);
    expect(m.byClass.star).toBe(1);
    expect(m.byClass.dog).toBe(1);
  });

  it('honestidade: prato sem custo cadastrado fica unknown (não inventa margem)', () => {
    const inputs: MenuItemInput[] = [
      item({ productId: 'a', costCents: 300, unitsSold: 50 }),
      item({ productId: 'semCusto', costCents: 0, unitsSold: 50 }),
    ];
    const m = classifyMenu(inputs, 30, NOW);
    const semCusto = m.items.find((i) => i.productId === 'semCusto')!;
    expect(semCusto.hasCost).toBe(false);
    expect(semCusto.classification).toBe('unknown');
    expect(semCusto.marginPct).toBeNull();
    expect(m.withCost).toBe(1);
    expect(menuSummary(m)).toContain('1 sem custo cadastrado');
  });

  it('popularityShare e totalUnits refletem as vendas reais', () => {
    const inputs: MenuItemInput[] = [
      item({ productId: 'a', unitsSold: 30 }),
      item({ productId: 'b', unitsSold: 10 }),
    ];
    const m = classifyMenu(inputs, 30, NOW);
    expect(m.totalUnits).toBe(40);
    const a = m.items.find((i) => i.productId === 'a')!;
    expect(a.popularityShare).toBeCloseTo(0.75, 5);
  });

  it('menuEvidence traz os pratos acionáveis com ref menu: e severidade', () => {
    const inputs: MenuItemInput[] = [
      item({
        productId: 'star',
        priceCents: 1000,
        costCents: 300,
        unitsSold: 100,
      }),
      item({
        productId: 'plow',
        priceCents: 1000,
        costCents: 900,
        unitsSold: 100,
      }),
      item({
        productId: 'dog',
        priceCents: 1000,
        costCents: 900,
        unitsSold: 2,
      }),
    ];
    const m = classifyMenu(inputs, 30, NOW);
    const ev = menuEvidence(m, REGION, 3);
    expect(ev.length).toBeGreaterThan(0);
    expect(ev.every((e) => e.ref.startsWith('menu:'))).toBe(true);
    const plow = ev.find((e) => e.ref === 'menu:plow');
    expect(plow?.severity).toBe('warning');
    // estrela nunca é "problema" no briefing
    expect(ev.find((e) => e.ref === 'menu:star')).toBeUndefined();
  });

  it('cardápio vazio não quebra', () => {
    const m = classifyMenu([], 30, NOW);
    expect(m.itemsSampled).toBe(0);
    expect(m.totalUnits).toBe(0);
    expect(menuEvidence(m, REGION)).toEqual([]);
  });

  it('formata contribuição pela moeda da filial', () => {
    const m = classifyMenu(
      [
        item({ productId: 'star', costCents: 100, unitsSold: 100 }),
        item({ productId: 'plow', costCents: 900, unitsSold: 100 }),
      ],
      30,
      NOW,
    );
    const ev = menuEvidence(m, {
      ...REGION,
      locale: 'en-US',
      currency: 'USD',
    });
    expect(ev.find((entry) => entry.ref === 'menu:plow')?.summary).toContain(
      '$1.00',
    );
  });
});
