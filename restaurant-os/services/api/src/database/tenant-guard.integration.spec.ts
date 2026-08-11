import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { PrismaService } from './prisma.service';
import { TenantContextService } from './tenant-context.service';
import {
  TenantIsolationViolationError,
  readTenantGuardPassthroughs,
  readTenantGuardViolations,
  resetTenantGuardPassthroughs,
  resetTenantGuardViolations,
} from './tenant-guard.extension';

jest.setTimeout(60_000);

/**
 * S1 fase 2 — prova de isolamento RUNTIME: o mesmo PrismaService usado pela
 * aplicação, com contexto de tenant ativo, não deixa uma linha de outro tenant
 * sair do data layer — nem por findUnique(id vazado), nem por findMany sem
 * escopo, nem dentro de $transaction. Super-admin (bypass) e código sem
 * contexto (worker/seed) permanecem transparentes.
 *
 * TEN-GUARD-001 — matriz NEGATIVA. Além dos casos felizes acima, este arquivo
 * fixa em código as fronteiras reais do guard. Dois tipos de teste convivem
 * aqui, e a diferença é deliberada:
 *
 * - `bloqueia …` prova que a contradição FALHA FECHADO em modo `enforce`.
 * - `LIMITAÇÃO: …` prova o comportamento REAL de um caminho que o guard NÃO
 *   cobre hoje. Não é aspiração nem TODO: é a fotografia executável do risco,
 *   para que ninguém confunda "tem guard" com "está protegido". Se algum desses
 *   testes começar a falhar, o guard passou a cobrir mais — atualize o teste,
 *   não o silencie.
 */
