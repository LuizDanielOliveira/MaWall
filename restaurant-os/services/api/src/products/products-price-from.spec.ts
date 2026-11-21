import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { UpdateModifierDto } from '../modifier-groups/dto/update-modifier.dto';
import { PublicMenuService } from '../public-store/public-menu.service';
import { ProductQueryDto } from './dto/product-query.dto';
import { UpdateProductDto } from './dto/update-product.dto';
import type { ResolvedStore } from '../public-store/public-store-resolver.service';
import { ProductsService } from './products.service';

/**
 * O "A PARTIR DE" OFICIAL na lista do cardapio (app do dono, onda S3).
 *
 * O defeito que este arquivo pega: o app do dono mostrar um "a partir de"
 * diferente do que o cliente ve no cartao da loja publica. Os dois lados rodam
 * sobre o MESMO banco de mentira — a loja publica de verdade
 * (`PublicMenuService.build`) e a lista com `?withPriceFrom=true` — e o numero
 * tem de ser igual, e tambem igual ao valor calculado a mao (senao dois NaN
 * caindo no mesmo preco de tabela passariam por "iguais").
 */

const user = { sub: 'user-1', tenantId: 'tenant-1', branchId: 'branch-1' };
const STORE: ResolvedStore = {
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  slug: 'loja',
  name: 'Loja',
  logoUrl: null,
  addressLabel: null,
  contactPhone: null,
  coverUrl: null,
  description: null,
  timezone: 'America/Sao_Paulo',
  currency: 'BRL',
  locale: 'pt-BR',
};

function product(id: string, priceCents: number, builderKind = 'NONE') {
  return {
    id,
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    categoryId: 'cat-1',
    kitchenStationId: 'st-1',
    type: 'SIMPLE',
    sku: null,
    name: id,
    description: null,
    imageUrl: null,
    videoUrl: null,
    galleryImageUrls: [],
    priceCents,
    compareAtCents: null,
    costCents: 0,
    preparationTimeMinutes: 10,
    isActive: true,
    isAvailable: true,
    sortOrder: 0,
    tags: [],
    builderKind,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    recipe: null,
    category: null,
    kitchenStation: null,
    modifierGroups: [],
  };
}

function group(
  id: string,
  fields: Partial<{
    minSelected: number;
    maxSelected: number;
    isRequired: boolean;
    isActive: boolean;
    pricingMode: string;
    builderRole: string;
  }>,
) {
  return {
    id,
    name: id,
    description: null,
    minSelected: 0,
    maxSelected: 1,
    isRequired: false,
    isActive: true,
    sortOrder: 0,
    pricingMode: 'ADDITIVE',
    builderRole: 'STANDARD',
    ...fields,
  };
}

function option(
  id: string,
  modifierGroupId: string,
  priceCents: number,
  isActive = true,
  priceMultiplierBps = 10000,
) {
  return {
    id,
    modifierGroupId,
    name: id,
    priceCents,
    priceMultiplierBps,
    isActive,
    sortOrder: 0,
    imageUrl: null,
    description: null,
  };
}

