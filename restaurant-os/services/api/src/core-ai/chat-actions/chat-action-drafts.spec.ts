import {
  convertRecipeQuantity,
  draftCreateDish,
  draftSettingsChange,
  draftUpdateDish,
  matchByName,
  readCreateDishInput,
  type CreateDishInput,
} from './chat-action-drafts';

const regionalization = {
  locale: 'pt-BR',
  currency: 'BRL',
  timeZone: 'America/Sao_Paulo',
};

function prismaWith(data: {
  products?: Array<Record<string, unknown>>;
  categories?: Array<Record<string, unknown>>;
  stations?: Array<Record<string, unknown>>;
  ingredients?: Array<Record<string, unknown>>;
  settings?: Record<string, unknown> | null;
}) {
  return {
    brand: { findFirst: jest.fn().mockResolvedValue(null) },
    product: { findMany: jest.fn().mockResolvedValue(data.products ?? []) },
    category: {
      findMany: jest.fn().mockResolvedValue(data.categories ?? []),
    },
    kitchenStation: {
      findMany: jest.fn().mockResolvedValue(data.stations ?? []),
    },
    ingredient: {
      findMany: jest.fn().mockResolvedValue(
        (data.ingredients ?? []).map((item) => ({
          isActive: true,
          currentStock: 0,
          ...item,
        })),
      ),
    },
    branchSettings: {
      findFirst: jest.fn().mockResolvedValue(data.settings ?? null),
    },
  };
}

const ctx = (prisma: ReturnType<typeof prismaWith>) => ({
  prisma: prisma as never,
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  regionalization,
});

const kitchen = { id: 'station-1', name: 'Cozinha' };
const principais = { id: 'cat-1', name: 'Pratos principais', isActive: true };
const arroz = {
  id: 'ing-arroz',
  name: 'Arroz arbóreo',
  unit: 'KG',
  averageCostCents: 2_000,
  currentStock: 3,
};
const cogumelo = {
  id: 'ing-cogumelo',
  name: 'Cogumelo paris',
  unit: 'KG',
  averageCostCents: 6_000,
  currentStock: 1,
};
const parmesao = {
  id: 'ing-parmesao',
  name: 'Parmesão',
  unit: 'G',
  averageCostCents: 0,
  currentStock: 900,
};

type IngredientLine = CreateDishInput['ingredients'][number];
const existing = (
  name: string,
  quantity: number,
  unit: string,
): IngredientLine => ({ name, quantity, unit, newIngredient: null });
const novo = (
  overrides: Partial<NonNullable<IngredientLine['newIngredient']>> = {},
): NonNullable<IngredientLine['newIngredient']> => ({
  unit: 'kg',
  costPerUnitReais: null,
  packageQuantity: null,
  packageUnit: null,
  packagePriceReais: null,
  currentStock: null,
  minimumStock: null,
  ...overrides,
});

const risoto = (overrides: Partial<CreateDishInput> = {}): CreateDishInput => ({
  name: 'Risoto de cogumelos',
  priceReais: 49.9,
  category: 'Pratos principais',
  createCategoryIfMissing: false,
  station: null,
  description: null,
  preparationTimeMinutes: 20,
  ingredients: [
    existing('arroz arborio', 150, 'g'),
    existing('Cogumelo', 100, 'g'),
    existing('parmesão', 30, 'g'),
  ],
  ...overrides,
});

describe('unidade da ficha tecnica', () => {
  it('converte para a unidade do insumo, que e como a ficha guarda', () => {
    expect(convertRecipeQuantity(150, 'g', 'KG')).toBe(0.15);
    expect(convertRecipeQuantity(0.2, 'l', 'ML')).toBe(200);
    expect(convertRecipeQuantity(2, 'un', 'UNIT')).toBe(2);
  });

  it('recusa conversao sem sentido em vez de chutar', () => {
    expect(convertRecipeQuantity(150, 'g', 'UNIT')).toBeNull();
    expect(convertRecipeQuantity(1, 'kg', 'L')).toBeNull();
  });
});

