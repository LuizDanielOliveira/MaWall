import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { OperationalView, type PrismaClient, UserStatus } from '@prisma/client';
import { Client } from 'pg';
import type { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import type { ResourceCapacityService } from '../commercial/resource-capacity.service';
import type { RealtimeService } from '../realtime/realtime.service';
import { RolesService } from '../roles/roles.service';
import type { UserAuthorizationService } from '../users/user-authorization.service';
import { UsersService } from '../users/users.service';
import {
  REVOCATION_AUDIT_ACTION,
  createCashDutyCliPrisma,
  segregateCashDuty,
} from '../../prisma/segregate-cash-duty';
import {
  CASH_ADJUST_KEY,
  CASH_MANAGE_KEY,
  CASH_WITHDRAW_KEY,
  DEFAULT_SELECTION,
} from './cash-duty-segregation-plan';
import { TenantIntegrationHarness } from '../testing/tenant-integration-harness';
import { PrismaService } from './prisma.service';
import { resolveDestructiveScriptPlan } from './reset-target-gate';
import { tenantAuthorityLockIdentity } from './tenant-authority-lock';

/**
 * PROVA DE BANCO DA MIGRACAO OPERACIONAL DE PAPEIS.
 *
 * O planejador ja e provado sem banco (cash-duty-segregation.spec.ts). O que so
 * o Postgres responde e a EXECUCAO: o vinculo sai mesmo da tabela, a trilha
 * nasce com ator e motivo, a sessao de quem foi afetado morre, e a SEGUNDA
 * rodada nao muda nada -- nem uma linha de auditoria a mais, que e o modo
 * classico de um script "idempotente" mentir.
 *
 * Duas contas no mundo semeado, de proposito:
 *   `a`  restaurante normal (Proprietario com gente + Caixa com gente): a
 *        postura de fabrica tira `cash_register.adjust` do Caixa.
 *   `b`  restaurante de uma pessoa so (o unico cargo com gente e o Caixa): a
 *        guarda do ultimo portador bloqueia, e NADA e escrito -- inclusive
 *        quando o comando roda com `--execute`.
 *
 * O gate de host e alimentado com uma URL local sintetica: ele julga a STRING
 * da connection string, nao conecta, e a prova do julgamento mora no teste
 * unitario. Amarra-lo ao host do container de CI so tornaria este arquivo
 * sensivel a onde o Postgres foi parar.
 */

const GATE_URL = 'postgresql://app@localhost:5432/restaurant_os';
const TODAS = [CASH_MANAGE_KEY, CASH_WITHDRAW_KEY, CASH_ADJUST_KEY];

const OPCOES = {
  selection: DEFAULT_SELECTION,
  actor: 'dono@restaurante.invalid',
  reason: 'aprovacao do dono por e-mail em 08/08/2026',
};

describe('rbac:segregate-cash contra o banco', () => {
  let prisma: PrismaService;
  let cliPrisma: PrismaClient;
  let lockHolder: Client;
  let lockObserver: Client;
  let usersService: UsersService;
  let rolesService: RolesService;
  let disposableDb = '';
  const tenantHarness = new TenantIntegrationHarness();

  const tenantIds: string[] = [];
  const roleTenant = new Map<string, string>();
  const userTenant = new Map<string, string>();
  let slugNormal = '';
  let slugUmaPessoa = '';
  let caixaNormal = '';
  let caixaUmaPessoa = '';
  let usuarioDoCaixa = '';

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

    prisma = tenantHarness.createPrisma(configService(databaseUrl));
    cliPrisma = createCashDutyCliPrisma(databaseUrl);
    const pgUrl = new URL(databaseUrl);
    pgUrl.searchParams.delete('schema');
    lockHolder = new Client({ connectionString: pgUrl.toString() });
    lockObserver = new Client({ connectionString: pgUrl.toString() });
    await Promise.all([
      prisma.onModuleInit(),
      cliPrisma.$connect(),
      lockHolder.connect(),
      lockObserver.connect(),
    ]);
    const services = authorityServices(prisma);
    usersService = services.users;
    rolesService = services.roles;

    await semearMundoPosMigracao();
  });

  afterAll(async () => {
    for (const tenantId of tenantIds) {
      await tenantHarness.runInTenant(tenantId, async () => {
        await prisma.auditLog.deleteMany({ where: { tenantId } });
        await prisma.tenant.deleteMany({ where: { id: tenantId } });
      });
    }
    await Promise.all([
      prisma.onModuleDestroy(),
      cliPrisma.$disconnect(),
      lockHolder.end(),
      lockObserver.end(),
    ]);
  });

  it('diagnostico nao escreve: a matriz sai, o banco fica igual', async () => {
    const antes = await fotografia();

    const report = await executar([`--tenant=${slugNormal}`]);

    expect(report.executed).toBe(false);
    expect(report.markdown).toContain('DIAGNOSTICO (nada foi escrito)');
    expect(report.markdown).toContain('revogar `cash_register.adjust`');
    await expect(fotografia()).resolves.toEqual(antes);
  });

  it('execucao tira o ajuste do Caixa, audita e derruba a sessao', async () => {
    const versaoAntes = await authVersionDo(usuarioDoCaixa);

    const report = await executar([`--tenant=${slugNormal}`, '--execute']);

    expect(report.executed).toBe(true);
    expect(report.revoked).toBe(1);
    await expect(chavesDoCargo(caixaNormal)).resolves.toEqual([
      CASH_MANAGE_KEY,
      CASH_WITHDRAW_KEY,
    ]);

    const tenantNormal = roleTenant.get(caixaNormal);
    if (!tenantNormal) throw new Error('Fixture normal tenant is missing');
    const trilha = await tenantHarness.runInTenant(tenantNormal, () =>
      prisma.auditLog.findMany({
        where: { entityId: caixaNormal, action: REVOCATION_AUDIT_ACTION },
      }),
    );
    expect(trilha).toHaveLength(1);
    expect(trilha[0].metadata).toMatchObject({
      actor: OPCOES.actor,
      reason: OPCOES.reason,
      roleKey: 'cashier',
      origin: 'factory-posture',
    });

    // Sem isto a revogacao so valeria no proximo login: o JWT em maos ainda
    // carrega a permissao antiga.
    await expect(authVersionDo(usuarioDoCaixa)).resolves.toBe(versaoAntes + 1);
    await expect(
      tenantHarness.runInTenant(tenantNormal, () =>
        prisma.refreshToken.count({ where: { userId: usuarioDoCaixa } }),
      ),
    ).resolves.toBe(0);
  });

  it('idempotente: a segunda execucao nao muda linha nenhuma', async () => {
    const antes = await fotografia();
    const versaoAntes = await authVersionDo(usuarioDoCaixa);

    const report = await executar([`--tenant=${slugNormal}`, '--execute']);

    expect(report.revoked).toBe(0);
    expect(report.plans[0].revocations).toEqual([]);
    await expect(fotografia()).resolves.toEqual(antes);
    // O modo classico de um script "idempotente" mentir: reescrever a trilha e
    // derrubar a sessao de todo mundo a cada rodada.
    await expect(authVersionDo(usuarioDoCaixa)).resolves.toBe(versaoAntes);
  });

  it('guarda do ultimo portador: com --execute e sem confirmacao, nada sai', async () => {
    const antes = await fotografia();

    const report = await executar([`--tenant=${slugUmaPessoa}`, '--execute']);

    expect(report.revoked).toBe(0);
    expect(report.plans[0].blocked.map((block) => block.permissionKey)).toEqual(
      [CASH_ADJUST_KEY],
    );
    await expect(chavesDoCargo(caixaUmaPessoa)).resolves.toEqual(
      [...TODAS].sort(),
    );
    await expect(fotografia()).resolves.toEqual(antes);
  });

  it('nao conta usuario INACTIVE como portador sobrevivente', async () => {
    const adversarial = await semearTenantComDoisCargos(
      'duty-cli-inactive',
      UserStatus.INACTIVE,
    );

    const report = await executar([
      `--tenant=${adversarial.slug}`,
      '--execute',
    ]);

    expect(report.revoked).toBe(0);
    expect(report.plans[0].blocked.map((block) => block.permissionKey)).toEqual(
      [CASH_ADJUST_KEY],
    );
    await expect(chavesDoCargo(adversarial.cashierRoleId)).resolves.toEqual(
      [...TODAS].sort(),
    );
  });

  it('serializa Users.update FULL (User -> UserRole) e replana fail-closed', async () => {
    // A fixture da a este usuario DOIS cargos: `street_vendor` (o que a visao
    // desanexa) e um cargo sem caixa que segura o piso de cargo -- sem ele, a
    // regra que impede deixar alguem sem nenhum cargo recusaria a escrita e o
    // teste passaria a provar a recusa, nao a serializacao. As assercoes
    // continuam identicas porque o cargo do piso nao tem chave de caixa: quem
    // decide `blocked` e `revoked` continua sendo o par `street_vendor` (perde
    // o portador ao virar FULL) + `cashier` (o alvo da revogacao).
    const adversarial = await semearTenantComDoisCargos(
      'duty-cli-view-race',
      UserStatus.ACTIVE,
      {
        alternateRoleKey: 'street_vendor',
        alternateView: OperationalView.STREET,
      },
    );

    await lockHolder.query('BEGIN');
    let committed = false;
    let writer: Promise<unknown> | undefined;
    let execution: ReturnType<typeof executar> | undefined;
    try {
      // O blocker faz o writer real adquirir o common lock e parar no seu
      // primeiro write (User). O CLI precisa esperar o common, nao pegar
      // UserRole e formar o ciclo User <-> UserRole que produzia 40P01.
      await lockHolder.query(
        `SELECT "id" FROM "User"
         WHERE "tenantId" = $1 AND "id" = $2
         FOR UPDATE`,
        [adversarial.tenantId, adversarial.ownerUserId],
      );

      writer = tenantHarness.runInTenant(adversarial.tenantId, () =>
        usersService.update(
          authorityActor(adversarial.tenantId, adversarial.cashierUserId),
          adversarial.ownerUserId,
          { operationalView: OperationalView.FULL },
        ),
      );
      await waitForDatabaseLockWaiter(lockObserver, disposableDb);
      execution = executar([`--tenant=${adversarial.slug}`, '--execute']);
      await waitForAdvisoryLockWaiter(
        lockObserver,
        disposableDb,
        adversarial.tenantId,
      );
      await lockHolder.query('COMMIT');
      committed = true;

      await writer;
      const report = await execution;
      expect(report.revoked).toBe(0);
      expect(
        report.plans[0].blocked.map((block) => block.permissionKey),
      ).toEqual([CASH_ADJUST_KEY]);
      await expect(chavesDoCargo(adversarial.cashierRoleId)).resolves.toEqual(
        [...TODAS].sort(),
      );
    } finally {
      if (!committed) await lockHolder.query('ROLLBACK');
      await Promise.allSettled(
        [writer, execution].filter(
          (promise): promise is Promise<unknown> => promise !== undefined,
        ),
      );
    }
  });

  it('serializa Users.setRoles DELETE+INSERT real e replana fail-closed', async () => {
    const adversarial = await semearTenantComDoisCargos(
      'duty-cli-replace-race',
      UserStatus.ACTIVE,
      { alternateRoleKey: 'cash_supervisor' },
    );

    await lockHolder.query('BEGIN');
    let committed = false;
    let writer: Promise<unknown> | undefined;
    let execution: ReturnType<typeof executar> | undefined;
    try {
      await lockHolder.query(
        `SELECT "id" FROM "UserRole"
         WHERE "tenantId" = $1 AND "userId" = $2
         FOR UPDATE`,
        [adversarial.tenantId, adversarial.ownerUserId],
      );

      writer = tenantHarness.runInTenant(adversarial.tenantId, () =>
        usersService.setRoles(
          authorityActor(adversarial.tenantId, adversarial.cashierUserId),
          adversarial.ownerUserId,
          { roleIds: [adversarial.cashierRoleId] },
        ),
      );
      await waitForDatabaseLockWaiter(lockObserver, disposableDb);
      execution = executar([`--tenant=${adversarial.slug}`, '--execute']);
      await waitForAdvisoryLockWaiter(
        lockObserver,
        disposableDb,
        adversarial.tenantId,
      );
      await lockHolder.query('COMMIT');
      committed = true;

      await writer;
      const report = await execution;
      expect(report.revoked).toBe(0);
      expect(
        report.plans[0].blocked.map((block) => block.permissionKey),
      ).toEqual([CASH_ADJUST_KEY]);
      await expect(chavesDoCargo(adversarial.cashierRoleId)).resolves.toEqual(
        [...TODAS].sort(),
      );
    } finally {
      if (!committed) await lockHolder.query('ROLLBACK');
      await Promise.allSettled(
        [writer, execution].filter(
          (promise): promise is Promise<unknown> => promise !== undefined,
        ),
      );
    }
  });

  it('serializa Roles.setPermissions DELETE+INSERT real e replana fail-closed', async () => {
    const adversarial = await semearTenantComDoisCargos(
      'duty-cli-permission-race',
      UserStatus.ACTIVE,
      { alternateRoleKey: 'cash_supervisor' },
    );

    await lockHolder.query('BEGIN');
    let committed = false;
    let writer: Promise<unknown> | undefined;
    let execution: ReturnType<typeof executar> | undefined;
    try {
      await lockHolder.query(
        `SELECT rp."id"
         FROM "RolePermission" rp
         JOIN "Permission" p ON p."id" = rp."permissionId"
         WHERE rp."roleId" = $1 AND p."key" = $2
         FOR UPDATE OF rp`,
        [adversarial.alternateRoleId, CASH_ADJUST_KEY],
      );

      writer = tenantHarness.runInTenant(adversarial.tenantId, () =>
        rolesService.setPermissions(
          authorityActor(adversarial.tenantId, adversarial.cashierUserId),
          adversarial.alternateRoleId,
          {
            permissionIds: [
              adversarial.permissionIds[CASH_MANAGE_KEY],
              adversarial.permissionIds[CASH_WITHDRAW_KEY],
            ],
          },
        ),
      );
      await waitForDatabaseLockWaiter(lockObserver, disposableDb);
      execution = executar([`--tenant=${adversarial.slug}`, '--execute']);
      await waitForAdvisoryLockWaiter(
        lockObserver,
        disposableDb,
        adversarial.tenantId,
      );
      await lockHolder.query('COMMIT');
      committed = true;

      await writer;
      const report = await execution;
      expect(report.revoked).toBe(0);
      expect(
        report.plans[0].blocked.map((block) => block.permissionKey),
      ).toEqual([CASH_ADJUST_KEY]);
      await expect(chavesDoCargo(adversarial.cashierRoleId)).resolves.toEqual(
        [...TODAS].sort(),
      );
    } finally {
      if (!committed) await lockHolder.query('ROLLBACK');
      await Promise.allSettled(
        [writer, execution].filter(
          (promise): promise is Promise<unknown> => promise !== undefined,
        ),
      );
    }
  });

  it('a orfandade confirmada pelo dono destrava a mesma revogacao', async () => {
    const report = await executar([`--tenant=${slugUmaPessoa}`, '--execute'], {
      ...DEFAULT_SELECTION,
      confirmedNoHolder: [CASH_ADJUST_KEY],
    });

    expect(report.revoked).toBe(1);
    await expect(chavesDoCargo(caixaUmaPessoa)).resolves.toEqual([
      CASH_MANAGE_KEY,
      CASH_WITHDRAW_KEY,
    ]);
  });

  it('escrita cruzando contas e recusada mesmo com alvo de ambiente', async () => {
    const antes = await fotografia();

    await expect(
      executar(['--whole-environment', '--execute']),
    ).rejects.toThrow(/nao escreve em todas as contas/);

    await expect(fotografia()).resolves.toEqual(antes);
  });

  async function executar(
    argv: string[],
    selection = DEFAULT_SELECTION,
  ): ReturnType<typeof segregateCashDuty> {
    const plan = resolveDestructiveScriptPlan({
      scriptName: 'rbac-segregate-cash',
      databaseUrl: GATE_URL,
      argv,
      env: {},
      allowWholeEnvironment: true,
      scopeGranularity: 'tenant',
    });
    const silencio = jest
      .spyOn(console, 'log')
      .mockImplementation(() => undefined);
    try {
      // O CLI de producao usa PrismaClient cru de proposito: a ferramenta
      // descobre o tenant pelo alvo aprovado antes de executar. A fixture e
      // as assercoes continuam no PrismaService guardado, separadamente.
      return await segregateCashDuty(cliPrisma, plan, {
        ...OPCOES,
        selection,
      });
    } finally {
      silencio.mockRestore();
    }
  }

  /** O estado que nenhuma rodada idempotente pode mover. */
  async function fotografia() {
    const snapshots = await Promise.all(
      tenantIds.map((tenantId) =>
        tenantHarness.runInTenant(tenantId, async () => ({
          vinculos: await prisma.rolePermission.count({
            where: {
              role: { tenantId },
              permission: { key: { in: TODAS } },
            },
          }),
          trilha: await prisma.auditLog.count({ where: { tenantId } }),
        })),
      ),
    );
    return {
      vinculos: snapshots.reduce((sum, item) => sum + item.vinculos, 0),
      trilha: snapshots.reduce((sum, item) => sum + item.trilha, 0),
    };
  }

  async function chavesDoCargo(roleId: string) {
    const tenantId = roleTenant.get(roleId);
    if (!tenantId) throw new Error(`Fixture role ${roleId} has no tenant`);
    return tenantHarness.runInTenant(tenantId, async () => {
      const linhas = await prisma.rolePermission.findMany({
        where: { roleId, permission: { key: { in: TODAS } } },
        select: { permission: { select: { key: true } } },
      });
      return linhas.map((linha) => linha.permission.key).sort();
    });
  }

  async function authVersionDo(userId: string) {
    const tenantId = userTenant.get(userId);
    if (!tenantId) throw new Error(`Fixture user ${userId} has no tenant`);
    return tenantHarness.runInTenant(tenantId, async () => {
      const user = await prisma.user.findUniqueOrThrow({
        where: { id: userId },
        select: { authVersion: true },
      });
      return user.authVersion;
    });
  }

  async function garantirCatalogo() {
    for (const key of TODAS) {
      await prisma.permission.upsert({
        where: { key },
        update: {},
        create: { key, name: key, module: 'cash_register' },
      });
    }
  }

  async function semearMundoPosMigracao() {
    const normal = await criarTenant('duty-cli-a');
    slugNormal = normal.slug;
    tenantIds.push(normal.id);
    const umaPessoa = await criarTenant('duty-cli-b');
    slugUmaPessoa = umaPessoa.slug;
    tenantIds.push(umaPessoa.id);

    const catalogo = await tenantHarness.runInTenant(normal.id, async () => {
      await garantirCatalogo();
      return Object.fromEntries(
        (
          await prisma.permission.findMany({
            where: { key: { in: TODAS } },
            select: { id: true, key: true },
          })
        ).map((permission) => [permission.key, permission.id]),
      );
    });

    await tenantHarness.runInTenant(normal.id, async () => {
      const donoNormal = await criarCargo(normal.id, 'owner', 'Proprietario');
      caixaNormal = (await criarCargo(normal.id, 'cashier', 'Caixa')).id;
      await conceder(donoNormal.id, TODAS, catalogo);
      await conceder(caixaNormal, TODAS, catalogo);
      await criarUsuario(normal.id, donoNormal.id);
      usuarioDoCaixa = await criarUsuario(normal.id, caixaNormal);
    });

    await tenantHarness.runInTenant(umaPessoa.id, async () => {
      // O Proprietario existe e tem tudo, mas NINGUEM esta nele: nao ha
      // segunda pessoa para receber o dever que a segregacao tiraria do Caixa.
      const donoVazio = await criarCargo(umaPessoa.id, 'owner', 'Proprietario');
      caixaUmaPessoa = (await criarCargo(umaPessoa.id, 'cashier', 'Caixa')).id;
      await conceder(donoVazio.id, TODAS, catalogo);
      await conceder(caixaUmaPessoa, TODAS, catalogo);
      await criarUsuario(umaPessoa.id, caixaUmaPessoa);
    });
  }

  async function semearTenantComDoisCargos(
    prefixo: string,
    ownerStatus: UserStatus,
    options: {
      alternateRoleKey?: string;
      alternateView?: OperationalView;
    } = {},
  ) {
    const tenant = await criarTenant(prefixo);
    tenantIds.push(tenant.id);
    return tenantHarness.runInTenant(tenant.id, async () => {
      await garantirCatalogo();
      const catalogo = Object.fromEntries(
        (
          await prisma.permission.findMany({
            where: { key: { in: TODAS } },
            select: { id: true, key: true },
          })
        ).map((permission) => [permission.key, permission.id]),
      ) as Record<string, string>;
      const owner = await criarCargo(
        tenant.id,
        options.alternateRoleKey ?? 'owner',
        'Portador alternativo',
      );
      const cashier = await criarCargo(tenant.id, 'cashier', 'Caixa');
      await conceder(owner.id, TODAS, catalogo);
      await conceder(cashier.id, TODAS, catalogo);
      // setRoles protege um invariante ortogonal: o tenant precisa manter um
      // owner/admin ativo. Este admin NAO recebe adjust, portanto satisfaz a
      // administracao sem virar um portador sobrevivente do dever em disputa.
      if (!['owner', 'admin'].includes(options.alternateRoleKey ?? 'owner')) {
        const admin = await criarCargo(tenant.id, 'admin', 'Administrador');
        await conceder(
          admin.id,
          [CASH_MANAGE_KEY, CASH_WITHDRAW_KEY],
          catalogo,
        );
        await criarUsuario(tenant.id, admin.id);
      }
      const ownerUserId = await criarUsuario(
        tenant.id,
        owner.id,
        ownerStatus,
        options.alternateView,
      );
      // PISO DE CARGO (`UsersService.assertStillHasRoleWithin`). Desligar a
      // visao de rua DESANEXA o cargo `street_vendor`; se ele fosse o unico
      // cargo da pessoa, a escrita inteira seria recusada e a corrida que este
      // arquivo prova nunca chegaria a acontecer. O segundo cargo existe para
      // que o desligamento seja legitimo -- e nasce SEM nenhuma chave de caixa
      // de proposito: cargo sem chave revogavel nao entra como candidato nem
      // como portador sobrevivente no planejador (`planCashSegregation` pula
      // quem tem `held.length === 0`), entao `revoked` e `blocked` continuam
      // sendo decididos exatamente pelos mesmos cargos de antes.
      if (options.alternateView === OperationalView.STREET) {
        const piso = await criarCargo(
          tenant.id,
          'floor_keeper',
          'Cargo sem caixa',
        );
        await prisma.userRole.create({
          data: { tenantId: tenant.id, userId: ownerUserId, roleId: piso.id },
        });
      }
      const cashierUserId = await criarUsuario(tenant.id, cashier.id);
      return {
        tenantId: tenant.id,
        slug: tenant.slug,
        ownerUserId,
        cashierUserId,
        alternateRoleId: owner.id,
        cashierRoleId: cashier.id,
        permissionIds: catalogo,
      };
    });
  }

  async function criarTenant(prefixo: string) {
    const tenantId = randomUUID();
    return tenantHarness.createTenant(prisma, {
      data: {
        id: tenantId,
        name: prefixo,
        slug: `${prefixo}-${randomUUID()}`,
      },
      select: { id: true, slug: true },
    });
  }

  async function criarCargo(tenantId: string, key: string, name: string) {
    const role = await prisma.role.create({
      data: { tenantId, key, name, isSystem: true },
      select: { id: true },
    });
    roleTenant.set(role.id, tenantId);
    return role;
  }

  async function conceder(
    roleId: string,
    keys: readonly string[],
    catalogo: Record<string, string>,
  ) {
    await prisma.rolePermission.createMany({
      data: keys.map((key) => ({ roleId, permissionId: catalogo[key] })),
    });
  }

  async function criarUsuario(
    tenantId: string,
    roleId: string,
    status: UserStatus = UserStatus.ACTIVE,
    operationalView: OperationalView = OperationalView.FULL,
  ) {
    const user = await prisma.user.create({
      data: {
        tenantId,
        name: 'Operador',
        email: `operador-${randomUUID()}@mawall.invalid`,
        passwordHash: 'hash-de-fixture-sem-uso',
        status,
        operationalView,
      },
      select: { id: true },
    });
    await prisma.userRole.create({
      data: { tenantId, userId: user.id, roleId },
    });
    await prisma.refreshToken.create({
      data: {
        userId: user.id,
        tokenHash: randomUUID(),
        expiresAt: new Date(Date.now() + 86_400_000),
      },
    });
    userTenant.set(user.id, tenantId);
    return user.id;
  }
});

