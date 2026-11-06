import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { BadRequestException } from '@nestjs/common';
import { OrderChannel } from '@prisma/client';
import { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { PrismaService } from '../database/prisma.service';
import { DomainEventsService } from '../domain-events/domain-events.service';
import { StockService } from '../inventory/stock.service';
import type { RealtimeService } from '../realtime/realtime.service';
import { SettingsService } from '../settings/settings.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { DirectOrderService } from './direct-order.service';

jest.setTimeout(30_000);

/**
 * O PRODUTO ENTRA NA MARCA PELA CATEGORIA — CONTRA O BANCO (06/11/2026).
 *
 * Ate aqui so o painel recortava a grade pela marca ativa; o servidor conferia
 * que a MARCA era da filial e aceitava qualquer produto da filial num pedido de
 * marca. Com uma marca de cardapio proprio (copias em categorias escondidas da
 * principal e ligadas so a ela), um corpo montado a mao vendia o original da
 * operacao "dentro" da marca, e o dia da marca, o relatorio e o estoque por
 * marca ficavam errados em silencio. A regra agora e a mesma do painel
 * (`productInBrand`) e da vitrine (`category.brands: { some }`), e a prova e
 * contra o banco porque o vinculo e uma linha de `CategoryBrand`, nao um campo
 * do produto.
 */
describe('venda direta dentro de uma marca contra o banco', () => {
  let prisma: PrismaService;
  let prismaControl: PrismaService;
  let service: DirectOrderService;
  let tenantId: string;
  let branchId: string;
  let domId: string;
  let saborId: string;
  let pizzas: string;
  let soDaDom: string;
  let soDaSabor: string;
  let calabresa: string;
  let pizzaDaDom: string;
  let copiaDaSabor: string;
  let semCategoria: string;
  let outraFilial: string;
  let marcaDaOutra: string;
  const harness = new TenantIntegrationHarness();
  const tenantFixture: TenantScopedFixture = {
    runInTenant: <T>(callback: () => T) =>
      harness.runInTenant(tenantId, callback),
  };
  const ti = defineTenantIntegrationTest(() => tenantFixture);

  beforeAll(async () => {
    const databaseUrl = process.env.DATABASE_URL;
    const disposableDb = process.env.TEST_DATABASE_NAME ?? '';
    if (
      !databaseUrl ||
      !disposableDb ||
      !/^mawall_test_[a-z0-9_]+$/i.test(disposableDb)
    ) {
      throw new Error('Disposable test database context is required');
    }
    const config = configService(databaseUrl);
    prisma = harness.createPrisma(config);
    prismaControl = harness.createPrisma(config);
    await Promise.all([prisma.onModuleInit(), prismaControl.onModuleInit()]);
    const audit = new AuditLogService(prisma);
    // O emissor e um duble: o que se prova aqui e o que ficou GRAVADO (ou nao),
    // nao quem foi avisado. As duas portas, como em `coupon-redemption`.
    const realtime = {
      emitToBranch: jest.fn(),
      emitToKitchen: jest.fn(),
    } as unknown as RealtimeService;
    const settings = new SettingsService(prisma, audit, realtime);
    const stock = new StockService(prisma, audit, realtime, settings);
    const events = new DomainEventsService(prisma, config);
    service = new DirectOrderService(
      prisma,
      stock,
      settings,
      events,
      realtime,
      audit,
    );
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    branchId = randomUUID();
    domId = randomUUID();
    saborId = randomUUID();
    pizzas = randomUUID();
    soDaDom = randomUUID();
    soDaSabor = randomUUID();
    calabresa = randomUUID();
    pizzaDaDom = randomUUID();
    copiaDaSabor = randomUUID();
    semCategoria = randomUUID();
    outraFilial = randomUUID();
    marcaDaOutra = randomUUID();
    await harness.createTenant(prismaControl, {
      data: { id: tenantId, name: 'Rede', slug: `rede-${randomUUID()}` },
    });
    await tenantFixture.runInTenant(async () => {
      const scope = { tenantId, branchId };
      await prismaControl.branch.create({
        data: {
          id: branchId,
          tenantId,
          name: 'Caserita',
          slug: `caserita-${randomUUID()}`,
        },
      });
      await prismaControl.brand.createMany({
        data: [
          // A Dom divide o cardapio da operacao; a Sabor tem o proprio.
          { ...scope, id: domId, name: 'Dom Vitorio' },
          {
            ...scope,
            id: saborId,
            name: 'Sabor que Vicia',
            ownMenuAt: new Date(),
          },
        ],
      });
      // Uma marca de OUTRA filial do mesmo tenant: existe, mas nao e desta.
      await prismaControl.branch.create({
        data: {
          id: outraFilial,
          tenantId,
          name: 'Filial 2',
          slug: `filial2-${randomUUID()}`,
        },
      });
      await prismaControl.brand.create({
        data: {
          tenantId,
          branchId: outraFilial,
          id: marcaDaOutra,
          name: 'Marca da outra filial',
        },
      });
      const estacao = await prismaControl.kitchenStation.create({
        data: { ...scope, name: 'Cozinha' },
      });
      await prismaControl.category.createMany({
        data: [
          // Vende na principal e na Dom.
          { ...scope, id: pizzas, name: 'Pizzas', sortOrder: 1 },
          // So da Dom (escondida da principal).
          { ...scope, id: soDaDom, name: 'So da Dom', mainStoreHidden: true },
          // A copia da Sabor: escondida da principal, ligada so a ela.
          {
            ...scope,
            id: soDaSabor,
            name: 'Pizzas (Sabor)',
            mainStoreHidden: true,
          },
        ],
      });
      await prismaControl.categoryBrand.createMany({
        data: [
          { ...scope, categoryId: pizzas, brandId: domId },
          { ...scope, categoryId: soDaDom, brandId: domId },
          { ...scope, categoryId: soDaSabor, brandId: saborId },
        ],
      });
      await prismaControl.product.createMany({
        data: [
          {
            ...scope,
            id: calabresa,
            categoryId: pizzas,
            kitchenStationId: estacao.id,
            name: 'Calabresa',
            priceCents: 4_500,
          },
          {
            ...scope,
            id: pizzaDaDom,
            categoryId: soDaDom,
            kitchenStationId: estacao.id,
            name: 'Pizza da Dom',
            priceCents: 5_000,
          },
          {
            ...scope,
            id: copiaDaSabor,
            categoryId: soDaSabor,
            kitchenStationId: estacao.id,
            name: 'Calabresa',
            priceCents: 4_500,
            sourceProductId: calabresa,
          },
          {
            ...scope,
            id: semCategoria,
            kitchenStationId: estacao.id,
            name: 'Brinde da casa',
            priceCents: 100,
          },
        ],
      });
    });
  });

  afterEach(async () => {
    await tenantFixture.runInTenant(async () => {
      // Pedido, movimento de estoque e eventos seguram a exclusao em cascata
      // do tenant: apagar na ordem dos vizinhos (`coupon-redemption`).
      const dono = { tenantId };
      await prismaControl.outboxEvent.deleteMany({ where: dono });
      await prismaControl.eventStoreEntry.deleteMany({ where: dono });
      await prismaControl.stockMovement.deleteMany({ where: dono });
      await prismaControl.order.deleteMany({ where: dono });
      await prismaControl.product.deleteMany({ where: dono });
      await prismaControl.tenant.deleteMany({ where: { id: tenantId } });
    });
  });

  afterAll(async () => {
    await Promise.all([
      prisma.onModuleDestroy(),
      prismaControl.onModuleDestroy(),
    ]);
  });

  const operador = (): JwtPayload => ({
    sub: randomUUID(),
    tenantId,
    branchId,
    email: 'gerente@caserita.tld',
  });

  const vender = (brandId: string | undefined, productId: string) =>
    service.create(operador(), {
      channel: OrderChannel.COUNTER,
      ...(brandId ? { brandId } : {}),
      customerName: 'Cliente',
      items: [{ productId, quantity: 1 }],
    });

  ti(
    'a marca que divide o cardapio vende o produto da operacao, com a marca',
    async () => {
      const { order } = await vender(domId, calabresa);
      expect(order.brandId).toBe(domId);
      await tenantFixture.runInTenant(async () => {
        const gravado = await prisma.order.findFirstOrThrow({
          where: { tenantId, branchId, id: order.id },
          select: { brandId: true, items: { select: { productId: true } } },
        });
        expect(gravado).toEqual({
          brandId: domId,
          items: [{ productId: calabresa }],
        });
      });
    },
  );

  ti('a marca de cardapio proprio vende a copia dela', async () => {
    const { order } = await vender(saborId, copiaDaSabor);
    expect(order.brandId).toBe(saborId);
  });

  ti(
    'o original da operacao nao entra na marca de cardapio proprio',
    async () => {
      await expect(vender(saborId, calabresa)).rejects.toThrow(
        new BadRequestException(
          '“Calabresa” não é desta marca: troque de loja ou ligue a categoria.',
        ),
      );
      await tenantFixture.runInTenant(async () => {
        expect(
          await prisma.order.count({ where: { tenantId, branchId } }),
        ).toBe(0);
      });
    },
  );

  ti('a copia da marca separada nao entra na outra marca', async () => {
    await expect(vender(domId, copiaDaSabor)).rejects.toThrow(
      BadRequestException,
    );
  });

  ti('produto sem categoria so a loja principal vende', async () => {
    await expect(vender(domId, semCategoria)).rejects.toThrow(
      /“Brinde da casa” não é desta marca/,
    );
    const { order } = await vender(undefined, semCategoria);
    expect(order.brandId).toBeNull();
  });

  ti(
    'mais de um produto fora: a frase nomeia o primeiro da sacola e conta o resto',
    async () => {
      // Na ORDEM DA SACOLA, nao na do banco: a pizza da Dom vem primeiro.
      await expect(
        service.create(operador(), {
          channel: OrderChannel.COUNTER,
          brandId: saborId,
          items: [
            { productId: pizzaDaDom, quantity: 1 },
            { productId: calabresa, quantity: 1 },
          ],
        }),
      ).rejects.toThrow(/^“Pizza da Dom” e mais 1 não são desta marca/);
    },
  );

  ti(
    'marca de outra filial ou inexistente: recusa antes de olhar o cardapio',
    async () => {
      await expect(vender(marcaDaOutra, calabresa)).rejects.toThrow(
        new BadRequestException('Marca nao encontrada'),
      );
      await expect(vender(randomUUID(), calabresa)).rejects.toThrow(
        new BadRequestException('Marca nao encontrada'),
      );
    },
  );

  ti('sem marca, a loja principal continua vendendo como hoje', async () => {
    const { order } = await vender(undefined, calabresa);
    expect(order.brandId).toBeNull();
    // O sentido inverso continua aberto por escolha da tela: a lente "Todas
    // as marcas" oferece tudo e manda o pedido sem marca.
    const copia = await vender(undefined, copiaDaSabor);
    expect(copia.order.brandId).toBeNull();
  });
});

function configService(databaseUrl: string): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      if (key === 'DATABASE_POOL_SIZE') return 2;
      if (key === 'NODE_ENV') return 'test';
      return fallback;
    }),
    getOrThrow: jest.fn((key: string) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      throw new Error(`Missing test configuration ${key}`);
    }),
  } as unknown as ConfigService;
}