describe('nome em vez de id', () => {
  const items = [
    { name: 'Arroz arbóreo' },
    { name: 'Arroz branco' },
    { name: 'Feijão' },
  ];

  it('acha o exato sem acento e um unico parcial', () => {
    expect(matchByName(items, 'arroz arboreo')).toEqual({ item: items[0] });
    expect(matchByName(items, 'feij')).toEqual({ item: items[2] });
  });

  it('dois candidatos viram pergunta, nenhum vira ausencia', () => {
    expect(matchByName(items, 'arroz')).toEqual({
      ambiguous: [items[0], items[1]],
    });
    expect(matchByName(items, 'macarrão')).toEqual({ missing: true });
  });
});

describe('prato novo', () => {
  it('com insumos do estoque: ids, unidade do insumo, custo, CMV e porcoes', async () => {
    const prisma = prismaWith({
      categories: [principais],
      stations: [kitchen],
      ingredients: [{ ...arroz, name: 'Arroz arborio' }, cogumelo, parmesao],
    });

    const draft = await draftCreateDish(ctx(prisma), risoto());

    expect(draft).toMatchObject({
      ok: true,
      actionKey: 'menu.create_dish',
      payload: {
        name: 'Risoto de cogumelos',
        priceCents: 4_990,
        categoryId: 'cat-1',
        createCategoryName: null,
        kitchenStationId: 'station-1',
        newIngredients: [],
        recipe: [
          {
            ingredientId: 'ing-arroz',
            newIngredientIndex: null,
            quantity: 0.15,
          },
          {
            ingredientId: 'ing-cogumelo',
            newIngredientIndex: null,
            quantity: 0.1,
          },
          {
            ingredientId: 'ing-parmesao',
            newIngredientIndex: null,
            quantity: 30,
          },
        ],
      },
      permissions: ['product.manage', 'inventory.manage'],
    });
    if (!draft.ok) throw new Error('rascunho recusado');
    // Os R$ 9,00 conhecidos não são custo/CMV completos: falta Parmesão.
    expect(
      draft.preview.linhas.some((line) => line.startsWith('Custo por porção:')),
    ).toBe(false);
    expect(draft.preview.detalhe).toMatchObject({
      custo: null,
      cmv: null,
      margem: null,
    });
    // O cogumelo (1 kg / 0,1 kg) limita: 10 porcoes.
    expect(draft.preview.linhas).toContain(
      'Com o estoque atual dá para 10 porções',
    );
    expect(draft.preview.linhas).toContain(
      'Ficha técnica por porção: 0,15 kg de Arroz arborio; 0,1 kg de Cogumelo paris (você disse "Cogumelo"); 30 g de Parmesão',
    );
    expect(draft.preview.avisos).toEqual([
      'Sem custo cadastrado: Parmesão (o custo do prato fica incompleto).',
    ]);
    expect(prisma.ingredient.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        // Sem marca separada na lente, so o estoque da operacao: o insumo
        // homonimo de uma marca separada nao pode ser escolhido aqui.
        where: { tenantId: 'tenant-1', branchId: 'branch-1', brandId: null },
      }),
    );
  });

  it('insumo que nao existe entra no estoque, com o custo tirado do pacote', async () => {
    const prisma = prismaWith({
      categories: [principais],
      stations: [kitchen],
      ingredients: [arroz],
    });
    const draft = await draftCreateDish(
      ctx(prisma),
      risoto({
        ingredients: [
          existing('arroz arbóreo', 150, 'g'),
          {
            name: 'cogumelo shitake',
            quantity: 100,
            unit: 'g',
            newIngredient: novo({
              packageQuantity: 500,
              packageUnit: 'g',
              packagePriceReais: 30,
              currentStock: 2,
              minimumStock: 0.5,
            }),
          },
        ],
      }),
    );

    expect(draft).toMatchObject({
      ok: true,
      payload: {
        newIngredients: [
          {
            name: 'Cogumelo shitake',
            unit: 'KG',
            averageCostCents: 6_000,
            currentStock: 2,
            minimumStock: 0.5,
          },
        ],
        recipe: [
          {
            ingredientId: 'ing-arroz',
            newIngredientIndex: null,
            quantity: 0.15,
          },
          { ingredientId: null, newIngredientIndex: 0, quantity: 0.1 },
        ],
      },
    });
    if (!draft.ok) return;
    expect(draft.preview.linhas).toEqual(
      expect.arrayContaining([
        'Ficha técnica por porção: 0,15 kg de Arroz arbóreo; 0,1 kg de Cogumelo shitake (novo no estoque)',
        'Novos insumos no estoque: Cogumelo shitake: controle em kg, custo R$ 60,00/kg (pacote de 500 g por R$ 30,00), estoque inicial 2 kg, mínimo 0,5 kg',
        'Custo por porção: R$ 9,00 · CMV 18% · contribuição parcial dos insumos R$ 40,90 por prato (não é lucro líquido)',
        'Com o estoque atual dá para 20 porções',
      ]),
    );
  });

  it('o que falta volta como pergunta, sem inventar custo, categoria ou praca', async () => {
    const prisma = prismaWith({
      products: [{ name: 'Risoto de Cogumelos' }],
      categories: [{ id: 'cat-2', name: 'Massas', isActive: true }],
      stations: [kitchen, { id: 'station-2', name: 'Bar' }],
      ingredients: [arroz],
    });

    const draft = await draftCreateDish(
      ctx(prisma),
      risoto({
        priceReais: null,
        category: null,
        ingredients: [
          existing('arroz', 150, 'g'),
          existing('Cogumelo', 100, 'g'),
          {
            name: 'Manteiga',
            quantity: 20,
            unit: 'g',
            newIngredient: novo({ unit: 'kg', currentStock: 1 }),
          },
        ],
      }),
    );

    expect(draft.ok).toBe(false);
    if (draft.ok) return;
    expect(draft.problemas).toEqual([
      'Já existe um produto chamado "Risoto de cogumelos" no cardápio. Escolha outro nome ou peça para alterar o existente.',
      'Qual o preço de venda do prato?',
      'Em qual categoria do cardápio o prato entra?',
      'Em qual praça o prato é preparado?',
      '"Cogumelo" não existe no estoque. Para cadastrar, preciso: a unidade de controle (kg, g, l, ml ou un), o custo por unidade ou o preço e o tamanho do pacote, e, se tiver, quanto há agora e o estoque mínimo.',
      'Quanto custa "Manteiga"? Diga o preço por kg, ou o preço e o tamanho do pacote que você compra.',
    ]);
    expect(draft.opcoes).toMatchObject({
      categorias: ['Massas'],
      pracas: ['Cozinha', 'Bar'],
    });
  });

  it('avisa CMV alto, venda bloqueada sem estoque e custo que arredonda em gramas', async () => {
    const prisma = prismaWith({
      categories: [principais],
      stations: [kitchen],
      settings: { blockSaleWithoutStock: true },
    });
    const draft = await draftCreateDish(
      ctx(prisma),
      risoto({
        priceReais: 10,
        ingredients: [
          {
            name: 'Açafrão',
            quantity: 200,
            unit: 'g',
            newIngredient: novo({ unit: 'g', costPerUnitReais: 0.035 }),
          },
        ],
      }),
    );
    expect(draft.ok).toBe(true);
    if (!draft.ok) return;
    expect(draft.preview.linhas).toContain(
      'Custo por porção: R$ 8,00 · CMV 80% · contribuição parcial dos insumos R$ 2,00 por prato (não é lucro líquido)',
    );
    expect(draft.preview.avisos).toEqual([
      'O custo de Açafrão por g arredonda de 0,035 para R$ 0,04; controlar em kg deixa o custo exato.',
      'CMV de 80% está alto; em restaurante o comum fica entre 25% e 35%.',
      '"Bloquear venda sem estoque" está ligado: o prato só vende depois da entrada dos insumos.',
    ]);
  });

  it('insumo inativo pede reativacao; existente com cadastro novo usa o existente', async () => {
    const inactive = await draftCreateDish(
      ctx(
        prismaWith({
          categories: [principais],
          stations: [kitchen],
          ingredients: [{ ...cogumelo, name: 'Cogumelo', isActive: false }],
        }),
      ),
      risoto({
        ingredients: [
          {
            name: 'cogumelo',
            quantity: 100,
            unit: 'g',
            newIngredient: novo({ costPerUnitReais: 60 }),
          },
        ],
      }),
    );
    expect(inactive).toEqual({
      ok: false,
      problemas: [
        '"Cogumelo" existe no estoque mas está inativo. Reative em Estoque ou use outro insumo.',
      ],
    });

    const reuse = await draftCreateDish(
      ctx(
        prismaWith({
          categories: [principais],
          stations: [kitchen],
          ingredients: [arroz],
        }),
      ),
      risoto({
        ingredients: [
          {
            name: 'Arroz arbóreo',
            quantity: 150,
            unit: 'g',
            newIngredient: novo({ costPerUnitReais: 25 }),
          },
        ],
      }),
    );
    expect(reuse).toMatchObject({
      ok: true,
      payload: { newIngredients: [], recipe: [{ ingredientId: 'ing-arroz' }] },
    });
    if (!reuse.ok) return;
    expect(reuse.preview.avisos).toContain(
      'Arroz arbóreo já existe no estoque; usei o cadastro existente.',
    );
  });

  it('categoria nova so com o pedido explicito', async () => {
    const prisma = prismaWith({ stations: [kitchen], ingredients: [arroz] });
    const draft = await draftCreateDish(
      ctx(prisma),
      risoto({
        category: 'risotos',
        createCategoryIfMissing: true,
        ingredients: [existing('Arroz arbóreo', 150, 'g')],
      }),
    );
    expect(draft).toMatchObject({
      ok: true,
      payload: { categoryId: null, createCategoryName: 'Risotos' },
    });
  });

  it('recusa unidade que nao converte para a do insumo', async () => {
    const prisma = prismaWith({
      categories: [principais],
      stations: [kitchen],
      ingredients: [
        { id: 'ing-ovo', name: 'Ovo', unit: 'UNIT', averageCostCents: 80 },
      ],
    });
    const draft = await draftCreateDish(
      ctx(prisma),
      risoto({ ingredients: [existing('Ovo', 50, 'g')] }),
    );
    expect(draft).toEqual({
      ok: false,
      problemas: ['Ovo é controlado em un; informe a quantidade em un.'],
    });
  });
});

