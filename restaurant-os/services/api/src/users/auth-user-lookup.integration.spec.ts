import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { UserStatus } from '@prisma/client';
import type { AuditLogService } from '../audit/audit.service';
import type { ResourceCapacityService } from '../commercial/resource-capacity.service';
import { PrismaService } from '../database/prisma.service';
import type { RealtimeService } from '../realtime/realtime.service';
import type { UserAuthorizationService } from './user-authorization.service';
import { UsersService } from './users.service';

jest.setTimeout(30_000);

/**
 * `findAuthUserById` roda em TODA requisição autenticada (356 rotas), na conexão
 * do WebSocket e no sweep periódico de reautorização. Era um `include` de quatro
 * níveis que, sem `relationJoins`, o Prisma resolve com CINCO statements.
 *
 * Este spec prova as duas coisas que importam contra um banco real:
 *   1. a semântica não mudou (identidade, cargos, permissões, revogação);
 *   2. o custo caiu — e a contagem de statements é a evidência, não a opinião.
 */
describe('findAuthUserById', () => {
  let prisma: PrismaService;
  let guardedPrisma: PrismaService;
  let service: UsersService;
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
    prisma = new PrismaService(configService(databaseUrl, 'off'));
    guardedPrisma = new PrismaService(configService(databaseUrl));
    await prisma.onModuleInit();
    await guardedPrisma.onModuleInit();
    service = usersService(guardedPrisma);
  });

  afterEach(async () => {
    if (tenantIds.size > 0) {
      await prisma.tenant.deleteMany({ where: { id: { in: [...tenantIds] } } });
      tenantIds.clear();
    }
  });

  afterAll(async () => {
    await prisma.onModuleDestroy();
    await guardedPrisma.onModuleDestroy();
  });

  it('devolve identidade, cargos e permissões deduplicadas', async () => {
    const fixture = await seed(prisma);
    tenantIds.add(fixture.tenantId);

    const authUser = await service.findAuthUserById(fixture.userId);

    expect(authUser).not.toBeNull();
    expect(authUser).toMatchObject({
      id: fixture.userId,
      tenantId: fixture.tenantId,
      branchId: fixture.branchId,
      email: fixture.email,
      name: 'Operador',
    });
    // `authVersion` precisa chegar como NUMBER: o guard compara com `===`
    // contra o valor do JWT. Um BigInt ou string derrubaria toda sessão.
    expect(typeof authUser?.authVersion).toBe('number');
    expect(authUser?.authVersion).toBe(1);

    expect([...(authUser?.roles ?? [])].sort()).toEqual(['manager', 'waiter']);
    // A permissão compartilhada pelos dois cargos aparece UMA vez.
    expect([...(authUser?.permissions ?? [])].sort()).toEqual([
      'order.create',
      'report.view',
      'table.view',
    ]);
  });

  it('devolve null para usuário não ativo — revogação imediata', async () => {
    const fixture = await seed(prisma);
    tenantIds.add(fixture.tenantId);

    for (const status of [UserStatus.INACTIVE, UserStatus.BLOCKED]) {
      await prisma.user.update({
        where: { id: fixture.userId },
        data: { status },
      });
      await expect(
        service.findAuthUserById(fixture.userId),
      ).resolves.toBeNull();
    }
  });

  it('devolve null para id inexistente', async () => {
    await expect(service.findAuthUserById(randomUUID())).resolves.toBeNull();
  });

  it('revoga a sessao provisoria vencida na mesma leitura de identidade', async () => {
    const fixture = await seed(prisma);
    tenantIds.add(fixture.tenantId);
    await prisma.user.update({
      where: { id: fixture.userId },
      data: {
        passwordConfiguredAt: null,
        provisionalPasswordAt: new Date(Date.now() - 73 * 3_600_000),
      },
    });
    const { client, counter } = countingClient(guardedPrisma);
    await expect(
      usersService(client).findAuthUserById(fixture.userId),
    ).resolves.toBeNull();
    expect(counter.operations).toBe(1);

    await prisma.user.update({
      where: { id: fixture.userId },
      data: { passwordConfiguredAt: new Date() },
    });
    await expect(
      service.findAuthUserById(fixture.userId),
    ).resolves.toMatchObject({ id: fixture.userId });
  });

  it('devolve listas vazias para usuário sem cargo', async () => {
    const fixture = await seed(prisma, { withRoles: false });
    tenantIds.add(fixture.tenantId);

    const authUser = await service.findAuthUserById(fixture.userId);
    expect(authUser?.roles).toEqual([]);
    expect(authUser?.permissions).toEqual([]);
  });

  it('acompanha o incremento de authVersion', async () => {
    const fixture = await seed(prisma);
    tenantIds.add(fixture.tenantId);

    await prisma.user.update({
      where: { id: fixture.userId },
      data: { authVersion: { increment: 1 } },
    });

    await expect(
      service.findAuthUserById(fixture.userId),
    ).resolves.toMatchObject({ authVersion: 2 });
  });

  it('custa UM statement, não cinco', async () => {
    const fixture = await seed(prisma);
    tenantIds.add(fixture.tenantId);

    const { client, counter } = countingClient(guardedPrisma);
    const authUser = await usersService(client).findAuthUserById(
      fixture.userId,
    );

    // Sanidade: contar não pode alterar o resultado.
    expect(authUser?.id).toBe(fixture.userId);
    expect([...(authUser?.permissions ?? [])].sort()).toEqual([
      'order.create',
      'report.view',
      'table.view',
    ]);

    // O `include` de quatro níveis emitia CINCO operações — cinco aquisições de
    // um pool de dez ANTES de o handler começar, em cada uma das 356 rotas.
    // Este número é o contrato: se voltar a subir, a regressão falha aqui.
    expect(counter.operations).toBe(1);
  });
});

