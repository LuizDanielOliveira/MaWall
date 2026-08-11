import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import {
  REVOCATION_AUDIT_ACTION,
  segregateCashDuty,
} from '../../prisma/segregate-cash-duty';
import {
  CASH_ADJUST_KEY,
  CASH_MANAGE_KEY,
  CASH_WITHDRAW_KEY,
  DEFAULT_SELECTION,
} from './cash-duty-segregation-plan';
import { PrismaService } from './prisma.service';
import { resolveDestructiveScriptPlan } from './reset-target-gate';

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

  const tenantIds: string[] = [];
  let slugNormal = '';
  let slugUmaPessoa = '';
  let caixaNormal = '';
  let caixaUmaPessoa = '';
  let usuarioDoCaixa = '';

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

    prisma = new PrismaService(configService(databaseUrl));
    await prisma.onModuleInit();

    await garantirCatalogo();
    await semearMundoPosMigracao();
  });

  afterAll(async () => {
    if (tenantIds.length > 0) {
      await prisma.auditLog.deleteMany({
        where: { tenantId: { in: tenantIds } },
      });
      await prisma.tenant.deleteMany({ where: { id: { in: tenantIds } } });
    }
    await prisma.onModuleDestroy();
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

    const trilha = await prisma.auditLog.findMany({
      where: { entityId: caixaNormal, action: REVOCATION_AUDIT_ACTION },
    });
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
      prisma.refreshToken.count({ where: { userId: usuarioDoCaixa } }),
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
      return await segregateCashDuty(prisma, plan, { ...OPCOES, selection });
    } finally {
      silencio.mockRestore();
    }
  }

  /** O estado que nenhuma rodada idempotente pode mover. */
  async function fotografia() {
    return {
      vinculos: await prisma.rolePermission.count({
        where: {
          role: { tenantId: { in: tenantIds } },
          permission: { key: { in: TODAS } },
        },
      }),
      trilha: await prisma.auditLog.count({
        where: { tenantId: { in: tenantIds } },
      }),
    };
  }

  async function chavesDoCargo(roleId: string) {
    const linhas = await prisma.rolePermission.findMany({
      where: { roleId, permission: { key: { in: TODAS } } },
      select: { permission: { select: { key: true } } },
    });
    return linhas.map((linha) => linha.permission.key).sort();
  }

  async function authVersionDo(userId: string) {
    const user = await prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { authVersion: true },
    });
    return user.authVersion;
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
    const catalogo = Object.fromEntries(
      (
        await prisma.permission.findMany({
          where: { key: { in: TODAS } },
          select: { id: true, key: true },
        })
      ).map((permission) => [permission.key, permission.id]),
    ) as Record<string, string>;

    const normal = await criarTenant('duty-cli-a');
    slugNormal = normal.slug;
    tenantIds.push(normal.id);
    const donoNormal = await criarCargo(normal.id, 'owner', 'Proprietario');
    caixaNormal = (await criarCargo(normal.id, 'cashier', 'Caixa')).id;
    await conceder(donoNormal.id, TODAS, catalogo);
    await conceder(caixaNormal, TODAS, catalogo);
    await criarUsuario(normal.id, donoNormal.id);
    usuarioDoCaixa = await criarUsuario(normal.id, caixaNormal);

    const umaPessoa = await criarTenant('duty-cli-b');
    slugUmaPessoa = umaPessoa.slug;
    tenantIds.push(umaPessoa.id);
    // O Proprietario existe e tem tudo, mas NINGUEM esta nele: nao ha segunda
    // pessoa para receber o dever que a segregacao tiraria do Caixa.
    const donoVazio = await criarCargo(umaPessoa.id, 'owner', 'Proprietario');
    caixaUmaPessoa = (await criarCargo(umaPessoa.id, 'cashier', 'Caixa')).id;
    await conceder(donoVazio.id, TODAS, catalogo);
    await conceder(caixaUmaPessoa, TODAS, catalogo);
    await criarUsuario(umaPessoa.id, caixaUmaPessoa);
  }

  async function criarTenant(prefixo: string) {
    return prisma.tenant.create({
      data: { name: prefixo, slug: `${prefixo}-${randomUUID()}` },
      select: { id: true, slug: true },
    });
  }

  async function criarCargo(tenantId: string, key: string, name: string) {
    return prisma.role.create({
      data: { tenantId, key, name, isSystem: true },
      select: { id: true },
    });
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

  async function criarUsuario(tenantId: string, roleId: string) {
    const user = await prisma.user.create({
      data: {
        tenantId,
        name: 'Operador',
        email: `operador-${randomUUID()}@mawall.invalid`,
        passwordHash: 'hash-de-fixture-sem-uso',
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
    return user.id;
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
