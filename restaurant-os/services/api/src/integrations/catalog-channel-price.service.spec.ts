import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { IntegrationConnectionStatus } from '@prisma/client';
import { CatalogChannelPriceService } from './catalog-channel-price.service';

/**
 * O que este spec prende — a distincao que a tabela carrega desde o primeiro
 * dia e que nenhum codigo protegia, porque nenhum codigo escrevia nela fora da
 * importacao:
 *
 * **ausencia de linha = "usa o preco da casa"; zero = "de graca".**
 *
 * Os dois erros que isso previne sao simetricos e caros:
 * - "voltar ao padrao" implementado como `priceCents = 0` publicaria o cardapio
 *   inteiro a custo zero no marketplace;
 * - um `||` no lugar do `??` transformaria o brinde decidido de proposito em
 *   "ninguem decidiu", e a proxima importacao gravaria por cima.
 *
 * `unknown` e nao `any` nas linhas do duble: ver `catalog-import.service.spec`.
 */
type AnyRecord = Record<string, unknown>;

const USER = {
  sub: 'user-1',
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  email: 'dono@casa.com',
} as never;

const PUBLIC_ID = 'conn-public-1';

function buildHarness(
  options: {
    products?: AnyRecord[];
    categories?: AnyRecord[];
    channelPrices?: AnyRecord[];
    status?: IntegrationConnectionStatus;
    /** Linhas apagadas pelo `deleteMany`. */
    deleted?: number;
  } = {},
) {
  const audits: AnyRecord[] = [];
  const upserted: AnyRecord[] = [];
  const deletes: AnyRecord[] = [];

  const connection = {
    id: 'conn-1',
    publicId: PUBLIC_ID,
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    provider: 'ifood',
    displayName: 'iFood Centro',
    status: options.status ?? IntegrationConnectionStatus.ACTIVE,
  };

  const products = options.products ?? [
    {
      id: 'prod-1',
      name: 'Cerveja Brahma',
      categoryId: 'cat-1',
      priceCents: 500,
      isActive: true,
      isAvailable: true,
    },
  ];
  const channelPrices = options.channelPrices ?? [];

  const prisma = {
    product: {
      findMany: jest.fn(() => Promise.resolve(products)),
      findFirst: jest.fn(({ where }: { where: AnyRecord }) =>
        Promise.resolve(products.find((row) => row.id === where.id) ?? null),
      ),
    },
    category: {
      findMany: jest.fn(() =>
        Promise.resolve(
          options.categories ?? [{ id: 'cat-1', name: 'Bebidas' }],
        ),
      ),
    },
    productChannelPrice: {
      findMany: jest.fn(() => Promise.resolve(channelPrices)),
      findFirst: jest.fn(({ where }: { where: AnyRecord }) =>
        Promise.resolve(
          channelPrices.find((row) => row.productId === where.productId) ??
            null,
        ),
      ),
      upsert: jest.fn((args: AnyRecord) => {
        upserted.push(args);
        const update = args.update as { priceCents: number };
        return Promise.resolve({
          priceCents: update.priceCents,
          decidedBy: 'user-1',
          updatedAt: new Date('2026-08-27T12:00:00.000Z'),
        });
      }),
      deleteMany: jest.fn((args: AnyRecord) => {
        deletes.push(args);
        return Promise.resolve({ count: options.deleted ?? 1 });
      }),
    },
  };

  const connections = {
    findScoped: jest.fn(() => Promise.resolve(connection)),
  };
  const audit = {
    create: jest.fn((input: AnyRecord) => {
      audits.push(input);
      return Promise.resolve(input);
    }),
  };

  const service = new CatalogChannelPriceService(
    prisma as never,
    connections as never,
    audit as never,
  );

  return { service, prisma, audits, upserted, deletes };
}