describe('ficha tecnica sem o modo estrito do Claude', () => {
  it('a entrada certa passa igual', () => {
    const input = risoto({
      ingredients: [
        existing('arroz arborio', 150, 'g'),
        {
          name: 'Trufa',
          quantity: 5,
          unit: 'g',
          newIngredient: novo({ unit: 'g', costPerUnitReais: 2.5 }),
        },
      ],
    });
    expect(readCreateDishInput(input)).toEqual(input);
  });

  it('numero em texto vale, lixo vira vazio e nada lanca', () => {
    expect(
      readCreateDishInput({
        name: 'Risoto',
        priceReais: '49,90',
        category: '  ',
        station: 7,
        ingredients: [
          { name: 'Arroz', quantity: '0.15', unit: 'kg', newIngredient: 'x' },
          'lixo',
          { quantity: 'muito' },
        ],
      }),
    ).toEqual({
      name: 'Risoto',
      priceReais: 49.9,
      category: null,
      createCategoryIfMissing: false,
      station: null,
      description: null,
      preparationTimeMinutes: null,
      ingredients: [
        { name: 'Arroz', quantity: 0.15, unit: 'kg', newIngredient: null },
        { name: '', quantity: Number.NaN, unit: '', newIngredient: null },
      ],
    });
  });

  it('entrada vazia vira pergunta para a pessoa, nao erro', async () => {
    const prisma = prismaWith({
      categories: [principais],
      stations: [kitchen],
    });
    const draft = await draftCreateDish(ctx(prisma), readCreateDishInput({}));
    expect(draft.ok).toBe(false);
    if (draft.ok) return;
    expect(draft.problemas).toEqual(
      expect.arrayContaining([
        expect.stringContaining('nome do prato'),
        expect.stringContaining('preço de venda'),
        expect.stringContaining('Quais insumos'),
      ]),
    );
  });
});

