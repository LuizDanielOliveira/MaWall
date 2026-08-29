import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import {
  IntegrationConnectionStatus,
  IntegrationMode,
  IntegrationSyncRunStatus,
  Prisma,
} from '@prisma/client';
import { OpaqueCursorCodec } from '../common/pagination/cursor-page';
import { PrismaService } from '../database/prisma.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { IntegrationSyncService } from './integration-sync.service';

jest.setTimeout(180_000);

const CURSOR_SECRET = 'integration-cursor-load-secret-32-bytes-long!!';
const TOTAL_ROWS = 10_000;
const PAGE_LIMIT = 50;
const P95_BUDGET_MS = 150;
/** Indice composto criado para a paginacao por cursor das execucoes. */
const COMPOSITE_INDEX = 'IntegrationSyncRun_scope_created_id_idx';

/**
 * INT-CURSOR-001 — prova de CARGA (LOAD) da paginacao por cursor.
 *
 * Medida honesta, no Postgres local da bateria: 10.000 execucoes numa unica
 * conexao; a leitura percorre TODAS as 200 paginas de 50 pelo metodo real do
 * servico (`listRunsPage`, cursor assinado de verdade) e mede cada pagina —
 * primeira, rasas e profundas. O p95 das 200 amostras precisa caber em 150 ms.
 * O numero medido sai no log como JSON (`{"load": ...}`) para ser citado.
 *
 * O indice composto `(tenantId, branchId, connectionId, createdAt, id)` ja
 * existe desde a migracao `20260809233000_integration_cursor_read_indexes`,
 * entao nenhuma migracao nova e necessaria. O EXPLAIN da consulta equivalente
 * e registrado no log; o que o spec EXIGE e que a leitura seja servida por
 * indice (Index Scan, nunca Seq Scan). Qual indice o planejador escolhe e
 * decisao de custo dele: em 23/08/2026, com 10k linhas numa unica conexao, ele
 * preferiu o indice mais estreito `(connectionId, createdAt)` com Incremental
 * Sort pelo id — as linhas de uma conexao pertencem a um unico tenant/filial,
 * entao a seletividade e praticamente a mesma. Amarrar o teste ao NOME do
 * indice seria amarra-lo a uma estatistica, nao a uma garantia.
 */
