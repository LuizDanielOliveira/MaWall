import {
  convertRecipeQuantity,
  draftCreateDish,
  draftSettingsChange,
  draftUpdateDish,
  matchByName,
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
}) {
  return {
    product: { findMany: jest.fn().mockResolvedValue(data.products ?? []) },
    category: {
      findMany: jest.fn().mockResolvedValue(data.categories ?? []),
    },
    kitchenStation: {
      findMany: jest.fn().mockResolvedValue(data.stations ?? []),
    },
    ingredient: {
      findMany: jest.fn().mockResolvedValue(data.ingredients ?? []),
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
const arroz = {
  id: 'ing-arroz',
  name: 'Arroz arbóreo',
  unit: 'KG',
  averageCostCents: 2_000,
};
const cogumelo = {
  id: 'ing-cogumelo',
  name: 'Cogumelo paris',
  unit: 'KG',
  averageCostCents: 6_000,
};
const parmesao = {
  id: 'ing-parmesao',
  name: 'Parmesão',
  unit: 'G',
  averageCostCents: 0,
};

const risoto = (overrides: Partial<CreateDishInput> = {}): CreateDishInput => ({
  name: 'Risoto de cogumelos',
  priceReais: 49.9,
  category: 'Pratos principais',
  createCategoryIfMissing: false,
  station: null,
  description: null,
  preparationTimeMinutes: 20,
  ingredients: [
    { name: 'arroz arborio', quantity: 150, unit: 'g' },
    { name: 'Cogumelo', quantity: 100, unit: 'g' },
    { name: 'parmesão', quantity: 30, unit: 'g' },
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
  it('prepara com ids, quantidade na unidade do insumo, custo e margem', async () => {
    const prisma = prismaWith({
      categories: [{ id: 'cat-1', name: 'Pratos principais', isActive: true }],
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
        recipe: [
          { ingredientId: 'ing-arroz', quantity: 0.15 },
          { ingredientId: 'ing-cogumelo', quantity: 0.1 },
          { ingredientId: 'ing-parmesao', quantity: 30 },
        ],
      },
      permissions: ['product.manage', 'inventory.manage'],
    });
    if (!draft.ok) throw new Error('rascunho recusado');
    // 0,15 kg x R$ 20,00 + 0,1 kg x R$ 60,00 = R$ 9,00; margem 82%.
    expect(draft.preview.linhas).toContain(
      'Custo estimado: R$ 9,00 · margem 82%',
    );
    expect(draft.preview.linhas).toContain('Praça: Cozinha');
    expect(draft.preview.avisos).toEqual([
      'Sem custo cadastrado: Parmesão (o custo fica incompleto).',
    ]);
    // Le so dados da propria filial.
    expect(prisma.ingredient.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenantId: 'tenant-1', branchId: 'branch-1', isActive: true },
      }),
    );
  });

  it('o que falta volta como pergunta, com as opcoes da filial', async () => {
    const prisma = prismaWith({
      products: [{ name: 'Risoto de Cogumelos' }],
      categories: [{ id: 'cat-1', name: 'Massas', isActive: true }],
      stations: [kitchen, { id: 'station-2', name: 'Bar' }],
      ingredients: [arroz],
    });

    const draft = await draftCreateDish(
      ctx(prisma),
      risoto({ priceReais: null, category: 'Pratos principais' }),
    );

    expect(draft.ok).toBe(false);
    if (draft.ok) return;
    expect(draft.problemas).toEqual(
      expect.arrayContaining([
        'Já existe um produto chamado "Risoto de cogumelos" no cardápio. Escolha outro nome ou peça para alterar o existente.',
        'Qual o preço de venda do prato?',
        'Em qual praça o prato é preparado?',
        'Não existe "Cogumelo" no estoque. Cadastre o insumo em Estoque ou troque por outro.',
      ]),
    );
    expect(draft.opcoes).toMatchObject({
      categorias: ['Massas'],
      pracas: ['Cozinha', 'Bar'],
    });
  });

  it('categoria nova so com o pedido explicito, e sem ficha so precisa do cardapio', async () => {
    const prisma = prismaWith({ stations: [kitchen] });
    const draft = await draftCreateDish(
      ctx(prisma),
      risoto({
        category: 'Risotos',
        createCategoryIfMissing: true,
        ingredients: [],
      }),
    );
    expect(draft).toMatchObject({
      ok: true,
      payload: { categoryId: null, createCategoryName: 'Risotos', recipe: [] },
      permissions: ['product.manage'],
    });
  });

  it('recusa unidade que nao converte para a do insumo', async () => {
    const prisma = prismaWith({
      stations: [kitchen],
      ingredients: [
        { id: 'ing-ovo', name: 'Ovo', unit: 'UNIT', averageCostCents: 80 },
      ],
    });
    const draft = await draftCreateDish(
      ctx(prisma),
      risoto({
        category: null,
        ingredients: [{ name: 'Ovo', quantity: 50, unit: 'g' }],
      }),
    );
    expect(draft).toEqual({
      ok: false,
      problemas: ['Ovo é controlado em un; informe a quantidade em un.'],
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
        'A configuração "sessionTimeoutMinutes" não pode ser alterada pela Sinapse; faça em Configurações.',
        'A configuração "currency" não pode ser alterada pela Sinapse; faça em Configurações.',
        'Pedido atrasado após: o valor precisa estar entre 1 e 240 min, sem casas decimais.',
      ],
    });
  });
});