/**
 * Conta operações emitidas pelo client, sem depender de extensão do PostgreSQL
 * (`pg_stat_statements` não está instalado no Postgres local do compose).
 *
 * `query.$allOperations` no nível raiz intercepta tanto operações de modelo
 * quanto as brutas (`$queryRaw`), que é exatamente a comparação que interessa:
 * a implementação antiga usava `include` aninhado (operação de modelo) e a nova
 * usa uma query bruta.
 */
function countingClient(prisma: PrismaService) {
  const counter = { operations: 0 };
  const client = prisma.$extends({
    query: {
      $allOperations({ args, query }) {
        counter.operations += 1;
        return query(args);
      },
    },
  }) as unknown as PrismaService;
  return { client, counter };
}

async function seed(
  prisma: PrismaService,
  options: { withRoles?: boolean } = {},
) {
  const withRoles = options.withRoles ?? true;
  const tenantId = randomUUID();
  const branchId = randomUUID();
  const userId = randomUUID();
  const email = `auth-lookup-${randomUUID()}@mawall.invalid`;

  await prisma.tenant.create({
    data: { id: tenantId, name: 'Auth lookup', slug: `auth-${randomUUID()}` },
  });
  await prisma.branch.create({
    data: {
      id: branchId,
      tenantId,
      name: 'Principal',
      slug: `auth-branch-${randomUUID()}`,
    },
  });
  await prisma.user.create({
    data: {
      id: userId,
      tenantId,
      branchId,
      name: 'Operador',
      email,
      passwordHash: 'x'.repeat(24),
      status: UserStatus.ACTIVE,
    },
  });

  if (withRoles) {
    const managerRoleId = randomUUID();
    const waiterRoleId = randomUUID();
    await prisma.role.createMany({
      data: [
        { id: managerRoleId, tenantId, name: 'Gerente', key: 'manager' },
        { id: waiterRoleId, tenantId, name: 'Garcom', key: 'waiter' },
      ],
    });

    // `table.view` pertence aos DOIS cargos: prova a deduplicação.
    const permissions = [
      {
        id: randomUUID(),
        key: `table.view`,
        name: 'Ver mesas',
        module: 'floor',
      },
      {
        id: randomUUID(),
        key: `order.create`,
        name: 'Criar pedido',
        module: 'orders',
      },
      {
        id: randomUUID(),
        key: `report.view`,
        name: 'Ver relatorios',
        module: 'reports',
      },
    ];
    for (const permission of permissions) {
      await prisma.permission.upsert({
        where: { key: permission.key },
        update: {},
        create: permission,
      });
    }
    const stored = await prisma.permission.findMany({
      where: { key: { in: permissions.map((item) => item.key) } },
      select: { id: true, key: true },
    });
    const idOf = (key: string) =>
      stored.find((item) => item.key === key)?.id as string;

    await prisma.rolePermission.createMany({
      data: [
        { roleId: managerRoleId, permissionId: idOf('table.view') },
        { roleId: managerRoleId, permissionId: idOf('report.view') },
        { roleId: waiterRoleId, permissionId: idOf('table.view') },
        { roleId: waiterRoleId, permissionId: idOf('order.create') },
      ],
    });
    await prisma.userRole.createMany({
      data: [
        { tenantId, userId, roleId: managerRoleId },
        { tenantId, userId, roleId: waiterRoleId },
      ],
    });
  }

  return { tenantId, branchId, userId, email };
}

function usersService(prisma: PrismaService) {
  return new UsersService(
    prisma,
    {
      create: jest.fn().mockResolvedValue(undefined),
    } as unknown as AuditLogService,
    {
      disconnectUser: jest.fn(),
      emitToBranch: jest.fn(),
    } as unknown as RealtimeService,
    {} as unknown as UserAuthorizationService,
    {} as unknown as ResourceCapacityService,
  );
}

function configService(
  databaseUrl: string,
  tenantGuardMode: 'off' | 'enforce' = 'enforce',
): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      if (key === 'DATABASE_POOL_SIZE') return 2;
      if (key === 'NODE_ENV') return 'test';
      if (key === 'TENANT_GUARD_MODE') return tenantGuardMode;
      return fallback;
    }),
    getOrThrow: jest.fn((key: string) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      throw new Error(`Missing test configuration ${key}`);
    }),
  } as unknown as ConfigService;
}
