import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import { DatabaseObservabilityService } from './database-observability.service';
import { MetricsService } from './metrics.service';

jest.setTimeout(30_000);

/**
 * PROVA DE SATURACAO DO POOL (cluster G: "pressao no pool do Postgres nao
 * medida").
 *
 * O `pg.Pool` de `PrismaService` e UM so por replica, e `/health/ready` passa
 * por ele. Ate aqui as tres gauges do pool existiam, os alertas de producao
 * liam duas delas, e nenhuma prova mostrava o encadeamento inteiro: pool cheio
 * -> fila -> sonda de capacidade cega -> prontidao negada. Este spec ocupa o
 * pool REAL do ambiente de teste (o `DATABASE_POOL_SIZE` que o runner injeta,
 * nao um numero inventado) com `pg_sleep` concorrentes e afirma, ENQUANTO as
 * conexoes estao presas:
 *
 *   - `databasePoolObservability()` mostra `poolIdle === 0` e `poolWaiting > 0`;
 *   - o texto de `/metrics` traz `restaurant_os_postgres_pool_usage_ratio 1`
 *     e `restaurant_os_postgres_pool_waiting_requests` acima de zero — que e
 *     exatamente o que MaWallPostgresPoolUsageHigh e MaWallPostgresPoolWaiting
 *     consultam;
 *   - `DatabaseObservabilityService.refresh()` cai no ramo degradado que ja
 *     existe hoje: `restaurant_os_postgres_observability_ready 0`, o aviso
 *     `database_observability_probe_failed`, e o pool continua observavel;
 *   - `probeReadiness()` — a consulta que `/health/ready` faz — e NEGADA pelo
 *     proprio pool, que e o motivo de a saturacao virar restart em cascata.
 *
 * Depois libera e afirma que tudo volta ao normal na sonda seguinte.
 *
 * TEMPO. `pg.Pool` aplica `connectionTimeoutMillis` (5 s) tambem a quem espera
 * na fila, e a sonda tem seu proprio teto de 5 s; as conexoes ficam presas por
 * `HOLD_SECONDS` (7 s) para que os dois expirem com folga ANTES da liberacao.
 * A corrida inteira fica abaixo de dez segundos e nao depende de tempo de
 * maquina: cada afirmacao espera um estado do pool, nao um relogio.
 */
const HOLD_SECONDS = 7;
const SATURATION_DEADLINE_MS = 3_000;
const POLL_INTERVAL_MS = 20;

type HoldOutcome = 'released' | 'starved';
type PoolSnapshot = ReturnType<PrismaService['databasePoolObservability']>;

describe('pool do Postgres saturado (Postgres real)', () => {
  let prisma: PrismaService;
  let tenantContext: TenantContextService;
  let metrics: MetricsService;
  let observability: DatabaseObservabilityService;
  let poolLimit: number;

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
    // O tamanho REAL do pool do ambiente de teste, e nao um valor do spec: a
    // prova precisa ocupar o mesmo pool que o restante da suite usa.
    const configuredPoolSize = Number(process.env.DATABASE_POOL_SIZE);
    if (!Number.isInteger(configuredPoolSize) || configuredPoolSize < 1) {
      throw new Error(
        'DATABASE_POOL_SIZE do runner e obrigatorio: a prova ocupa o pool real',
      );
    }

    tenantContext = new TenantContextService();
    prisma = new PrismaService(
      configService(connectionString, {
        DATABASE_POOL_SIZE: configuredPoolSize,
      }),
      tenantContext,
    );
    await prisma.onModuleInit();
    poolLimit = prisma.databasePoolObservability().poolLimit;
    expect(poolLimit).toBe(configuredPoolSize);

    metrics = new MetricsService();
    observability = new DatabaseObservabilityService(
      prisma,
      metrics,
      config({
        DATABASE_STORAGE_LIMIT_BYTES: 1_000_000_000,
        FLEET_PROCESS_ROLE: 'api',
      }),
    );
  });

  afterAll(async () => {
    await prisma.onModuleDestroy();
  });

  it('pool cheio enfileira, cega a sonda de capacidade e nega a prontidao; liberar restaura tudo', async () => {
    // Linha de base: sonda saudavel, pool sem fila.
    await observability.refresh();
    const before = metrics.renderPrometheus();
    expect(before).toContain('restaurant_os_postgres_observability_ready 1');
    expect(gauge(before, 'restaurant_os_postgres_pool_waiting_requests')).toBe(
      0,
    );

    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    try {
      // poolLimit consultas ocupam TODOS os slots; a (poolLimit + 1)-esima
      // entra na fila do pool — e o primeiro "waiting" da prova.
      const holds = Array.from({ length: poolLimit + 1 }, () =>
        holdConnection(prisma, tenantContext, HOLD_SECONDS),
      );
      const saturated = await waitForPoolState(
        prisma,
        (pool) =>
          pool.poolIdle === 0 &&
          pool.poolTotal === pool.poolLimit &&
          pool.poolWaiting > 0,
      );
      expect(saturated).toMatchObject({
        poolIdle: 0,
        poolTotal: poolLimit,
        poolLimit,
      });
      expect(saturated.poolWaiting).toBeGreaterThan(0);

      // Enquanto o pool esta preso: a sonda de capacidade e a consulta de
      // prontidao disputam a mesma fila. As duas expiram — a sonda pelo teto
      // dela, a prontidao pelo `connectionTimeoutMillis` do proprio pool.
      const [readiness] = await Promise.all([
        prisma.probeReadiness().then(
          () => 'ready' as const,
          () => 'starved' as const,
        ),
        observability.refresh(),
      ]);
      expect(readiness).toBe('starved');

      const during = metrics.renderPrometheus();
      expect(during).toContain('restaurant_os_postgres_observability_ready 0');
      expect(gauge(during, 'restaurant_os_postgres_pool_usage_ratio')).toBe(1);
      expect(
        gauge(during, 'restaurant_os_postgres_pool_waiting_requests'),
      ).toBeGreaterThan(0);
      expect(
        gauge(during, 'restaurant_os_postgres_pool_connections{state="idle"}'),
      ).toBe(0);
      expect(
        gauge(during, 'restaurant_os_postgres_pool_connections{state="busy"}'),
      ).toBe(poolLimit);
      expect(warn).toHaveBeenCalledWith('database_observability_probe_failed');

      // Liberacao: quem tinha slot termina o pg_sleep; quem esperava na fila
      // foi recusado pelo pool antes disso — o mesmo destino da prontidao.
      const outcomes = await Promise.all(holds);
      expect(outcomes.filter((outcome) => outcome === 'released')).toHaveLength(
        poolLimit,
      );
      expect(outcomes.filter((outcome) => outcome === 'starved')).toHaveLength(
        1,
      );
    } finally {
      warn.mockRestore();
    }

    // Volta ao normal na sonda seguinte: pronta, sem fila, pool todo ocioso.
    await observability.refresh();
    const after = metrics.renderPrometheus();
    expect(after).toContain('restaurant_os_postgres_observability_ready 1');
    expect(gauge(after, 'restaurant_os_postgres_pool_waiting_requests')).toBe(
      0,
    );
    expect(gauge(after, 'restaurant_os_postgres_pool_usage_ratio')).toBe(0);
    await expect(prisma.probeReadiness()).resolves.toBeDefined();
    const pool = prisma.databasePoolObservability();
    expect(pool.poolWaiting).toBe(0);
    expect(pool.poolIdle).toBe(pool.poolTotal);
  });
});