describe('tenant-guard runtime isolation (Prisma $extends + ALS)', () => {
  let prisma: PrismaService;
  let tenantContext: TenantContextService;
  let databaseUrl: string;
  const tenantIds = new Set<string>();

  let tenantA: { tenantId: string; userId: string; name: string };
  let tenantB: { tenantId: string; userId: string; name: string };
  /** Duas filiais no MESMO tenant A: base do caso de mismatch de filial. */
  let branchA1: string;
  let branchA2: string;
  let branchB: string;
  let categoryA1: string;
  let categoryA2: string;
  let categoryB: string;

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
    databaseUrl = connectionString;

    tenantContext = new TenantContextService();
    prisma = new PrismaService(configService(databaseUrl), tenantContext);
    await prisma.onModuleInit();

    tenantA = await seedTenantWithUser(prisma, 'guard-a');
    tenantB = await seedTenantWithUser(prisma, 'guard-b');
    tenantIds.add(tenantA.tenantId);
    tenantIds.add(tenantB.tenantId);

    branchA1 = await seedBranch(prisma, tenantA.tenantId, 'a1');
    branchA2 = await seedBranch(prisma, tenantA.tenantId, 'a2');
    branchB = await seedBranch(prisma, tenantB.tenantId, 'b1');
    categoryA1 = await seedCategory(prisma, tenantA.tenantId, branchA1, 'A1');
    categoryA2 = await seedCategory(prisma, tenantA.tenantId, branchA2, 'A2');
    categoryB = await seedCategory(prisma, tenantB.tenantId, branchB, 'B1');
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

  /**
   * ------------------------------------------------------------------
   * 1. PROJEÇÃO — o bypass que existia: `select`/`omit` escondendo tenantId.
   *
   * A checagem de resultado do guard só enxerga contradição se a linha voltar
   * COM `tenantId`. Qualquer projeção que esconda a coluna (e projetar colunas
   * é o padrão em serviço real) apagava a evidência: a linha de outro tenant
   * saía do data layer inclusive em `enforce`.
   * ------------------------------------------------------------------
   */
  it('bloqueia leitura cross-tenant quando `select` esconde a coluna tenantId', async () => {
    await tenantContext.runWithTenant(tenantA.tenantId, async () => {
      await expect(
        prisma.user.findUnique({
          where: { id: tenantB.userId },
          select: { id: true, name: true },
        }),
      ).rejects.toBeInstanceOf(TenantIsolationViolationError);
    });
  });

  it('bloqueia leitura cross-tenant quando `omit` remove a coluna tenantId', async () => {
    await tenantContext.runWithTenant(tenantA.tenantId, async () => {
      await expect(
        prisma.user.findUnique({
          where: { id: tenantB.userId },
          omit: { tenantId: true },
        }),
      ).rejects.toBeInstanceOf(TenantIsolationViolationError);
    });
  });

  it('bloqueia findMany projetado que traria linha de outro tenant', async () => {
    await tenantContext.runWithTenant(tenantA.tenantId, async () => {
      await expect(
        prisma.user.findMany({
          where: { id: { in: [tenantA.userId, tenantB.userId] } },
          select: { name: true },
        }),
      ).rejects.toBeInstanceOf(TenantIsolationViolationError);
    });
  });

  it('não altera o contrato do chamador: a coluna reprojetada não volta na resposta', async () => {
    await tenantContext.runWithTenant(tenantA.tenantId, async () => {
      const projected = await prisma.user.findUnique({
        where: { id: tenantA.userId },
        select: { id: true, name: true },
      });
      expect(projected).toEqual({ id: tenantA.userId, name: tenantA.name });

      const omitted = await prisma.user.findMany({
        where: { id: tenantA.userId },
        omit: { tenantId: true },
      });
      expect(omitted).toHaveLength(1);
      expect(omitted[0]).not.toHaveProperty('tenantId');
      expect(omitted[0]).toMatchObject({ id: tenantA.userId });
    });
  });

  /**
   * ------------------------------------------------------------------
   * 2. RELAÇÃO ANINHADA.
   * ------------------------------------------------------------------
   */
  it('bloqueia filtro por relação aninhada que aponta para outro tenant (where.tenant.id)', async () => {
    // `tenantId` não aparece como chave: o vínculo é `tenant.id`. A checagem de
    // ARGS não vê nada; quem segura é a checagem de RESULTADO — e ela só existe
    // porque a projeção `select` foi reprojetada para trazer tenantId de volta.
    await tenantContext.runWithTenant(tenantA.tenantId, async () => {
      await expect(
        prisma.branch.findMany({
          where: { tenant: { id: tenantB.tenantId } },
          select: { id: true, name: true },
        }),
      ).rejects.toBeInstanceOf(TenantIsolationViolationError);
    });
  });

  it('bloqueia filtro aninhado por relação com tenantId explícito de outro tenant', async () => {
    await tenantContext.runWithTenant(tenantA.tenantId, async () => {
      await expect(
        prisma.user.findMany({
          where: { roles: { some: { role: { tenantId: tenantB.tenantId } } } },
        }),
      ).rejects.toBeInstanceOf(TenantIsolationViolationError);
    });
  });

  it('PROTEÇÃO: include a partir de um modelo GLOBAL (Tenant) NÃO entrega filhos de outro tenant', async () => {
    // O guard decide pelo modelo do TOPO da query, e `Tenant` está na classe
    // `global` do contrato. A proteção aqui é a varredura recursiva do
    // RESULTADO: quando um modelo fora do escopo projeta relações (include/
    // select), qualquer objeto aninhado com `tenantId` de outro tenant é
    // tratado como violação de resultado.
    resetTenantGuardViolations();
    await tenantContext.runWithTenant(tenantA.tenantId, async () => {
      await expect(
        prisma.tenant.findUnique({
          where: { id: tenantB.tenantId },
          include: { users: true },
        }),
      ).rejects.toBeInstanceOf(TenantIsolationViolationError);
      expect(tenantContext.isolationViolations()).toBe(1);
    });
    expect(readTenantGuardViolations()).toEqual([
      { model: 'Tenant', operation: 'findUnique', kind: 'result', count: 1 },
    ]);
  });

  it('não regride: include do PRÓPRIO tenant a partir de modelo global continua entregando', async () => {
    resetTenantGuardViolations();
    await tenantContext.runWithTenant(tenantA.tenantId, async () => {
      const own = await prisma.tenant.findUnique({
        where: { id: tenantA.tenantId },
        include: { users: true },
      });
      expect(own?.users.map((user) => user.id)).toContain(tenantA.userId);
      expect(tenantContext.isolationViolations()).toBe(0);
    });
    expect(readTenantGuardViolations()).toEqual([]);
  });

  /**
   * ------------------------------------------------------------------
   * 3. WHERE MONTADO POR SPREAD e CHAVE COMPOSTA.
   * ------------------------------------------------------------------
   */
  it('bloqueia where cujo spread sobrescreve o tenantId seguro', async () => {
    // O padrão perigoso: um filtro vindo de fora é espalhado DEPOIS do escopo
    // seguro e vence a chave. O objeto final tem apenas o tenant do atacante.
    const untrustedFilter: Record<string, unknown> = {
      tenantId: tenantB.tenantId,
    };
    await tenantContext.runWithTenant(tenantA.tenantId, async () => {
      await expect(
        prisma.user.findMany({
          where: { tenantId: tenantA.tenantId, ...untrustedFilter },
        }),
      ).rejects.toBeInstanceOf(TenantIsolationViolationError);
    });
  });

  it('bloqueia findUnique por chave composta (tenantId_id) de outro tenant', async () => {
    await tenantContext.runWithTenant(tenantA.tenantId, async () => {
      await expect(
        prisma.user.findUnique({
          where: {
            tenantId_id: { tenantId: tenantB.tenantId, id: tenantB.userId },
          },
        }),
      ).rejects.toBeInstanceOf(TenantIsolationViolationError);
    });
  });

  /**
   * ------------------------------------------------------------------
   * 4. ESCRITA CRUZANDO TENANT.
   *
   * A decisão foi movida para ANTES do efeito: um pre-flight lê o tenant dono
   * da linha alvo (update/delete/upsert) e, em enforce, lança sem tocar o
   * banco — inclusive fora de $transaction. A checagem de resultado continua
   * como rede de segurança para corridas entre o pre-flight e a escrita.
   * ------------------------------------------------------------------
   */
  it('PROTEÇÃO: update cruzando tenant é bloqueado ANTES de persistir, mesmo fora de transação', async () => {
    const victim = await seedUser(prisma, tenantB.tenantId, 'update-victim');
    await tenantContext.runWithTenant(tenantA.tenantId, async () => {
      await expect(
        prisma.user.update({
          where: { id: victim.userId },
          data: { name: 'hacked' },
        }),
      ).rejects.toBeInstanceOf(TenantIsolationViolationError);
    });
    // Sem contexto (passthrough): fotografia honesta do que ficou no banco.
    await expect(
      prisma.user.findUnique({
        where: { id: victim.userId },
        select: { name: true },
      }),
    ).resolves.toEqual({ name: victim.name });
  });

  it('dentro de $transaction a mesma escrita cruzando tenant também é bloqueada sem efeito', async () => {
    const victim = await seedUser(prisma, tenantB.tenantId, 'tx-victim');
    await tenantContext.runWithTenant(tenantA.tenantId, async () => {
      await expect(
        prisma.$transaction((tx) =>
          tx.user.update({
            where: { id: victim.userId },
            data: { name: 'hacked' },
          }),
        ),
      ).rejects.toBeInstanceOf(TenantIsolationViolationError);
    });
    await expect(
      prisma.user.findUnique({
        where: { id: victim.userId },
        select: { name: true },
      }),
    ).resolves.toEqual({ name: victim.name });
  });

  it('PROTEÇÃO: delete cruzando tenant é bloqueado ANTES do efeito — a linha continua no banco', async () => {
    const victim = await seedUser(prisma, tenantB.tenantId, 'delete-victim');
    await tenantContext.runWithTenant(tenantA.tenantId, async () => {
      await expect(
        prisma.user.delete({ where: { id: victim.userId } }),
      ).rejects.toBeInstanceOf(TenantIsolationViolationError);
    });
    await expect(
      prisma.user.findUnique({ where: { id: victim.userId } }),
    ).resolves.toMatchObject({ id: victim.userId, name: victim.name });
  });

  it('bloqueia upsert que cairia no caminho de update de outro tenant', async () => {
    const victim = await seedUser(prisma, tenantB.tenantId, 'upsert-victim');
    await tenantContext.runWithTenant(tenantA.tenantId, async () => {
      await expect(
        prisma.user.upsert({
          where: { id: victim.userId },
          update: { name: 'hacked' },
          create: {
            id: victim.userId,
            tenantId: tenantA.tenantId,
            name: 'novo',
            email: `tenant-guard-${randomUUID()}@mawall.invalid`,
            passwordHash: 'integration-test-password-hash',
          },
        }),
      ).rejects.toBeInstanceOf(TenantIsolationViolationError);
    });
  });

  it('PROTEÇÃO: escrita em massa (updateMany/deleteMany) por id NÃO cruza tenant e conta violação', async () => {
    // Era o pior caso conhecido: `{ count: n }` não tem linha para inspecionar
    // e o `where` por id não contradiz nada. Hoje um pre-flight pergunta se o
    // alcance do `where` inclui linha de outro tenant e, em enforce, lança
    // ANTES do efeito; o where ainda é reescopado por construção como rede.
    const victim = await seedUser(prisma, tenantB.tenantId, 'mass-victim');
    resetTenantGuardViolations();
    await tenantContext.runWithTenant(tenantA.tenantId, async () => {
      await expect(
        prisma.user.updateMany({
          where: { id: victim.userId },
          data: { name: 'hacked' },
        }),
      ).rejects.toBeInstanceOf(TenantIsolationViolationError);
      await expect(
        prisma.user.deleteMany({ where: { id: victim.userId } }),
      ).rejects.toBeInstanceOf(TenantIsolationViolationError);
      expect(tenantContext.isolationViolations()).toBe(2);
    });
    expect(readTenantGuardViolations()).toEqual([
      { model: 'User', operation: 'deleteMany', kind: 'write', count: 1 },
      { model: 'User', operation: 'updateMany', kind: 'write', count: 1 },
    ]);
    await expect(
      prisma.user.findUnique({
        where: { id: victim.userId },
        select: { name: true },
      }),
    ).resolves.toEqual({ name: victim.name });
  });

  it('não regride: claim compare-and-set (updateMany por id) do PRÓPRIO tenant segue com count honesto', async () => {
    // O padrão real dos serviços (kitchen/products/delivery): updateMany por id
    // + condição, tratando `count === 1` como vitória da corrida. A injeção de
    // escopo não pode mudar essa semântica dentro do próprio tenant.
    const mine = await seedUser(prisma, tenantA.tenantId, 'claim-own');
    resetTenantGuardViolations();
    await tenantContext.runWithTenant(tenantA.tenantId, async () => {
      await expect(
        prisma.user.updateMany({
          where: { id: mine.userId, name: mine.name },
          data: { name: 'claimed' },
        }),
      ).resolves.toEqual({ count: 1 });
      // Segunda tentativa perde a corrida: count 0, sem violação nenhuma.
      await expect(
        prisma.user.updateMany({
          where: { id: mine.userId, name: mine.name },
          data: { name: 'claimed-again' },
        }),
      ).resolves.toEqual({ count: 0 });
      expect(tenantContext.isolationViolations()).toBe(0);
    });
    expect(readTenantGuardViolations()).toEqual([]);
  });

  /**
   * ------------------------------------------------------------------
   * 5. FILIAL (branchId).
   * ------------------------------------------------------------------
   */
  it('bloqueia leitura de modelo branchRequired pertencente a outro tenant', async () => {
    await tenantContext.runWithTenant(tenantA.tenantId, async () => {
      await expect(
        prisma.category.findUnique({ where: { id: categoryB } }),
      ).rejects.toBeInstanceOf(TenantIsolationViolationError);
    });
  });

  it('LIMITAÇÃO: mismatch de FILIAL dentro do mesmo tenant não é detectado', async () => {
    // O contexto não carrega filial — só `tenantId`, `bypass`, contagem e
    // `strictIsolation`. Não existe valor contra o qual comparar `branchId`,
    // então o guard entrega a categoria da OUTRA filial do mesmo tenant sem
    // registrar nada. Isolamento por filial hoje é responsabilidade do serviço.
    await tenantContext.runWithTenant(tenantA.tenantId, async () => {
      expect(Object.keys(tenantContext.current() ?? {})).not.toContain(
        'branchId',
      );
      resetTenantGuardViolations();
      await expect(
        prisma.category.findMany({
          where: { id: { in: [categoryA1, categoryA2] } },
          select: { id: true, branchId: true },
        }),
      ).resolves.toHaveLength(2);
      expect(tenantContext.isolationViolations()).toBe(0);
    });
    expect(readTenantGuardViolations()).toEqual([]);
  });

  /**
   * ------------------------------------------------------------------
   * 6. JOB DE BACKGROUND — sem contexto de requisição.
   * ------------------------------------------------------------------
   */
  it('PROTEÇÃO (observabilidade): job sem contexto ALS passa, mas a passagem é CONTABILIZADA', async () => {
    // Worker, seed e boot instanciam o PrismaService fora do escopo HTTP e
    // DEVEM continuar passando — bloquear aqui derrubaria projeções e workers
    // legítimos. O fechamento é de observação: cada consulta a modelo
    // tenant-scoped sem contexto vira contagem (modelo × operação), o insumo
    // que a decisão de `enforce` precisa para dimensionar essa superfície.
    expect(tenantContext.current()).toBeUndefined();
    resetTenantGuardViolations();
    resetTenantGuardPassthroughs();
    await expect(
      prisma.user.findMany({
        where: { id: { in: [tenantA.userId, tenantB.userId] } },
      }),
    ).resolves.toHaveLength(2);
    expect(readTenantGuardViolations()).toEqual([]);
    expect(tenantContext.isolationViolations()).toBe(0);
    expect(readTenantGuardPassthroughs()).toEqual([
      { model: 'User', operation: 'findMany', count: 1 },
    ]);
  });

  it('LIMITAÇÃO: SQL bruto ($queryRaw) não atravessa o guard', async () => {
    // A extensão está registrada em `query.$allModels`. `$queryRaw`,
    // `$executeRaw` e `$queryRawUnsafe` não são operações de modelo: saem por
    // fora, mesmo com contexto de tenant aberto e mesmo em `enforce`.
    resetTenantGuardViolations();
    await tenantContext.runWithTenant(tenantA.tenantId, async () => {
      const rows = await prisma.$queryRaw<
        Array<{ id: string; tenantId: string }>
      >`SELECT "id", "tenantId" FROM "User" WHERE "id" = ${tenantB.userId}`;
      expect(rows).toEqual([
        { id: tenantB.userId, tenantId: tenantB.tenantId },
      ]);
      expect(tenantContext.isolationViolations()).toBe(0);
    });
    expect(readTenantGuardViolations()).toEqual([]);
  });

  /**
   * ------------------------------------------------------------------
   * 7. MODO `log` NÃO É PROTEÇÃO.
   *
   * Produção roda em `log` (resolveTenantGuardMode → 'log' quando
   * NODE_ENV=production). Este bloco existe para que ninguém leia "o guard está
   * ligado em produção" como "produção está isolada": em `log` a violação é
   * contabilizada e o dado é ENTREGUE. Virar `enforce` é decisão humana.
   * ------------------------------------------------------------------
   */
  describe('modo `log`: registra a violação e entrega o dado assim mesmo', () => {
    let logPrisma: PrismaService;

    beforeAll(async () => {
      logPrisma = new PrismaService(
        configService(databaseUrl, {
          TENANT_GUARD_MODE: 'log',
          DATABASE_POOL_SIZE: 2,
        }),
        tenantContext,
      );
      await logPrisma.onModuleInit();
    });

    afterAll(async () => {
      await logPrisma.onModuleDestroy();
    });

    it('entrega a linha de outro tenant e apenas contabiliza a violação', async () => {
      resetTenantGuardViolations();
      await tenantContext.runWithTenant(tenantA.tenantId, async () => {
        await expect(
          logPrisma.user.findUnique({ where: { id: tenantB.userId } }),
        ).resolves.toMatchObject({
          id: tenantB.userId,
          tenantId: tenantB.tenantId,
        });
        expect(tenantContext.isolationViolations()).toBe(1);
      });
      expect(readTenantGuardViolations()).toEqual([
        { model: 'User', operation: 'findUnique', kind: 'result', count: 1 },
      ]);
    });

    it('entrega o dado mesmo com tenantId explícito contraditório nos args', async () => {
      resetTenantGuardViolations();
      await tenantContext.runWithTenant(tenantA.tenantId, async () => {
        await expect(
          logPrisma.user.findMany({
            where: { tenantId: tenantB.tenantId, id: tenantB.userId },
          }),
        ).resolves.toHaveLength(1);
      });
      expect(readTenantGuardViolations()).toEqual([
        { model: 'User', operation: 'findMany', kind: 'args', count: 1 },
        { model: 'User', operation: 'findMany', kind: 'result', count: 1 },
      ]);
    });

    it('modo log: updateMany cruzando tenant ENTREGA o efeito, mas a violação é contada', async () => {
      // O contrato do modo `log` vale também para o pre-flight de escrita em
      // massa: observar, nunca bloquear. A série `write` é a evidência que a
      // decisão humana de `enforce` vai consumir.
      const victim = await seedUser(prisma, tenantB.tenantId, 'log-mass');
      resetTenantGuardViolations();
      await tenantContext.runWithTenant(tenantA.tenantId, async () => {
        await expect(
          logPrisma.user.updateMany({
            where: { id: victim.userId },
            data: { name: 'observado' },
          }),
        ).resolves.toEqual({ count: 1 });
        expect(tenantContext.isolationViolations()).toBe(1);
      });
      expect(readTenantGuardViolations()).toEqual([
        { model: 'User', operation: 'updateMany', kind: 'write', count: 1 },
      ]);
      await expect(
        prisma.user.findUnique({
          where: { id: victim.userId },
          select: { name: true },
        }),
      ).resolves.toEqual({ name: 'observado' });
    });

    it('strictIsolation na requisição derruba a tolerância do modo `log`', async () => {
      await tenantContext.runWithTenant(tenantA.tenantId, async () => {
        tenantContext.enforceStrictIsolation();
        await expect(
          logPrisma.user.findUnique({ where: { id: tenantB.userId } }),
        ).rejects.toBeInstanceOf(TenantIsolationViolationError);
      });
    });
  });
});

