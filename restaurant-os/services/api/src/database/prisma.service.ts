import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { AsyncLocalStorage } from 'node:async_hooks';
import { Pool } from 'pg';
import { assertIsolatedTestDatabase } from './test-database.guard';
import { TenantContextService } from './tenant-context.service';
import {
  createTenantGuardExtension,
  loadTenantScopedModels,
  resolveTenantGuardMode,
} from './tenant-guard.extension';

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

type AmbientTransaction = {
  tx: Prisma.TransactionClient;
  afterCommit: Array<() => void | Promise<void>>;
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

/**
 * Propriedades que pertencem ao serviço Nest (ciclo de vida, pool) e devem
 * resolver na instância base — todo o resto (delegates de modelo, $transaction,
 * $queryRaw…) é roteado para o client ESTENDIDO com o tenant-guard, para que
 * nenhum call site escape do enforcement sem mudar uma linha de consumidor.
 */
const SERVICE_OWN_PROPS = new Set<string | symbol>([
  'constructor',
  'onModuleInit',
  'onModuleDestroy',
  'probeReadiness',
  'pgPool',
  'tenantContext',
  'transactionContext',
  'runWithTransaction',
  'deferAfterCommit',
  'deferAfterCommitIfActive',
]);

@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  private readonly pgPool: Pool;
  private readonly tenantContext: TenantContextService;
  /**
   * Unidade de trabalho ambiente usada exclusivamente por comandos críticos.
   * Serviços legados ainda abrem `$transaction` e acessam `PrismaService`
   * diretamente; dentro do kernel, ambos precisam apontar para o MESMO tx que
   * contém journal, efeito, audit e outbox.
   */
  private readonly transactionContext =
    new AsyncLocalStorage<AmbientTransaction>();

  constructor(
    configService: ConfigService,
    tenantContext: TenantContextService = new TenantContextService(),
  ) {
    const connectionString = configService.getOrThrow<string>('DATABASE_URL');
    const poolSize = configService.get<number>('DATABASE_POOL_SIZE', 10);
    const nodeEnvironment =
      configService.get<string>('NODE_ENV') ?? process.env.NODE_ENV;
    const target = assertIsolatedTestDatabase(
      connectionString,
      nodeEnvironment,
    );
    // Teto de tempo por statement. Sem ele o padrao do PostgreSQL e ZERO — sem
    // limite — e uma query patologica segura um slot de um pool de 10
    // indefinidamente. Como /health/ready usa o mesmo pool, a saturacao derruba
    // o healthcheck, o Railway reinicia, a query e reexecutada, e o restart nao
    // converge. Jobs que precisam de mais tempo elevam o valor por transacao
    // (`SET LOCAL statement_timeout`), como retention e impact ja fazem.
    const statementTimeoutMs = configService.get<number>(
      'DATABASE_STATEMENT_TIMEOUT_MS',
      10_000,
    );
    const connectionOptions = [
      target.schema ? `-c search_path=${target.schema}` : null,
      statementTimeoutMs > 0
        ? `-c statement_timeout=${statementTimeoutMs}`
        : null,
    ]
      .filter(Boolean)
      .join(' ');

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
      ...(connectionOptions ? { options: connectionOptions } : {}),
    });

    const adapter = new PrismaPg(pool, {
      disposeExternalPool: false,
      ...(target.schema ? { schema: target.schema } : {}),
    });

    super({
      adapter,
    });

    this.pgPool = pool;
    this.tenantContext = tenantContext;

    // $extends devolve um client NOVO — não dá para aplicar in-place. O Proxy
    // preserva o tipo/DI do PrismaService e redireciona o acesso a dados para
    // o client estendido; specs que fazem `new PrismaService(config)` seguem
    // funcionando (o guard fica inerte sem contexto de tenant).
    const mode = resolveTenantGuardMode(
      configService.get<string>('TENANT_GUARD_MODE'),
      nodeEnvironment,
    );
    const extended = (mode === 'off'
      ? this
      : this.$extends(
          createTenantGuardExtension({
            tenantContext,
            mode,
            scopedModels: loadTenantScopedModels(),
          }),
        )) as unknown as Record<string | symbol, unknown>;

    return new Proxy(this, {
      get(target, prop, receiver) {
        if (SERVICE_OWN_PROPS.has(prop)) {
          return Reflect.get(target, prop, receiver);
        }

        const ambient = target.transactionContext.getStore();
        if (ambient) {
          if (prop === '$transaction') {
            return (operation: unknown) => {
              if (typeof operation !== 'function') {
                throw new Error(
                  'IDEMPOTENT_AMBIENT_TRANSACTION_REQUIRES_CALLBACK',
                );
              }
              return (operation as (tx: Prisma.TransactionClient) => unknown)(
                ambient.tx,
              );
            };
          }
          const transactionValue = (
            ambient.tx as unknown as Record<string | symbol, unknown>
          )[prop];
          if (typeof transactionValue !== 'undefined') {
            return typeof transactionValue === 'function'
              ? (transactionValue as (...args: unknown[]) => unknown).bind(
                  ambient.tx,
                )
              : transactionValue;
          }
        }

        if (typeof extended[prop] === 'undefined') {
          return Reflect.get(target, prop, receiver);
        }
        const value = extended[prop];
        return typeof value === 'function'
          ? (value as (...args: unknown[]) => unknown).bind(extended)
          : value;
      },
    });
  }

  runWithTransaction<TResult>(
    tx: Prisma.TransactionClient,
    operation: () => Promise<TResult>,
    afterCommit: Array<() => void | Promise<void>> = [],
  ): Promise<TResult> {
    return this.transactionContext.run({ tx, afterCommit }, operation);
  }

  /** Agenda notificações/processos que só podem começar depois do COMMIT. */
  deferAfterCommit(operation: () => void | Promise<void>): void {
    const ambient = this.transactionContext.getStore();
    if (ambient) {
      ambient.afterCommit.push(operation);
      return;
    }
    void Promise.resolve()
      .then(operation)
      .catch(() => undefined);
  }

  /**
   * Permite que portas não persistentes adiem o efeito sem alterar seu
   * comportamento quando não existe uma unidade de trabalho ambiente.
   */
  deferAfterCommitIfActive(operation: () => void | Promise<void>): boolean {
    const ambient = this.transactionContext.getStore();
    if (!ambient) return false;
    ambient.afterCommit.push(operation);
    return true;
  }

  async onModuleInit() {
    await this.tenantContext.runWithSystemScope(
      {
        name: 'database-bootstrap',
        owner: 'PrismaService.onModuleInit',
        reason: 'Validar conexão PostgreSQL antes de aceitar tráfego',
      },
      () =>
        waitForDatabaseReadiness(async () => {
          await this.$connect();
          await this.$queryRaw`SELECT 1`;
        }, DATABASE_READINESS_POLICY),
    );
  }

  /** Readiness global explícita; não expõe `$queryRaw` sem escopo ao caller. */
  async probeReadiness() {
    return this.tenantContext.runWithSystemScope(
      {
        name: 'health-readiness',
        owner: 'PrismaService.probeReadiness',
        reason: 'Confirmar disponibilidade do banco no healthcheck interno',
      },
      () => this.$queryRaw`SELECT 1`,
    );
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
