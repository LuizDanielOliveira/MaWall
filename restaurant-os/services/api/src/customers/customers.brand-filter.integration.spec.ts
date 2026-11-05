import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { OrderChannel, OrderOrigin, OrderStatus } from '@prisma/client';
import type { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { PrismaService } from '../database/prisma.service';
import type { RealtimeService } from '../realtime/realtime.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { CustomersService } from './customers.service';
import { CustomerQueryDto } from './dto/customer-query.dto';

jest.setTimeout(30_000);

/**
 * CLIENTES POR MARCA CONTRA O BANCO (05/11/2026).
 *
 * O filtro casa `Customer.searchPhone` (coluna gerada, so digitos) com o
 * telefone dos pedidos da marca, e e exatamente essa distancia entre as duas
 * formas de guardar o mesmo numero (com mascara, com o 55 do pais) que um
 * dublê nao prova.
 */
describe('clientes por marca contra o banco', () => {
  let prisma: PrismaService;
  let prismaControl: PrismaService;
  let service: CustomersService;
  let tenantId: string;
  let branchId: string;
  let marcaId: string;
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
    const audit = {
      create: () => Promise.resolve({}),
      createWithin: () => Promise.resolve({}),
    } as unknown as AuditLogService;
    const realtime = {
      emitToBranch: () => undefined,
    } as unknown as RealtimeService;
    service = new CustomersService(prisma, audit, realtime);
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    branchId = randomUUID();
    marcaId = randomUUID();
    await harness.createTenant(prismaControl, {
      data: {
        id: tenantId,
        name: 'Rede das marcas',
        slug: `marcas-${randomUUID()}`,
      },
    });
    await tenantFixture.runInTenant(async () => {
      await prismaControl.branch.create({
        data: {
          id: branchId,
          tenantId,
          name: 'Unidade Centro',
          slug: `centro-${randomUUID()}`,
        },
      });
      await prismaControl.brand.create({
        data: { id: marcaId, tenantId, branchId, name: 'Dom Vitorio' },
      });
    });
  });

  afterEach(async () => {
    await tenantFixture.runInTenant(() =>
      prismaControl.tenant.deleteMany({ where: { id: tenantId } }),
    );
  });

  afterAll(async () => {
    await Promise.all([
      prisma.onModuleDestroy(),
      prismaControl.onModuleDestroy(),
    ]);
  });

  ti(
    'dentro da marca, so quem pediu nela pelo link ou no balcao; o iFood fica fora',
    async () => {
      const daMarca = await semearCliente('Joana Ribeiro', '(11) 98888-7777');
      const daPrincipal = await semearCliente('Carlos Lima', '(11) 97777-6666');
      const soNoIfood = await semearCliente('Bia Souza', '(11) 96666-5555');
      // Link publico da marca, com o 55 do pais na frente.
      await semearPedido({ brandId: marcaId, customerPhone: '5511988887777' });
      // Balcao da loja principal, com a mascara como foi digitado.
      await semearPedido({
        brandId: null,
        origin: OrderOrigin.INTERNAL,
        customerPhone: '(11) 97777-6666',
      });
      // iFood da marca: nao entra no cadastro.
      await semearPedido({
        brandId: marcaId,
        origin: OrderOrigin.IFOOD,
        customerPhone: '11966665555',
      });

      const naMarca = await service.findAll(operador(), consulta(marcaId));
      expect(naMarca.map((c) => c.id)).toEqual([daMarca]);

      const naPrincipal = await service.findAll(operador(), consulta('none'));
      expect(naPrincipal.map((c) => c.id)).toEqual([daPrincipal]);

      const todos = await service.findAll(operador(), consulta(undefined));
      expect(todos.map((c) => c.id).sort()).toEqual(
        [daMarca, daPrincipal, soNoIfood].sort(),
      );
    },
  );

  ti('marca sem pedido nenhum responde lista vazia, nao a filial', async () => {
    await semearCliente('Joana Ribeiro', '(11) 98888-7777');
    const naMarca = await service.findAll(operador(), consulta(marcaId));
    expect(naMarca).toEqual([]);
  });

  function consulta(brandId: string | undefined) {
    const query = new CustomerQueryDto();
    if (brandId) query.brandId = brandId;
    return query;
  }

  async function semearCliente(name: string, phone: string) {
    const id = randomUUID();
    await tenantFixture.runInTenant(() =>
      prismaControl.customer.create({
        data: { id, tenantId, branchId, name, phone },
      }),
    );
    return id;
  }

  async function semearPedido(input: {
    brandId: string | null;
    origin?: OrderOrigin;
    customerPhone: string;
  }) {
    const id = randomUUID();
    await tenantFixture.runInTenant(() =>
      prismaControl.order.create({
        data: {
          id,
          tenantId,
          branchId,
          brandId: input.brandId,
          channel: OrderChannel.DELIVERY,
          origin: input.origin ?? OrderOrigin.PUBLIC_LINK,
          status: OrderStatus.DELIVERED,
          customerName: 'Cliente',
          customerPhone: input.customerPhone,
          subtotalCents: 4_200,
          totalCents: 4_200,
          createdBy: 'integration-test',
        },
      }),
    );
    return id;
  }

  function operador(): JwtPayload {
    return {
      sub: 'operador-1',
      tenantId,
      branchId,
    } as unknown as JwtPayload;
  }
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
