import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import { assertIsolatedTestDatabase } from './test-database.guard';

const DATABASE_READINESS_POLICY = {
  maxAttempts: 8,
  initialDelayMs: 250,
  maxDelayMs: 2_000,
} as const;

type DatabaseReadinessOptions = {
  maxAttempts: number;
  initialDelayMs: number;
  maxDelayMs: number;
  sleep?: (delayMs: number) => Promise<void>;
};

export class DatabaseStartupUnavailableError extends Error {
  constructor(maxAttempts: number) {
    super(
      `PostgreSQL indisponivel apos ${maxAttempts} tentativas de inicializacao.`,
    );
    this.name = 'DatabaseStartupUnavailableError';
  }
}

/**
 * Bloqueia o bootstrap ate o banco responder a uma consulta real. O erro da
 * ultima tentativa nao e encadeado de proposito: URLs, SQL e stack interna do
 * driver nao devem aparecer no log de inicializacao.
 */
export async function waitForDatabaseReadiness(
  probe: () => Promise<void>,
  options: DatabaseReadinessOptions,
): Promise<void> {
  const sleep =
    options.sleep ??
    ((delayMs: number) =>
      new Promise<void>((resolve) => setTimeout(resolve, delayMs)));
  let nextDelayMs = options.initialDelayMs;

  for (let attempt = 1; attempt <= options.maxAttempts; attempt += 1) {
    try {
      await probe();
      return;
    } catch {
      if (attempt === options.maxAttempts) {
        throw new DatabaseStartupUnavailableError(options.maxAttempts);
      }

      await sleep(nextDelayMs);
      nextDelayMs = Math.min(nextDelayMs * 2, options.maxDelayMs);
    }
  }
}

@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  private readonly pgPool: Pool;

  constructor(configService: ConfigService) {
    const connectionString = configService.getOrThrow<string>('DATABASE_URL');
    const poolSize = configService.get<number>('DATABASE_POOL_SIZE', 10);
    const nodeEnvironment =
      configService.get<string>('NODE_ENV') ?? process.env.NODE_ENV;
    const target = assertIsolatedTestDatabase(
      connectionString,
      nodeEnvironment,
    );
    const configuredSearchPath = target.schema
      ? `-c search_path=${target.schema}`
      : undefined;

    const pool = new Pool({
      connectionString,
      connectionTimeoutMillis: 5_000,
      idleTimeoutMillis: 30_000,
      max: poolSize,
      allowExitOnIdle: true,
      // PrismaPg aplica `schema` ao ORM, mas SQL bruto segue o search_path da
      // conexao. Os dois precisam apontar ao mesmo schema em qualquer ambiente;
      // caso contrario locks, fences e invariantes podem atingir outro schema
      // enquanto o CRUD usa o schema configurado.
      ...(configuredSearchPath ? { options: configuredSearchPath } : {}),
    });

    const adapter = new PrismaPg(pool, {
      disposeExternalPool: false,
      ...(target.schema ? { schema: target.schema } : {}),
    });

    super({
      adapter,
    });

    this.pgPool = pool;
  }

  async onModuleInit() {
    await waitForDatabaseReadiness(async () => {
      await this.$connect();
      await this.$queryRaw`SELECT 1`;
    }, DATABASE_READINESS_POLICY);
  }

  async onModuleDestroy() {
    try {
      await this.$disconnect();
    } finally {
      // Mesmo quando Prisma rejeita durante o shutdown, o pool externo ainda
      // precisa receber seu sinal de encerramento. Um driver realmente travado
      // continua protegido pelo watchdog global do processo.
      await this.pgPool.end();
    }
  }
}
