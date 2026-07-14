import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import { assertIsolatedTestDatabase } from './test-database.guard';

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
    await this.$connect();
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