const PRODUCTS = [
  // Simples, com um grupo obrigatorio INATIVO vinculado: grupo inativo nao conta.
  product('simples', 2500),
  // Grupo obrigatorio simples: o tamanho mais barato DISPONIVEL soma; o
  // opcional nao soma.
  product('tamanho', 0),
  // Meia a meia: tamanho (aditivo) + metade mais barata escalada pelo tamanho.
  product('meia', 0, 'HALF_AND_HALF'),
  // Meia a meia com TODOS os sabores pausados: a conta nao fecha e a loja
  // mostra o preco de tabela.
  product('pausados', 1000, 'HALF_AND_HALF'),
];
const GROUPS = [
  group('g-inativo', { isRequired: true, minSelected: 1, isActive: false }),
  group('g-tamanho', { isRequired: true, minSelected: 1 }),
  group('g-borda', {}),
  group('g-size', {
    builderRole: 'SIZE',
    isRequired: true,
    minSelected: 1,
    maxSelected: 1,
  }),
  group('g-halves', {
    builderRole: 'HALVES',
    pricingMode: 'MAX_OF_SELECTED',
    isRequired: true,
    minSelected: 1,
    maxSelected: 2,
  }),
  group('g-halves-off', {
    builderRole: 'HALVES',
    pricingMode: 'MAX_OF_SELECTED',
    isRequired: true,
    minSelected: 1,
    maxSelected: 2,
  }),
];
const OPTIONS = [
  option('o-inativo', 'g-inativo', 999),
  option('o-media', 'g-tamanho', 3000),
  option('o-pequena-esgotada', 'g-tamanho', 2000, false),
  option('o-grande', 'g-tamanho', 4000),
  option('o-borda', 'g-borda', 500),
  option('o-broto', 'g-size', 2000, true, 7500),
  option('o-gigante', 'g-size', 3500),
  option('o-calabresa', 'g-halves', 4000),
  option('o-marguerita', 'g-halves', 3500),
  option('o-portuguesa-esgotada', 'g-halves', 3000, false),
  option('o-off-1', 'g-halves-off', 3000, false),
  option('o-off-2', 'g-halves-off', 3200, false),
];
const LINKS = [
  ['simples', 'g-inativo'],
  ['tamanho', 'g-tamanho'],
  ['tamanho', 'g-borda'],
  ['meia', 'g-size'],
  ['meia', 'g-halves'],
  ['pausados', 'g-halves-off'],
].map(([productId, modifierGroupId], sortOrder) => ({
  productId,
  modifierGroupId,
  sortOrder,
}));

/** Calculado a mao, nao pela funcao: e o que torna a igualdade significativa. */
const EXPECTED: Record<string, number> = {
  simples: 2500,
  tamanho: 3000,
  // Broto: 2000 + 3500 x 0,75 = 4625; Gigante: 3500 + 3500 = 7000.
  meia: 4625,
  pausados: 1000,
};

function fakePrisma() {
  return {
    category: {
      findMany: jest.fn().mockResolvedValue([
        {
          id: 'cat-1',
          name: 'Pizzas',
          sortOrder: 0,
          isFeatured: false,
          publicNote: null,
        },
      ]),
    },
    product: {
      // A loja publica faz uma segunda leitura: quem esta em praca inativa.
      findMany: jest.fn((args: { where: Record<string, unknown> }) =>
        Promise.resolve(args.where.kitchenStation ? [] : PRODUCTS),
      ),
    },
    kitchenStation: {
      findMany: jest
        .fn()
        .mockResolvedValue([
          { id: 'st-1', name: 'Cozinha', type: 'KITCHEN', sortOrder: 0 },
        ]),
    },
    productModifierGroup: { findMany: jest.fn().mockResolvedValue(LINKS) },
    modifierGroup: { findMany: jest.fn().mockResolvedValue(GROUPS) },
    modifier: { findMany: jest.fn().mockResolvedValue(OPTIONS) },
    orderItem: { groupBy: jest.fn().mockResolvedValue([]) },
    branchSettings: { findFirst: jest.fn().mockResolvedValue(null) },
  };
}

function productsService(prisma: ReturnType<typeof fakePrisma>) {
  return new ProductsService(
    prisma as never,
    { emitToBranch: jest.fn() } as never,
    { create: jest.fn() } as never,
  );
}

