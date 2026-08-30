import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { PrismaService } from './prisma.service';
import { TenantContextService } from './tenant-context.service';
import {
  InheritedTenantScopeError,
  RawSqlTenantScopeError,
  TenantIsolationViolationError,
  TenantScopeRequiredError,
  readTenantGuardActions,
  readTenantGuardViolations,
  resetTenantGuardViolations,
} from './tenant-guard.extension';

jest.setTimeout(60_000);

/**
 * S1 fase 2 — prova de isolamento RUNTIME: o mesmo PrismaService usado pela
 * aplicação, com contexto de tenant ativo, não deixa uma linha de outro tenant
 * sair do data layer — nem por findUnique(id vazado), nem por findMany sem
 * escopo, nem dentro de $transaction. Super-admin continua explícito e worker
 * global só opera dentro de SystemScope allowlisted/auditado.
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

    tenantA = await seedTenantWithUser(prisma, tenantContext, 'guard-a');
    tenantB = await seedTenantWithUser(prisma, tenantContext, 'guard-b');
    tenantIds.add(tenantA.tenantId);
    tenantIds.add(tenantB.tenantId);

    branchA1 = await seedBranch(prisma, tenantContext, tenantA.tenantId, 'a1');
    branchA2 = await seedBranch(prisma, tenantContext, tenantA.tenantId, 'a2');
    branchB = await seedBranch(prisma, tenantContext, tenantB.tenantId, 'b1');
    categoryA1 = await seedCategory(
      prisma,
      tenantContext,
      tenantA.tenantId,
      branchA1,
      'A1',
    );
    categoryA2 = await seedCategory(
      prisma,
      tenantContext,
      tenantA.tenantId,
      branchA2,
      'A2',
    );
    categoryB = await seedCategory(
      prisma,
      tenantContext,
      tenantB.tenantId,
      branchB,
      'B1',
    );
  });

  afterAll(async () => {
    if (tenantIds.size > 0) {
      const ids = [...tenantIds];
      await withTestSystemScope(tenantContext, async () => {
        await prisma.kitchenTicketItem.deleteMany({
          where: {
            OR: [
              { kitchenTicket: { tenantId: { in: ids } } },
              { orderItem: { tenantId: { in: ids } } },
            ],
          },
        });
        await prisma.kitchenTicket.deleteMany({
          where: { tenantId: { in: ids } },
        });
        await prisma.orderItem.deleteMany({
          where: { tenantId: { in: ids } },
        });
        await prisma.order.deleteMany({ where: { tenantId: { in: ids } } });
        await prisma.product.deleteMany({ where: { tenantId: { in: ids } } });
        await prisma.kitchenStation.deleteMany({
          where: { tenantId: { in: ids } },
        });
        await prisma.tenant.deleteMany({ where: { id: { in: ids } } });
      });
    }
    await prisma.onModuleDestroy();
  });

  it('worker sem contexto falha e SystemScope explícito permite varredura global', async () => {
    await expect(
      prisma.user.findUnique({ where: { id: tenantB.userId } }),
    ).rejects.toBeInstanceOf(TenantScopeRequiredError);

    await expect(
      withTestSystemScope(tenantContext, () =>
        prisma.user.findUnique({ where: { id: tenantB.userId } }),
      ),
    ).resolves.toMatchObject({ id: tenantB.userId });
  });

  it('modelo global também falha sem TenantScope/SystemScope', async () => {
    await expect(
      prisma.tenant.findUnique({ where: { id: tenantB.tenantId } }),
    ).rejects.toBeInstanceOf(TenantScopeRequiredError);
  });

  it('bloqueia findUnique de um id de outro tenant (vazamento por id)', async () => {
    await tenantContext.runWithTenant(tenantA.tenantId, async () => {
      await expect(
        prisma.user.findUnique({ where: { id: tenantB.userId } }),
      ).rejects.toBeInstanceOf(TenantIsolationViolationError);
    });
  });

  it('reescope findMany estruturalmente e nunca entrega a linha de outro tenant', async () => {
    await tenantContext.runWithTenant(tenantA.tenantId, async () => {
      const rows = await prisma.user.findMany({
        where: { id: { in: [tenantA.userId, tenantB.userId] } },
      });
      expect(rows.map((row) => row.id)).toEqual([tenantA.userId]);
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
      withTestSystemScope(tenantContext, () =>
        prisma.user.findUnique({
          where: { id: tenantB.userId },
          select: { name: true },
        }),
      ),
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

  it('SystemScope auditado de plataforma atravessa tenants legitimamente', async () => {
    await tenantContext.runWithTenant(tenantA.tenantId, async () => {
      tenantContext.elevateToPlatform({
        subject: 'TenantGuardHarness.crossTenant',
        route: 'GET /platform/overview',
      });
      await expect(
        prisma.user.findUnique({ where: { id: tenantB.userId } }),
      ).resolves.toMatchObject({ id: tenantB.userId });
    });
  });

  describe('modo canary: PostgreSQL selecionado e controle', () => {
    let canaryPrisma: PrismaService;
    let canaryContext: TenantContextService;

    beforeAll(async () => {
      const canaryConfig = configService(databaseUrl, {
        TENANT_GUARD_MODE: 'canary',
        DATABASE_POOL_SIZE: 2,
        TENANT_GUARD_CANARY_SCOPES: JSON.stringify({
          version: 1,
          change_id: 'CHG-20260813-PG',
          scopes: [
            {
              tenant_id: tenantA.tenantId,
              branch_id: branchA1,
              action: 'enforce',
            },
            { tenant_id: tenantB.tenantId, action: 'observe' },
          ],
        }),
      });
      canaryContext = new TenantContextService(canaryConfig);
      canaryPrisma = new PrismaService(canaryConfig, canaryContext);
      await canaryPrisma.onModuleInit();
    });

    afterAll(async () => {
      await canaryPrisma.onModuleDestroy();
    });

    beforeEach(() => resetTenantGuardViolations());

    it('bloqueia a contradicao no tenant/branch selecionado', async () => {
      await canaryContext.runWithTenantScope(
        {
          tenantId: tenantA.tenantId,
          branchId: branchA1,
          source: 'test',
        },
        async () => {
          await expect(
            canaryPrisma.user.findUnique({ where: { id: tenantB.userId } }),
          ).rejects.toBeInstanceOf(TenantIsolationViolationError);
        },
      );
      expect(readTenantGuardActions()).toContainEqual({
        action: 'enforce',
        count: 1,
      });
    });

    it('controle nao selecionado observa sem entregar linha cross-tenant', async () => {
      await canaryContext.runWithTenantScope(
        {
          tenantId: tenantB.tenantId,
          branchId: branchB,
          source: 'test',
        },
        async () => {
          await expect(
            canaryPrisma.user.findUnique({ where: { id: tenantA.userId } }),
          ).resolves.toBeNull();
        },
      );
      expect(readTenantGuardActions()).toContainEqual({
        action: 'observe',
        count: 1,
      });
    });

    it('falha antes da query se a porta omite branch do canario de filial', () => {
      expect(() =>
        canaryContext.runWithTenant(tenantA.tenantId, () => undefined),
      ).toThrow('TENANT_GUARD_CANARY_BRANCH_CONTEXT_REQUIRED');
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

  it('reescope findMany projetado sem depender de tenantId no resultado', async () => {
    await tenantContext.runWithTenant(tenantA.tenantId, async () => {
      await expect(
        prisma.user.findMany({
          where: { id: { in: [tenantA.userId, tenantB.userId] } },
          select: { name: true },
        }),
      ).resolves.toEqual([{ name: tenantA.name }]);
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
  it('reescope filtro por relação aninhada que aponta para outro tenant', async () => {
    // `tenantId` não aparece como chave: o vínculo é `tenant.id`. Ainda assim,
    // o AND estrutural com o TenantScope torna a interseção vazia antes que B
    // possa sair do banco.
    await tenantContext.runWithTenant(tenantA.tenantId, async () => {
      await expect(
        prisma.branch.findMany({
          where: { tenant: { id: tenantB.tenantId } },
          select: { id: true, name: true },
        }),
      ).resolves.toEqual([]);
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
    const victim = await seedUser(
      prisma,
      tenantContext,
      tenantB.tenantId,
      'update-victim',
    );
    await tenantContext.runWithTenant(tenantA.tenantId, async () => {
      await expect(
        prisma.user.update({
          where: { id: victim.userId },
          data: { name: 'hacked' },
        }),
      ).rejects.toBeInstanceOf(TenantIsolationViolationError);
    });
    await expect(
      withTestSystemScope(tenantContext, () =>
        prisma.user.findUnique({
          where: { id: victim.userId },
          select: { name: true },
        }),
      ),
    ).resolves.toEqual({ name: victim.name });
  });

  it('dentro de $transaction a mesma escrita cruzando tenant também é bloqueada sem efeito', async () => {
    const victim = await seedUser(
      prisma,
      tenantContext,
      tenantB.tenantId,
      'tx-victim',
    );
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
      withTestSystemScope(tenantContext, () =>
        prisma.user.findUnique({
          where: { id: victim.userId },
          select: { name: true },
        }),
      ),
    ).resolves.toEqual({ name: victim.name });
  });

  it('PROTEÇÃO: delete cruzando tenant é bloqueado ANTES do efeito — a linha continua no banco', async () => {
    const victim = await seedUser(
      prisma,
      tenantContext,
      tenantB.tenantId,
      'delete-victim',
    );
    await tenantContext.runWithTenant(tenantA.tenantId, async () => {
      await expect(
        prisma.user.delete({ where: { id: victim.userId } }),
      ).rejects.toBeInstanceOf(TenantIsolationViolationError);
    });
    await expect(
      withTestSystemScope(tenantContext, () =>
        prisma.user.findUnique({ where: { id: victim.userId } }),
      ),
    ).resolves.toMatchObject({ id: victim.userId, name: victim.name });
  });

  it('bloqueia upsert que cairia no caminho de update de outro tenant', async () => {
    const victim = await seedUser(
      prisma,
      tenantContext,
      tenantB.tenantId,
      'upsert-victim',
    );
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
    const victim = await seedUser(
      prisma,
      tenantContext,
      tenantB.tenantId,
      'mass-victim',
    );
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
      withTestSystemScope(tenantContext, () =>
        prisma.user.findUnique({
          where: { id: victim.userId },
          select: { name: true },
        }),
      ),
    ).resolves.toEqual({ name: victim.name });
  });

  it('não regride: claim compare-and-set (updateMany por id) do PRÓPRIO tenant segue com count honesto', async () => {
    // O padrão real dos serviços (kitchen/products/delivery): updateMany por id
    // + condição, tratando `count === 1` como vitória da corrida. A injeção de
    // escopo não pode mudar essa semântica dentro do próprio tenant.
    const mine = await seedUser(
      prisma,
      tenantContext,
      tenantA.tenantId,
      'claim-own',
    );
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

  it('LIMITAÇÃO: branch ausente não transforma o guard em isolamento de filial', async () => {
    // O contexto agora carrega `branchId`, mas o fluxo legado abaixo o vincula
    // como `null`. O Prisma guard continua impondo tenant; isolamento de dados
    // entre filiais pertence ao contrato/query-scoping separado do serviço.
    await tenantContext.runWithTenant(tenantA.tenantId, async () => {
      expect(tenantContext.current()?.branchId).toBeNull();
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
  it('PROTEÇÃO: job sem contexto ALS falha fechado; SystemScope é a única saída', async () => {
    expect(tenantContext.current()).toBeUndefined();
    resetTenantGuardViolations();
    await expect(
      prisma.user.findMany({
        where: { id: { in: [tenantA.userId, tenantB.userId] } },
      }),
    ).rejects.toBeInstanceOf(TenantScopeRequiredError);
    expect(readTenantGuardViolations()).toEqual([
      { model: 'User', operation: 'findMany', kind: 'scope', count: 1 },
    ]);
    expect(tenantContext.isolationViolations()).toBe(0);

    await expect(
      withTestSystemScope(tenantContext, () =>
        prisma.user.findMany({
          where: { id: { in: [tenantA.userId, tenantB.userId] } },
        }),
      ),
    ).resolves.toHaveLength(2);
  });

  it('PROTEÇÃO: modelo herdado filtra A/B e recusa pai pertencente a B', async () => {
    const expiresAt = new Date(Date.now() + 60_000);
    const [tokenA, tokenB] = await withTestSystemScope(tenantContext, () =>
      prisma.$transaction([
        prisma.refreshToken.create({
          data: {
            userId: tenantA.userId,
            tokenHash: `tenant-guard-a-${randomUUID()}`,
            expiresAt,
          },
        }),
        prisma.refreshToken.create({
          data: {
            userId: tenantB.userId,
            tokenHash: `tenant-guard-b-${randomUUID()}`,
            expiresAt,
          },
        }),
      ]),
    );

    await tenantContext.runWithTenant(tenantA.tenantId, async () => {
      await expect(
        prisma.refreshToken.findUnique({ where: { id: tokenB.id } }),
      ).resolves.toBeNull();

      await expect(
        prisma.refreshToken.findMany({
          where: { id: { in: [tokenA.id, tokenB.id] } },
          select: { id: true },
        }),
      ).resolves.toEqual([{ id: tokenA.id }]);

      await expect(
        prisma.refreshToken.updateMany({
          where: { id: tokenB.id },
          data: { revokedAt: new Date() },
        }),
      ).resolves.toEqual({ count: 0 });

      await expect(
        prisma.refreshToken.create({
          data: {
            userId: tenantB.userId,
            tokenHash: `tenant-guard-cross-${randomUUID()}`,
            expiresAt,
          },
        }),
      ).rejects.toBeInstanceOf(InheritedTenantScopeError);

      await expect(
        prisma.refreshToken.create({
          data: {
            userId: tenantA.userId,
            tokenHash: `tenant-guard-own-${randomUUID()}`,
            expiresAt,
          },
          select: { userId: true },
        }),
      ).resolves.toEqual({ userId: tenantA.userId });
    });

    await expect(
      withTestSystemScope(tenantContext, () =>
        prisma.refreshToken.findUnique({
          where: { id: tokenB.id },
          select: { revokedAt: true },
        }),
      ),
    ).resolves.toEqual({ revokedAt: null });
  });

  it('PROTECAO: filho herdado enxerga pais criados no mesmo tx e recusa cada ID de B', async () => {
    const stationA = await tenantContext.runWithTenant(tenantA.tenantId, () =>
      prisma.kitchenStation.create({
        data: {
          tenantId: tenantA.tenantId,
          branchId: branchA1,
          name: `Guard station A ${randomUUID()}`,
        },
      }),
    );
    const productA = await tenantContext.runWithTenant(tenantA.tenantId, () =>
      prisma.product.create({
        data: {
          tenantId: tenantA.tenantId,
          branchId: branchA1,
          kitchenStationId: stationA.id,
          name: `Guard product A ${randomUUID()}`,
          priceCents: 1_000,
        },
      }),
    );
    const stationB = await tenantContext.runWithTenant(tenantB.tenantId, () =>
      prisma.kitchenStation.create({
        data: {
          tenantId: tenantB.tenantId,
          branchId: branchB,
          name: `Guard station B ${randomUUID()}`,
        },
      }),
    );
    const productB = await tenantContext.runWithTenant(tenantB.tenantId, () =>
      prisma.product.create({
        data: {
          tenantId: tenantB.tenantId,
          branchId: branchB,
          kitchenStationId: stationB.id,
          name: `Guard product B ${randomUUID()}`,
          priceCents: 1_000,
        },
      }),
    );
    const foreign = await tenantContext.runWithTenant(tenantB.tenantId, () =>
      prisma.$transaction(async (tx) => {
        const order = await tx.order.create({
          data: {
            tenantId: tenantB.tenantId,
            branchId: branchB,
            createdBy: tenantB.userId,
          },
        });
        const item = await tx.orderItem.create({
          data: {
            tenantId: tenantB.tenantId,
            branchId: branchB,
            orderId: order.id,
            productId: productB.id,
            kitchenStationId: stationB.id,
            quantity: 1,
            unitPriceCents: productB.priceCents,
          },
        });
        const ticket = await tx.kitchenTicket.create({
          data: {
            tenantId: tenantB.tenantId,
            branchId: branchB,
            orderId: order.id,
            kitchenStationId: stationB.id,
          },
        });
        return { itemId: item.id, ticketId: ticket.id };
      }),
    );

    const local = await tenantContext.runWithTenant(tenantA.tenantId, () =>
      prisma.$transaction(
        async (tx) => {
          const order = await tx.order.create({
            data: {
              tenantId: tenantA.tenantId,
              branchId: branchA1,
              createdBy: tenantA.userId,
            },
          });
          const item = await tx.orderItem.create({
            data: {
              tenantId: tenantA.tenantId,
              branchId: branchA1,
              orderId: order.id,
              productId: productA.id,
              kitchenStationId: stationA.id,
              quantity: 1,
              unitPriceCents: productA.priceCents,
            },
          });
          const ticket = await tx.kitchenTicket.create({
            data: {
              tenantId: tenantA.tenantId,
              branchId: branchA1,
              orderId: order.id,
              kitchenStationId: stationA.id,
            },
          });

          await expect(
            tx.kitchenTicketItem.createMany({
              data: [{ kitchenTicketId: ticket.id, orderItemId: item.id }],
            }),
          ).resolves.toEqual({ count: 1 });
          await expect(
            tx.kitchenTicketItem.createMany({
              data: [
                {
                  kitchenTicketId: foreign.ticketId,
                  orderItemId: item.id,
                },
              ],
            }),
          ).rejects.toBeInstanceOf(InheritedTenantScopeError);
          await expect(
            tx.kitchenTicketItem.createMany({
              data: [
                {
                  kitchenTicketId: ticket.id,
                  orderItemId: foreign.itemId,
                },
              ],
            }),
          ).rejects.toBeInstanceOf(InheritedTenantScopeError);
          return { itemId: item.id, ticketId: ticket.id };
        },
        { isolationLevel: 'Serializable', timeout: 15_000 },
      ),
    );

    await expect(
      tenantContext.runWithTenant(tenantA.tenantId, () =>
        prisma.kitchenTicketItem.findMany({
          where: { kitchenTicketId: local.ticketId },
          select: { kitchenTicketId: true, orderItemId: true },
        }),
      ),
    ).resolves.toEqual([
      { kitchenTicketId: local.ticketId, orderItemId: local.itemId },
    ]);
  });

  it('PROTEÇÃO: SQL bruto exige tenantId parametrizado e não lê B por id real', async () => {
    resetTenantGuardViolations();
    await tenantContext.runWithTenant(tenantA.tenantId, async () => {
      await expect(
        prisma.$queryRaw<
          Array<{ id: string; tenantId: string }>
        >`SELECT "id", "tenantId" FROM "User" WHERE "id" = ${tenantB.userId}`,
      ).rejects.toBeInstanceOf(RawSqlTenantScopeError);

      const rows = await prisma.$queryRaw<
        Array<{ id: string; tenantId: string }>
      >`SELECT "id", "tenantId" FROM "User" WHERE "id" = ${tenantB.userId} AND "tenantId" = ${tenantA.tenantId}`;
      expect(rows).toEqual([]);
      expect(tenantContext.isolationViolations()).toBe(1);
    });
    expect(readTenantGuardViolations()).toEqual([
      { model: '$raw', operation: '$queryRaw', kind: 'raw', count: 1 },
    ]);
  });

  it('PROTEÇÃO: parâmetro decorativo falha e advisory lock estrito segue operacional', async () => {
    resetTenantGuardViolations();
    await tenantContext.runWithTenant(tenantA.tenantId, async () => {
      await expect(
        prisma.$queryRaw<
          Array<{ id: string }>
        >`SELECT "id" FROM "User" WHERE "id" = ${tenantB.userId} AND ${tenantA.tenantId} = ${tenantA.tenantId}`,
      ).rejects.toBeInstanceOf(RawSqlTenantScopeError);

      await expect(
        prisma.$queryRaw<
          Array<{ locked: boolean }>
        >`SELECT pg_advisory_xact_lock(hashtextextended(${`tenant-guard:${tenantA.tenantId}`}, 0)) IS NULL AS "locked"`,
      ).resolves.toHaveLength(1);
    });

    expect(readTenantGuardViolations()).toEqual([
      { model: '$raw', operation: '$queryRaw', kind: 'raw', count: 1 },
    ]);
  });

  /**
   * ------------------------------------------------------------------
   * 7. MODO `log` local continua observável, mas a rede estrutural não afrouxa.
   * Produção rejeita este modo no boot e no preflight.
   * ------------------------------------------------------------------
   */
  describe('modo `log`: registra, mas mantém filtros estruturais', () => {
    let logPrisma: PrismaService;
    let logTenantContext: TenantContextService;

    beforeAll(async () => {
      const logConfig = configService(databaseUrl, {
        TENANT_GUARD_MODE: 'log',
        DATABASE_POOL_SIZE: 2,
      });
      logTenantContext = new TenantContextService(logConfig);
      logPrisma = new PrismaService(logConfig, logTenantContext);
      await logPrisma.onModuleInit();
    });

    afterAll(async () => {
      await logPrisma.onModuleDestroy();
    });

    it('ID real de B vira null e a tentativa é contabilizada', async () => {
      resetTenantGuardViolations();
      await logTenantContext.runWithTenant(tenantA.tenantId, async () => {
        await expect(
          logPrisma.user.findUnique({ where: { id: tenantB.userId } }),
        ).resolves.toBeNull();
        expect(logTenantContext.isolationViolations()).toBe(1);
      });
      expect(readTenantGuardViolations()).toEqual([
        { model: 'User', operation: 'findUnique', kind: 'result', count: 1 },
      ]);
    });

    it('filtro contraditório retorna vazio, sem entregar B', async () => {
      resetTenantGuardViolations();
      await logTenantContext.runWithTenant(tenantA.tenantId, async () => {
        await expect(
          logPrisma.user.findMany({
            where: { tenantId: tenantB.tenantId, id: tenantB.userId },
          }),
        ).resolves.toHaveLength(0);
      });
      expect(readTenantGuardViolations()).toEqual([
        { model: 'User', operation: 'findMany', kind: 'args', count: 1 },
      ]);
    });

    it('modo log: updateMany cruzando tenant conta, mas efeito é zero', async () => {
      const victim = await seedUser(
        prisma,
        tenantContext,
        tenantB.tenantId,
        'log-mass',
      );
      resetTenantGuardViolations();
      await logTenantContext.runWithTenant(tenantA.tenantId, async () => {
        await expect(
          logPrisma.user.updateMany({
            where: { id: victim.userId },
            data: { name: 'observado' },
          }),
        ).resolves.toEqual({ count: 0 });
        expect(logTenantContext.isolationViolations()).toBe(1);
      });
      expect(readTenantGuardViolations()).toEqual([
        { model: 'User', operation: 'updateMany', kind: 'write', count: 1 },
      ]);
      await expect(
        withTestSystemScope(tenantContext, () =>
          prisma.user.findUnique({
            where: { id: victim.userId },
            select: { name: true },
          }),
        ),
      ).resolves.toEqual({ name: victim.name });
    });

    it('public-store permanece enforce pela policy mesmo no modo `log`', async () => {
      await logTenantContext.runWithTenantScope(
        {
          tenantId: tenantA.tenantId,
          branchId: branchA1,
          source: 'public-store',
        },
        async () => {
          await expect(
            logPrisma.user.findUnique({ where: { id: tenantB.userId } }),
          ).rejects.toBeInstanceOf(TenantIsolationViolationError);
        },
      );
    });
  });
});

