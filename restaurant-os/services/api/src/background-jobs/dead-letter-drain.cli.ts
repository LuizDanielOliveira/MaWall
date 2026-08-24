import 'dotenv/config';
import { ConfigService } from '@nestjs/config';
import { Queue } from 'bullmq';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import {
  TenantContextService,
  type SystemScopeRequest,
} from '../database/tenant-context.service';
import { BackgroundDeadLetterResolutionStore } from './background-dead-letter-resolution.store';
import { allBackgroundSourceQueueNames } from './background-job-topology';
import { BackgroundJobsService } from './background-jobs.service';
import {
  BACKGROUND_DLQ_NAME,
  BackgroundJobName,
  DeadLetterDiscardCategory,
  type BackgroundSourceQueueName,
} from './background-jobs.types';
import { backgroundJobsRedisOps } from './redis-ops';
import {
  consolidateDrainJournal,
  createDrainCampaignConfig,
  DeadLetterDrainRunner,
  DRAIN_DLQ_STATES,
  drainConfigFromJournal,
  type DrainCampaignConfig,
  type DrainInventorySource,
  type DrainPolicy,
} from './dead-letter-drain.runner';
import { FileDrainJournal } from './dead-letter-drain.journal';
import {
  assertAlignedDlqDrainTargets,
  assertConfirmedDlqDrainDatabaseHost,
  assertConfirmedDlqDrainHost,
  assertSafeDlqDrainDatabaseTarget,
  assertSafeDlqDrainTarget,
  resolveDlqDrainDatabaseTarget,
  resolveDlqDrainTarget,
} from './dlq-drain-target-gate';

/**
 * CLI de campanha de drenagem da DLQ.
 *
 *   pnpm --filter api dlq:drain inventory --source-job=outbox.relay \
 *     --reason="..." --actor-tenant=... --requested-by=... \
 *     --journal=./inventario.jsonl
 *
 *   pnpm --filter api dlq:drain drain ... --journal=./execucao.jsonl \
 *     [--execute=true --confirm-host=<host> --confirm-db-host=<host>]
 *   pnpm --filter api dlq:drain resume --journal=./execucao.jsonl \
 *     --confirm-host=<host> --confirm-db-host=<host>
 *   pnpm --filter api dlq:drain report --journal=./execucao.jsonl
 *
 * Um journal por campanha: inventory/drain recusam --journal ja usado por
 * outra campanha (o header do arquivo e a identidade dela). Apenas resume e
 * report apontam para o arquivo de uma campanha existente.
 *
 * Seguranca em camadas, todas obrigatorias:
 * - DRY-RUN E O PADRAO: sem --execute=true nada e escrito, em nenhum host.
 * - Gate de alvo (mesmo padrao do reset-target-gate): Redis remoto exige
 *   ALLOW_REMOTE_DLQ_DRAIN=DLQ_DRAIN_REMOTE_REDIS no ambiente, e o modo
 *   executavel exige --confirm-host com o host EFETIVO da conexao.
 * - Gate do Postgres no modo executavel: o journal duravel de resolucao e a
 *   auditoria (base do ALREADY_RESOLVED e da idempotencia entre atores) sao
 *   gravados no DATABASE_URL — host remoto exige
 *   ALLOW_REMOTE_DLQ_DRAIN_DB=DLQ_DRAIN_REMOTE_POSTGRES e --confirm-db-host
 *   com o host efetivo; alvo assimetrico (Redis remoto + Postgres local ou
 *   vice-versa) e recusado sem ALLOW_SPLIT_DLQ_DRAIN_TARGETS.
 * - Kill switches do runtime continuam valendo: sem
 *   BACKGROUND_JOBS_{REDRIVE,DISCARD}_ENABLED=true o motor de lote recusa.
 * - Nenhum caminho de escrita novo: cada grupo passa pelo MESMO
 *   resolveDeadLetter (lock, fence, journal Prisma e auditoria por grupo).
 */

type ParsedArguments = {
  command: string;
  options: Map<string, string>;
};

/**
 * TEN-01 — a campanha roda FORA de requisicao HTTP, e com o tenant guard em
 * enforce nenhuma escrita anda sem TenantScope/SystemScope ativo. O diario
 * duravel de resolucao e a auditoria por grupo sao modelos tenant-scoped: sem
 * escopo declarado, CADA grupo falha e a campanha termina com
 * `removedDeadLetterCount: 0` e um punhado de "Falha nao classificada".
 *
 * Medido em producao em 24/08/2026: 71.347 envelopes varridos, 71.347 falhas,
 * zero removidos — a campanha inteira recusada, um grupo de cada vez, com a
 * mesma impressao digital. O CLI de retencao ja carregava esta licao no
 * cabecalho; este nao. O escopo e administrativo e nominal, como o de la.
 */
