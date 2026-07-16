import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { shouldRunDeadlineMonitor } from '../config/runtime-flags';
import { safeErrorDescriptor } from '../observability/safe-log';
import { DeadlineService } from './deadline.service';

const MAX_DEADLINE_BACKOFF_MS = 60_000;

/**
 * Worker que varre prazos vencidos (Fase 3, parte do monitoramento). Mesmo
 * padrão do OutboxService/ProjectionScheduler: timer sem sobreposição, unref,
 * reentrância protegida e execução fora do caminho crítico.
 */
@Injectable()
export class DeadlineMonitor implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DeadlineMonitor.name);
  private timer: ReturnType<typeof setTimeout> | null = null;
  private active = false;
  private running = false;
  private intervalMs = 5_000;
  private consecutiveFailures = 0;
  private degradedSinceMs: number | null = null;

  constructor(
    private readonly configService: ConfigService,
    private readonly deadlineService: DeadlineService,
  ) {}

  onModuleInit() {
    if (!shouldRunDeadlineMonitor(this.configService)) {
      this.logger.log('Deadline monitor desabilitado (flag)');
      return;
    }
    this.intervalMs = this.configService.get<number>(
      'DEADLINE_MONITOR_INTERVAL_MS',
      5_000,
    );
    this.active = true;
    this.scheduleNext(this.intervalMs);
    this.logger.log(`Deadline monitor ativo (intervalo=${this.intervalMs}ms)`);
  }

  onModuleDestroy() {
    this.active = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.deadlineService.scanBreaches();
      this.recordRecovery();
    } catch (error) {
      this.recordFailure(error);
    } finally {
      this.running = false;
    }
  }

  private scheduleNext(delayMs: number): void {
    if (!this.active) return;
    this.timer = setTimeout(() => {
      void this.runScheduledTick();
    }, delayMs);
    this.timer.unref?.();
  }

  private async runScheduledTick(): Promise<void> {
    await this.tick();
    this.scheduleNext(this.retryDelayMs());
  }

  private recordFailure(error: unknown): void {
    if (this.consecutiveFailures === 0) {
      this.degradedSinceMs = Date.now();
    }
    this.consecutiveFailures += 1;
    this.logger.error(
      JSON.stringify({
        event: 'deadline_monitor_scan_failed',
        consecutiveFailures: this.consecutiveFailures,
        retryInMs: this.retryDelayMs(),
        ...safeErrorDescriptor(error),
      }),
    );
  }

  private recordRecovery(): void {
    if (this.consecutiveFailures === 0) return;
    const recoveredAt = Date.now();
    this.logger.log(
      JSON.stringify({
        event: 'deadline_monitor_scan_recovered',
        failedAttempts: this.consecutiveFailures,
        degradedForMs: Math.max(
          0,
          recoveredAt - (this.degradedSinceMs ?? recoveredAt),
        ),
      }),
    );
    this.consecutiveFailures = 0;
    this.degradedSinceMs = null;
  }

  private retryDelayMs(): number {
    if (this.consecutiveFailures === 0) return this.intervalMs;
    const exponent = Math.min(this.consecutiveFailures - 1, 10);
    return Math.min(
      Math.max(this.intervalMs, MAX_DEADLINE_BACKOFF_MS),
      this.intervalMs * 2 ** exponent,
    );
  }
}
