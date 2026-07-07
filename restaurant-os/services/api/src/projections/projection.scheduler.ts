import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { shouldRunProjectionScheduler } from '../config/runtime-flags';
import { ProjectionRegistry } from './projection-registry.service';
import { ProjectionRunner, type CatchUpResult } from './projection.runner';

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
  async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      for (const projection of this.registry.all()) {
        try {
          await this.runner.catchUp(projection);
        } catch (error) {
          const message =
            error instanceof Error ? error.message : String(error);
          this.logger.error(
            `Catch-up falhou para "${projection.name}": ${message}`,
          );
        }
      }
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