describe('GET /products?withPriceFrom=true', () => {
  it('o "a partir de" e o MESMO da loja publica (meio a meio, obrigatorio, simples, todos pausados)', async () => {
    const publicMenu = await new PublicMenuService(fakePrisma() as never).build(
      STORE,
    );
    const fromStore = Object.fromEntries(
      publicMenu.categories
        .flatMap((category) => category.items)
        .map((item) => [item.id, item.priceFromCents]),
    );

    const list = await productsService(fakePrisma()).findAll(user as never, {
      withPriceFrom: true,
    });
    const fromList = Object.fromEntries(
      list.map((item) => [
        item.id,
        (item as { priceFromCents?: number }).priceFromCents,
      ]),
    );

    expect(fromStore).toEqual(EXPECTED);
    expect(fromList).toEqual(EXPECTED);
  });

  it('as leituras de complementos ficam no escopo da filial e recortadas pelos produtos da lista', async () => {
    const prisma = fakePrisma();
    await productsService(prisma).findAll(user as never, {
      withPriceFrom: true,
    });

    expect(prisma.productModifierGroup.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenantId: user.tenantId,
          branchId: user.branchId,
          productId: { in: PRODUCTS.map((row) => row.id) },
        },
      }),
    );
    for (const model of [prisma.modifierGroup, prisma.modifier])
      expect(model.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            tenantId: user.tenantId,
            branchId: user.branchId,
          }) as unknown,
        }),
      );
  });

  it('lista vazia: nenhuma leitura de complemento', async () => {
    const prisma = fakePrisma();
    prisma.product.findMany.mockResolvedValueOnce([]);
    await expect(
      productsService(prisma).findAll(user as never, { withPriceFrom: true }),
    ).resolves.toEqual([]);
    expect(prisma.productModifierGroup.findMany).not.toHaveBeenCalled();
  });
});

describe('GET /products SEM o parametro fica como antes', () => {
  it('a consulta de produtos e identica, nenhuma leitura a mais e nenhum priceFromCents', async () => {
    const withParam = fakePrisma();
    await productsService(withParam).findAll(user as never, {
      withPriceFrom: true,
    });
    const without = fakePrisma();
    const list = await productsService(without).findAll(user as never, {});

    // O `select` (e o resto da consulta) nao cresce com nem sem o parametro.
    expect(without.product.findMany.mock.calls).toEqual(
      withParam.product.findMany.mock.calls,
    );
    expect(without.product.findMany).toHaveBeenCalledTimes(1);
    expect(without.productModifierGroup.findMany).not.toHaveBeenCalled();
    expect(without.modifierGroup.findMany).not.toHaveBeenCalled();
    expect(without.modifier.findMany).not.toHaveBeenCalled();
    for (const item of list) expect(item).not.toHaveProperty('priceFromCents');
  });

  it('withPriceFrom=false tambem nao calcula nada', async () => {
    const prisma = fakePrisma();
    const list = await productsService(prisma).findAll(user as never, {
      withPriceFrom: false,
    });
    expect(prisma.productModifierGroup.findMany).not.toHaveBeenCalled();
    for (const item of list) expect(item).not.toHaveProperty('priceFromCents');
  });
});

describe('DTOs da onda S3', () => {
  it('?withPriceFrom=true chega como booleano; ausente fica ausente', () => {
    expect(
      plainToInstance(ProductQueryDto, { withPriceFrom: 'true' }).withPriceFrom,
    ).toBe(true);
    expect(
      plainToInstance(ProductQueryDto, { withPriceFrom: 'false' })
        .withPriceFrom,
    ).toBe(false);
    expect(plainToInstance(ProductQueryDto, {}).withPriceFrom).toBeUndefined();
  });

  it.each([UpdateProductDto, UpdateModifierDto])(
    '%p: expectedPriceCents inteiro >= 0, opcional',
    (Dto) => {
      const errorsOf = (body: object) =>
        validateSync(plainToInstance(Dto, body)).map((error) => error.property);
      expect(errorsOf({ priceCents: 1000, expectedPriceCents: 1200 })).toEqual(
        [],
      );
      expect(errorsOf({ priceCents: 1000 })).toEqual([]);
      expect(errorsOf({ priceCents: 1000, expectedPriceCents: -1 })).toEqual([
        'expectedPriceCents',
      ]);
      expect(errorsOf({ priceCents: 1000, expectedPriceCents: 10.5 })).toEqual([
        'expectedPriceCents',
      ]);
    },
  );
});
