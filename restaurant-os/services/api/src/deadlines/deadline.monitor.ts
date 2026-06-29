import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { shouldRunDeadlineMonitor } from '../config/runtime-flags';
import { DeadlineService } from './deadline.service';

/**
 * Worker que varre prazos vencidos (Fase 3, parte do monitoramento). Mesmo
 * padrão do OutboxService/ProjectionScheduler: setInterval, unref, reentrância
 * protegida, fora do caminho crítico.
 */
@Injectable()
export class DeadlineMonitor implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DeadlineMonitor.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly configService: ConfigService,
    private readonly deadlineService: DeadlineService,
  ) {}

  onModuleInit() {
    if (!shouldRunDeadlineMonitor(this.configService)) {
      this.logger.log('Deadline monitor desabilitado (flag)');
      return;
    }
    const intervalMs = this.configService.get<number>(
      'DEADLINE_MONITOR_INTERVAL_MS',
      5_000,
    );
    this.timer = setInterval(() => void this.tick(), intervalMs);
    this.timer.unref?.();
    this.logger.log(`Deadline monitor ativo (intervalo=${intervalMs}ms)`);
  }

  onModuleDestroy() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.deadlineService.scanBreaches();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Deadline scan falhou: ${message}`);
    } finally {
      this.running = false;
    }
  }
}
