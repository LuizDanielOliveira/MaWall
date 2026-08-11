import { randomUUID } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { Prisma, UserStatus } from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import type { AuditLogService } from '../audit/audit.service';
import type { ResourceCapacityService } from '../commercial/resource-capacity.service';
import { PrismaService } from '../database/prisma.service';
import type { RealtimeService } from '../realtime/realtime.service';
import type { UserAuthorizationService } from './user-authorization.service';
import { UsersService } from './users.service';

const OWNER_LOCK_PREFIX = 'users:last-active-owner';

jest.setTimeout(20_000);

describe('UsersService last active owner invariant', () => {
  let prismaA: PrismaService;
  let prismaB: PrismaService;
  let prismaControl: PrismaService;
  let serviceA: UsersService;
  let serviceB: UsersService;
  const tenantIds = new Set<string>();

  beforeAll(async () => {
    const databaseUrl = process.env.DATABASE_URL;
    const disposableDb = process.env.TEST_DATABASE_NAME;
    if (
      !databaseUrl ||
      !disposableDb ||
      !/^mawall_test_[a-z0-9_]+$/i.test(disposableDb)
    ) {
      throw new Error('Disposable test database context is required');
    }

    const config = configService(databaseUrl);
    prismaA = new PrismaService(config);
    prismaB = new PrismaService(config);
    prismaControl = new PrismaService(config);
    await Promise.all([
      prismaA.onModuleInit(),
      prismaB.onModuleInit(),
      prismaControl.onModuleInit(),
    ]);
    serviceA = usersService(prismaA);
    serviceB = usersService(prismaB);
  });

  afterEach(async () => {
    if (tenantIds.size > 0) {
      await prismaControl.tenant.deleteMany({
        where: { id: { in: [...tenantIds] } },
      });
      tenantIds.clear();
    }
  });

  afterAll(async () => {
    await Promise.all([
      prismaA.onModuleDestroy(),
      prismaB.onModuleDestroy(),
      prismaControl.onModuleDestroy(),
    ]);
  });

  it('rejeita desativar o unico owner ativo e preserva seu estado', async () => {
    const fixture = await seedTenant(prismaControl, 1);
    tenantIds.add(fixture.tenantId);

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
  });

  it('rejeita retirar o cargo do unico owner ativo e preserva seus papeis', async () => {
    const fixture = await seedTenant(prismaControl, 1);
    tenantIds.add(fixture.tenantId);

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
  });

  it('serializa setStatus e setRoles entre replicas e mantem um owner ativo', async () => {
    const fixture = await seedTenant(prismaControl, 2);
    tenantIds.add(fixture.tenantId);
    const acquired = deferred<void>();
    const release = deferred<void>();
    const lockIdentity = `${OWNER_LOCK_PREFIX}:${fixture.tenantId}`;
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
      serviceA.setStatus(
        actor(fixture.tenantId, fixture.branchId, fixture.ownerIds[0]),
        fixture.ownerIds[0],
        UserStatus.INACTIVE,
      ),
      serviceB.setRoles(
        actor(fixture.tenantId, fixture.branchId, fixture.ownerIds[1]),
        fixture.ownerIds[1],
        { roleIds: [fixture.staffRoleId] },
      ),
    ]);

    let waitError: unknown;
    try {
      await waitForAdvisoryWaiters(prismaControl, 2);
    } catch (error) {
      waitError = error;
    } finally {
      release.resolve();
      await holder;
    }

    const outcomes = await outcomesPromise;
    if (waitError) {
      throw waitError instanceof Error
        ? waitError
        : new Error('Falha ao observar os waiters do advisory lock.');
    }
    expect(
      outcomes.filter(({ status }) => status === 'fulfilled'),
    ).toHaveLength(1);
    const [rejected] = outcomes.filter(
      (result): result is PromiseRejectedResult => result.status === 'rejected',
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
  });
});

async function seedTenant(prisma: PrismaService, ownerCount: number) {
  const tenantId = randomUUID();
  const branchId = randomUUID();
  const ownerRoleId = randomUUID();
  const staffRoleId = randomUUID();
  const ownerIds = Array.from({ length: ownerCount }, () => randomUUID());

  await prisma.tenant.create({
    data: {
      id: tenantId,
      name: 'Last owner integration tenant',
      slug: `last-owner-${randomUUID()}`,
    },
  });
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

async function waitForAdvisoryWaiters(prisma: PrismaService, expected: number) {
  for (let attempt = 0; attempt < 150; attempt += 1) {
    const [row] = await prisma.$queryRaw<Array<{ waiters: number }>>`
      SELECT COUNT(*)::int AS "waiters"
      FROM pg_locks
      WHERE locktype = 'advisory'
        AND database = (
          SELECT oid FROM pg_database WHERE datname = current_database()
        )
        AND granted = false
    `;
    if ((row?.waiters ?? 0) >= expected) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(
    `Expected ${expected} transactions waiting on the tenant owner lock`,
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