async function waitForDatabaseLockWaiter(client: Client, databaseName: string) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const result = await client.query<{ waiters: number }>(
      `SELECT COUNT(*)::int AS "waiters"
       FROM pg_stat_activity
       WHERE datname = $1
         AND pid <> pg_backend_pid()
         AND wait_event_type = 'Lock'`,
      [databaseName],
    );
    if ((result.rows[0]?.waiters ?? 0) > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error('Cash segregation did not wait on the locked authority row');
}

async function waitForAdvisoryLockWaiter(
  client: Client,
  databaseName: string,
  tenantId: string,
) {
  const key = await advisoryLockKey(
    client,
    tenantAuthorityLockIdentity(tenantId),
  );
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const result = await client.query<{ waiters: number }>(
      `SELECT COUNT(*)::int AS "waiters"
       FROM pg_locks
       WHERE locktype = 'advisory'
         AND database = (SELECT oid FROM pg_database WHERE datname = $1)
         AND classid = (($2::bigint >> 32) & 4294967295)::oid
         AND objid = ($2::bigint & 4294967295)::oid
         AND objsubid = 1
         AND granted = false`,
      [databaseName, key],
    );
    // Cada caso inicia um unico CLI enquanto o writer segura exatamente este
    // lock. Exigir 1 evita aceitar ruido de outro advisory lock da suite.
    if ((result.rows[0]?.waiters ?? 0) === 1) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error('Cash segregation did not wait on tenant authority lock');
}

async function advisoryLockKey(client: Client, identity: string) {
  const result = await client.query<{ key: string }>(
    `SELECT hashtextextended($1, 0)::bigint::text AS "key"`,
    [identity],
  );
  const key = result.rows[0]?.key;
  if (!key) throw new Error('PostgreSQL did not derive advisory lock key');
  return key;
}

function authorityServices(prisma: PrismaService) {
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
    assertCanManageRole: jest.fn().mockResolvedValue(undefined),
    assertCanGrantPermissions: jest.fn().mockResolvedValue(undefined),
  } as unknown as UserAuthorizationService;
  const capacity = {
    assertUserActivationAllowedWithin: jest.fn().mockResolvedValue(undefined),
  } as unknown as ResourceCapacityService;
  return {
    users: new UsersService(prisma, audit, realtime, authorization, capacity),
    roles: new RolesService(prisma, audit, realtime, authorization),
  };
}

function authorityActor(tenantId: string, userId: string): JwtPayload {
  return {
    sub: userId,
    tenantId,
    branchId: null,
    email: `actor-${userId}@mawall.invalid`,
    authVersion: 1,
  };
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
