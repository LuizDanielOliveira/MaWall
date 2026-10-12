import { Prisma } from '@prisma/client';
import {
  INVENTORY_LIST_LIMIT,
  MENU_LIST_LIMIT,
  readInventory,
  readMenu,
} from './catalog-read-model';
import { reportsIncompleteData } from './chat-tool-context';

const NOW = new Date('2026-10-11T22:42:00.000Z');

const product = (
  id: string,
  name: string,
  recipe: Array<[string, number, string, number]> = [],
) => ({
  id,
  name,
  priceCents: 5_490,
  costCents: 0,
  isAvailable: true,
  category: { name: 'Massas' },
  recipe:
    recipe.length > 0
      ? {
          items: recipe.map(([ingredient, quantity, unit, cost]) => ({
            ingredientId: `ing-${ingredient}`,
            quantity: new Prisma.Decimal(quantity),
            ingredient: { name: ingredient, averageCostCents: cost, unit },
          })),
        }
      : null,
});

describe('cardapio para a Sinapse', () => {
  it('o total e o de verdade, e a lista cortada avisa quanto ficou de fora', async () => {
    const listed = Array.from({ length: MENU_LIST_LIMIT }, (_, index) =>
      product(`p${index}`, `Prato ${index}`),
    );
    const prisma = {
      product: {
        findMany: jest.fn().mockResolvedValue(listed),
        count: jest.fn().mockResolvedValue(212),
      },
    };
    const menu = await readMenu(
      { prisma: prisma as never, matrix: () => Promise.resolve(null) },
      {
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        produto: null,
        canSeeRecipe: true,
      },
    );
    expect(menu.output.totalActive).toBe(212);
    expect(menu.output.dadosIncompletos).toContain('150 primeiros');
    expect(menu.output.dadosIncompletos).toContain('de 212 ativos');
    // So assim a resposta pode dizer "dados incompletos".
    expect(reportsIncompleteData(menu.output)).toBe(true);
    expect(menu.usedRecipe).toBe(false);
  });

  it('pelo nome, sem acento nem caixa, traz a ficha tecnica com o custo de cada insumo', async () => {
    const lasanha = product('p1', 'Lasanha Bolonhesa', [
      ['Massa de lasanha', 0.15, 'KG', 2_400],
      ['Molho bolonhesa', 0.2, 'KG', 3_000],
      ['Manjericão', 2, 'UNIT', 0],
    ]);
    const prisma = {
      product: {
        findMany: jest
          .fn()
          .mockResolvedValueOnce([
            { id: 'p1', name: 'Lasanha Bolonhesa' },
            { id: 'p2', name: 'Filé à parmegiana' },
          ])
          .mockResolvedValueOnce([lasanha]),
        count: jest.fn(),
      },
    };
    const menu = await readMenu(
      { prisma: prisma as never },
      {
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        produto: 'LASANHA',
        canSeeRecipe: true,
      },
    );

    expect(menu.output).toMatchObject({
      totalActive: 2,
      filtro: 'LASANHA',
      encontrados: 1,
    });
    const [item] = menu.output.products as Array<Record<string, unknown>>;
    expect(item).toMatchObject({
      ref: 'menu:p1',
      name: 'Lasanha Bolonhesa',
      fichaTecnica: [
        {
          insumo: 'Massa de lasanha',
          quantidadePorPorcao: 0.15,
          unidade: 'kg',
          custoNaPorcaoCents: 360,
        },
        {
          insumo: 'Molho bolonhesa',
          quantidadePorPorcao: 0.2,
          unidade: 'kg',
          custoNaPorcaoCents: 600,
        },
        // Insumo sem custo cadastrado nao vira zero.
        {
          insumo: 'Manjericão',
          quantidadePorPorcao: 2,
          unidade: 'un',
          custoNaPorcaoCents: null,
        },
      ],
    });
    expect(menu.usedRecipe).toBe(true);
    expect(menu.sources).toEqual([['menu:p1', 'Lasanha Bolonhesa']]);
    // Os detalhes so foram lidos para o prato achado.
    expect(prisma.product.findMany).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        where: expect.objectContaining({ id: { in: ['p1'] } }) as unknown,
      }),
    );
  });

  it('"file" acha "Filé"; sem ver o estoque, a ficha nao sai e diz por que', async () => {
    const prisma = {
      product: {
        findMany: jest
          .fn()
          .mockResolvedValueOnce([{ id: 'p2', name: 'Filé à parmegiana' }])
          .mockResolvedValueOnce([
            product('p2', 'Filé à parmegiana', [
              ['Filé mignon', 0.2, 'KG', 9_000],
            ]),
          ]),
        count: jest.fn(),
      },
    };
    const menu = await readMenu(
      { prisma: prisma as never },
      {
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        produto: 'file',
        canSeeRecipe: false,
      },
    );
    const [item] = menu.output.products as Array<Record<string, unknown>>;
    expect(item.name).toBe('Filé à parmegiana');
    expect(item).not.toHaveProperty('fichaTecnica');
    expect(menu.output.fichaTecnica).toContain('"Visualizar estoque"');
    expect(menu.usedRecipe).toBe(false);
  });
});

