import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { shouldRunLoadMonitor } from '../config/runtime-flags';
import { LoadMonitorService } from './load-monitor.service';

/**
 * Worker da Fase 3: captura snapshots de carga/risco por filial em intervalo.
 * Mesmo padrão de OutboxService/DeadlineMonitor: setInterval, unref,
 * reentrância protegida, fora do caminho crítico.
 */
@Injectable()
export class LoadMonitor implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(LoadMonitor.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly configService: ConfigService,
    private readonly loadMonitor: LoadMonitorService,
  ) {}

  onModuleInit() {
    if (!shouldRunLoadMonitor(this.configService)) {
      this.logger.log('Load monitor inline desabilitado ou delegado a fila');
      return;
    }
    const intervalMs = this.configService.get<number>(
      'LOAD_MONITOR_INTERVAL_MS',
      15_000,
    );
    this.timer = setInterval(() => void this.tick(), intervalMs);
    this.timer.unref?.();
    this.logger.log(`Load monitor ativo (intervalo=${intervalMs}ms)`);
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
      await this.loadMonitor.tick();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Load tick falhou: ${message}`);
    } finally {
      this.running = false;
    }
  }
}