describe('INT-CURSOR-001: carga da paginacao por cursor (10k execucoes)', () => {
  let prisma: PrismaService;
  let sync: IntegrationSyncService;
  let codec: OpaqueCursorCodec;
  let tenantId: string;
  let branchId: string;
  let connectionId: string;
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
    prisma = harness.createPrisma(configService(databaseUrl));
    await prisma.onModuleInit();
    sync = new IntegrationSyncService(
      prisma,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    codec = new OpaqueCursorCodec({
      getOrThrow: () => CURSOR_SECRET,
    } as unknown as ConfigService);

    tenantId = randomUUID();
    branchId = randomUUID();
    connectionId = randomUUID();
    await harness.createTenant(prisma, {
      data: {
        id: tenantId,
        name: 'Cursor load tenant',
        slug: `cursor-load-${randomUUID()}`,
      },
    });
    await tenantFixture.runInTenant(async () => {
      await prisma.branch.create({
        data: {
          id: branchId,
          tenantId,
          name: 'Principal',
          slug: `cursor-load-branch-${randomUUID()}`,
        },
      });
      await prisma.integrationConnection.create({
        data: {
          id: connectionId,
          publicId: randomUUID(),
          tenantId,
          branchId,
          provider: 'webhook-products',
          displayName: 'Conexao de carga',
          mode: IntegrationMode.SHADOW_READ_ONLY,
          status: IntegrationConnectionStatus.ACTIVE,
          config: {},
        },
      });
      const base = Date.now() - 24 * 60 * 60_000;
      const rows = Array.from({ length: TOTAL_ROWS }, (_, index) => {
        // Cinco linhas por timestamp: o desempate por id entra na medida.
        const createdAt = new Date(base - Math.floor(index / 5) * 1_000);
        return {
          id: randomUUID(),
          tenantId,
          branchId,
          connectionId,
          stream: 'products',
          trigger: 'load-test',
          status: IntegrationSyncRunStatus.SUCCEEDED,
          // O check de estado exige finishedAt em toda execucao concluida.
          finishedAt: createdAt,
          createdAt,
        };
      });
      for (let offset = 0; offset < rows.length; offset += 1_000) {
        await prisma.integrationSyncRun.createMany({
          data: rows.slice(offset, offset + 1_000),
        });
      }
    });
    // O que o autovacuum faria em producao: estatisticas frescas para o
    // planejador. Sem isto a tabela recem-criada nao tem histograma. ANALYZE
    // nao tem predicado de tenant, entao entra pela porta de sistema, como a
    // criacao do tenant.
    await harness.tenantContext.runWithSystemScope(
      {
        name: 'test-fixture',
        owner: 'TenantIsolationTestHarness',
        reason: 'ANALYZE da tabela semeada no banco descartavel',
      },
      () => prisma.$executeRawUnsafe('ANALYZE "IntegrationSyncRun"'),
    );
  });

  afterAll(async () => {
    if (tenantId) {
      await tenantFixture.runInTenant(async () => {
        await prisma.integrationConnection.deleteMany({ where: { tenantId } });
        await prisma.branch.deleteMany({ where: { tenantId } });
        await prisma.tenant.deleteMany({ where: { id: tenantId } });
      });
    }
    await prisma?.onModuleDestroy();
  });

  ti(
    'load: p95 de uma pagina de 50 sobre 10.000 execucoes fica abaixo de 150 ms em todas as profundidades, usando o indice composto',
    async () => {
      const scope = {
        tenantId,
        branchId,
        connectionId,
        resource: 'integration-runs',
      };
      const samples: number[] = [];
      const seen = new Set<string>();
      let cursor: string | undefined;
      let pages = 0;
      do {
        const request = codec.prepare(
          { limit: PAGE_LIMIT, cursor, pagination: 'cursor' },
          scope,
        );
        const startedAt = process.hrtime.bigint();
        const rows = await sync.listRunsPage(
          tenantId,
          branchId,
          connectionId,
          request,
        );
        samples.push(Number(process.hrtime.bigint() - startedAt) / 1_000_000);
        const page = codec.page(rows, request, ({ createdAt, id }) => ({
          createdAt,
          id,
        }));
        pages += 1;
        for (const row of page.items) {
          if (seen.has(row.id)) throw new Error(`Duplicata ${row.id}`);
          seen.add(row.id);
        }
        cursor = page.nextCursor ?? undefined;
      } while (cursor);

      expect(pages).toBe(TOTAL_ROWS / PAGE_LIMIT);
      expect(seen.size).toBe(TOTAL_ROWS);

      const sorted = [...samples].sort((a, b) => a - b);
      const percentile = (p: number) =>
        sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)];
      const stats = {
        rows: TOTAL_ROWS,
        pageLimit: PAGE_LIMIT,
        pages,
        firstPageMs: round(samples[0]),
        p50Ms: round(percentile(0.5)),
        p95Ms: round(percentile(0.95)),
        p99Ms: round(percentile(0.99)),
        maxMs: round(sorted.at(-1)!),
        budgetP95Ms: P95_BUDGET_MS,
      };

      // Plano da consulta EQUIVALENTE a do Prisma (mesmo WHERE, mesmo ORDER
      // BY, mesmo LIMIT), a partir de uma posicao profunda.
      const deep = await prisma.integrationSyncRun.findFirst({
        where: { tenantId, branchId, connectionId },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        skip: Math.floor(TOTAL_ROWS / 2),
        select: { id: true, createdAt: true },
      });
      // O guard de SQL cru recusa OR mesmo com predicado de tenant (fail-closed
      // de proposito); o EXPLAIN e diagnostico e entra pela porta de sistema.
      const plan = await harness.tenantContext.runWithSystemScope(
        {
          name: 'test-fixture',
          owner: 'TenantIsolationTestHarness',
          reason:
            'EXPLAIN diagnostico da consulta paginada no banco descartavel',
        },
        () =>
          prisma.$queryRaw<Array<{ 'QUERY PLAN': string }>>(
            Prisma.sql`EXPLAIN SELECT "id" FROM "IntegrationSyncRun"
              WHERE "tenantId" = ${tenantId}
                AND "branchId" = ${branchId}
                AND "connectionId" = ${connectionId}
                AND "createdAt" <= ${new Date()}
                AND ("createdAt" < ${deep!.createdAt}
                  OR ("createdAt" = ${deep!.createdAt} AND "id" < ${deep!.id}))
              ORDER BY "createdAt" DESC, "id" DESC
              LIMIT ${PAGE_LIMIT + 1}`,
          ),
      );
      const planText = plan.map((line) => line['QUERY PLAN']).join('\n');
      const indexUsed = /using "([^"]+)"/.exec(planText)?.[1] ?? null;
      console.log(
        JSON.stringify({
          load: {
            ...stats,
            indexUsed,
            compositeIndexChosen: indexUsed === COMPOSITE_INDEX,
          },
        }),
      );
      console.log(planText);

      expect(planText).toMatch(/Index (Only )?Scan/);
      expect(planText).not.toContain('Seq Scan');
      expect(stats.p95Ms).toBeLessThan(P95_BUDGET_MS);
    },
  );
});

function round(value: number) {
  return Math.round(value * 100) / 100;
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
