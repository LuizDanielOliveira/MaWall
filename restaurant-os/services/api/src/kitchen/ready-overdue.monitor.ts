import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { shouldRunReadyOverdueMonitor } from '../config/runtime-flags';
import { TenantContextService } from '../database/tenant-context.service';
import { safeErrorDescriptor } from '../observability/safe-log';
import { ReadyOverdueWatchService } from './ready-overdue-watch.service';

const MAX_READY_OVERDUE_BACKOFF_MS = 5 * 60_000;

/**
 * O VIGIA DO PRONTO VENCIDO NO TIMER INLINE (pronto pelo tempo, 15/11/2026).
 *
 * So existe para desenvolvimento sem Redis (`legacyTimers`): em producao, e
 * em todo processo de papel `worker`, quem roda e o job de fila
 * `kitchen.ready-overdue.scan` e este timer nem nasce. Mesmo padrao do
 * `DeadlineMonitor`: timer sem sobreposicao, `unref`, reentrancia protegida e
 * recuo exponencial depois de falha.
 *
 * O tique entra num escopo de sistema PROPRIO (`ready-overdue-inline`): sem
 * job nao ha escopo para emprestar, e sob `enforce` a eleicao global morreria
 * na primeira consulta. O trabalho e o mesmo do job, sem lease (um processo
 * so, em desenvolvimento).
 */
@Injectable()
export class ReadyOverdueMonitor implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ReadyOverdueMonitor.name);
  private timer: ReturnType<typeof setTimeout> | null = null;
  private active = false;
  private running = false;
  private intervalMs = 30_000;
  private consecutiveFailures = 0;
  private degradedSinceMs: number | null = null;

  constructor(
    private readonly configService: ConfigService,
    private readonly watch: ReadyOverdueWatchService,
    private readonly tenantContext: TenantContextService,
  ) {}

  onModuleInit() {
    if (!shouldRunReadyOverdueMonitor(this.configService)) {
      this.logger.log(
        'Vigia do pronto vencido inline desabilitado ou delegado a fila',
      );
      return;
    }
    const configured = Number(
      this.configService.get<number>('READY_OVERDUE_SCAN_INTERVAL_MS', 30_000),
    );
    this.intervalMs =
      Number.isFinite(configured) && configured > 0 ? configured : 30_000;
    this.active = true;
    this.scheduleNext(this.intervalMs);
    this.logger.log(
      `Vigia do pronto vencido inline ativo (intervalo=${this.intervalMs}ms)`,
    );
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
      await this.tenantContext.runWithSystemScope(
        {
          name: 'ready-overdue-inline',
          owner: 'ReadyOverdueMonitor.tick',
          reason:
            'Vigiar o pronto vencido da frota no timer inline de desenvolvimento',
        },
        () => this.watch.scan(new Date()),
      );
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
        event: 'ready_overdue_monitor_scan_failed',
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
        event: 'ready_overdue_monitor_scan_recovered',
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
      Math.max(this.intervalMs, MAX_READY_OVERDUE_BACKOFF_MS),
      this.intervalMs * 2 ** exponent,
    );
  }
}
