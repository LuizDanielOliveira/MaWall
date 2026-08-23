import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { AsyncLocalStorage } from 'node:async_hooks';
import { Pool } from 'pg';
import { assertIsolatedTestDatabase } from './test-database.guard';
import { internalError } from '../observability/safe-log';
import { TenantContextService } from './tenant-context.service';
import {
  createTenantGuardExtension,
  loadTenantScopedModels,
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

type PrismaTransactionInvoker = (
  ...args: [operation: unknown] | [operation: unknown, options: unknown]
) => unknown;

/**
 * Preserva as duas APIs de `$transaction`. Arrays seguem intocados; callbacks
 * recebem o mesmo client guardado que o Prisma forneceu e apenas registram esse
 * tx no contexto privado usado pelas sondas.
 */
export function createTenantGuardTransactionInvoker(
  transaction: PrismaTransactionInvoker,
  runWithProbeTransaction: (
    tx: Prisma.TransactionClient,
    operation: () => unknown,
  ) => unknown,
): PrismaTransactionInvoker {
  return (...args) => {
    const operation = args[0];
    if (typeof operation !== 'function') {
      return transaction(...args);
    }

    const guardedOperation = operation as (
      tx: Prisma.TransactionClient,
    ) => unknown;
    const wrappedOperation = (tx: Prisma.TransactionClient) =>
      runWithProbeTransaction(tx, () => guardedOperation(tx));
    return args.length === 1
      ? transaction(wrappedOperation)
      : transaction(wrappedOperation, args[1]);
  };
}

export type DatabaseObservabilityProbe = {
  databaseSizeBytes: number;
  serverConnectionsUsed: number;
  databaseConnectionsUsed: number;
  serverConnectionLimit: number;
  poolTotal: number;
  poolIdle: number;
  poolWaiting: number;
  poolLimit: number;
};

export class DatabaseStartupUnavailableError extends Error {
  constructor(maxAttempts: number) {
    super(
      `PostgreSQL indisponivel apos ${maxAttempts} tentativas de inicializacao.`,
    );
    this.name = 'DatabaseStartupUnavailableError';
  }
}

export class TenantGuardCanaryDatabaseScopeError extends Error {
  readonly code = 'TENANT_GUARD_CANARY_DATABASE_SCOPE_INVALID';

  constructor(readonly scopeIndex: number) {
    super(`TENANT_GUARD_CANARY_DATABASE_SCOPE_INVALID index=${scopeIndex}`);
    this.name = 'TenantGuardCanaryDatabaseScopeError';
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
  'probeDatabaseObservability',
  'databasePoolObservability',
  'pgPool',
  'tenantContext',
  'transactionContext',
  'runWithTransaction',
  'deferAfterCommit',
  'deferAfterCommitIfActive',
  'hasAmbientTransaction',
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
  /**
   * Client da transacao interativa visivel apenas pelas sondas do tenant guard.
   * O guard continua fechando a operacao do consumidor; esta referencia evita
   * que a validacao de FK consulte outra conexao e perca pais ainda sem commit.
   */
  private readonly tenantGuardProbeTransaction =
    new AsyncLocalStorage<Prisma.TransactionClient>();

  constructor(
    configService: ConfigService,
    /**
     * O contexto padrao nasce da MESMA porta de configuracao deste servico. Sem
     * o argumento, ele lia `process.env` direto enquanto o construtor abaixo
     * lia o `ConfigService` - dois leitores independentes do mesmo
     * TENANT_GUARD_MODE, livres para discordar.
     */
    tenantContext: TenantContextService = new TenantContextService(
      configService,
    ),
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
    // UM leitor decide se o guard existe. Antes este construtor resolvia
    // TENANT_GUARD_MODE por conta propria enquanto a policy do
    // TenantContextService resolvia de novo, por outra porta. Como `off` faz a
    // extensao NAO ser instalada, qualquer divergencia entregava um client sem
    // guard nenhum enquanto a policy do MESMO processo continuava respondendo
    // `enforce` a quem perguntasse (`shouldEnforce`, `guardDescriptor`) - sem
    // erro, sem log. Agora o modo vem do mesmo objeto que decide
    // observe/enforce em runtime: os dois leitores nao podem mais discordar.
    const mode = tenantContext.guardDescriptor().mode;
    const extended = (mode === 'off'
      ? this
      : this.$extends(
          createTenantGuardExtension({
            tenantContext,
            mode,
            scopedModels: loadTenantScopedModels(),
            probeClient: () =>
              this.tenantGuardProbeTransaction.getStore() ?? this,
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
                /*
                 * BATIZADO para o log poder dizer o que aconteceu.
                 *
                 * Este erro derrubou o "atribuir entrega" inteiro em producao
                 * e chegou ao log como `errorType="Error"` — indistinguivel de
                 * qualquer outro. `internalError` poe a sentinela em
                 * `error.name`, que o descritor seguro publica; a mensagem
                 * continua fora do log.
                 */
                throw internalError(
                  'IDEMPOTENT_AMBIENT_TRANSACTION_REQUIRES_CALLBACK',
                  'Dentro de uma transação ambiente, $transaction exige uma ' +
                    'função (a forma de lote não pode reusar o tx aberto).',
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

        if (prop === '$transaction') {
          const transaction = extended[prop];
          if (typeof transaction !== 'function') {
            return Reflect.get(target, prop, receiver);
          }
          return createTenantGuardTransactionInvoker(
            transaction.bind(extended) as PrismaTransactionInvoker,
            (tx, operation) =>
              target.tenantGuardProbeTransaction.run(tx, operation),
          );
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
    return this.tenantGuardProbeTransaction.run(tx, () =>
      this.transactionContext.run({ tx, afterCommit }, operation),
    );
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

  /**
   * "Existe uma transacao aberta em volta de mim?" — a pergunta que uma
   * chamada de REDE precisa poder fazer antes de sair.
   *
   * Existe por causa de uma regra que ate agora so vivia em comentario: comando
   * de dinheiro roda em duas fases, banco primeiro e provedor DEPOIS do commit
   * (ver `payments.controller.ts`). Um refactor que mova a fase 2 para dentro
   * da fase 1 nao quebra teste nenhum — ele segura a conexao do Postgres e a
   * trava da conta pelo tempo do timeout do PSP, e o sintoma aparece na hora do
   * rush, em producao, como esgotamento de pool.
   *
   * Com este predicado a regra vira assercao: quem fala com o provedor recusa
   * partir de dentro de uma unidade de trabalho, e o erro nomeia a fase errada
   * em vez de esperar a producao explicar.
   */
  hasAmbientTransaction(): boolean {
    return this.transactionContext.getStore() !== undefined;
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
    await this.tenantContext.runWithSystemScope(
      {
        name: 'database-bootstrap',
        owner: 'PrismaService.onModuleInit',
        reason: 'Validar ownership dos escopos do canario antes do trafego',
      },
      async () => {
        const scopes = this.tenantContext.canaryScopesForStartupValidation();
        for (const [index, scope] of scopes.entries()) {
          const tenant = await this.tenant.findUnique({
            where: { id: scope.tenantId },
            select: { id: true },
          });
          if (!tenant) throw new TenantGuardCanaryDatabaseScopeError(index);
          if (scope.branchId) {
            const branch = await this.branch.findFirst({
              where: { id: scope.branchId, tenantId: scope.tenantId },
              select: { id: true },
            });
            if (!branch) throw new TenantGuardCanaryDatabaseScopeError(index);
          }
        }
      },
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

  databasePoolObservability() {
    return {
      poolTotal: this.pgPool.totalCount,
      poolIdle: this.pgPool.idleCount,
      poolWaiting: this.pgPool.waitingCount,
      poolLimit: this.pgPool.options.max ?? 10,
    };
  }

  /**
   * Snapshot global, sem tenant nem texto SQL na resposta. O mesmo pool usado
   * pelo Prisma fornece total/idle/waiting; o PostgreSQL fornece tamanho e
   * saturacao do servidor. O caller nunca recebe DATABASE_URL ou nomes.
   */
  async probeDatabaseObservability(): Promise<DatabaseObservabilityProbe> {
    return this.tenantContext.runWithSystemScope(
      {
        name: 'database-observability',
        owner: 'PrismaService.probeDatabaseObservability',
        reason: 'Medir armazenamento e saturacao PostgreSQL para alertas',
      },
      async () => {
        const rows = await this.$queryRaw<
          Array<{
            databaseSizeBytes: number;
            serverConnectionsUsed: number;
            databaseConnectionsUsed: number;
            serverConnectionLimit: number;
          }>
        >(Prisma.sql`
          SELECT
            pg_database_size(current_database())::double precision AS "databaseSizeBytes",
            (SELECT count(*)::integer FROM pg_stat_activity) AS "serverConnectionsUsed",
            (
              SELECT count(*)::integer
              FROM pg_stat_activity
              WHERE datname = current_database()
            ) AS "databaseConnectionsUsed",
            current_setting('max_connections')::integer AS "serverConnectionLimit"
        `);
        const row = rows[0];
        if (!row) throw new Error('DATABASE_OBSERVABILITY_EMPTY');
        return {
          databaseSizeBytes: Number(row.databaseSizeBytes),
          serverConnectionsUsed: Number(row.serverConnectionsUsed),
          databaseConnectionsUsed: Number(row.databaseConnectionsUsed),
          serverConnectionLimit: Number(row.serverConnectionLimit),
          ...this.databasePoolObservability(),
        };
      },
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