describe('o cartao do prato novo', () => {
  it('recebe a ficha em campos e as etapas na ordem em que o servidor executa', async () => {
    const prisma = prismaWith({
      categories: [principais],
      stations: [kitchen],
      ingredients: [
        arroz,
        { ...parmesao, averageCostCents: 9, currentStock: 390 },
      ],
    });
    const draft = await draftCreateDish(
      ctx(prisma),
      risoto({
        category: 'Risotos',
        createCategoryIfMissing: true,
        ingredients: [
          existing('arroz arbóreo', 150, 'g'),
          existing('parmesão', 30, 'g'),
          {
            name: 'cogumelo shitake',
            quantity: 100,
            unit: 'g',
            newIngredient: novo({ costPerUnitReais: 60, currentStock: 2 }),
          },
        ],
      }),
    );
    if (!draft.ok) throw new Error('rascunho recusado');
    expect(draft.preview.detalhe).toEqual({
      tipo: 'prato',
      nome: 'Risoto de cogumelos',
      preco: 'R$ 49,90',
      partes: ['Risotos (categoria nova)', 'Cozinha', '20 min'],
      itens: [
        {
          nome: 'Arroz arbóreo',
          quantidade: '150 g',
          situacao: 'estoque',
          nota: 'no estoque',
          custo: 'R$ 3,00',
        },
        {
          nome: 'Parmesão',
          quantidade: '30 g',
          situacao: 'pouco',
          nota: 'dá para 13 porções',
          custo: 'R$ 2,70',
        },
        {
          nome: 'Cogumelo shitake',
          quantidade: '100 g',
          situacao: 'novo',
          nota: 'novo · entram 2 kg',
          custo: 'R$ 6,00',
        },
      ],
      custo: 'R$ 11,70',
      margem: 'R$ 38,20',
      cmv: 23,
      porcoes: 13,
      etapas: [
        'Cadastrando Cogumelo shitake no estoque',
        'Criando a categoria Risotos',
        'Criando o prato Risoto de cogumelos',
        'Salvando a ficha técnica',
      ],
    });
  });

  it('sem custo cadastrado o cartao nao inventa CMV', async () => {
    const prisma = prismaWith({
      categories: [principais],
      stations: [kitchen],
      ingredients: [{ ...parmesao, currentStock: 0 }],
    });
    const draft = await draftCreateDish(
      ctx(prisma),
      risoto({ ingredients: [existing('parmesão', 30, 'g')] }),
    );
    if (!draft.ok) throw new Error('rascunho recusado');
    expect(draft.preview.detalhe).toMatchObject({
      tipo: 'prato',
      custo: null,
      margem: null,
      cmv: null,
      porcoes: 0,
      itens: [
        {
          nome: 'Parmesão',
          situacao: 'sem_estoque',
          nota: 'sem estoque agora',
          custo: null,
        },
      ],
    });
  });
});

