import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ForbiddenException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { ExecutionContext } from '@nestjs/common';
import { CashMovementType } from '@prisma/client';
import { Client } from 'pg';
import type { AuthUser } from '../auth/auth.types';
import { CashMovementAuthorityGuard } from '../cash-registers/cash-movement-authority.guard';
import { TenantIntegrationHarness } from '../testing/tenant-integration-harness';
import { PrismaService } from './prisma.service';

/**
 * Prova de 20260807230000_cash_register_duty_segregation.
 *
 * A separação de função só é compatível se a MIGRAÇÃO DE DADOS conceder as
 * chaves novas a quem já tinha `cash_register.manage`. Sem ela, subir o código
 * novo tiraria a sangria de todo mundo no meio do turno — e é exatamente isso
 * que o primeiro teste abaixo demonstra, de propósito: antes da migração, o
 * cargo do mundo antigo LEVA 403 na sangria; depois, passa. O verde do
 * segundo teste é o que autoriza o deploy.
 *
 * Quatro afirmações:
 *   1. o mundo antigo quebra sem a migração (o risco, medido);
 *   2. a migração restaura o poder de TODO cargo com `manage`, em TODOS os
 *      tenants — inclusive a conta-modelo de onde conta nova é clonada;
 *   3. escopo: cargo que não tinha `manage` NÃO ganha nada;
 *   4. idempotência: reexecutar não cria linha nenhuma.
 *
 * FRONTEIRA: esta migração é sobre quem JÁ EXISTE. Conta NOVA nasce na postura
 * segregada (Caixa sem `cash_register.adjust`) mesmo que a conta-modelo tenha a
 * chave — quem retém é `src/tenants/clone-template-roles.ts`, provado sem banco
 * em `clone-template-roles.spec.ts` e contra banco no teste de provisionamento
 * (`tenant-provision-idempotency.integration.spec.ts`).
 *
 * Roda o arquivo SQL VERBATIM, como `prisma migrate deploy` rodaria.
 */

const MIGRATION_SQL = readFileSync(
  join(
    __dirname,
    '..',
    '..',
    'prisma',
    'migrations',
    '20260807230000_cash_register_duty_segregation',
    'migration.sql',
  ),
  'utf8',
);

const MANAGE = 'cash_register.manage';
const VIEW = 'cash_register.view';
const WITHDRAW = 'cash_register.withdraw';
const ADJUST = 'cash_register.adjust';
const NOVAS = [WITHDRAW, ADJUST];

