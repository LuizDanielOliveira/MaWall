import { randomUUID } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import {
  IntegrationConnectionStatus,
  IntegrationEntityType,
  IntegrationMode,
  IntegrationReconciliationStatus,
} from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { planChannelOrderMaterialization } from './channel-order-materializer';
import { IntegrationProductLinksService } from './integration-product-links.service';
import {
  loadProductMappings,
  raiseProductMappingIssues,
} from './integration-sync.service';

const REASON = 'Cardapio do iFood conferido com o dono da loja.';

/**
 * Prova de banco dos vinculos do piloto de pedidos do iFood.
 *
 * O que so o Postgres prova: os dois indices unicos PARCIAIS de
 * `IntegrationMapping` (por produto e por identidade externa, entre linhas
 * vivas da mesma revisao) aceitam "arquivar e criar" na mesma transacao; a
 * linha gravada e achada pela leitura REAL do materializador
 * (`loadProductMappings`), de modo que o pedido planeja com o produto; e o
 * item retido sai de OPEN junto.
 */
describe('vinculos item do iFood -> produto (piloto de pedidos)', () => {
  let prisma: PrismaService;
  let tenantId: string;
  let branchId: string;
  let connectionId: string;
  let publicId: string;
  let cocaId: string;
  let burgerId: string;
  const fixture = new TenantIntegrationHarness();
  const tenantFixture: TenantScopedFixture = {
    runInTenant: <T>(callback: () => T) =>
      fixture.runInTenant(tenantId, callback),
  };
  const ti = defineTenantIntegrationTest(() => tenantFixture);

  beforeAll(async () => {
    const connectionString = process.env.DATABASE_URL;
    const disposableDb = process.env.TEST_DATABASE_NAME;
    if (
      !connectionString ||
      !disposableDb ||
      !/^mawall_test_[a-z0-9_]+$/i.test(disposableDb)
    ) {
      throw new Error('Disposable test database context is required');
    }
    prisma = fixture.createPrisma(configService(connectionString));
    await prisma.onModuleInit();
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    branchId = randomUUID();
    connectionId = randomUUID();
    publicId = randomUUID();
    cocaId = randomUUID();
    burgerId = randomUUID();
    await fixture.createTenant(prisma, {
      data: {
        id: tenantId,
        name: 'Vinculos do piloto',
        slug: `vinculos-piloto-${randomUUID()}`,
      },
    });
    await tenantFixture.runInTenant(async () => {
      await prisma.branch.create({
        data: {
          id: branchId,
          tenantId,
          name: 'Principal',
          slug: `principal-${randomUUID()}`,
        },
      });
      await prisma.product.createMany({
        data: [
          {
            id: cocaId,
            tenantId,
            branchId,
            name: 'Coca-Cola Lata',
            priceCents: 700,
          },
          {
            id: burgerId,
            tenantId,
            branchId,
            name: 'X-Burger',
            priceCents: 2_900,
          },
        ],
      });
      await prisma.integrationConnection.create({
        data: {
          id: connectionId,
          publicId,
          tenantId,
          branchId,
          provider: 'ifood',
          displayName: 'Loja piloto',
          mode: IntegrationMode.SHADOW_READ_ONLY,
          status: IntegrationConnectionStatus.DRAFT,
          executionRevision: 2,
          config: {},
        },
      });
    });
  });

  afterEach(async () => {
    await tenantFixture.runInTenant(async () => {
      await prisma.auditLog.deleteMany({ where: { tenantId } });
      await prisma.integrationConnection.deleteMany({ where: { tenantId } });
      await prisma.branch.deleteMany({ where: { tenantId } });
      await prisma.tenant.deleteMany({ where: { id: tenantId } });
    });
  });

  afterAll(async () => {
    if (prisma) await prisma.onModuleDestroy();
  });

  ti(
    'o vinculo por nome e achado pela leitura do materializador e o pedido planeja',
    async () => {
      await subject().save(user(), publicId, {
        links: [{ productId: cocaId, partnerName: 'Coca Cola Lata 350ml' }],
        reason: REASON,
      });

      const mappings = await loadProductMappings(prisma, {
        id: connectionId,
        tenantId,
        branchId,
      });
      const outcome = planChannelOrderMaterialization(
        {
          status: 'PLACED',
          orderType: 'DELIVERY',
          items: [
            {
              // Codigo que a tela nunca viu: o nome e que acha o produto.
              externalRef: '4f1c2a9e-item-no-cardapio',
              name: 'COCA COLA  LATA 350ML',
              quantity: 2,
              unitPriceCents: 700,
            },
          ],
        },
        mappings,
      );
      expect(outcome.kind).toBe('PLANNED');
      if (outcome.kind !== 'PLANNED') return;
      expect(outcome.plan.items).toEqual([
        expect.objectContaining({ productId: cocaId, quantity: 2 }),
      ]);
    },
  );

  ti(
    'trocar o item do produto arquiva e cria na mesma transacao, sem esbarrar nos indices unicos',
    async () => {
      const service = subject();
      await service.save(user(), publicId, {
        links: [{ productId: cocaId, partnerName: 'Coca lata' }],
        reason: REASON,
      });
      await service.save(user(), publicId, {
        links: [
          {
            productId: cocaId,
            partnerName: 'Coca-Cola Lata 350ml',
            partnerCode: 'PDV-COCA',
          },
        ],
        reason: REASON,
      });

      const rows = await prisma.integrationMapping.findMany({
        where: { connectionId },
        orderBy: { createdAt: 'asc' },
      });
      expect(rows).toHaveLength(2);
      expect(rows[0]).toMatchObject({
        externalId: 'nome:coca lata',
        archivedBy: 'operador-1',
        archiveReason: REASON,
      });
      expect(rows[0].archivedAt).toBeInstanceOf(Date);
      expect(rows[1]).toMatchObject({
        externalId: 'PDV-COCA',
        externalNameKey: 'nome:coca-cola lata 350ml',
        localEntityId: cocaId,
        executionRevision: 2,
        archivedAt: null,
      });
      await expect(
        prisma.auditLog.count({
          where: { tenantId, action: 'integration.product_links.saved' },
        }),
      ).resolves.toBe(2);
    },
  );

  ti(
    'item do iFood que ja e de outro produto: 409 e o banco fica como estava',
    async () => {
      const service = subject();
      await service.save(user(), publicId, {
        links: [{ productId: cocaId, partnerName: 'Refrigerante' }],
        reason: REASON,
      });
      await expect(
        service.save(user(), publicId, {
          links: [{ productId: burgerId, partnerName: 'REFRIGERANTE' }],
          reason: REASON,
        }),
      ).rejects.toBeInstanceOf(ConflictException);
      const live = await prisma.integrationMapping.findMany({
        where: { connectionId, archivedAt: null },
      });
      expect(live.map(({ localEntityId }) => localEntityId)).toEqual([cocaId]);
    },
  );

  ti(
    'vincular resolve o item retido da revisao atual e deixa a lista de retidos vazia',
    async () => {
      await prisma.integrationReconciliationIssue.create({
        data: {
          tenantId,
          branchId,
          connectionId,
          executionRevision: 2,
          issueKey: 'PRODUCT_MAPPING_MISSING:9981',
          issueType: 'MAPPING_MISSING',
          severity: 'WARNING',
          entityType: IntegrationEntityType.PRODUCT,
          externalId: '9981',
          expected: {
            productName: 'X Burger da Casa',
            mappableByReference: true,
          },
          actual: { externalOrderId: 'pedido-ifood-1', quantity: 1 },
        },
      });
      const service = subject();
      const before = await service.list(user(), publicId);
      expect(before.held).toEqual([
        expect.objectContaining({
          partnerName: 'X Burger da Casa',
          partnerCode: '9981',
          externalOrderId: 'pedido-ifood-1',
        }),
      ]);

      const result = await service.save(user(), publicId, {
        links: [{ productId: burgerId, partnerName: 'X Burger da Casa' }],
        reason: REASON,
        issueId: before.held[0].issueId,
      });

      expect(result.resolvedIssues).toBe(1);
      const after = await service.list(user(), publicId);
      expect(after.held).toEqual([]);
      expect(
        after.products.find(({ id }) => id === burgerId)?.link,
      ).toMatchObject({ partnerName: 'X Burger da Casa', partnerCode: null });
    },
  );

  ti('desfazer arquiva e o materializador deixa de achar', async () => {
    const service = subject();
    await service.save(user(), publicId, {
      links: [{ productId: cocaId, partnerName: 'Coca lata' }],
      reason: REASON,
    });
    await service.unlink(user(), publicId, cocaId, REASON);
    const mappings = await loadProductMappings(prisma, {
      id: connectionId,
      tenantId,
      branchId,
    });
    expect(mappings.size).toBe(0);
  });

  ti(
    'desfazer o vinculo e chegar pedido com o item: a pendencia reabre e o retido volta a lista',
    async () => {
      const connection = { id: connectionId, tenantId, branchId };
      const heldOrder = (externalOrderId: string) =>
        raiseProductMappingIssues(prisma, connection, {
          externalOrderId,
          executionRevision: 2,
          missing: [
            { externalRef: '9981', name: 'X Burger da Casa', quantity: 1 },
          ],
        });
      const service = subject();

      await heldOrder('pedido-ifood-1');
      const first = await service.list(user(), publicId);
      expect(first.held).toEqual([
        expect.objectContaining({ externalOrderId: 'pedido-ifood-1' }),
      ]);
      await service.save(user(), publicId, {
        links: [{ productId: burgerId, partnerName: 'X Burger da Casa' }],
        reason: REASON,
        issueId: first.held[0].issueId,
      });
      await expect(service.list(user(), publicId)).resolves.toMatchObject({
        held: [],
      });

      // O vinculo e desfeito, e o proximo pedido com o item fica retido.
      await service.unlink(user(), publicId, burgerId, REASON);
      await heldOrder('pedido-ifood-2');

      const again = await service.list(user(), publicId);
      expect(again.held).toEqual([
        expect.objectContaining({
          issueId: first.held[0].issueId,
          partnerName: 'X Burger da Casa',
          externalOrderId: 'pedido-ifood-2',
        }),
      ]);
      await expect(
        prisma.integrationReconciliationIssue.findUniqueOrThrow({
          where: { id: first.held[0].issueId },
          select: {
            status: true,
            resolvedAt: true,
            resolvedBy: true,
            resolutionNote: true,
          },
        }),
      ).resolves.toEqual({
        status: IntegrationReconciliationStatus.OPEN,
        resolvedAt: null,
        resolvedBy: null,
        resolutionNote: null,
      });

      // Pendencia reconhecida continua reconhecida: ja e viva.
      await prisma.integrationReconciliationIssue.update({
        where: { id: first.held[0].issueId },
        data: { status: IntegrationReconciliationStatus.ACKNOWLEDGED },
      });
      await heldOrder('pedido-ifood-3');
      await expect(
        prisma.integrationReconciliationIssue.count({
          where: { connectionId, issueType: 'MAPPING_MISSING' },
        }),
      ).resolves.toBe(1);
      await expect(
        prisma.integrationReconciliationIssue.findUniqueOrThrow({
          where: { id: first.held[0].issueId },
          select: { status: true },
        }),
      ).resolves.toEqual({
        status: IntegrationReconciliationStatus.ACKNOWLEDGED,
      });
    },
  );

  function user() {
    return { sub: 'operador-1', tenantId, branchId } as never;
  }

  function subject() {
    return new IntegrationProductLinksService(prisma, {
      findScoped: async (tenant: string, branch: string, id: string) =>
        prisma.integrationConnection.findFirstOrThrow({
          where: { tenantId: tenant, branchId: branch, publicId: id },
        }),
    } as never);
  }
});

function configService(connectionString: string): ConfigService {
  return {
    getOrThrow: <T>(key: string) => {
      if (key === 'DATABASE_URL') return connectionString as T;
      throw new Error(`Missing test config: ${key}`);
    },
    get: <T>(key: string, fallback?: T) => {
      if (key === 'DATABASE_URL') return connectionString as T;
      if (key === 'NODE_ENV') return 'test' as T;
      return fallback as T;
    },
  } as ConfigService;
}