async function seedTenantWithUser(
  prisma: PrismaService,
  tenantContext: TenantContextService,
  suffix: string,
) {
  return withTestSystemScope(tenantContext, async () => {
    const tenantId = randomUUID();
    await prisma.tenant.create({
      data: {
        id: tenantId,
        name: `Tenant guard ${suffix}`,
        slug: `tenant-guard-${suffix}-${randomUUID()}`,
      },
    });
    const { userId, name } = await seedUser(
      prisma,
      tenantContext,
      tenantId,
      suffix,
    );
    return { tenantId, userId, name };
  });
}

/** Usuário descartável: os casos destrutivos não podem corroer o seed base. */
async function seedUser(
  prisma: PrismaService,
  tenantContext: TenantContextService,
  tenantId: string,
  suffix: string,
) {
  return withTestSystemScope(tenantContext, async () => {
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
  });
}

async function seedBranch(
  prisma: PrismaService,
  tenantContext: TenantContextService,
  tenantId: string,
  suffix: string,
) {
  return withTestSystemScope(tenantContext, async () => {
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
  });
}

async function seedCategory(
  prisma: PrismaService,
  tenantContext: TenantContextService,
  tenantId: string,
  branchId: string,
  suffix: string,
) {
  return withTestSystemScope(tenantContext, async () => {
    const categoryId = randomUUID();
    await prisma.category.create({
      data: {
        id: categoryId,
        tenantId,
        branchId,
        name: `Categoria ${suffix}`,
      },
    });
    return categoryId;
  });
}

function withTestSystemScope<T>(
  tenantContext: TenantContextService,
  callback: () => T,
): T {
  return tenantContext.runWithSystemScope(
    {
      name: 'test-fixture',
      owner: 'TenantIsolationTestHarness',
      reason: 'Preparar ou inspecionar tenants A e B no banco descartável',
    },
    callback,
  );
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