describe('mudar um prato', () => {
  const picanha = {
    id: 'prod-1',
    name: 'Picanha',
    priceCents: 8_990,
    description: null,
    isAvailable: true,
    categoryId: 'cat-1',
    kitchenStationId: 'station-1',
  };
  const input = {
    dish: 'picanha',
    newName: null,
    priceReais: null,
    description: null,
    available: null,
    category: null,
    station: null,
  };

  it('mostra o antes e o depois do preco', async () => {
    const draft = await draftUpdateDish(
      ctx(prismaWith({ products: [picanha] })),
      { ...input, priceReais: 94.9 },
    );
    expect(draft).toMatchObject({
      ok: true,
      actionKey: 'menu.update_dish',
      payload: { productId: 'prod-1', changes: { priceCents: 9_490 } },
    });
    if (!draft.ok) return;
    expect(draft.preview.linhas).toEqual(['Preço: R$ 89,90 → R$ 94,90 (+6%)']);
    expect(draft.preview.detalhe).toEqual({
      tipo: 'mudancas',
      alvo: 'Picanha',
      mudancas: [
        { campo: 'Preço', antes: 'R$ 89,90', depois: 'R$ 94,90', nota: '+6%' },
      ],
      etapas: ['Salvando o prato Picanha'],
    });
  });

  it('pedido que nao muda nada nao vira cartao', async () => {
    const draft = await draftUpdateDish(
      ctx(prismaWith({ products: [picanha] })),
      { ...input, priceReais: 89.9, available: true },
    );
    expect(draft).toEqual({
      ok: false,
      problemas: ['"Picanha" já está assim; não há nada para mudar.'],
    });
  });
});

