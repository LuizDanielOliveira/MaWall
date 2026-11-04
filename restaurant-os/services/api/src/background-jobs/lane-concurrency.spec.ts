import { laneConcurrencyWithinPool } from './background-jobs.service';

describe('vagas de uma faixa de jobs', () => {
  it('dentro do pool, a faixa recebe o que pediu', () => {
    expect(laneConcurrencyWithinPool(4, 10)).toBe(4);
    expect(laneConcurrencyWithinPool(4, 6)).toBe(4);
  });

  it('nunca toma as 2 conexoes reservadas do pool', () => {
    expect(laneConcurrencyWithinPool(4, 5)).toBe(3);
    expect(laneConcurrencyWithinPool(4, 3)).toBe(1);
  });

  it('pool invalido ou pequeno demais cai em uma vaga', () => {
    expect(laneConcurrencyWithinPool(4, Number.NaN)).toBe(1);
    expect(laneConcurrencyWithinPool(4, 2)).toBe(1);
  });
});
