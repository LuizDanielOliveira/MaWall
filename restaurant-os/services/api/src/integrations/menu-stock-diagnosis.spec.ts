import {
  diagnoseMenuAgainstStock,
  type ChannelPublicationInput,
  type IngredientInput,
  type MenuProductInput,
} from './menu-stock-diagnosis';

function ingredient(over: Partial<IngredientInput> = {}): IngredientInput {
  return {
    id: 'ing-1',
    name: 'Batata',
    unit: 'kg',
    currentStock: 10,
    minimumStock: 2,
    ...over,
  };
}

function product(over: Partial<MenuProductInput> = {}): MenuProductInput {
  return {
    id: 'prod-1',
    name: 'Batata Frita',
    isActive: true,
    isAvailable: true,
    recipe: { items: [{ ingredientId: 'ing-1', quantity: 0.2 }] },
    ...over,
  };
}

function run(input: {
  products?: MenuProductInput[];
  ingredients?: IngredientInput[];
  publications?: ChannelPublicationInput[];
}) {
  return diagnoseMenuAgainstStock({
    products: input.products ?? [product()],
    ingredients: input.ingredients ?? [ingredient()],
    publications: input.publications ?? [],
  });
}

describe('diagnoseMenuAgainstStock', () => {
  describe('produto sem ficha tecnica', () => {
    it('marca como UNTRACKED quando nao ha ficha', () => {
      const result = run({ products: [product({ recipe: null })] });
      expect(result.products[0].coverage).toBe('UNTRACKED');
      expect(result.summary.untracked).toBe(1);
    });

    it('ficha VAZIA tambem e UNTRACKED', () => {
      // Ficha criada e nunca preenchida nao baixa nada. Tratar como rastreada
      // esconderia justamente o produto que alguem deixou pela metade.
      const result = run({ products: [product({ recipe: { items: [] } })] });
      expect(result.products[0].coverage).toBe('UNTRACKED');
    });
  });

  describe('classificacao de lastro', () => {
    it('OK quando o insumo esta acima do minimo', () => {
      expect(run({}).products[0].coverage).toBe('OK');
    });

    it('AT_RISK quando o insumo chegou NO minimo', () => {
      // O minimo e o ponto de reposicao: chamar de OK desperdicaria o unico
      // aviso que a operacao tem antes do zero.
      const result = run({
        ingredients: [ingredient({ currentStock: 2, minimumStock: 2 })],
      });
      expect(result.products[0].coverage).toBe('AT_RISK');
      expect(result.summary.atRisk).toBe(1);
    });

    it('OUT quando o insumo zerou', () => {
      const result = run({ ingredients: [ingredient({ currentStock: 0 })] });
      expect(result.products[0].coverage).toBe('OUT');
    });

    it('OUT quando o saldo ficou negativo', () => {
      const result = run({ ingredients: [ingredient({ currentStock: -3 })] });
      expect(result.products[0].coverage).toBe('OUT');
    });

    it('o PIOR insumo decide a classificacao do produto', () => {
      const result = run({
        products: [
          product({
            recipe: {
              items: [
                { ingredientId: 'ing-1', quantity: 1 },
                { ingredientId: 'ing-2', quantity: 1 },
              ],
            },
          }),
        ],
        ingredients: [
          ingredient({ id: 'ing-1', currentStock: 100 }),
          ingredient({ id: 'ing-2', name: 'Oleo', currentStock: 0 }),
        ],
      });
      expect(result.products[0].coverage).toBe('OUT');
      expect(result.products[0].limitingIngredients[0].name).toBe('Oleo');
    });

    it('insumo referenciado que nao existe mais conta como acabado', () => {
      // Assumir que esta cheio diria que o produto tem lastro sem haver como
      // saber — e a consequencia e vender o que nao pode sair.
      const result = run({
        products: [
          product({
            recipe: { items: [{ ingredientId: 'fantasma', quantity: 1 }] },
          }),
        ],
        ingredients: [],
      });
      expect(result.products[0].coverage).toBe('OUT');
    });

    it('lista os insumos limitantes do pior para o melhor', () => {
      const result = run({
        products: [
          product({
            recipe: {
              items: [
                { ingredientId: 'ing-1', quantity: 1 },
                { ingredientId: 'ing-2', quantity: 1 },
              ],
            },
          }),
        ],
        ingredients: [
          ingredient({
            id: 'ing-1',
            name: 'Quase',
            currentStock: 1,
            minimumStock: 5,
          }),
          ingredient({
            id: 'ing-2',
            name: 'Zerado',
            currentStock: 0,
            minimumStock: 5,
          }),
        ],
      });
      expect(result.products[0].limitingIngredients.map((i) => i.name)).toEqual(
        ['Zerado', 'Quase'],
      );
    });

    it('nao lista insumo saudavel como limitante', () => {
      const result = run({});
      expect(result.products[0].limitingIngredients).toEqual([]);
    });
  });

  describe('publicado em canal sem lastro', () => {
    it('conta produto publicado que zerou', () => {
      const result = run({
        ingredients: [ingredient({ currentStock: 0 })],
        publications: [{ localProductId: 'prod-1', channel: 'ifood' }],
      });
      expect(result.summary.publishedWithoutStock).toBe(1);
      expect(result.products[0].channels).toEqual(['ifood']);
    });

    it('conta produto publicado SEM ficha tecnica', () => {
      // Vender no marketplace sem lastro nenhum e o pior caso: o cliente paga
      // e a recusa vem depois do dinheiro.
      const result = run({
        products: [product({ recipe: null })],
        publications: [{ localProductId: 'prod-1', channel: 'ifood' }],
      });
      expect(result.summary.publishedWithoutStock).toBe(1);
    });

    it('NAO conta produto sem lastro que so vende aqui', () => {
      const result = run({
        products: [product({ recipe: null })],
        publications: [],
      });
      expect(result.summary.publishedWithoutStock).toBe(0);
      expect(result.summary.untracked).toBe(1);
    });

    it('NAO conta produto publicado que esta apenas em risco', () => {
      // AT_RISK ainda sai hoje; alarmar como "sem lastro" gastaria a atencao
      // que o caso OUT precisa.
      const result = run({
        ingredients: [ingredient({ currentStock: 2, minimumStock: 2 })],
        publications: [{ localProductId: 'prod-1', channel: 'ifood' }],
      });
      expect(result.summary.publishedWithoutStock).toBe(0);
    });

    it('nao repete o canal quando o produto tem dois vinculos', () => {
      // Vinculo por codigo E por nome apontam para o mesmo canal.
      const result = run({
        publications: [
          { localProductId: 'prod-1', channel: 'ifood' },
          { localProductId: 'prod-1', channel: 'ifood' },
        ],
      });
      expect(result.products[0].channels).toEqual(['ifood']);
    });
  });

  describe('exposicao por insumo', () => {
    it('diz quais produtos param quando o insumo acabar', () => {
      const result = run({
        products: [
          product({ id: 'p1', name: 'Batata Frita' }),
          product({ id: 'p2', name: 'Batata Rustica' }),
        ],
        ingredients: [ingredient({ currentStock: 0 })],
      });
      expect(result.ingredients).toHaveLength(1);
      expect(result.ingredients[0].supports.map((s) => s.name).sort()).toEqual([
        'Batata Frita',
        'Batata Rustica',
      ]);
    });

    it('marca em quais canais cada produto sustentado esta publicado', () => {
      const result = run({
        ingredients: [ingredient({ currentStock: 0 })],
        publications: [{ localProductId: 'prod-1', channel: 'ifood' }],
      });
      expect(result.ingredients[0].supports[0].publishedOn).toEqual(['ifood']);
    });

    it('lista SO os insumos que exigem acao', () => {
      // A lista completa de estoque ja existe em outra tela; repetir aqui
      // afogaria o que precisa de compra.
      const result = run({
        ingredients: [
          ingredient({ id: 'ing-1', currentStock: 100 }),
          ingredient({ id: 'ing-2', name: 'Oleo', currentStock: 0 }),
        ],
      });
      expect(result.ingredients.map((i) => i.name)).toEqual(['Oleo']);
      expect(result.summary.ingredientsBelowMinimum).toBe(1);
    });

    it('ordena por quantos produtos o insumo sustenta', () => {
      const result = run({
        products: [
          product({
            id: 'p1',
            name: 'A',
            recipe: { items: [{ ingredientId: 'ing-2', quantity: 1 }] },
          }),
          product({
            id: 'p2',
            name: 'B',
            recipe: { items: [{ ingredientId: 'ing-2', quantity: 1 }] },
          }),
          product({
            id: 'p3',
            name: 'C',
            recipe: { items: [{ ingredientId: 'ing-1', quantity: 1 }] },
          }),
        ],
        ingredients: [
          ingredient({ id: 'ing-1', name: 'Sustenta um', currentStock: 0 }),
          ingredient({ id: 'ing-2', name: 'Sustenta dois', currentStock: 0 }),
        ],
      });
      // A compra que destrava mais venda vem primeiro.
      expect(result.ingredients.map((i) => i.name)).toEqual([
        'Sustenta dois',
        'Sustenta um',
      ]);
    });
  });

  describe('ordenacao e resumo', () => {
    it('coloca o pior caso no topo, publicado antes de interno', () => {
      const result = run({
        products: [
          product({ id: 'ok', name: 'Saudavel' }),
          product({ id: 'sem-ficha', name: 'Sem ficha', recipe: null }),
          product({
            id: 'zerado-interno',
            name: 'Zerado interno',
            recipe: { items: [{ ingredientId: 'vazio', quantity: 1 }] },
          }),
          product({
            id: 'zerado-canal',
            name: 'Zerado no canal',
            recipe: { items: [{ ingredientId: 'vazio', quantity: 1 }] },
          }),
        ],
        ingredients: [
          ingredient({ id: 'ing-1' }),
          ingredient({ id: 'vazio', name: 'Vazio', currentStock: 0 }),
        ],
        publications: [{ localProductId: 'zerado-canal', channel: 'ifood' }],
      });
      expect(result.products.map((p) => p.productId)).toEqual([
        'zerado-canal',
        'zerado-interno',
        'sem-ficha',
        'ok',
      ]);
    });

    it('devolve estrutura vazia sem quebrar quando nao ha cardapio', () => {
      const result = run({ products: [], ingredients: [] });
      expect(result.products).toEqual([]);
      expect(result.ingredients).toEqual([]);
      expect(result.summary).toEqual({
        products: 0,
        untracked: 0,
        publishedWithoutStock: 0,
        atRisk: 0,
        out: 0,
        ingredientsBelowMinimum: 0,
      });
    });
  });
});