describe('cash register duty segregation migration', () => {
  let prisma: PrismaService;
  let migrationRunner: Client;
  const tenantHarness = new TenantIntegrationHarness();

  const tenantIds: string[] = [];
  const roleTenant = new Map<string, string>();
  let roleComManageA = '';
  let roleComManageB = '';
  let roleSemManage = '';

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

    prisma = tenantHarness.createPrisma(configService(databaseUrl));
    await prisma.onModuleInit();

    const url = new URL(databaseUrl);
    url.searchParams.delete('schema');
    migrationRunner = new Client({ connectionString: url.toString() });
    await migrationRunner.connect();
    await migrationRunner.query(`SET search_path TO public`);

    // O schema de teste já nasce migrado, então as chaves novas existem. Para
    // provar a migração é preciso desfazer o mundo dela: apagar as duas
    // permissões (o cascade leva junto os vínculos) devolve o banco à forma
    // anterior ao deploy.
    await migrationRunner.query(
      `DELETE FROM "Permission" WHERE "key" = ANY($1::text[])`,
      [NOVAS],
    );

    await seedMundoAntigo();
  });

  afterAll(async () => {
    for (const tenantId of tenantIds) {
      await tenantHarness.runInTenant(tenantId, () =>
        prisma.tenant.deleteMany({ where: { id: tenantId } }),
      );
    }
    await migrationRunner.end();
    await prisma.onModuleDestroy();
  });

  it('mede o risco: sem a migração, o cargo do mundo antigo perde a sangria', async () => {
    await expect(
      tenantHarness.runInTenant(tenantIds[0], () =>
        prisma.permission.count({ where: { key: { in: NOVAS } } }),
      ),
    ).resolves.toBe(0);

    const guard = new CashMovementAuthorityGuard();
    // As chaves sao resolvidas ANTES do expect: `await` dentro da arrow
    // sincrona do `expect(() => ...)` e erro de sintaxe no JS emitido — o
    // tsconfig de build nao compila spec, entao typecheck passava e so o jest
    // reprovava, ja no CI.
    const keysComManage = await permissionKeysOf(roleComManageA);
    expect(() =>
      guard.canActivate(
        contextFor(keysComManage, {
          type: CashMovementType.WITHDRAWAL,
        }),
      ),
    ).toThrow(ForbiddenException);
  });

  it('devolve sangria e ajuste a TODO cargo que tinha manage, em todos os tenants', async () => {
    await migrationRunner.query(MIGRATION_SQL);

    for (const roleId of [roleComManageA, roleComManageB]) {
      const keys = await permissionKeysOf(roleId);
      expect(keys).toEqual(expect.arrayContaining([MANAGE, WITHDRAW, ADJUST]));
    }

    // E a compatibilidade medida do mesmo jeito que o risco: pela cadeia real.
    const guard = new CashMovementAuthorityGuard();
    const keys = await permissionKeysOf(roleComManageA);
    for (const type of [
      CashMovementType.WITHDRAWAL,
      CashMovementType.OUT,
      CashMovementType.ADJUSTMENT,
      CashMovementType.IN,
    ]) {
      expect(guard.canActivate(contextFor(keys, { type }))).toBe(true);
    }
  });

  it('escopo: cargo sem manage não ganha poder nenhum', async () => {
    const keys = await permissionKeysOf(roleSemManage);
    expect(keys).toEqual([VIEW]);
  });

  it('renomeia a chave antiga para o que ela realmente autoriza', async () => {
    // "Gerenciar caixa" dizia, na tela de Cargos, o que deixou de ser verdade.
    await expect(
      tenantHarness.runInTenant(tenantIds[0], () =>
        prisma.permission
          .findUniqueOrThrow({
            where: { key: MANAGE },
            select: { name: true },
          })
          .then(({ name }) => name),
      ),
    ).resolves.toBe('Abrir, fechar e conferir caixa');
  });

  it('idempotente: reexecutar não cria vínculo nem permissão', async () => {
    const antes = await contagens();
    await migrationRunner.query(MIGRATION_SQL);
    await expect(contagens()).resolves.toEqual(antes);
  });

  async function contagens() {
    const permissoes = await tenantHarness.runInTenant(tenantIds[0], () =>
      prisma.permission.count({ where: { key: { in: NOVAS } } }),
    );
    const vinculos = await Promise.all(
      tenantIds.map((tenantId) =>
        tenantHarness.runInTenant(tenantId, () =>
          prisma.rolePermission.count({
            where: { permission: { key: { in: NOVAS } } },
          }),
        ),
      ),
    );
    return {
      permissoes,
      vinculos: vinculos.reduce((sum, count) => sum + count, 0),
    };
  }

  async function permissionKeysOf(roleId: string) {
    const tenantId = roleTenant.get(roleId);
    if (!tenantId) throw new Error(`Fixture role ${roleId} has no tenant`);
    return tenantHarness.runInTenant(tenantId, async () => {
      const rows = await prisma.rolePermission.findMany({
        where: { roleId },
        select: { permission: { select: { key: true } } },
      });
      return rows.map((row) => row.permission.key).sort();
    });
  }

  async function seedMundoAntigo() {
    // Dois tenants: o segundo faz as vezes do tenant-template do
    // provisionamento — a migração precisa alcançar TODOS, não só o primeiro.
    const [tenantA, tenantB] = await Promise.all([
      criarTenant('duty-a'),
      criarTenant('duty-b'),
    ]);
    tenantIds.push(tenantA, tenantB);

    const catalogo = await tenantHarness.runInTenant(tenantA, () =>
      garantirPermissoes([MANAGE, VIEW]),
    );

    roleComManageA = await tenantHarness.runInTenant(tenantA, () =>
      criarCargo(tenantA, 'cashier', [MANAGE, VIEW], catalogo),
    );
    roleComManageB = await tenantHarness.runInTenant(tenantB, () =>
      criarCargo(tenantB, 'cashier', [MANAGE, VIEW], catalogo),
    );
    roleSemManage = await tenantHarness.runInTenant(tenantA, () =>
      criarCargo(tenantA, 'viewer', [VIEW], catalogo),
    );
  }

  async function criarTenant(prefixo: string) {
    const tenantId = randomUUID();
    const tenant = await tenantHarness.createTenant(prisma, {
      data: {
        id: tenantId,
        name: prefixo,
        slug: `${prefixo}-${randomUUID()}`,
      },
    });
    return tenant.id;
  }

  async function garantirPermissoes(keys: string[]) {
    for (const key of keys) {
      await prisma.permission.upsert({
        where: { key },
        update: {},
        create: { key, name: key, module: key.split('.')[0] ?? 'core' },
      });
    }
    const stored = await prisma.permission.findMany({
      where: { key: { in: keys } },
      select: { id: true, key: true },
    });
    return Object.fromEntries(stored.map(({ key, id }) => [key, id])) as Record<
      string,
      string
    >;
  }

  async function criarCargo(
    tenantId: string,
    key: string,
    keys: string[],
    catalogo: Record<string, string>,
  ) {
    const role = await prisma.role.create({
      data: { tenantId, key, name: key, isSystem: true },
    });
    await prisma.rolePermission.createMany({
      data: keys.map((permissionKey) => ({
        roleId: role.id,
        permissionId: catalogo[permissionKey],
      })),
    });
    roleTenant.set(role.id, tenantId);
    return role.id;
  }
});

function contextFor(
  permissions: readonly string[],
  body: Record<string, unknown>,
): ExecutionContext {
  const authUser: AuthUser = {
    id: 'operador',
    tenantId: 'tenant',
    branchId: 'branch',
    email: 'operador@mawall.invalid',
    name: 'Operador',
    authVersion: 1,
    operationalView: 'FULL',
    roles: ['cashier'],
    permissions: [...permissions],
  };
  return {
    switchToHttp: () => ({ getRequest: () => ({ authUser, body }) }),
  } as unknown as ExecutionContext;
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
