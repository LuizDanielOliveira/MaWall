import { randomUUID } from 'node:crypto';
import { ForbiddenException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { OperationalView, UserStatus } from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import type { AuditLogService } from '../audit/audit.service';
import type { ResourceCapacityService } from '../commercial/resource-capacity.service';
import { PrismaService } from '../database/prisma.service';
import type { RealtimeService } from '../realtime/realtime.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { UserAuthorizationService } from './user-authorization.service';
import { UsersService } from './users.service';

jest.setTimeout(30_000);

/**
 * A visao de rua NAO e so recorte de tela: `PATCH /users/:id` com
 * `operationalView=STREET` anexa o cargo `street_vendor`, que carrega ate 11
 * permissoes — entre elas `bill.close` e `bill.payment.register`.
 *
 * Dois invariantes contra banco real:
 *  (A) TETO — ninguem concede, por este caminho, permissao que nao possui
 *      (nem a terceiro, nem a si mesmo); e a recusa nao pode deixar rastro.
 *  (B) REVOGACAO — quando o vinculo muda de verdade, a credencial antiga morre
 *      (authVersion incrementado, refresh token apagado, socket derrubado),
 *      exatamente como em `setRoles`.
 */

const STREET_VENDOR_PERMISSION_KEYS = [
  'order.view',
  'order.create',
  'product.view',
  'inventory.view',
  'customer.view',
  'bill.view',
  'bill.payment.register',
  'bill.close',
  'cash_register.view',
  'report.view',
  'settings.view',
];
const ADMIN_PERMISSION_KEYS = ['system.access', 'user.manage', 'user.view'];
/** O que separa o ator "limitado" do ator "pleno": o dinheiro. */
const MONEY_PERMISSION_KEYS = ['bill.payment.register', 'bill.close'];
const CEILING_MESSAGE =
  'Não é permitido administrar privilégios superiores aos próprios.';

describe('operationalView STREET — teto de permissao e invalidacao de sessao', () => {
  let prisma: PrismaService;
  let config: ConfigService;
  let tenantId: string;
  const harness = new TenantIntegrationHarness();
  const tenantFixture: TenantScopedFixture = {
    runInTenant: <T>(callback: () => T) =>
      harness.runInTenant(tenantId, callback),
  };
  const ti = defineTenantIntegrationTest(() => tenantFixture);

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
    config = configService(databaseUrl);
    prisma = harness.createPrisma(config);
    await prisma.onModuleInit();
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    await harness.createTenant(prisma, {
      data: {
        id: tenantId,
        name: 'Street ceiling tenant',
        slug: `street-ceiling-${randomUUID()}`,
      },
    });
  });

  afterEach(async () => {
    await tenantFixture.runInTenant(() =>
      prisma.tenant.deleteMany({ where: { id: tenantId } }),
    );
  });

  afterAll(async () => {
    await prisma.onModuleDestroy();
  });

  ti(
    'recusa ligar a visao STREET quando o cargo excede o teto do ator, sem gravar nada',
    async () => {
      const fixture = await seed(prisma, tenantId);
      const { service, realtime } = usersService(prisma, config);

      await expect(
        service.update(fixture.limitedActor, fixture.targetId, {
          operationalView: OperationalView.STREET,
        }),
      ).rejects.toBeInstanceOf(ForbiddenException);

      const target = await prisma.user.findUniqueOrThrow({
        where: { id: fixture.targetId },
        select: { operationalView: true, authVersion: true },
      });
      expect(target.operationalView).toBe(OperationalView.FULL);
      expect(target.authVersion).toBe(1);
      await expect(
        prisma.role.count({
          where: { tenantId: fixture.tenantId, key: 'street_vendor' },
        }),
      ).resolves.toBe(0);
      await expect(
        prisma.userRole.count({ where: { userId: fixture.targetId } }),
      ).resolves.toBe(0);
      expect(realtime.disconnectUser).not.toHaveBeenCalled();
    },
  );

  ti(
    'recusa o auto-atendimento: ator sem as permissoes do cargo nao liga a visao em si mesmo',
    async () => {
      const fixture = await seed(prisma, tenantId);
      const { service } = usersService(prisma, config);

      await expect(
        service.update(fixture.limitedActor, fixture.limitedActor.sub, {
          operationalView: OperationalView.STREET,
        }),
      ).rejects.toBeInstanceOf(ForbiddenException);

      const actor = await prisma.user.findUniqueOrThrow({
        where: { id: fixture.limitedActor.sub },
        select: {
          operationalView: true,
          authVersion: true,
          roles: { select: { role: { select: { key: true } } } },
        },
      });
      expect(actor.operationalView).toBe(OperationalView.FULL);
      expect(actor.authVersion).toBe(1);
      expect(actor.roles.map(({ role }) => role.key)).toEqual([
        'limited-manager',
      ]);
      await expect(
        prisma.role.count({
          where: { tenantId: fixture.tenantId, key: 'street_vendor' },
        }),
      ).resolves.toBe(0);
    },
  );

  ti(
    'recusa quando o cargo street_vendor ja existe com permissao extra fora do teto (drift)',
    async () => {
      const fixture = await seed(prisma, tenantId);
      await createStreetVendorRole(prisma, fixture.tenantId, [
        ...STREET_VENDOR_PERMISSION_KEYS,
        'tenant.manage',
      ]);
      const { service } = usersService(prisma, config);

      // Ator PLENO: cobre todas as chaves da constante, mas nao a extra que o
      // cargo ganhou pela tela de cargos. O teto vale sobre o cargo REAL.
      await expect(
        service.update(fixture.fullActor, fixture.targetId, {
          operationalView: OperationalView.STREET,
        }),
      ).rejects.toThrow(CEILING_MESSAGE);

      await expect(
        prisma.userRole.count({ where: { userId: fixture.targetId } }),
      ).resolves.toBe(0);
    },
  );

  ti(
    'ligar a visao com teto suficiente concede o cargo E invalida a credencial antiga',
    async () => {
      const fixture = await seed(prisma, tenantId);
      await seedRefreshToken(prisma, fixture.targetId);
      const { service, realtime } = usersService(prisma, config);

      await service.update(fixture.fullActor, fixture.targetId, {
        operationalView: OperationalView.STREET,
      });

      const target = await prisma.user.findUniqueOrThrow({
        where: { id: fixture.targetId },
        select: {
          operationalView: true,
          authVersion: true,
          roles: { select: { role: { select: { key: true } } } },
        },
      });
      expect(target.operationalView).toBe(OperationalView.STREET);
      expect(target.roles.map(({ role }) => role.key)).toEqual([
        'street_vendor',
      ]);
      // A credencial emitida antes do cargo novo precisa morrer: o guard compara
      // `payload.authVersion` com o banco.
      expect(target.authVersion).toBe(2);
      await expect(
        prisma.refreshToken.count({ where: { userId: fixture.targetId } }),
      ).resolves.toBe(0);
      expect(realtime.disconnectUser).toHaveBeenCalledWith(
        fixture.targetId,
        'roles_changed',
      );
    },
  );

  ti('desligar a visao revoga o cargo e invalida a credencial', async () => {
    const fixture = await seed(prisma, tenantId);
    // O alvo precisa de um cargo PROPRIO antes de ligar a visao. Com o
    // `street_vendor` como unico cargo, desligar deixaria a pessoa sem nenhum e
    // o piso de cargo do `UsersService` recusa a operacao inteira — regra
    // provada em `users-last-owner.integration.spec.ts`. O que esta em prova
    // AQUI e a revogacao do cargo da visao, nao o piso.
    await grantBaseRole(prisma, fixture.tenantId, fixture.targetId);
    const { service, realtime } = usersService(prisma, config);

    await service.update(fixture.fullActor, fixture.targetId, {
      operationalView: OperationalView.STREET,
    });
    realtime.disconnectUser.mockClear();
    await seedRefreshToken(prisma, fixture.targetId);

    await service.update(fixture.fullActor, fixture.targetId, {
      operationalView: OperationalView.FULL,
    });

    const target = await prisma.user.findUniqueOrThrow({
      where: { id: fixture.targetId },
      select: {
        operationalView: true,
        authVersion: true,
        roles: { select: { role: { select: { key: true } } } },
      },
    });
    expect(target.operationalView).toBe(OperationalView.FULL);
    // So o cargo da visao morre; o cargo proprio do alvo fica intacto.
    expect(target.roles.map(({ role }) => role.key)).toEqual(['base-operator']);
    expect(target.authVersion).toBe(3);
    await expect(
      prisma.refreshToken.count({ where: { userId: fixture.targetId } }),
    ).resolves.toBe(0);
    expect(realtime.disconnectUser).toHaveBeenCalledWith(
      fixture.targetId,
      'roles_changed',
    );
  });

  ti(
    'nao invalida sessao quando a troca de visao nao muda vinculo algum',
    async () => {
      const fixture = await seed(prisma, tenantId);
      const { service, realtime } = usersService(prisma, config);

      // Desligar quem nunca teve: no-op puro.
      await service.update(fixture.fullActor, fixture.targetId, {
        operationalView: OperationalView.FULL,
      });
      expect(realtime.disconnectUser).not.toHaveBeenCalled();
      await expect(
        prisma.user
          .findUniqueOrThrow({
            where: { id: fixture.targetId },
            select: { authVersion: true },
          })
          .then(({ authVersion }) => authVersion),
      ).resolves.toBe(1);

      // Ligar duas vezes: a segunda nao derruba ninguem.
      await service.update(fixture.fullActor, fixture.targetId, {
        operationalView: OperationalView.STREET,
      });
      realtime.disconnectUser.mockClear();
      await seedRefreshToken(prisma, fixture.targetId);

      await service.update(fixture.fullActor, fixture.targetId, {
        operationalView: OperationalView.STREET,
      });

      expect(realtime.disconnectUser).not.toHaveBeenCalled();
      await expect(
        prisma.user
          .findUniqueOrThrow({
            where: { id: fixture.targetId },
            select: { authVersion: true },
          })
          .then(({ authVersion }) => authVersion),
      ).resolves.toBe(2);
      await expect(
        prisma.refreshToken.count({ where: { userId: fixture.targetId } }),
      ).resolves.toBe(1);
    },
  );
});