export const DLQ_DRAIN_SYSTEM_SCOPE = {
  name: 'dlq-drain-campaign',
  owner: 'DeadLetterDrainCli.main',
  reason:
    'Executar campanha autorizada de inventario e disposicao da fila de mortos (diario duravel e auditoria por grupo) via CLI operado por humano',
} as const satisfies SystemScopeRequest;

/**
 * Costura minima para a prova existir: o `main` monta a infraestrutura real e
 * nao da para injeta-la sem reescrever o CLI, mas o ATO que importa — abrir o
 * escopo nomeado antes de qualquer trabalho — cabe aqui e e testavel sozinho.
 */
export function runDrainWithinSystemScope<T>(
  tenantContext: Pick<TenantContextService, 'runWithSystemScope'>,
  command: string,
  work: () => Promise<T>,
): Promise<T> {
  return tenantContext.runWithSystemScope(
    { ...DLQ_DRAIN_SYSTEM_SCOPE, subject: command },
    work,
  );
}

/**
 * A costura de teste do CLI. O defeito medido em 24/08/2026 nao morava no
 * involucro do escopo — morava AQUI, no despacho que decide o que roda dentro
 * dele. Provar o involucro sozinho deixava passar reverter esta linha; com a
 * infra injetavel, uma prova dirige o comando real e observa o escopo ATIVO no
 * instante em que o runner toca a infraestrutura. Mesmo padrao do CLI de
 * retencao.
 */
export async function runDrainCli(
  argv: string[],
  createInfra: (execute: boolean) => Promise<DrainInfra> = createDrainInfra,
): Promise<void> {
  const args = parseArguments(argv);

  if (args.command === 'report') {
    const journal = new FileDrainJournal(required(args, 'journal'));
    print(consolidateDrainJournal(journal.readAll()));
    return;
  }

  const target = resolveDlqDrainTarget(process.env);
  assertSafeDlqDrainTarget(target, process.env);

  const execute =
    args.command === 'resume' || optional(args, 'execute') === 'true';
  if (execute) {
    assertConfirmedDlqDrainHost(target, optional(args, 'confirm-host'));
    const databaseTarget = resolveDlqDrainDatabaseTarget(process.env);
    assertSafeDlqDrainDatabaseTarget(databaseTarget, process.env);
    assertAlignedDlqDrainTargets(target, databaseTarget, process.env);
    assertConfirmedDlqDrainDatabaseHost(
      databaseTarget,
      optional(args, 'confirm-db-host'),
    );
  }

  const journalPath = required(args, 'journal');
  const journal = new FileDrainJournal(journalPath);

  let config: DrainCampaignConfig;
  if (args.command === 'resume') {
    config = drainConfigFromJournal(journal.readAll());
    if (config.mode !== 'execute') {
      throw new Error('resume so se aplica a campanhas em modo execute');
    }
  } else if (args.command === 'inventory' || args.command === 'drain') {
    config = createDrainCampaignConfig({
      mode: args.command === 'drain' && execute ? 'execute' : 'dry-run',
      scope: {
        sourceJobName: parseSourceJob(required(args, 'source-job')),
        sourceQueue: parseSourceQueue(optional(args, 'source-queue')),
        attempts: parseAttempts(optional(args, 'attempts')),
      },
      policy: parsePolicy(args),
      reason: required(args, 'reason'),
      actor: {
        tenantId: required(args, 'actor-tenant'),
        branchId: null,
        userId: required(args, 'requested-by'),
      },
      windowSize: parseWindow(optional(args, 'window')),
      classifier: {
        maxSlotAgeMs: parseHoursMs(optional(args, 'max-slot-age-hours')),
        maxReplayAgeMs: parseDaysMs(optional(args, 'max-replay-age-days')),
      },
      queuePrefix: queuePrefix(),
    });
  } else {
    throw new Error(
      `Comando desconhecido ${args.command}. Use inventory, drain, resume ou report.`,
    );
  }

  const infra = await createInfra(config.mode === 'execute');
  try {
    const runner = new DeadLetterDrainRunner(config, {
      executor: infra.service,
      inventory: infra.inventory,
      fence: infra.fence,
      journal,
    });
    const report = await runDrainWithinSystemScope(
      infra.tenantContext,
      args.command,
      () => (args.command === 'resume' ? runner.resume() : runner.run()),
    );
    print(report);
    if (report.mode === 'dry-run') {
      process.stderr.write(
        '[dlq-drain] DRY-RUN: nenhuma escrita foi feita. Para executar: ' +
          '--execute=true --confirm-host=<host efetivo>.\n',
      );
    }
  } finally {
    await infra.close();
  }
}

