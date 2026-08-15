import { randomUUID } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { OperationalView, Prisma, UserStatus } from '@prisma/client';
import { Client } from 'pg';
import type { JwtPayload } from '../auth/auth.types';
import type { AuditLogService } from '../audit/audit.service';
import type { ResourceCapacityService } from '../commercial/resource-capacity.service';
import { PrismaService } from '../database/prisma.service';
import { tenantAuthorityLockIdentity } from '../database/tenant-authority-lock';
import type { RealtimeService } from '../realtime/realtime.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import type { UserAuthorizationService } from './user-authorization.service';
import { UsersService } from './users.service';

jest.setTimeout(20_000);

describe('UsersService last active owner invariant', () => {
  let prismaA: PrismaService;
  let prismaB: PrismaService;
  let prismaControl: PrismaService;
  let lockObserver: Client;
  let serviceA: UsersService;
  let tenantId: string;
  let disposableDb: string;
  const harness = new TenantIntegrationHarness();
  const tenantFixture: TenantScopedFixture = {
    runInTenant: <T>(callback: () => T) =>
      harness.runInTenant(tenantId, callback),
  };
  const ti = defineTenantIntegrationTest(() => tenantFixture);

  beforeAll(async () => {
    const databaseUrl = process.env.DATABASE_URL;
    disposableDb = process.env.TEST_DATABASE_NAME ?? '';
    if (
      !databaseUrl ||
      !disposableDb ||
      !/^mawall_test_[a-z0-9_]+$/i.test(disposableDb)
    ) {
      throw new Error('Disposable test database context is required');
    }

    const config = configService(databaseUrl);
    prismaA = harness.createPrisma(config);
    prismaB = harness.createPrisma(config);
    prismaControl = harness.createPrisma(config);
    await Promise.all([
      prismaA.onModuleInit(),
      prismaB.onModuleInit(),
      prismaControl.onModuleInit(),
    ]);
    const pgUrl = new URL(databaseUrl);
    pgUrl.searchParams.delete('schema');
    lockObserver = new Client({ connectionString: pgUrl.toString() });
    await lockObserver.connect();
    serviceA = usersService(prismaA);
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    await harness.createTenant(prismaControl, {
      data: {
        id: tenantId,
        name: 'Last owner integration tenant',
        slug: `last-owner-${randomUUID()}`,
      },
    });
  });

  afterEach(async () => {
    await tenantFixture.runInTenant(() =>
      prismaControl.tenant.deleteMany({ where: { id: tenantId } }),
    );
  });

  afterAll(async () => {
    await Promise.all([
      prismaA.onModuleDestroy(),
      prismaB.onModuleDestroy(),
      prismaControl.onModuleDestroy(),
      lockObserver.end(),
    ]);
  });

  ti(
    'rejeita desativar o unico owner ativo e preserva seu estado',
    async () => {
      const fixture = await seedTenant(prismaControl, tenantId, 1);

      await expect(
        serviceA.setStatus(
          actor(fixture.tenantId, fixture.branchId, fixture.ownerIds[0]),
          fixture.ownerIds[0],
          UserStatus.INACTIVE,
        ),
      ).rejects.toThrow(lastOwnerMessage());

      await expect(
        prismaControl.user.findUnique({
          where: { id: fixture.ownerIds[0] },
          select: { status: true, authVersion: true },
        }),
      ).resolves.toEqual({ status: UserStatus.ACTIVE, authVersion: 1 });
    },
  );

  ti(
    'rejeita retirar o cargo do unico owner ativo e preserva seus papeis',
    async () => {
      const fixture = await seedTenant(prismaControl, tenantId, 1);

      await expect(
        serviceA.setRoles(
          actor(fixture.tenantId, fixture.branchId, fixture.ownerIds[0]),
          fixture.ownerIds[0],
          { roleIds: [fixture.staffRoleId] },
        ),
      ).rejects.toThrow(lastOwnerMessage());

      await expect(
        prismaControl.userRole.findMany({
          where: { userId: fixture.ownerIds[0] },
          select: { role: { select: { key: true } } },
        }),
      ).resolves.toEqual([{ role: { key: 'owner' } }]);
    },
  );

  /*
   * PISO DE CARGO, contra banco real.
   *
   * A invariante do ultimo dono protege o TENANT (sempre sobra alguem com
   * autoridade); esta protege a PESSOA (ninguem fica com zero cargos, logando
   * num produto que nega tudo). Sao regras diferentes e as duas precisam valer
   * ao mesmo tempo — por isso vivem no mesmo arquivo de prova.
   */
  ti(
    'recusa salvar cargos com a lista vazia e preserva o vinculo do usuario',
    async () => {
      const fixture = await seedTenant(prismaControl, tenantId, 1);
      const staffId = await seedStaffUser(prismaControl, fixture);

      await expect(
        serviceA.setRoles(
          actor(fixture.tenantId, fixture.branchId, fixture.ownerIds[0]),
          staffId,
          { roleIds: [] },
        ),
      ).rejects.toThrow(roleFloorMessage());

      // Nada foi apagado e nenhuma credencial foi invalidada: a recusa acontece
      // antes da transacao que troca os vinculos.
      await expect(
        prismaControl.userRole.findMany({
          where: { userId: staffId },
          select: { role: { select: { key: true } } },
        }),
      ).resolves.toEqual([{ role: { key: 'staff' } }]);
      await expect(
        prismaControl.user.findUnique({
          where: { id: staffId },
          select: { status: true, authVersion: true },
        }),
      ).resolves.toEqual({ status: UserStatus.ACTIVE, authVersion: 1 });
    },
  );

  ti(
    'o piso nao bloqueia troca legitima: um cargo por outro continua gravando',
    async () => {
      const fixture = await seedTenant(prismaControl, tenantId, 1);
      const staffId = await seedStaffUser(prismaControl, fixture);
      const managerRoleId = randomUUID();
      await prismaControl.role.create({
        data: {
          id: managerRoleId,
          tenantId: fixture.tenantId,
          name: 'Gerente',
          key: 'manager',
        },
      });

      await serviceA.setRoles(
        actor(fixture.tenantId, fixture.branchId, fixture.ownerIds[0]),
        staffId,
        { roleIds: [managerRoleId] },
      );

      await expect(
        prismaControl.userRole.findMany({
          where: { userId: staffId },
          select: { role: { select: { key: true } } },
        }),
      ).resolves.toEqual([{ role: { key: 'manager' } }]);
      await expect(
        prismaControl.user
          .findUniqueOrThrow({
            where: { id: staffId },
            select: { authVersion: true },
          })
          .then(({ authVersion }) => authVersion),
      ).resolves.toBe(2);
    },
  );

  ti(
    'desligar a visao de rua nao pode deixar o usuario sem nenhum cargo',
    async () => {
      const fixture = await seedTenant(prismaControl, tenantId, 1);
      const vendorId = await seedStreetOnlyUser(prismaControl, fixture);

      await expect(
        serviceA.update(
          actor(fixture.tenantId, fixture.branchId, fixture.ownerIds[0]),
          vendorId,
          { operationalView: OperationalView.FULL },
        ),
      ).rejects.toThrow(streetFloorMessage());

      // O throw derruba a transacao inteira: o cargo continua vinculado E a
      // visao continua ligada. Meio caminho aqui seria o pior estado possivel.
      await expect(
        prismaControl.user.findUnique({
          where: { id: vendorId },
          select: { operationalView: true, authVersion: true },
        }),
      ).resolves.toEqual({
        operationalView: OperationalView.STREET,
        authVersion: 1,
      });
      await expect(
        prismaControl.userRole.findMany({
          where: { userId: vendorId },
          select: { role: { select: { key: true } } },
        }),
      ).resolves.toEqual([{ role: { key: 'street_vendor' } }]);
    },
  );

  ti(
    'serializa setStatus e setRoles entre replicas e mantem um owner ativo',
    async () => {
      const fixture = await seedTenant(prismaControl, tenantId, 2);
      const acquired = deferred<void>();
      const release = deferred<void>();
      const lockIdentity = tenantAuthorityLockIdentity(fixture.tenantId);
      const holder = prismaControl.$transaction(
        async (tx) => {
          await tx.$queryRaw(
            Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${lockIdentity}, 0)) IS NULL AS "locked"`,
          );
          acquired.resolve();
          await release.promise;
        },
        { timeout: 10_000 },
      );
      await acquired.promise;

      const outcomesPromise = Promise.allSettled([
        usersService(prismaA).setStatus(
          actor(fixture.tenantId, fixture.branchId, fixture.ownerIds[0]),
          fixture.ownerIds[0],
          UserStatus.INACTIVE,
        ),
        usersService(prismaB).setRoles(
          actor(fixture.tenantId, fixture.branchId, fixture.ownerIds[1]),
          fixture.ownerIds[1],
          { roleIds: [fixture.staffRoleId] },
        ),
      ]);

      // Prova no PostgreSQL que AS DUAS replicas chegaram ao lock COMUM de
      // autoridade e estao realmente bloqueadas atras do holder. Observar so a
      // chamada local de `$queryRaw` daria verde antes de o servidor conceder
      // ou enfileirar o lock, escondendo uma serializacao quebrada.
      let observationError: unknown;
      let holderError: unknown;
      let outcomes!: Awaited<typeof outcomesPromise>;
      try {
        await waitForAdvisoryWaiters(lockObserver, disposableDb, 2);
      } catch (error) {
        observationError = error;
      } finally {
        // Mesmo quando a observacao falha, nenhum holder/waiter pode ficar
        // pendurado no Jest ou sobreviver ate o DROP do banco descartavel.
        release.resolve();
        const [holderOutcome, settledOutcomes] = await Promise.all([
          holder.then(
            () => ({ status: 'fulfilled' as const }),
            (reason: unknown) => ({ status: 'rejected' as const, reason }),
          ),
          outcomesPromise,
        ]);
        outcomes = settledOutcomes;
        if (holderOutcome.status === 'rejected') {
          holderError = holderOutcome.reason;
        }
      }
      // O erro primario da prova nao pode ser mascarado por cleanup.
      if (observationError !== undefined) {
        if (observationError instanceof Error) throw observationError;
        throw new Error(
          'Falha nao-Error ao observar waiters do advisory lock',
          {
            cause: observationError,
          },
        );
      }
      if (holderError !== undefined) {
        if (holderError instanceof Error) throw holderError;
        throw new Error('Falha nao-Error no holder do advisory lock', {
          cause: holderError,
        });
      }

      expect(
        outcomes.filter(({ status }) => status === 'fulfilled'),
      ).toHaveLength(1);
      const [rejected] = outcomes.filter(
        (result): result is PromiseRejectedResult =>
          result.status === 'rejected',
      );
      expect(rejected?.reason).toBeInstanceOf(BadRequestException);
      expect((rejected?.reason as Error).message).toBe(lastOwnerMessage());

      await expect(
        activeOwnerCount(prismaControl, fixture.tenantId),
      ).resolves.toBe(1);
      const users = await prismaControl.user.findMany({
        where: { id: { in: fixture.ownerIds } },
        orderBy: { id: 'asc' },
        select: {
          id: true,
          status: true,
          roles: { select: { role: { select: { key: true } } } },
        },
      });
      const destructiveChanges = users.filter(
        (user) =>
          user.status !== UserStatus.ACTIVE ||
          !user.roles.some(({ role }) => role.key === 'owner'),
      );
      expect(destructiveChanges).toHaveLength(1);
    },
  );
});

async function seedTenant(
  prisma: PrismaService,
  tenantId: string,
  ownerCount: number,
) {
  const branchId = randomUUID();
  const ownerRoleId = randomUUID();
  const staffRoleId = randomUUID();
  const ownerIds = Array.from({ length: ownerCount }, () => randomUUID());

  await prisma.branch.create({
    data: {
      id: branchId,
      tenantId,
      name: 'Principal',
      slug: `last-owner-branch-${randomUUID()}`,
    },
  });
  await prisma.role.createMany({
    data: [
      {
        id: ownerRoleId,
        tenantId,
        name: 'Owner',
        key: 'owner',
        isSystem: true,
      },
      {
        id: staffRoleId,
        tenantId,
        name: 'Staff',
        key: 'staff',
        isSystem: true,
      },
    ],
  });
  await prisma.user.createMany({
    data: ownerIds.map((id, index) => ({
      id,
      tenantId,
      branchId,
      name: `Owner ${index + 1}`,
      email: `last-owner-${randomUUID()}@mawall.invalid`,
      passwordHash: 'integration-test-password-hash',
      status: UserStatus.ACTIVE,
    })),
  });
  await prisma.userRole.createMany({
    data: ownerIds.map((userId) => ({
      tenantId,
      userId,
      roleId: ownerRoleId,
    })),
  });

  return { tenantId, branchId, ownerIds, ownerRoleId, staffRoleId };
}

/** Usuario comum ACTIVE, nao-owner, com exatamente um cargo. */
async function seedStaffUser(
  prisma: PrismaService,
  fixture: Awaited<ReturnType<typeof seedTenant>>,
) {
  const userId = randomUUID();
  await prisma.user.create({
    data: {
      id: userId,
      tenantId: fixture.tenantId,
      branchId: fixture.branchId,
      name: 'Operador',
      email: `role-floor-${randomUUID()}@mawall.invalid`,
      passwordHash: 'integration-test-password-hash',
      status: UserStatus.ACTIVE,
    },
  });
  await prisma.userRole.create({
    data: {
      tenantId: fixture.tenantId,
      userId,
      roleId: fixture.staffRoleId,
    },
  });
  return userId;
}

/**
 * O caso do vendedor de rua "puro": visao ligada e o cargo dedicado como UNICO
 * cargo. E o estado que transforma um simples desligar-visao no mesmo usuario
 * preso do `setRoles`.
 */
async function seedStreetOnlyUser(
  prisma: PrismaService,
  fixture: Awaited<ReturnType<typeof seedTenant>>,
) {
  const userId = randomUUID();
  const roleId = randomUUID();
  await prisma.role.create({
    data: {
      id: roleId,
      tenantId: fixture.tenantId,
      name: 'Vendedor de rua',
      key: 'street_vendor',
      isSystem: true,
    },
  });
  await prisma.user.create({
    data: {
      id: userId,
      tenantId: fixture.tenantId,
      branchId: fixture.branchId,
      name: 'Vendedor',
      email: `street-floor-${randomUUID()}@mawall.invalid`,
      passwordHash: 'integration-test-password-hash',
      status: UserStatus.ACTIVE,
      operationalView: OperationalView.STREET,
    },
  });
  await prisma.userRole.create({
    data: { tenantId: fixture.tenantId, userId, roleId },
  });
  return userId;
}

function usersService(prisma: PrismaService) {
  const audit = {
    create: jest.fn().mockResolvedValue(undefined),
  } as unknown as AuditLogService;
  const realtime = {
    disconnectUser: jest.fn(),
    emitToBranch: jest.fn(),
  } as unknown as RealtimeService;
  const authorization = {
    assertCanManageUser: jest.fn().mockResolvedValue(undefined),
    assertCanAssignRoles: jest.fn().mockResolvedValue(undefined),
    assertCanGrantPermissionKeys: jest.fn().mockResolvedValue(undefined),
  } as unknown as UserAuthorizationService;
  const capacity = {
    assertUserActivationAllowedWithin: jest.fn().mockResolvedValue(undefined),
  } as unknown as ResourceCapacityService;
  return new UsersService(prisma, audit, realtime, authorization, capacity);
}

function actor(tenantId: string, branchId: string, userId: string): JwtPayload {
  return {
    sub: userId,
    tenantId,
    branchId,
    email: `actor-${userId}@mawall.invalid`,
    authVersion: 1,
  };
}

function activeOwnerCount(prisma: PrismaService, tenantId: string) {
  return prisma.user.count({
    where: {
      tenantId,
      status: UserStatus.ACTIVE,
      roles: { some: { role: { key: { in: ['owner', 'admin'] } } } },
    },
  });
}

async function waitForAdvisoryWaiters(
  client: Client,
  databaseName: string,
  expected: number,
) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const result = await client.query<{ waiters: number }>(
      `SELECT COUNT(*)::int AS "waiters"
       FROM pg_locks
       WHERE locktype = 'advisory'
         AND database = (
           SELECT oid FROM pg_database WHERE datname = $1
         )
         AND granted = false`,
      [databaseName],
    );
    const [row] = result.rows;
    if ((row?.waiters ?? 0) >= expected) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(
    `${expected} replicas did not wait on the advisory owner lock`,
  );
}

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function lastOwnerMessage() {
  return 'Não é possível remover o último administrador ativo do sistema.';
}

function roleFloorMessage() {
  return 'Um usuário precisa de pelo menos um cargo. Para tirar o acesso sem apagar a conta, use Desativar ou Bloquear — os cargos ficam salvos e voltam quando você reativar.';
}

function streetFloorMessage() {
  return 'Desligar a visão de rua deixaria este usuário sem nenhum cargo. Dê outro cargo a ele antes de desligar a visão — ou use Desativar/Bloquear para tirar o acesso sem apagar a conta.';
}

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