async function seed(prisma: PrismaService, tenantId: string) {
  const branchId = randomUUID();
  const limitedRoleId = randomUUID();
  const fullRoleId = randomUUID();
  const limitedActorId = randomUUID();
  const fullActorId = randomUUID();
  const targetId = randomUUID();
  const limitedEmail = `street-limited-${randomUUID()}@mawall.invalid`;
  const fullEmail = `street-full-${randomUUID()}@mawall.invalid`;

  await prisma.branch.create({
    data: {
      id: branchId,
      tenantId,
      name: 'Principal',
      slug: `street-branch-${randomUUID()}`,
    },
  });

  const catalog = await ensurePermissions(prisma, [
    ...ADMIN_PERMISSION_KEYS,
    ...STREET_VENDOR_PERMISSION_KEYS,
    'tenant.manage',
  ]);

  await prisma.role.createMany({
    data: [
      {
        id: limitedRoleId,
        tenantId,
        name: 'Gerente sem caixa',
        key: 'limited-manager',
      },
      { id: fullRoleId, tenantId, name: 'Gerente pleno', key: 'full-manager' },
    ],
  });

  const limitedKeys = [
    ...ADMIN_PERMISSION_KEYS,
    ...STREET_VENDOR_PERMISSION_KEYS.filter(
      (key) => !MONEY_PERMISSION_KEYS.includes(key),
    ),
  ];
  const fullKeys = [...ADMIN_PERMISSION_KEYS, ...STREET_VENDOR_PERMISSION_KEYS];
  await prisma.rolePermission.createMany({
    data: [
      ...limitedKeys.map((key) => ({
        roleId: limitedRoleId,
        permissionId: catalog[key],
      })),
      ...fullKeys.map((key) => ({
        roleId: fullRoleId,
        permissionId: catalog[key],
      })),
    ],
  });

  await prisma.user.createMany({
    data: [
      {
        id: limitedActorId,
        tenantId,
        branchId,
        name: 'Gerente sem caixa',
        email: limitedEmail,
        passwordHash: 'x'.repeat(24),
        status: UserStatus.ACTIVE,
      },
      {
        id: fullActorId,
        tenantId,
        branchId,
        name: 'Gerente pleno',
        email: fullEmail,
        passwordHash: 'x'.repeat(24),
        status: UserStatus.ACTIVE,
      },
      {
        id: targetId,
        tenantId,
        branchId,
        name: 'Operador',
        email: `street-target-${randomUUID()}@mawall.invalid`,
        passwordHash: 'x'.repeat(24),
        status: UserStatus.ACTIVE,
      },
    ],
  });
  await prisma.userRole.createMany({
    data: [
      { tenantId, userId: limitedActorId, roleId: limitedRoleId },
      { tenantId, userId: fullActorId, roleId: fullRoleId },
    ],
  });

  return {
    tenantId,
    branchId,
    targetId,
    limitedActor: actorPayload(
      tenantId,
      branchId,
      limitedActorId,
      limitedEmail,
    ),
    fullActor: actorPayload(tenantId, branchId, fullActorId, fullEmail),
  };
}

