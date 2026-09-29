import { Prisma } from '@prisma/client';
import {
  aggregateByIngredient,
  stockShortages,
  type ConsumptionLine,
} from './stock-consumption-plan';

const d = (value: string | number) => new Prisma.Decimal(value);

describe('plano da baixa: agregacao por insumo', () => {
  it('soma as linhas do mesmo insumo e devolve na ordem global de trava', () => {
    const lines: ConsumptionLine[] = [
      { ingredientId: 'y', ingredientName: 'Y', consumed: d('0.18') },
      { ingredientId: 'x', ingredientName: 'X', consumed: d(1) },
      { ingredientId: 'y', ingredientName: 'Y', consumed: d('0.02') },
    ];
    const plan = aggregateByIngredient(lines);
    expect(plan.map((p) => [p.ingredientId, p.required.toString()])).toEqual([
      ['x', '1'],
      ['y', '0.2'],
    ]);
  });

  it('nao muta a linha de origem ao somar', () => {
    const first = d(1);
    aggregateByIngredient([
      { ingredientId: 'x', ingredientName: 'X', consumed: first },
      { ingredientId: 'x', ingredientName: 'X', consumed: d(2) },
    ]);
    expect(first.toString()).toBe('1');
  });

  it('lote vazio nao planeja nada', () => {
    expect(aggregateByIngredient([])).toEqual([]);
  });
});

describe('plano da baixa: a regra do piso sobre o TOTAL', () => {
  const required = aggregateByIngredient([
    { ingredientId: 'x', ingredientName: 'Pao', consumed: d(1) },
    { ingredientId: 'x', ingredientName: 'Pao', consumed: d(1) },
    { ingredientId: 'z', ingredientName: 'Queijo', consumed: d('0.5') },
  ]);

  it('duas baixas de 1 com saldo 1 NAO cabem juntas quando o piso esta ligado', () => {
    expect(
      stockShortages(
        required,
        new Map([
          ['x', d(1)],
          ['z', d(10)],
        ]),
        true,
      ),
    ).toEqual([
      {
        ingredientId: 'x',
        ingredientName: 'Pao',
        required: '2',
        available: '1',
      },
    ]);
  });

  it('sem piso a filial convive com saldo negativo: nada falta', () => {
    expect(
      stockShortages(
        required,
        new Map([
          ['x', d(0)],
          ['z', d(-3)],
        ]),
        false,
      ),
    ).toEqual([]);
  });

  it('insumo ausente na filial recusa sempre, com `available` nulo', () => {
    expect(stockShortages(required, new Map([['x', d(5)]]), false)).toEqual([
      {
        ingredientId: 'z',
        ingredientName: 'Queijo',
        required: '0.5',
        available: null,
      },
    ]);
  });

  it('saldo exatamente igual ao exigido cabe', () => {
    expect(
      stockShortages(
        required,
        new Map([
          ['x', d(2)],
          ['z', d('0.5')],
        ]),
        true,
      ),
    ).toEqual([]);
  });
});