/**
 * Ocupa um slot do pool com `pg_sleep` dentro de um SystemScope allowlisted
 * (SQL bruto sem tenant so passa pelo guard em escopo de sistema). Resolve
 * `released` quando o sono termina e `starved` quando o proprio pool recusa a
 * espera; qualquer outra rejeicao sobe intacta, para que a prova nao confunda
 * um erro de SQL com fome de pool.
 *
 * `SELECT 1 FROM pg_sleep(...)`, e nao `SELECT pg_sleep(...)`: a funcao devolve
 * `void`, tipo que o Prisma nao deserializa, e a consulta rejeitaria DEPOIS de
 * ter segurado o slot pelo tempo inteiro — indistinguivel de fome de pool.
 */
function holdConnection(
  prisma: PrismaService,
  tenantContext: TenantContextService,
  seconds: number,
): Promise<HoldOutcome> {
  return tenantContext.runWithSystemScope(
    {
      name: 'test-fixture',
      owner: 'TenantIsolationTestHarness',
      reason: 'Ocupar um slot do pool com pg_sleep para provar a saturacao',
    },
    () =>
      prisma.$queryRaw`SELECT 1 AS held FROM pg_sleep(${seconds}::double precision)`.then(
        () => 'released' as const,
        (error: unknown) => {
          if (/timeout/i.test(errorMessage(error))) return 'starved' as const;
          throw error instanceof Error ? error : new Error(String(error));
        },
      ),
  );
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function waitForPoolState(
  prisma: PrismaService,
  predicate: (pool: PoolSnapshot) => boolean,
): Promise<PoolSnapshot> {
  const deadline = Date.now() + SATURATION_DEADLINE_MS;
  let snapshot = prisma.databasePoolObservability();
  while (!predicate(snapshot)) {
    if (Date.now() > deadline) {
      throw new Error(
        `Pool nao saturou em ${SATURATION_DEADLINE_MS} ms: ${JSON.stringify(snapshot)}`,
      );
    }
    await sleep(POLL_INTERVAL_MS);
    snapshot = prisma.databasePoolObservability();
  }
  return snapshot;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Le o valor de UMA serie do texto Prometheus; serie ausente e falha. */
function gauge(text: string, series: string): number {
  const prefix = `${series} `;
  const line = text.split('\n').find((entry) => entry.startsWith(prefix));
  if (!line) throw new Error(`Serie ausente em /metrics: ${series}`);
  return Number(line.slice(prefix.length));
}

function config(values: Record<string, unknown>): ConfigService {
  return {
    get: (key: string, fallback?: unknown) =>
      key in values ? values[key] : fallback,
  } as unknown as ConfigService;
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
