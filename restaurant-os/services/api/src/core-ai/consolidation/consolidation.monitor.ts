import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../database/prisma.service';
import { ConsolidationService } from './consolidation.service';
import { LeaderLockService } from '../common/leader-lock.service';

/**
 * O "SONO" da Sinapse (Fase 9 · Salto 2): a consolidação offline roda em
 * intervalo largo — revê o padrão, forma/revalida hipóteses e poda a memória.
 * Mesmo padrão dos outros monitores (setInterval + unref, reentrância protegida,
 * 100% determinístico). Diferente do resto: é BATCH, não hot-path.
 */
@Injectable()
export class ConsolidationMonitor implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ConsolidationMonitor.name);
  private bootTimer: NodeJS.Timeout | null = null;
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
    private readonly consolidation: ConsolidationService,
    private readonly leaderLock: LeaderLockService,
  ) {}

  onModuleInit() {
    if (
      this.config.get<string>('CONSOLIDATION_MONITOR_ENABLED', 'auto') ===
      'false'
    ) {
      this.logger.log('Consolidation monitor desabilitado (flag)');
      return;
    }
    // Intervalo largo (o "sono" não precisa ser frequente): padrão 6h.
    const intervalMs = this.config.get<number>(
      'CONSOLIDATION_INTERVAL_MS',
      6 * 60 * 60_000,
    );
    this.timer = setInterval(() => this.runScheduledTick(), intervalMs);
    this.timer.unref?.();
    // Primeira consolidação logo após o boot (fora do caminho de startup).
    this.bootTimer = setTimeout(() => {
      this.bootTimer = null;
      this.runScheduledTick();
    }, 60_000);
    this.bootTimer.unref?.();
    this.logger.log(`Consolidation monitor ativo (intervalo=${intervalMs}ms)`);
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
      // Só o pod líder consolida (mutex distribuído entre réplicas).
      await this.leaderLock.runExclusive('consolidation-monitor', () =>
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
    this.logger.error(`Consolidation tick falhou: ${message}`);
  }

  private async runTick(now: Date): Promise<void> {
    const branches = await this.prisma.branch.findMany({
      select: { id: true, tenantId: true },
    });
    for (const branch of branches) {
      try {
        await this.consolidation.consolidate(branch.tenantId, branch.id, now);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        this.logger.error(
          `Consolidação falhou branch=${branch.id}: ${message}`,
        );
      }
    }
  }
}
