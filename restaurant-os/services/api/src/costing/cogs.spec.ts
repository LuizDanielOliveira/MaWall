import { Prisma } from '@prisma/client';
import {
  freezeRecipeLines,
  liveRecipeLines,
  recipeCostBreakdown,
  recipeUnitCostCents,
  resolveLineCogs,
  resolveOrderItemCogs,
  resolveProductCogs,
  resolveUnitCogs,
  thawRecipeLines,
  type RecipeCostLine,
} from './cogs';

describe('autoridade única de COGS', () => {
  function line(
    ingredientId: string,
    quantity: string,
    unitCostCents: number,
  ): RecipeCostLine {
    return {
      ingredientId,
      ingredientName: ingredientId,
      quantityPerUnit: new Prisma.Decimal(quantity),
      unitCostCents,
    };
  }

  describe('precedência FROZEN > RECIPE > MANUAL > UNKNOWN', () => {
    it('o congelado no pedido vence a receita e o manual', () => {
      expect(
        resolveUnitCogs({
          frozenUnitCostCents: 500,
          frozenSource: 'RECIPE',
          recipeLines: [line('carne', '0.15', 9_000)],
          manualCostCents: 1_200,
        }),
      ).toEqual({
        unitCostCents: 500,
        source: 'FROZEN',
        known: true,
        frozenFrom: 'RECIPE',
      });
    });

    it('a receita vence o custo manual', () => {
      expect(
        resolveUnitCogs({
          recipeLines: [line('carne', '0.15', 3_000), line('pao', '1', 50)],
          manualCostCents: 1_200,
        }),
      ).toEqual({ unitCostCents: 500, source: 'RECIPE', known: true });
    });

    it('sem receita, o custo manual responde', () => {
      expect(
        resolveUnitCogs({ recipeLines: null, manualCostCents: 1_200 }),
      ).toEqual({ unitCostCents: 1_200, source: 'MANUAL', known: true });
    });

    /**
     * `Product.costCents` nasce em 0 no schema. Tratar isso como "custa zero"
     * é o que produz margem 100% no relatório do dono.
     */
    it('custo manual zerado é DESCONHECIDO, não custo zero', () => {
      expect(
        resolveUnitCogs({ recipeLines: null, manualCostCents: 0 }),
      ).toEqual({ unitCostCents: 0, source: 'UNKNOWN', known: false });
    });

    it('receita vazia não é custo zero: cai para o degrau seguinte', () => {
      expect(
        resolveUnitCogs({ recipeLines: [], manualCostCents: 800 }),
      ).toEqual({ unitCostCents: 800, source: 'MANUAL', known: true });
    });

    /**
     * RED — RECEITA SEM PREÇO NENHUM NÃO É CUSTO ZERO.
     *
     * `Ingredient.averageCostCents` nasce em 0 (schema) e continua em 0 para
     * quem dá entrada de estoque sem digitar preço unitário
     * (`StockService.manualIn` preserva a média quando `unitCostCents` vem
     * indefinido). Isso é o caso COMUM, não a borda.
     *
     * O degrau MANUAL sempre exigiu `> 0` para responder; o RECIPE não exigia
     * nada, então uma receita inteira a zero devolvia `known: true` com custo
     * zero e ATROPELAVA um custo manual válido. No relatório do dono isso sai
     * como `costCents: 0`, `marginPercent: 100` e `unitsWithoutCost: 0` — o
     * relatório AFIRMANDO que conhece um custo que ninguém cadastrou.
     */
    it('receita com TODOS os ingredientes sem preço não vence o custo manual', () => {
      expect(
        resolveUnitCogs({
          recipeLines: [line('carne', '0.2', 0), line('pao', '1', 0)],
          manualCostCents: 1_200,
        }),
      ).toEqual({ unitCostCents: 1_200, source: 'MANUAL', known: true });
    });

    it('receita sem preço e sem manual é DESCONHECIDA, não custo zero', () => {
      expect(
        resolveUnitCogs({
          recipeLines: [line('carne', '0.2', 0)],
          manualCostCents: 0,
        }),
      ).toEqual({ unitCostCents: 0, source: 'UNKNOWN', known: false });
    });

    /**
     * RED — RECEITA PARCIALMENTE PRECIFICADA RESPONDE UM PISO, E DIZ ISSO.
     *
     * Aqui a receita sabe de alguma coisa (a carne tem preço), então ela é a
     * melhor resposta disponível — mas é um PISO, não o custo. Antes o veredito
     * saía indistinguível de um custo completo, e o relatório mostrava margem
     * superestimada como se fosse apurada.
     */
    it('receita com ALGUMA linha sem preço responde o piso e declara parcial', () => {
      expect(
        resolveUnitCogs({
          recipeLines: [line('carne', '0.2', 3_000), line('queijo', '0.05', 0)],
        }),
      ).toEqual({
        unitCostCents: 600,
        source: 'RECIPE',
        known: true,
        partial: true,
        unpricedLines: 1,
      });
    });

    /** Receita completa NÃO carrega os campos de parcial — silêncio é o sinal. */
    it('receita inteiramente precificada não é parcial', () => {
      const verdict = resolveUnitCogs({
        recipeLines: [line('carne', '0.15', 3_000), line('pao', '1', 50)],
      });
      expect(verdict.partial).toBeUndefined();
      expect(verdict.unpricedLines).toBeUndefined();
    });

    /**
     * Quantidade zerada em toda linha também produz total zero — por outro
     * motivo, com o mesmo efeito de mentira. RECEITA só responde quando
     * produziu um número POSITIVO a partir de alguma linha precificada.
     */
    it('receita cujo total arredonda para zero cai para o degrau seguinte', () => {
      expect(
        resolveUnitCogs({
          recipeLines: [line('carne', '0', 3_000)],
          manualCostCents: 900,
        }),
      ).toEqual({ unitCostCents: 900, source: 'MANUAL', known: true });
    });

    /**
     * O item foi vendido quando ninguém sabia o custo. Cair para a receita de
     * HOJE seria reescrever o passado — o defeito que o congelamento fecha.
     */
    it('congelado como DESCONHECIDO permanece desconhecido', () => {
      expect(
        resolveUnitCogs({
          frozenUnitCostCents: null,
          frozenSource: 'UNKNOWN',
          recipeLines: [line('carne', '0.15', 3_000)],
          manualCostCents: 1_200,
        }),
      ).toEqual({
        unitCostCents: 0,
        source: 'FROZEN',
        known: false,
        frozenFrom: 'UNKNOWN',
      });
    });

    it('snapshot com origem inválida é ignorado (cai para a receita)', () => {
      expect(
        resolveUnitCogs({
          frozenUnitCostCents: 999,
          frozenSource: 'SEI_LA',
          recipeLines: [line('carne', '0.1', 3_000)],
        }),
      ).toEqual({ unitCostCents: 300, source: 'RECIPE', known: true });
    });

    it('custo congelado negativo é ignorado', () => {
      expect(
        resolveUnitCogs({
          frozenUnitCostCents: -1,
          frozenSource: 'RECIPE',
          manualCostCents: 700,
        }),
      ).toEqual({ unitCostCents: 700, source: 'MANUAL', known: true });
    });

    it('sem nenhum degrau, devolve DESCONHECIDO honesto', () => {
      expect(resolveUnitCogs({})).toEqual({
        unitCostCents: 0,
        source: 'UNKNOWN',
        known: false,
      });
    });
  });

  describe('recipeUnitCostCents', () => {
    it('arredonda UMA vez, no fim', () => {
      // 3 × (0,333 × 100) = 99,9 → 100. Arredondar linha a linha daria 3×33=99.
      const lines = [
        line('a', '0.333', 100),
        line('b', '0.333', 100),
        line('c', '0.333', 100),
      ];
      expect(recipeUnitCostCents(lines)).toBe(100);
    });

    it('receita ausente ou vazia devolve null (≠ custo zero)', () => {
      expect(recipeUnitCostCents(null)).toBeNull();
      expect(recipeUnitCostCents([])).toBeNull();
    });

    it('recipeCostBreakdown separa linha precificada de linha sem preço', () => {
      expect(
        recipeCostBreakdown([
          line('carne', '0.2', 3_000),
          line('queijo', '0.05', 0),
          line('sal', '0.01', 0),
        ]),
      ).toEqual({ totalCents: 600, pricedLines: 1, unpricedLines: 2 });
      expect(recipeCostBreakdown(null)).toBeNull();
      expect(recipeCostBreakdown([])).toBeNull();
    });
  });

  describe('congelar e descongelar', () => {
    it('ida e volta preserva a quantidade decimal exata', () => {
      const lines = [line('carne', '0.15', 3_000), line('pao', '1', 50)];
      const frozen = freezeRecipeLines(lines);
      expect(frozen).toEqual([
        {
          ingredientId: 'carne',
          ingredientName: 'carne',
          quantityPerUnit: '0.15',
          unitCostCents: 3_000,
        },
        {
          ingredientId: 'pao',
          ingredientName: 'pao',
          quantityPerUnit: '1',
          unitCostCents: 50,
        },
      ]);
      expect(recipeUnitCostCents(thawRecipeLines(frozen))).toBe(500);
    });

    it.each([
      ['nulo', null],
      ['vazio', []],
      ['não-array', { ingredientId: 'x' }],
      [
        'linha sem quantidade',
        [{ ingredientId: 'x', ingredientName: 'x', unitCostCents: 1 }],
      ],
      [
        'quantidade não numérica',
        [
          {
            ingredientId: 'x',
            ingredientName: 'x',
            quantityPerUnit: 'meio quilo',
            unitCostCents: 1,
          },
        ],
      ],
    ])('snapshot %s devolve null em vez de lançar', (_label, value) => {
      expect(thawRecipeLines(value)).toBeNull();
    });
  });

  describe('adaptadores', () => {
    const recipe = {
      items: [
        {
          ingredientId: 'carne',
          quantity: new Prisma.Decimal(0.15),
          ingredient: { name: 'Carne', averageCostCents: 3_000 },
        },
      ],
    };

    it('resolveOrderItemCogs prefere o snapshot do item', () => {
      expect(
        resolveOrderItemCogs({
          unitCostSnapshotCents: 400,
          costSourceSnapshot: 'RECIPE',
          product: { costCents: 1_000, recipe },
        }),
      ).toMatchObject({ unitCostCents: 400, source: 'FROZEN' });
    });

    it('resolveOrderItemCogs sem snapshot usa a receita viva', () => {
      expect(
        resolveOrderItemCogs({
          unitCostSnapshotCents: null,
          costSourceSnapshot: null,
          product: { costCents: 1_000, recipe },
        }),
      ).toMatchObject({ unitCostCents: 450, source: 'RECIPE' });
    });

    /**
     * RED — O CONGELADO TAMBÉM PRECISA DIZER QUE É PARCIAL.
     *
     * O snapshot não guarda "parcial" numa coluna, mas guarda as LINHAS: a
     * procedência está dentro do próprio `recipeSnapshot`. Sem ler dali, um
     * item vendido com ingrediente sem preço vira, para sempre, um custo que se
     * apresenta como completo.
     */
    it('resolveOrderItemCogs deriva "parcial" das linhas congeladas', () => {
      expect(
        resolveOrderItemCogs({
          unitCostSnapshotCents: 600,
          costSourceSnapshot: 'RECIPE',
          recipeSnapshot: [
            {
              ingredientId: 'carne',
              ingredientName: 'Carne',
              quantityPerUnit: '0.2',
              unitCostCents: 3_000,
            },
            {
              ingredientId: 'queijo',
              ingredientName: 'Queijo',
              quantityPerUnit: '0.05',
              unitCostCents: 0,
            },
          ],
          product: { costCents: 1_000, recipe },
        }),
      ).toEqual({
        unitCostCents: 600,
        source: 'FROZEN',
        known: true,
        frozenFrom: 'RECIPE',
        partial: true,
        unpricedLines: 1,
      });
    });

    it('congelado com todas as linhas precificadas não é parcial', () => {
      const verdict = resolveOrderItemCogs({
        unitCostSnapshotCents: 450,
        costSourceSnapshot: 'RECIPE',
        recipeSnapshot: [
          {
            ingredientId: 'carne',
            ingredientName: 'Carne',
            quantityPerUnit: '0.15',
            unitCostCents: 3_000,
          },
        ],
        product: { costCents: 1_000, recipe },
      });
      expect(verdict.partial).toBeUndefined();
    });

    /** Catálogo não tem pedido: FROZEN não existe por definição. */
    it('resolveProductCogs nunca devolve FROZEN', () => {
      expect(resolveProductCogs({ costCents: 1_000, recipe })).toMatchObject({
        unitCostCents: 450,
        source: 'RECIPE',
      });
      expect(
        resolveProductCogs({ costCents: 1_000, recipe: null }),
      ).toMatchObject({ unitCostCents: 1_000, source: 'MANUAL' });
    });

    it('liveRecipeLines devolve null para receita sem itens', () => {
      expect(liveRecipeLines(null)).toBeNull();
      expect(liveRecipeLines({ items: [] })).toBeNull();
    });

    it('resolveLineCogs multiplica o unitário pela quantidade', () => {
      expect(
        resolveLineCogs(
          { frozenUnitCostCents: 450, frozenSource: 'RECIPE' },
          3,
        ),
      ).toMatchObject({ unitCostCents: 450, lineCostCents: 1_350 });
    });
  });
});
