import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { BackgroundJobLeaseExecutionContext } from '../background-jobs/background-job-lease.service';
import { shouldRunProjectionScheduler } from '../config/runtime-flags';
import { safeErrorDescriptor } from '../observability/safe-log';
import { ProjectionRegistry } from './projection-registry.service';
import { ProjectionRunner, type CatchUpResult } from './projection.runner';

const DEFAULT_SCHEDULER_INTERVAL_MS = 2_000;
const DATABASE_BACKOFF_BASE_MS = 5_000;
const DATABASE_BACKOFF_MAX_MS = 60_000;
const DATABASE_BACKOFF_JITTER_RATIO = 0.2;

const DATABASE_UNAVAILABLE_CODES = new Set([
  'P1000',
  'P1001',
  'P1002',
  'P1003',
  'P1017',
  'P2024',
  'P2037',
  '53300',
  '53400',
  '57P01',
  '57P02',
  '57P03',
  '58030',
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'EAI_AGAIN',
  'ENETUNREACH',
  'EHOSTUNREACH',
  'EPIPE',
]);

const DATABASE_UNAVAILABLE_ERROR_NAMES = new Set([
  'PrismaClientInitializationError',
  'PrismaClientRustPanicError',
]);

interface DatabaseOutageState {
  startedAtMs: number;
  consecutiveFailures: number;
  nextAttemptAtMs: number;
}

export interface ProjectionTickResult {
  projections: number;
  applied: number;
  failures: string[];
  skipped: boolean;
}

export class ProjectionCatchUpError extends Error {
  constructor(readonly projections: string[]) {
    super(`Projection catch-up failed: ${projections.join(', ')}`);
    this.name = 'ProjectionCatchUpError';
  }
}

/**
 * Reconhece apenas falhas de infraestrutura compartilhada. Erros de handler,
 * constraint ou payload continuam isolados por projecao e nao abrem o gate.
 */
export function isProjectionDatabaseUnavailable(error: unknown): boolean {
  const pending: unknown[] = [error];
  const visited = new Set<object>();
  for (let inspected = 0; inspected < 8 && pending.length > 0; inspected += 1) {
    const candidate = pending.shift();
    if (!candidate || typeof candidate !== 'object') continue;
    if (visited.has(candidate)) continue;
    visited.add(candidate);
    const record = candidate as {
      code?: unknown;
      originalCode?: unknown;
      name?: unknown;
      kind?: unknown;
      cause?: unknown;
      meta?: unknown;
    };
    const code =
      typeof record.code === 'string'
        ? record.code
        : typeof record.originalCode === 'string'
          ? record.originalCode
          : '';
    const name = typeof record.name === 'string' ? record.name : '';
    if (
      DATABASE_UNAVAILABLE_CODES.has(code) ||
      /^08[A-Z0-9]{3}$/.test(code) ||
      record.kind === 'ConnectionError' ||
      DATABASE_UNAVAILABLE_ERROR_NAMES.has(name)
    ) {
      return true;
    }

    pending.push(record.cause, projectionDriverErrorCause(record.meta));
  }
  return false;
}

function projectionDriverErrorCause(meta: unknown): unknown {
  if (!meta || typeof meta !== 'object') return undefined;
  const driverAdapterError = (meta as { driverAdapterError?: unknown })
    .driverAdapterError;
  if (!driverAdapterError || typeof driverAdapterError !== 'object') {
    return undefined;
  }
  return (driverAdapterError as { cause?: unknown }).cause;
}

function databaseRetryDelayMs(consecutiveFailures: number): number {
  const exponent = Math.min(Math.max(consecutiveFailures - 1, 0), 10);
  const bounded = Math.min(
    DATABASE_BACKOFF_BASE_MS * 2 ** exponent,
    DATABASE_BACKOFF_MAX_MS,
  );
  const jitter =
    1 +
    (Math.max(0, Math.min(1, Math.random())) * 2 - 1) *
      DATABASE_BACKOFF_JITTER_RATIO;
  return Math.max(1, Math.round(bounded * jitter));
}

/**
 * Worker que mantém os read models vivos: a cada intervalo, faz catch-up de
 * todas as projeções registradas a partir do event store. Roda FORA do caminho
 * crítico (mesmo padrão de OutboxService/alerts-engine) — nunca bloqueia
 * comandos. Se uma projeção falha, loga e segue; as outras não são afetadas.
 */
