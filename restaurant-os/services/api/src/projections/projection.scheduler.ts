import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { BackgroundJobLeaseExecutionContext } from '../background-jobs/background-job-lease.service';
import { shouldRunProjectionScheduler } from '../config/runtime-flags';
import { ProjectionRegistry } from './projection-registry.service';
import { ProjectionRunner, type CatchUpResult } from './projection.runner';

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
      2000,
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
          applied += result.applied;
        } catch (error) {
          // Perda de ownership nao e uma falha local da projecao: interrompe o
          // tick inteiro para que BullMQ aplique retry sob uma nova lease.
          options.execution?.signal.throwIfAborted();
          failures.push(projection.name);
          const message =
            error instanceof Error ? error.message : String(error);
          this.logger.error(
            `Catch-up falhou para "${projection.name}": ${message}`,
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
}
