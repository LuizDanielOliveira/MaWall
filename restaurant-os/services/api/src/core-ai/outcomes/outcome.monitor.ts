import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OutcomeService } from './outcome.service';
import { AutopilotService } from '../actions/autopilot.service';

/**
 * Worker da Fase 8-B: avalia em intervalo o desfecho real das decisões do
 * briefing (janela 10–45min). Mesmo padrão do LoadMonitor: setInterval +
 * unref, reentrância protegida, 100% determinístico (nenhum LLM aqui).
 */
@Injectable()
export class OutcomeMonitor implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OutcomeMonitor.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly configService: ConfigService,
    private readonly outcomes: OutcomeService,
    private readonly autopilot: AutopilotService,
  ) {}

  onModuleInit() {
    const enabled =
      this.configService.get<string>('OUTCOME_MONITOR_ENABLED', 'auto') !==
      'false';
    if (!enabled) {
      this.logger.log('Outcome monitor desabilitado (flag)');
      return;
    }
    const intervalMs = this.configService.get<number>(
      'OUTCOME_MONITOR_INTERVAL_MS',
      5 * 60_000,
    );
    this.timer = setInterval(() => void this.tick(), intervalMs);
    this.timer.unref?.();
    setTimeout(() => void this.tick(), 30_000).unref?.();
    this.logger.log(`Outcome monitor ativo (intervalo=${intervalMs}ms)`);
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
      const written = await this.outcomes.tick();
      if (written > 0) {
        this.logger.log(`Desfechos avaliados: ${written} decisão(ões)`);
      }
      // Piloto automático (Degrau 2): executa ações LIGADAS pela filial.
      const executed = await this.autopilot.run();
      if (executed > 0) {
        this.logger.log(`Autopilot: ${executed} ação(ões) aplicada(s)`);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Outcome tick falhou: ${message}`);
    } finally {
      this.running = false;
    }
  }
}