@Injectable()
export class ProjectionScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ProjectionScheduler.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private databaseOutage: DatabaseOutageState | null = null;
  private readonly unverifiedProjections = new Set<string>();

  constructor(
    private readonly configService: ConfigService,
    private readonly registry: ProjectionRegistry,
    private readonly runner: ProjectionRunner,
  ) {}

  onModuleInit() {
    if (!shouldRunProjectionScheduler(this.configService)) {
      this.logger.log('Projection scheduler desabilitado (flag)');
      return;
    }

    const intervalMs = this.configService.get<number>(
      'PROJECTIONS_SCHEDULER_INTERVAL_MS',
      DEFAULT_SCHEDULER_INTERVAL_MS,
    );

    this.timer = setInterval(() => {
      void this.tick();
    }, intervalMs);
    this.timer.unref?.();

    this.logger.log(`Projection scheduler ativo (intervalo=${intervalMs}ms)`);
  }

  onModuleDestroy() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /** Catch-up de todas as projeções; reentrância protegida por flag. */
  async tick(
    options: {
      throwOnFailure?: boolean;
      execution?: BackgroundJobLeaseExecutionContext;
    } = {},
  ): Promise<ProjectionTickResult> {
    if (this.running) {
      return { projections: 0, applied: 0, failures: [], skipped: true };
    }
    if (
      !options.throwOnFailure &&
      !options.execution &&
      this.databaseOutage &&
      Date.now() < this.databaseOutage.nextAttemptAtMs
    ) {
      return { projections: 0, applied: 0, failures: [], skipped: true };
    }
    this.running = true;
    let projections = 0;
    let applied = 0;
    const failures: string[] = [];
    try {
      for (const projection of this.registry.all()) {
        options.execution?.signal.throwIfAborted();
        projections += 1;
        try {
          const result = await this.runner.catchUp(
            projection,
            undefined,
            options.execution,
          );
          this.recordDatabaseRecovery();
          applied += result.applied;
          if (
            result.repairRequired &&
            !this.unverifiedProjections.has(projection.name)
          ) {
            this.unverifiedProjections.add(projection.name);
            this.logger.warn(
              JSON.stringify({
                event: 'projection_repair_required',
                projection: projection.name,
                reason:
                  'Legacy checkpoint has no complete application receipts; explicit maintenance rebuild required',
              }),
            );
          } else if (!result.repairRequired) {
            this.unverifiedProjections.delete(projection.name);
          }
        } catch (error) {
          // Perda de ownership nao e uma falha local da projecao: interrompe o
          // tick inteiro para que BullMQ aplique retry sob uma nova lease.
          options.execution?.signal.throwIfAborted();
          failures.push(projection.name);
          if (isProjectionDatabaseUnavailable(error)) {
            this.recordDatabaseUnavailable(error);
            // Todas as projecoes usam o mesmo pool/checkpoint. Continuar esta
            // rodada repetiria a mesma falha e multiplicaria os logs.
            break;
          }

          // Uma falha nao sistemica prova que a transacao chegou ao banco.
          this.recordDatabaseRecovery();
          this.logger.error(
            JSON.stringify({
              event: 'projection_catch_up_failed',
              projection: projection.name,
              ...safeErrorDescriptor(error),
            }),
          );
        }
      }

      if (options.throwOnFailure && failures.length > 0) {
        throw new ProjectionCatchUpError(failures);
      }

      return { projections, applied, failures, skipped: false };
    } finally {
      this.running = false;
    }
  }

  /** Comando operacional do plano: rebuild de uma projeção pelo nome. */
  async rebuild(name: string): Promise<CatchUpResult> {
    const projection = this.registry.get(name);
    if (!projection) {
      throw new Error(`Projeção desconhecida: ${name}`);
    }
    return this.runner.rebuild(projection);
  }

  private recordDatabaseUnavailable(error: unknown) {
    const now = Date.now();
    const firstFailure = this.databaseOutage === null;
    const consecutiveFailures =
      (this.databaseOutage?.consecutiveFailures ?? 0) + 1;
    const retryDelayMs = databaseRetryDelayMs(consecutiveFailures);

    this.databaseOutage = {
      startedAtMs: this.databaseOutage?.startedAtMs ?? now,
      consecutiveFailures,
      nextAttemptAtMs: now + retryDelayMs,
    };

    // Registra somente a transicao para indisponivel. Novas tentativas seguem
    // backoff silencioso ate a recuperacao, evitando tempestade de logs.
    if (firstFailure) {
      this.logger.error(
        JSON.stringify({
          event: 'projection_database_unavailable',
          retryDelayMs,
          ...safeErrorDescriptor(error),
        }),
      );
    }
  }

  private recordDatabaseRecovery() {
    if (!this.databaseOutage) return;
    const outage = this.databaseOutage;
    this.databaseOutage = null;
    this.logger.log(
      JSON.stringify({
        event: 'projection_database_recovered',
        outageDurationMs: Math.max(0, Date.now() - outage.startedAtMs),
        failedAttempts: outage.consecutiveFailures,
      }),
    );
  }
}