describe('estoque para a Sinapse', () => {
  const ingredient = (name: string, stock: number, cost: number) => ({
    name,
    currentStock: new Prisma.Decimal(stock),
    minimumStock: new Prisma.Decimal(1),
    unit: 'KG',
    averageCostCents: cost,
  });

  function prismaWith(total: number) {
    const all = Array.from({ length: total }, (_, index) =>
      ingredient(`Insumo ${index}`, 2, 1_000),
    );
    return {
      ingredient: {
        findMany: jest
          .fn()
          .mockResolvedValueOnce(all.slice(0, INVENTORY_LIST_LIMIT))
          .mockResolvedValueOnce(all),
      },
      purchaseOrder: {
        findMany: jest.fn().mockResolvedValue([
          { totalCents: 45_000, expectedAt: new Date('2026-10-14T13:00:00Z') },
          { totalCents: 12_000, expectedAt: new Date('2026-10-12T13:00:00Z') },
          { totalCents: 8_000, expectedAt: null },
        ]),
        count: jest.fn().mockResolvedValue(1),
        aggregate: jest.fn().mockResolvedValue({
          _sum: { totalCents: 230_000 },
          _count: { _all: 6 },
        }),
      },
    };
  }

  it('traz custo medio, valor parado de cada insumo e o valor total de todos', async () => {
    const prisma = prismaWith(130);
    const inventory = await readInventory(
      { prisma: prisma as never, risk: () => Promise.resolve(null) },
      {
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        timeZone: 'America/Sao_Paulo',
        now: NOW,
      },
    );
    expect(inventory.totalActive).toBe(130);
    // 130 insumos x 2 kg x R$ 10,00 = R$ 2.600,00, nao so os 120 da lista.
    expect(inventory.valorTotalEmEstoqueCents).toBe(260_000);
    expect(inventory.ingredients).toHaveLength(INVENTORY_LIST_LIMIT);
    expect(inventory.ingredients[0]).toEqual({
      name: 'Insumo 0',
      currentStock: 2,
      minimumStock: 1,
      unit: 'KG',
      custoMedioCents: 1_000,
      valorEmEstoqueCents: 2_000,
    });
    expect(inventory.dadosIncompletos).toContain('120 primeiros');
    expect(reportsIncompleteData(inventory)).toBe(true);
  });

  it('resume as compras sem nome de fornecedor', async () => {
    const prisma = prismaWith(3);
    const inventory = await readInventory(
      { prisma: prisma as never },
      {
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        timeZone: 'America/Sao_Paulo',
        now: NOW,
      },
    );
    expect(inventory.compras).toEqual({
      periodo: 'últimos 30 dias',
      pedidosEmAberto: 3,
      valorEmAbertoCents: 65_000,
      rascunhos: 1,
      proximaEntregaPrevista: '12/10',
      recebidasNoPeriodo: 6,
      valorRecebidoNoPeriodoCents: 230_000,
    });
    expect(inventory).not.toHaveProperty('dadosIncompletos');
    expect(
      JSON.stringify(prisma.purchaseOrder.findMany.mock.calls),
    ).not.toMatch(/supplier/);
  });
});