/**
 * Cargo sem nenhuma permissao, so para o alvo nao ficar dependente do cargo da
 * visao. Sem permissao alguma ele nao mexe no teto de privilegio do ator.
 */
async function grantBaseRole(
  prisma: PrismaService,
  tenantId: string,
  userId: string,
) {
  const role = await prisma.role.create({
    data: { tenantId, key: 'base-operator', name: 'Operador base' },
  });
  await prisma.userRole.create({
    data: { tenantId, userId, roleId: role.id },
  });
  return role.id;
}

async function createStreetVendorRole(
  prisma: PrismaService,
  tenantId: string,
  permissionKeys: string[],
) {
  const catalog = await ensurePermissions(prisma, permissionKeys);
  const role = await prisma.role.create({
    data: {
      tenantId,
      key: 'street_vendor',
      name: 'Vendedor de rua',
      isSystem: true,
    },
  });
  await prisma.rolePermission.createMany({
    data: permissionKeys.map((key) => ({
      roleId: role.id,
      permissionId: catalog[key],
    })),
  });
  return role.id;
}

async function ensurePermissions(prisma: PrismaService, keys: string[]) {
  const unique = [...new Set(keys)];
  for (const key of unique) {
    await prisma.permission.upsert({
      where: { key },
      update: {},
      create: {
        key,
        name: key,
        module: key.split('.')[0] ?? 'core',
      },
    });
  }
  const stored = await prisma.permission.findMany({
    where: { key: { in: unique } },
    select: { id: true, key: true },
  });
  return Object.fromEntries(stored.map(({ key, id }) => [key, id])) as Record<
    string,
    string
  >;
}

async function seedRefreshToken(prisma: PrismaService, userId: string) {
  await prisma.refreshToken.create({
    data: {
      userId,
      tokenHash: `street-ceiling-${randomUUID()}`,
      expiresAt: new Date(Date.now() + 3_600_000),
    },
  });
}

function usersService(prisma: PrismaService, config: ConfigService) {
  const realtime = {
    disconnectUser: jest.fn(),
    emitToBranch: jest.fn(),
  };
  const service = new UsersService(
    prisma,
    {
      create: jest.fn().mockResolvedValue(undefined),
    } as unknown as AuditLogService,
    realtime as unknown as RealtimeService,
    new UserAuthorizationService(prisma, config),
    {
      assertUserActivationAllowedWithin: jest.fn().mockResolvedValue(undefined),
    } as unknown as ResourceCapacityService,
  );
  return { service, realtime };
}

function actorPayload(
  tenantId: string,
  branchId: string,
  userId: string,
  email: string,
): JwtPayload {
  return { sub: userId, tenantId, branchId, email, authVersion: 1 };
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
