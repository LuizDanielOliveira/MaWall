import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../database/prisma.service';
import { PatternService } from './pattern.service';
import { ForecastService } from './forecast.service';
import { ForecastAccuracyService } from './forecast-accuracy.service';
import { MenuIntelService } from '../menu/menu-intel.service';
import { DemandService } from '../stock/demand.service';
import { BanditService } from '../learning/bandit.service';
import { LeaderLockService } from '../common/leader-lock.service';

/**
 * Worker da Fase 8-A: recalcula o perfil operacional e a previsão de ocupação
 * por filial em intervalo. Mesmo padrão do LoadMonitor/DeadlineMonitor:
 * setInterval + unref, reentrância protegida, fora do caminho crítico e
 * 100% determinístico (nenhuma chamada a LLM aqui).
 */
@Injectable()
export class PatternMonitor implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PatternMonitor.name);
  private bootTimer: NodeJS.Timeout | null = null;
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly configService: ConfigService,
    private readonly prisma: PrismaService,
    private readonly patterns: PatternService,
    private readonly forecast: ForecastService,
    private readonly forecastAccuracy: ForecastAccuracyService,
    private readonly menu: MenuIntelService,
    private readonly demand: DemandService,
    private readonly bandit: BanditService,
    private readonly leaderLock: LeaderLockService,
  ) {}

  onModuleInit() {
    const enabled =
      this.configService.get<string>('PATTERN_MONITOR_ENABLED', 'auto') !==
      'false';
    if (!enabled) {
      this.logger.log('Pattern monitor desabilitado (flag)');
      return;
    }
    const intervalMs = this.configService.get<number>(
      'PATTERN_MONITOR_INTERVAL_MS',
      30 * 60_000,
    );
    this.timer = setInterval(() => this.runScheduledTick(), intervalMs);
    this.timer.unref?.();
    // Primeiro cálculo logo após o boot (fora do caminho de startup).
    this.bootTimer = setTimeout(() => {
      this.bootTimer = null;
      this.runScheduledTick();
    }, 15_000);
    this.bootTimer.unref?.();
    this.logger.log(`Pattern monitor ativo (intervalo=${intervalMs}ms)`);
  }

  onModuleDestroy() {
    if (this.bootTimer) {
      clearTimeout(this.bootTimer);
      this.bootTimer = null;
    }
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async tick(now: Date = new Date()): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      // Só o pod líder recomputa (evita trabalho duplicado em N réplicas).
      await this.leaderLock.runExclusive('pattern-monitor', () =>
        this.runTick(now),
      );
    } catch (error) {
      this.reportTickFailure(error);
    } finally {
      this.running = false;
    }
  }

  private runScheduledTick(): void {
    void this.tick().catch((error) => this.reportTickFailure(error));
  }

  private reportTickFailure(error: unknown): void {
    const message = error instanceof Error ? error.message : String(error);
    this.logger.error(`Pattern tick falhou: ${message}`);
  }

  private async runTick(now: Date): Promise<void> {
    const branches = await this.prisma.branch.findMany({
      select: { id: true, tenantId: true },
    });
    for (const branch of branches) {
      try {
        await this.patterns.computeAndStore(branch.tenantId, branch.id, now);
        await this.forecast.computeAndStore(branch.tenantId, branch.id, now);
        // Backtest: mede a mira das previsões já vencidas (Degrau 1).
        await this.forecastAccuracy.computeAndStore(
          branch.tenantId,
          branch.id,
          now,
        );
        // Engenharia de cardápio (Degrau 4): recomputa só quando >6h (cache).
        await this.menu.latest(branch.tenantId, branch.id, now);
        // Demanda/estoque (Degrau 4): risco de ruptura (mesmo cache de 6h).
        await this.demand.latest(branch.tenantId, branch.id, now);
        // Passo 2 (atribuição de crédito): recomputa o bandit a partir do
        // feedback granular + desfecho observado — recompute idempotente.
        await this.bandit.ingest(branch.tenantId, branch.id, now);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        this.logger.error(
          `Pattern tick falhou branch=${branch.id}: ${message}`,
        );
      }
    }
  }
}