export interface DrainInfra {
  service: BackgroundJobsService;
  inventory: DrainInventorySource;
  fence: ReturnType<typeof backgroundJobsRedisOps> | null;
  /** O MESMO contexto que entrou no PrismaService: quem instala o guard e
   * quem abre o escopo tem de ser um so, senao o escopo aberto aqui nao e o
   * escopo que a extensao consulta la. */
  tenantContext: TenantContextService;
  close(): Promise<void>;
}

/**
 * Monta o BackgroundJobsService REAL sem subir a API: as filas sao criadas
 * aqui e injetadas pelo mesmo shim de internals que os testes do motor de
 * lote usam. De proposito NAO chamamos onModuleInit: o CLI nunca sincroniza
 * schedulers nem sobe worker — so opera a DLQ.
 */
async function createDrainInfra(execute: boolean): Promise<DrainInfra> {
  const config = new ConfigService(process.env);
  const tenantContext = new TenantContextService(config);
  const prisma = new PrismaService(config, tenantContext);
  await prisma.onModuleInit();
  const resolutions = new BackgroundDeadLetterResolutionStore(
    prisma,
    new AuditLogService(prisma),
  );

  const connection = redisConnectionOptions();
  const prefix = queuePrefix();
  const queues = new Map(
    allBackgroundSourceQueueNames().map(
      (name) => [name, new Queue(name, { connection, prefix })] as const,
    ),
  );
  const deadLetterQueue = new Queue(BACKGROUND_DLQ_NAME, {
    connection,
    prefix,
  });

  const observabilityStub = {
    status: () => ({ ready: true }),
    refreshNow: () => Promise.resolve(undefined),
    markNotApplicable: () => undefined,
    shutdown: () => Promise.resolve(undefined),
  };

  const forcedConfig = new ConfigService({
    ...process.env,
    BACKGROUND_JOBS_MODE: 'queue',
    BACKGROUND_JOBS_ROLE: 'api',
  });
  const service = new BackgroundJobsService(
    forcedConfig,
    {} as never,
    observabilityStub as never,
    resolutions,
  );
  const internals = service as unknown as {
    producerState: string;
    producerQueue: unknown;
    producerQueues: Map<string, unknown>;
    deadLetterQueue: unknown;
  };
  internals.producerState = 'up';
  internals.producerQueue = queues.get('background-critical-v1') ?? null;
  for (const [name, queue] of queues) {
    internals.producerQueues.set(name, queue);
  }
  internals.deadLetterQueue = deadLetterQueue;

  const inventory: DrainInventorySource = {
    page: async (start, end) => {
      const jobs = await deadLetterQueue.getJobs(
        [...DRAIN_DLQ_STATES],
        start,
        end,
        true,
      );
      return jobs
        .filter((job) => job?.id)
        .map((job) => ({ id: String(job.id), data: job.data as unknown }));
    },
  };

  const fence = execute
    ? backgroundJobsRedisOps(await deadLetterQueue.client)
    : null;

  return {
    service,
    inventory,
    fence,
    tenantContext,
    close: async () => {
      await Promise.allSettled([
        ...[...queues.values()].map((queue) => queue.close()),
        deadLetterQueue.close(),
        prisma.onModuleDestroy(),
      ]);
    },
  };
}

