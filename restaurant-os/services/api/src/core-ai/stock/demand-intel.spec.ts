import {
  assessStock,
  stockEvidence,
  stockSummary,
  type IngredientInput,
} from './demand-intel';

const NOW = new Date('2026-07-04T20:00:00Z');
const REGION = {
  locale: 'pt-BR',
  currency: 'BRL',
  timeZone: 'America/Sao_Paulo',
};

function ing(
  over: Partial<IngredientInput> & { ingredientId: string },
): IngredientInput {
  return {
    name: over.ingredientId,
    unit: 'kg',
    currentStock: 100,
    minimumStock: 10,
    averageCostCents: 500,
    consumedInWindow: 0,
    ...over,
  };
}

describe('demand-intel (núcleo puro)', () => {
  it('rupture: pouco estoque para o ritmo de consumo', () => {
    // 60 consumidos em 30 dias = 2/dia; estoque 3 → 1.5 dias < ruptureDays(2)
    const f = assessStock(
      [ing({ ingredientId: 'carne', currentStock: 3, consumedInWindow: 60 })],
      30,
      NOW,
    );
    const carne = f.items[0];
    expect(carne.dailyRate).toBeCloseTo(2, 5);
    expect(carne.daysOfStock).toBeCloseTo(1.5, 5);
    expect(carne.risk).toBe('rupture');
    expect(carne.suggestQty).toBeGreaterThan(0); // sugere compra p/ cobertura
    expect(f.atRisk).toBe(1);
  });

  it('ok: estoque folgado para o consumo', () => {
    // 30 em 30 dias = 1/dia; estoque 100 → 100 dias
    const f = assessStock(
      [ing({ ingredientId: 'sal', currentStock: 100, consumedInWindow: 30 })],
      30,
      NOW,
    );
    expect(f.items[0].risk).toBe('ok');
    expect(f.items[0].suggestQty).toBe(0);
    expect(f.atRisk).toBe(0);
  });

  it('honestidade: sem consumo não vira ruptura por giro — só alerta abaixo do mínimo', () => {
    const semGiro = assessStock(
      [
        ing({
          ingredientId: 'raro',
          currentStock: 50,
          minimumStock: 10,
          consumedInWindow: 0,
        }),
      ],
      30,
      NOW,
    );
    expect(semGiro.items[0].daysOfStock).toBeNull();
    expect(semGiro.items[0].risk).toBe('ok');

    const abaixoMin = assessStock(
      [
        ing({
          ingredientId: 'baixo',
          currentStock: 5,
          minimumStock: 10,
          consumedInWindow: 0,
        }),
      ],
      30,
      NOW,
    );
    expect(abaixoMin.items[0].belowMinimum).toBe(true);
    expect(abaixoMin.items[0].risk).toBe('watch');
  });

  it('stockEvidence traz os ingredientes em risco com ref stock: e severidade', () => {
    const f = assessStock(
      [
        ing({ ingredientId: 'carne', currentStock: 2, consumedInWindow: 60 }), // ruptura
        ing({ ingredientId: 'sal', currentStock: 100, consumedInWindow: 30 }), // ok
      ],
      30,
      NOW,
    );
    const ev = stockEvidence(f, REGION, 3);
    expect(ev.length).toBe(1);
    expect(ev[0].ref).toBe('stock:carne');
    expect(ev[0].severity).toBe('critical');
    expect(ev[0].summary).toContain('Sugestão: comprar');
    expect(stockSummary(f)).toContain('ruptura');
  });

  it('formata a compra sugerida pela moeda da filial', () => {
    const f = assessStock(
      [ing({ ingredientId: 'flour', currentStock: 1, consumedInWindow: 60 })],
      30,
      NOW,
    );
    const ev = stockEvidence(f, {
      ...REGION,
      locale: 'en-US',
      currency: 'USD',
    });
    expect(ev[0]?.summary).toContain('$');
    expect(ev[0]?.summary).not.toContain('R$');
  });

  it('ordena por urgência (ruptura antes de watch)', () => {
    const f = assessStock(
      [
        ing({ ingredientId: 'watch', currentStock: 30, consumedInWindow: 240 }), // ~3.75 dias → watch
        ing({ ingredientId: 'rupture', currentStock: 2, consumedInWindow: 60 }), // 1 dia → ruptura
      ],
      30,
      NOW,
    );
    expect(f.items[0].ingredientId).toBe('rupture');
    expect(f.items[1].ingredientId).toBe('watch');
  });
});
