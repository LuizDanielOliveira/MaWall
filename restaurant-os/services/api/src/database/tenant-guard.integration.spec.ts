import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { PrismaService } from './prisma.service';
import { TenantContextService } from './tenant-context.service';
import { TenantIsolationViolationError } from './tenant-guard.extension';

jest.setTimeout(20_000);

/**
 * S1 fase 2 — prova de isolamento RUNTIME: o mesmo PrismaService usado pela
 * aplicação, com contexto de tenant ativo, não deixa uma linha de outro tenant
 * sair do data layer — nem por findUnique(id vazado), nem por findMany sem
 * escopo, nem dentro de $transaction. Super-admin (bypass) e código sem
 * contexto (worker/seed) permanecem transparentes.
 */
describe('tenant-guard runtime isolation (Prisma $extends + ALS)', () => {
  let prisma: PrismaService;
  let tenantContext: TenantContextService;
  const tenantIds = new Set<string>();

  let tenantA: { tenantId: string; userId: string };
  let tenantB: { tenantId: string; userId: string };

  beforeAll(async () => {
    const databaseUrl = process.env.DATABASE_URL;
    const schema = process.env.TEST_DATABASE_SCHEMA;
    if (!databaseUrl || !schema || !/^mawall_test_[a-z0-9_]+$/i.test(schema)) {
      throw new Error('Disposable test database context is required');
    }

    tenantContext = new TenantContextService();
    prisma = new PrismaService(configService(databaseUrl), tenantContext);
    await prisma.onModuleInit();

    tenantA = await seedTenantWithUser(prisma, 'guard-a');
    tenantB = await seedTenantWithUser(prisma, 'guard-b');
    tenantIds.add(tenantA.tenantId);
    tenantIds.add(tenantB.tenantId);
  });

  afterAll(async () => {
    if (tenantIds.size > 0) {
      await prisma.tenant.deleteMany({ where: { id: { in: [...tenantIds] } } });
    }
    await prisma.onModuleDestroy();
  });

  it('sem contexto (worker/seed), leituras cross-tenant seguem possíveis', async () => {
    await expect(
      prisma.user.findUnique({ where: { id: tenantB.userId } }),
    ).resolves.toMatchObject({ id: tenantB.userId });
  });

  it('bloqueia findUnique de um id de outro tenant (vazamento por id)', async () => {
    await tenantContext.runWithTenant(tenantA.tenantId, async () => {
      await expect(
        prisma.user.findUnique({ where: { id: tenantB.userId } }),
      ).rejects.toBeInstanceOf(TenantIsolationViolationError);
    });
  });

  it('bloqueia findMany sem escopo que retornaria linhas de outro tenant', async () => {
    await tenantContext.runWithTenant(tenantA.tenantId, async () => {
      await expect(
        prisma.user.findMany({
          where: { id: { in: [tenantA.userId, tenantB.userId] } },
        }),
      ).rejects.toBeInstanceOf(TenantIsolationViolationError);
    });
  });

  it('bloqueia tenantId explícito contraditório antes de tocar o banco', async () => {
    await tenantContext.runWithTenant(tenantA.tenantId, async () => {
      await expect(
        prisma.user.updateMany({
          where: { tenantId: tenantB.tenantId },
          data: { name: 'hacked' },
        }),
      ).rejects.toBeInstanceOf(TenantIsolationViolationError);
    });
    await expect(
      prisma.user.findUnique({
        where: { id: tenantB.userId },
        select: { name: true },
      }),
    ).resolves.not.toEqual({ name: 'hacked' });
  });

  it('deixa passar queries do próprio tenant, inclusive em $transaction', async () => {
    await tenantContext.runWithTenant(tenantA.tenantId, async () => {
      await expect(
        prisma.user.findFirst({ where: { tenantId: tenantA.tenantId } }),
      ).resolves.toMatchObject({ id: tenantA.userId });

      await expect(
        prisma.$transaction(async (tx) => {
          return tx.user.findUnique({ where: { id: tenantA.userId } });
        }),
      ).resolves.toMatchObject({ id: tenantA.userId });
    });
  });

  it('aplica o guard também DENTRO de $transaction', async () => {
    await tenantContext.runWithTenant(tenantA.tenantId, async () => {
      await expect(
        prisma.$transaction(async (tx) => {
          return tx.user.findUnique({ where: { id: tenantB.userId } });
        }),
      ).rejects.toBeInstanceOf(TenantIsolationViolationError);
    });
  });

  it('bypass de plataforma (super-admin) atravessa tenants legitimamente', async () => {
    await tenantContext.runWithTenant(tenantA.tenantId, async () => {
      tenantContext.elevateToPlatform();
      await expect(
        prisma.user.findUnique({ where: { id: tenantB.userId } }),
      ).resolves.toMatchObject({ id: tenantB.userId });
    });
  });
});

async function seedTenantWithUser(prisma: PrismaService, suffix: string) {
  const tenantId = randomUUID();
  const userId = randomUUID();
  await prisma.tenant.create({
    data: {
      id: tenantId,
      name: `Tenant guard ${suffix}`,
      slug: `tenant-guard-${suffix}-${randomUUID()}`,
    },
  });
  await prisma.user.create({
    data: {
      id: userId,
      tenantId,
      name: `Guard ${suffix}`,
      email: `tenant-guard-${randomUUID()}@mawall.invalid`,
      passwordHash: 'integration-test-password-hash',
    },
  });
  return { tenantId, userId };
}

function configService(databaseUrl: string): ConfigService {
  return {
    get: (key: string, defaultValue?: unknown) =>
      key === 'NODE_ENV' ? 'test' : defaultValue,
    getOrThrow: (key: string) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      throw new Error(`Config inesperada no teste: ${key}`);
    },
  } as unknown as ConfigService;
}
