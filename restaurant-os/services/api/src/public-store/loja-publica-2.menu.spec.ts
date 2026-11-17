import {
  pickPopular,
  POPULAR_MIN_UNITS,
  POPULAR_TOP,
  POPULAR_WINDOW_DAYS,
  PublicMenuService,
  publicCompareAtCents,
} from './public-menu.service';

/**
 * LOJA PUBLICA 2.0 (17/11/2026) — os dois campos novos do item do cardapio:
 * `compareAtCents` (o "De R$ X" riscado) e `popular` (o selo "Mais pedido").
 *
 * Sem banco: o que se mede e a regra (quando cada campo SAI e quando nao sai)
 * e a forma da consulta da semana (presa a esta loja, com janela).
 */

describe('publicCompareAtCents: so risca o que e maior que o preco do cartao', () => {
  it('publica quando maior que o preco mostrado', () => {
    expect(publicCompareAtCents(5_990, 4_990)).toBe(5_990);
  });

  it('nao publica igual, menor, nulo, ausente ou torto', () => {
    expect(publicCompareAtCents(4_990, 4_990)).toBeNull();
    expect(publicCompareAtCents(3_000, 4_990)).toBeNull();
    expect(publicCompareAtCents(null, 4_990)).toBeNull();
    expect(publicCompareAtCents(undefined, 4_990)).toBeNull();
    expect(publicCompareAtCents(10.5, 1)).toBeNull();
    expect(publicCompareAtCents(Number.MAX_SAFE_INTEGER, 1)).toBeNull();
  });
});

describe('pickPopular: top 3 da semana, com volume minimo, entre os visiveis', () => {
  const visible = new Set(['a', 'b', 'c', 'd', 'e']);

  it('as regras declaradas sao as do dono: 7 dias, 3 itens, 5 vendas', () => {
    expect(POPULAR_WINDOW_DAYS).toBe(7);
    expect(POPULAR_TOP).toBe(3);
    expect(POPULAR_MIN_UNITS).toBe(5);
  });

  it('pega os tres mais vendidos acima do piso, com desempate estavel por id', () => {
    const sold = [
      { productId: 'a', quantity: 9 },
      { productId: 'b', quantity: 30 },
      { productId: 'c', quantity: 9 },
      { productId: 'd', quantity: 12 },
      { productId: 'e', quantity: 8 },
    ];
    expect([...pickPopular(sold, visible)].sort()).toEqual(['a', 'b', 'd']);
  });

  it('abaixo do piso nao ganha selo, mesmo que seja o primeiro', () => {
    const sold = [
      { productId: 'a', quantity: 4 },
      { productId: 'b', quantity: 2 },
    ];
    expect(pickPopular(sold, visible).size).toBe(0);
  });

  it('produto fora da vitrine nao rouba o selo de quem esta a venda', () => {
    const sold = [
      { productId: 'fora', quantity: 99 },
      { productId: 'a', quantity: 6 },
    ];
    expect([...pickPopular(sold, visible)]).toEqual(['a']);
  });
});

describe('PublicMenuService.build com os campos da loja 2.0', () => {
  function montar(
    products: Array<Record<string, unknown>>,
    soldWeek: Array<{ productId: string; _sum: { quantity: number } }>,
  ) {
    const groupBy = jest.fn((args: { where: Record<string, unknown> }) =>
      Promise.resolve(args.where.order ? soldWeek : []),
    );
    const findMany = jest.fn((args: { where: Record<string, unknown> }) =>
      Promise.resolve(args.where.kitchenStation ? [] : products),
    );
    const service = new PublicMenuService({
      category: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'cat',
            name: 'Pizzas',
            sortOrder: 0,
            isFeatured: false,
            publicNote: null,
          },
        ]),
      },
      product: { findMany },
      kitchenStation: {
        findMany: jest
          .fn()
          .mockResolvedValue([
            { id: 's1', name: 'Cozinha', type: 'KITCHEN', sortOrder: 0 },
          ]),
      },
      productModifierGroup: { findMany: jest.fn().mockResolvedValue([]) },
      modifierGroup: { findMany: jest.fn().mockResolvedValue([]) },
      orderItem: { groupBy },
      branchSettings: { findFirst: jest.fn().mockResolvedValue(null) },
    } as never);
    return { service, groupBy, findMany };
  }

  const produto = (id: string, over: Record<string, unknown> = {}) => ({
    id,
    categoryId: 'cat',
    name: `Pizza ${id}`,
    description: null,
    priceCents: 4_990,
    compareAtCents: null,
    imageUrl: null,
    videoUrl: null,
    galleryImageUrls: [],
    isAvailable: true,
    preparationTimeMinutes: 30,
    tags: [],
    builderKind: 'NONE',
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    type: 'SIMPLE',
    ...over,
  });

  it('publica o preco de antes so quando maior, e o selo so nos campeoes da semana', async () => {
    const { service, findMany } = montar(
      [
        produto('p1', { compareAtCents: 5_990 }),
        produto('p2', { compareAtCents: 4_000 }),
        produto('p3'),
      ],
      [
        { productId: 'p1', _sum: { quantity: 12 } },
        { productId: 'p2', _sum: { quantity: 3 } },
      ],
    );
    const menu = await service.build({
      tenantId: 't1',
      branchId: 'b1',
      brandId: null,
    });
    const [p1, p2, p3] = menu.categories[0].items;
    expect(p1.compareAtCents).toBe(5_990);
    expect(p1.popular).toBe(true);
    // Chave ausente, e nao `null`/`false`: o cartao sem promocao nao paga bytes.
    expect(p2).not.toHaveProperty('compareAtCents');
    expect(p2).not.toHaveProperty('popular');
    expect(p3).not.toHaveProperty('compareAtCents');
    expect(p3).not.toHaveProperty('popular');
    // Nenhum numero de venda viaja.
    expect(JSON.stringify(menu)).not.toMatch(/"quantity"|"_sum"/);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        select: expect.objectContaining({ compareAtCents: true }) as unknown,
      }),
    );
  });

  it('a consulta da semana e presa a ESTA loja, com janela e escopo', async () => {
    const { service, groupBy } = montar([produto('p1')], []);
    await service.build({ tenantId: 't1', branchId: 'b1', brandId: 'marca-1' });
    const semana = groupBy.mock.calls
      .map(([args]) => args.where)
      .find((where) => where.order);
    expect(semana).toEqual(
      expect.objectContaining({
        tenantId: 't1',
        branchId: 'b1',
        cancelledAt: null,
        order: { brandId: 'marca-1', status: { not: 'CANCELLED' } },
      }),
    );
    const since = (semana as { createdAt: { gte: Date } }).createdAt.gte;
    const dias = (Date.now() - since.getTime()) / 86_400_000;
    expect(dias).toBeGreaterThan(6.99);
    expect(dias).toBeLessThan(7.01);
  });

  it('a apuracao da semana e cacheada: duas aberturas, uma consulta', async () => {
    const { service, groupBy } = montar([produto('p1')], []);
    const store = { tenantId: 't1', branchId: 'b1', brandId: null };
    await service.build(store);
    await service.build(store);
    const semanais = groupBy.mock.calls.filter(([args]) => args.where.order);
    expect(semanais).toHaveLength(1);
  });

  it('a leitura interna da filial inteira nao paga a consulta da semana', async () => {
    const { service, groupBy } = montar([produto('p1')], []);
    await service.build({ tenantId: 't1', branchId: 'b1', allBrands: true });
    expect(groupBy.mock.calls.some(([args]) => args.where.order)).toBe(false);
  });
});