describe('CatalogChannelPriceService — a decisao de preco no canal', () => {
  describe('lista', () => {
    it('produto sem linha publica o preco da CASA, e a origem vai dita', async () => {
      const h = buildHarness();

      const list = await h.service.list(USER, PUBLIC_ID);

      expect(list.products).toHaveLength(1);
      expect(list.products[0]).toMatchObject({
        productId: 'prod-1',
        name: 'Cerveja Brahma',
        categoryName: 'Bebidas',
        housePriceCents: 500,
        channelPriceCents: null,
        publishedPriceCents: 500,
        priceSource: 'HOUSE_PRICE',
        decidedBy: null,
      });
      expect(list.summary).toEqual({
        products: 1,
        withChannelPrice: 0,
        usingHousePrice: 1,
      });
    });

    it('produto com linha publica o preco do CANAL, com autor e data', async () => {
      const h = buildHarness({
        channelPrices: [
          {
            productId: 'prod-1',
            priceCents: 720,
            decidedBy: 'user-9',
            updatedAt: new Date('2026-08-20T09:00:00.000Z'),
          },
        ],
      });

      const list = await h.service.list(USER, PUBLIC_ID);

      expect(list.products[0]).toMatchObject({
        housePriceCents: 500,
        channelPriceCents: 720,
        publishedPriceCents: 720,
        priceSource: 'CHANNEL_PRICE',
        decidedBy: 'user-9',
        decidedAt: '2026-08-20T09:00:00.000Z',
      });
      expect(list.summary.withChannelPrice).toBe(1);
    });

    it('preco de canal ZERO nao vira "sem decisao"', async () => {
      const h = buildHarness({
        channelPrices: [
          {
            productId: 'prod-1',
            priceCents: 0,
            decidedBy: 'user-9',
            updatedAt: new Date('2026-08-20T09:00:00.000Z'),
          },
        ],
      });

      const list = await h.service.list(USER, PUBLIC_ID);

      expect(list.products[0]).toMatchObject({
        channelPriceCents: 0,
        publishedPriceCents: 0,
        priceSource: 'CHANNEL_PRICE',
      });
      expect(list.summary.withChannelPrice).toBe(1);
    });

    it('usuario sem filial ativa nao le cardapio nenhum', async () => {
      const h = buildHarness();

      await expect(
        h.service.list({ sub: 'u', tenantId: 'tenant-1' } as never, PUBLIC_ID),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('decidir', () => {
    it('grava o preco e o AUTOR, com o preco da casa na trilha', async () => {
      const h = buildHarness();

      const decision = await h.service.set(USER, PUBLIC_ID, 'prod-1', {
        priceCents: 720,
      });

      expect(decision).toMatchObject({
        productId: 'prod-1',
        housePriceCents: 500,
        channelPriceCents: 720,
        publishedPriceCents: 720,
        priceSource: 'CHANNEL_PRICE',
      });
      expect(h.upserted[0]).toMatchObject({
        where: {
          connectionId_productId: {
            connectionId: 'conn-1',
            productId: 'prod-1',
          },
        },
        create: {
          tenantId: 'tenant-1',
          branchId: 'branch-1',
          priceCents: 720,
          decidedBy: 'user-1',
        },
        update: { priceCents: 720, decidedBy: 'user-1' },
      });
      // O preco da casa NO MOMENTO da decisao: sem ele a trilha nao diz se
      // quem pos 720 cobria comissao sobre 500 ou sobre 650.
      expect(h.audits[0]).toMatchObject({
        action: 'integration.channel-price.set',
        entity: 'ProductChannelPrice',
        entityId: 'conn-1:prod-1',
        after: { priceCents: 720 },
        metadata: { housePriceCents: 500, productId: 'prod-1' },
      });
      expect(h.audits[0].before).toBeUndefined();
    });

    it('substituir uma decisao registra o numero anterior', async () => {
      const h = buildHarness({
        channelPrices: [
          {
            productId: 'prod-1',
            priceCents: 600,
            decidedBy: 'user-9',
            updatedAt: new Date(),
          },
        ],
      });

      await h.service.set(USER, PUBLIC_ID, 'prod-1', { priceCents: 720 });

      expect(h.audits[0]).toMatchObject({
        before: { priceCents: 600 },
        after: { priceCents: 720 },
      });
    });

    it('ZERO e uma decisao gravavel, nao um pedido de apagar', async () => {
      const h = buildHarness();

      const decision = await h.service.set(USER, PUBLIC_ID, 'prod-1', {
        priceCents: 0,
      });

      expect(decision).toMatchObject({
        channelPriceCents: 0,
        publishedPriceCents: 0,
        priceSource: 'CHANNEL_PRICE',
      });
    });

    it('produto que nao e desta filial nao recebe preco', async () => {
      const h = buildHarness();

      await expect(
        h.service.set(USER, PUBLIC_ID, 'prod-de-outra-filial', {
          priceCents: 720,
        }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('conexao DESCONECTADA nao aceita decisao nova', async () => {
      const h = buildHarness({
        status: IntegrationConnectionStatus.DISCONNECTED,
      });

      await expect(
        h.service.set(USER, PUBLIC_ID, 'prod-1', { priceCents: 720 }),
      ).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe('voltar ao preco da casa', () => {
    it('APAGA a linha em vez de gravar zero, com o escopo inteiro no where', async () => {
      const h = buildHarness({
        channelPrices: [
          {
            productId: 'prod-1',
            priceCents: 720,
            decidedBy: 'user-9',
            updatedAt: new Date(),
          },
        ],
      });

      const decision = await h.service.clear(USER, PUBLIC_ID, 'prod-1');

      expect(decision).toMatchObject({
        channelPriceCents: null,
        publishedPriceCents: 500,
        priceSource: 'HOUSE_PRICE',
      });
      // `deleteMany` com tenant e filial, e nao `delete` pela unica: a chave
      // `(connectionId, productId)` sozinha nao afirma nem tenant nem filial.
      expect(h.deletes[0]).toEqual({
        where: {
          tenantId: 'tenant-1',
          branchId: 'branch-1',
          connectionId: 'conn-1',
          productId: 'prod-1',
        },
      });
      expect(h.audits[0]).toMatchObject({
        action: 'integration.channel-price.cleared',
        before: { priceCents: 720 },
        after: { priceCents: null, usesHousePrice: true },
      });
    });

    it('produto que ja usa o preco da casa responde 404, e nao apaga nada', async () => {
      const h = buildHarness();

      await expect(
        h.service.clear(USER, PUBLIC_ID, 'prod-1'),
      ).rejects.toMatchObject({
        response: { code: 'CHANNEL_PRICE_NOT_SET' },
      });
      expect(h.deletes).toEqual([]);
    });

    it('corrida com outra remocao vira conflito explicito', async () => {
      const h = buildHarness({
        channelPrices: [
          {
            productId: 'prod-1',
            priceCents: 720,
            decidedBy: 'user-9',
            updatedAt: new Date(),
          },
        ],
        deleted: 0,
      });

      await expect(
        h.service.clear(USER, PUBLIC_ID, 'prod-1'),
      ).rejects.toMatchObject({
        response: { code: 'CHANNEL_PRICE_ALREADY_CLEARED' },
      });
    });

    it('conexao DESCONECTADA ainda pode voltar ao preco da casa', async () => {
      // Apagar e sempre seguro: o resultado e o preco do salao, que existe.
      const h = buildHarness({
        status: IntegrationConnectionStatus.DISCONNECTED,
        channelPrices: [
          {
            productId: 'prod-1',
            priceCents: 720,
            decidedBy: 'user-9',
            updatedAt: new Date(),
          },
        ],
      });

      await expect(
        h.service.clear(USER, PUBLIC_ID, 'prod-1'),
      ).resolves.toMatchObject({ priceSource: 'HOUSE_PRICE' });
    });
  });
});