describe('configuracoes', () => {
  it('mostra antes e depois e avisa do controle de dinheiro', () => {
    const draft = draftSettingsChange(
      { serviceFeePercent: 10, lowStockAlertEnabled: false },
      [
        { setting: 'serviceFeePercent', value: '12%' },
        { setting: 'lowStockAlertEnabled', value: 'sim' },
      ],
    );
    expect(draft).toMatchObject({
      ok: true,
      actionKey: 'settings.update',
      payload: {
        changes: { serviceFeePercent: 12, lowStockAlertEnabled: true },
      },
      permissions: ['settings.manage'],
      preview: {
        linhas: [
          'Taxa de serviço padrão: 10 % → 12 %',
          'Alertar estoque baixo: não → sim',
        ],
        detalhe: {
          tipo: 'mudancas',
          alvo: null,
          mudancas: [
            {
              campo: 'Taxa de serviço padrão',
              antes: '10 %',
              depois: '12 %',
              nota: null,
            },
            {
              campo: 'Alertar estoque baixo',
              antes: 'não',
              depois: 'sim',
              nota: null,
            },
          ],
          etapas: ['Salvando as configurações'],
        },
      },
    });
  });

  it('seguranca e moeda ficam de fora, e valor fora da faixa volta como problema', () => {
    const draft = draftSettingsChange({}, [
      { setting: 'sessionTimeoutMinutes', value: '0' },
      { setting: 'currency', value: 'USD' },
      { setting: 'lateOrderThresholdMinutes', value: '500' },
    ]);
    expect(draft).toEqual({
      ok: false,
      problemas: [
        'A configuração "sessionTimeoutMinutes" não pode ser alterada pela ALI; faça em Configurações.',
        'A configuração "currency" não pode ser alterada pela ALI; faça em Configurações.',
        'Pedido atrasado após: o valor precisa estar entre 1 e 240 min, sem casas decimais.',
      ],
    });
  });
});

describe('categoria na marca ativa do painel', () => {
  /**
   * Dentro de uma marca a Sinapse so enxerga as categorias dela (na Dom
   * Vitorio ela nao pode por o prato numa categoria da Caserita), e categoria
   * nova nasce so nela — o que e "em quais lojas", de quem gerencia a filial.
   */
  const marca = '22222222-2222-4222-8222-222222222222';
  const comMarca = (
    prisma: ReturnType<typeof prismaWith>,
    canChooseStores: boolean,
  ) => ({ ...ctx(prisma), brandId: marca, canChooseStores });
  const soArroz = () =>
    risoto({ ingredients: [existing('Arroz arbóreo', 150, 'g')] });

  it('casa categoria por nome so dentro da marca', async () => {
    const prisma = prismaWith({
      categories: [principais],
      stations: [kitchen],
      ingredients: [arroz],
    });
    const draft = await draftCreateDish(comMarca(prisma, true), soArroz());
    expect(prisma.category.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenantId: 'tenant-1',
          branchId: 'branch-1',
          brands: { some: { brandId: marca } },
        },
      }),
    );
    // Categoria que ja existe: a marca nao entra no rascunho.
    expect(draft).toMatchObject({
      ok: true,
      payload: { categoryId: 'cat-1', createCategoryName: null, brandId: null },
    });
  });

  it('sem marca, a leitura continua da filial inteira', async () => {
    const prisma = prismaWith({
      categories: [principais],
      stations: [kitchen],
      ingredients: [arroz],
    });
    await draftCreateDish(ctx(prisma), soArroz());
    expect(prisma.category.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenantId: 'tenant-1', branchId: 'branch-1' },
      }),
    );
  });

  it('categoria nova dentro da marca nasce nela e pede quem gerencia a filial', async () => {
    const prisma = prismaWith({ stations: [kitchen], ingredients: [arroz] });
    const draft = await draftCreateDish(
      comMarca(prisma, true),
      risoto({
        category: 'risotos',
        createCategoryIfMissing: true,
        ingredients: [existing('Arroz arbóreo', 150, 'g')],
      }),
    );
    expect(draft).toMatchObject({
      ok: true,
      payload: {
        categoryId: null,
        createCategoryName: 'Risotos',
        brandId: marca,
      },
      permissions: ['product.manage', 'inventory.manage', 'branch.manage'],
      preview: {
        linhas: expect.arrayContaining([
          'Categoria: Risotos (categoria nova, só nesta marca)',
        ]) as unknown,
      },
    });
  });

  it('quem nao gerencia a filial recebe o motivo no rascunho, nao um 403 no clique', async () => {
    const prisma = prismaWith({ stations: [kitchen], ingredients: [arroz] });
    const draft = await draftCreateDish(
      comMarca(prisma, false),
      risoto({
        category: 'risotos',
        createCategoryIfMissing: true,
        ingredients: [existing('Arroz arbóreo', 150, 'g')],
      }),
    );
    expect(draft).toMatchObject({
      ok: false,
      problemas: [expect.stringContaining('quem gerencia a filial') as unknown],
    });
  });
});