function redisConnectionOptions() {
  const redisUrl = (process.env.REDIS_URL ?? '').trim();
  const base = {
    connectTimeout: 2_000,
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
  };
  if (!redisUrl) {
    return {
      ...base,
      host: process.env.REDIS_HOST ?? 'localhost',
      port: Number(process.env.REDIS_PORT ?? 6379),
    };
  }
  const parsed = new URL(redisUrl);
  const database = parsed.pathname.replace(/^\//, '');
  return {
    ...base,
    host: parsed.hostname,
    port: parsed.port ? Number(parsed.port) : 6379,
    ...(parsed.username
      ? { username: decodeURIComponent(parsed.username) }
      : {}),
    ...(parsed.password
      ? { password: decodeURIComponent(parsed.password) }
      : {}),
    ...(database ? { db: Number(database) } : {}),
    ...(parsed.protocol === 'rediss:' ? { tls: {} } : {}),
  };
}

function queuePrefix(): string {
  return (process.env.BACKGROUND_JOBS_QUEUE_PREFIX ?? 'restaurant-os').trim();
}

function parseArguments(values: string[]): ParsedArguments {
  const command = values[0]?.startsWith('--')
    ? 'inventory'
    : (values.shift() ?? 'inventory');
  const options = new Map<string, string>();
  for (const value of values) {
    if (!value.startsWith('--') || !value.includes('=')) {
      throw new Error(`Argumentos usam a sintaxe --nome=valor: ${value}`);
    }
    const separator = value.indexOf('=');
    const key = value.slice(2, separator);
    const optionValue = value.slice(separator + 1);
    if (!key || !optionValue) throw new Error(`Argumento invalido: ${value}`);
    if (options.has(key)) throw new Error(`Argumento duplicado: --${key}`);
    options.set(key, optionValue);
  }
  return { command, options };
}

function required(args: ParsedArguments, key: string): string {
  const value = args.options.get(key)?.trim();
  if (!value) throw new Error(`--${key}=... e obrigatorio`);
  return value;
}

function optional(args: ParsedArguments, key: string): string | null {
  return args.options.get(key)?.trim() || null;
}

function parseSourceJob(value: string): BackgroundJobName | 'unknown' {
  const names = new Set<string>([
    ...Object.values(BackgroundJobName),
    'unknown',
  ]);
  if (!names.has(value)) {
    throw new Error(
      `--source-job invalido: ${value}. Validos: ${[...names].join(', ')}`,
    );
  }
  return value as BackgroundJobName | 'unknown';
}

function parseSourceQueue(
  value: string | null,
): BackgroundSourceQueueName | null {
  if (!value) return null;
  const names = new Set<string>(allBackgroundSourceQueueNames());
  if (!names.has(value)) {
    throw new Error(
      `--source-queue invalida: ${value}. Validas: ${[...names].join(', ')}`,
    );
  }
  return value as BackgroundSourceQueueName;
}

function parseAttempts(value: string | null): number | null {
  if (!value) return null;
  if (!/^\d+$/.test(value)) {
    throw new Error(`--attempts deve ser inteiro, recebido ${value}`);
  }
  return Number(value);
}

function parseWindow(value: string | null): number | undefined {
  if (!value) return undefined;
  if (!/^\d+$/.test(value)) {
    throw new Error(`--window deve ser inteiro, recebido ${value}`);
  }
  return Number(value);
}

function parseHoursMs(value: string | null): number | undefined {
  if (!value) return undefined;
  if (!/^\d+$/.test(value)) {
    throw new Error(`--max-slot-age-hours deve ser inteiro, recebido ${value}`);
  }
  return Number(value) * 60 * 60 * 1_000;
}

function parseDaysMs(value: string | null): number | undefined {
  if (!value) return undefined;
  if (!/^\d+$/.test(value)) {
    throw new Error(
      `--max-replay-age-days deve ser inteiro, recebido ${value}`,
    );
  }
  return Number(value) * 24 * 60 * 60 * 1_000;
}

/**
 * Politica padrao 100% conservadora: TUDO em quarentena. Executar qualquer
 * coisa exige a decisao explicita do operador por classe, argumento a
 * argumento — nao existe "drenar tudo" implicito.
 */
function parsePolicy(args: ParsedArguments): DrainPolicy {
  const replaySafe = optional(args, 'replay-safe') ?? 'quarantine';
  const expired = optional(args, 'expired') ?? 'quarantine';
  const poison = optional(args, 'poison') ?? 'quarantine';
  if (replaySafe !== 'redrive' && replaySafe !== 'quarantine') {
    throw new Error('--replay-safe aceita redrive ou quarantine');
  }
  if (expired !== 'discard' && expired !== 'quarantine') {
    throw new Error('--expired aceita discard ou quarantine');
  }
  if (poison !== 'discard' && poison !== 'quarantine') {
    throw new Error('--poison aceita discard ou quarantine');
  }
  return {
    replaySafe,
    expired,
    poison,
    expiredCategory: parseCategory(
      optional(args, 'expired-category') ?? 'OBSOLETE_JOB',
    ),
    poisonCategory: optional(args, 'poison-category')
      ? parseCategory(required(args, 'poison-category'))
      : null,
  };
}

function parseCategory(value: string): DeadLetterDiscardCategory {
  const categories = Object.values(DeadLetterDiscardCategory) as string[];
  if (!categories.includes(value)) {
    throw new Error(
      `Categoria invalida: ${value}. Validas: ${categories.join(', ')}`,
    );
  }
  return value as DeadLetterDiscardCategory;
}

function print(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

/*
 * ENTRADA DE PROCESSO, NAO EFEITO DE IMPORT.
 *
 * Sem esta guarda, qualquer `import` deste arquivo EXECUTA a campanha: a spec
 * que so queria conferir o escopo de sistema disparava `main()` sem
 * argumentos, o catch marcava `process.exitCode = 1` e o jest saia vermelho
 * com 444 suites e 5.256 testes verdes — um processo reprovado por um modulo
 * que nao devia ter feito nada ao ser lido. O CLI de retencao ja usava esta
 * guarda; este passou a usar.
 */
/* istanbul ignore next -- entrada de processo; specs chamam as funcoes exportadas */
if (require.main === module) {
  runDrainCli(process.argv.slice(2)).catch((error: unknown) => {
    const message =
      error instanceof Error ? error.message : 'Erro desconhecido na drenagem';
    process.stderr.write(`[dlq-drain] ${message}\n`);
    process.exitCode = 1;
  });
}