async function seedTenantWithUser(prisma: PrismaService, suffix: string) {
  const tenantId = randomUUID();
  await prisma.tenant.create({
    data: {
      id: tenantId,
      name: `Tenant guard ${suffix}`,
      slug: `tenant-guard-${suffix}-${randomUUID()}`,
    },
  });
  const { userId, name } = await seedUser(prisma, tenantId, suffix);
  return { tenantId, userId, name };
}

/** Usuário descartável: os casos destrutivos não podem corroer o seed base. */
async function seedUser(
  prisma: PrismaService,
  tenantId: string,
  suffix: string,
) {
  const userId = randomUUID();
  const name = `Guard ${suffix}`;
  await prisma.user.create({
    data: {
      id: userId,
      tenantId,
      name,
      email: `tenant-guard-${randomUUID()}@mawall.invalid`,
      passwordHash: 'integration-test-password-hash',
    },
  });
  return { userId, name };
}

async function seedBranch(
  prisma: PrismaService,
  tenantId: string,
  suffix: string,
) {
  const branchId = randomUUID();
  await prisma.branch.create({
    data: {
      id: branchId,
      tenantId,
      name: `Filial ${suffix}`,
      slug: `filial-${suffix}-${randomUUID()}`,
    },
  });
  return branchId;
}

async function seedCategory(
  prisma: PrismaService,
  tenantId: string,
  branchId: string,
  suffix: string,
) {
  const categoryId = randomUUID();
  await prisma.category.create({
    data: { id: categoryId, tenantId, branchId, name: `Categoria ${suffix}` },
  });
  return categoryId;
}

function configService(
  databaseUrl: string,
  overrides: Record<string, unknown> = {},
): ConfigService {
  return {
    get: (key: string, defaultValue?: unknown) => {
      if (key in overrides) return overrides[key];
      return key === 'NODE_ENV' ? 'test' : defaultValue;
    },
    getOrThrow: (key: string) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      throw new Error(`Config inesperada no teste: ${key}`);
    },
  } as unknown as ConfigService;
}
