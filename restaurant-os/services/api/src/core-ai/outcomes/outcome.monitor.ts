import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../database/prisma.service';
import { OutcomeService } from './outcome.service';
import { AutopilotService } from '../actions/autopilot.service';
import { AutonomyService } from '../autonomy/autonomy.service';
import { EpisodeService } from '../memory/episode.service';
import { LeaderLockService } from '../common/leader-lock.service';
import { ActionService } from '../actions/action.service';

/**
 * Worker da Fase 8-B: avalia em intervalo o desfecho real das decisões do
 * briefing (janela 10–45min). Mesmo padrão do LoadMonitor: setInterval +
 * unref, reentrância protegida, 100% determinístico (nenhum LLM aqui).
 */
@Injectable()
export class OutcomeMonitor implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OutcomeMonitor.name);
  private bootTimer: NodeJS.Timeout | null = null;
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly configService: ConfigService,
    private readonly prisma: PrismaService,
    private readonly outcomes: OutcomeService,
    private readonly actions: ActionService,
    private readonly autopilot: AutopilotService,
    private readonly autonomy: AutonomyService,
    private readonly episodes: EpisodeService,
    private readonly leaderLock: LeaderLockService,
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
    this.timer = setInterval(() => this.runScheduledTick(), intervalMs);
    this.timer.unref?.();
    this.bootTimer = setTimeout(() => {
      this.bootTimer = null;
      this.runScheduledTick();
    }, 30_000);
    this.bootTimer.unref?.();
    this.logger.log(`Outcome monitor ativo (intervalo=${intervalMs}ms)`);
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

  async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      // Só o pod líder avalia desfechos / roda autopilot / captura memória.
      await this.leaderLock.runExclusive('outcome-monitor', () =>
        this.runTick(),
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
    this.logger.error(`Outcome tick falhou: ${message}`);
  }

  private async runTick(): Promise<void> {
    {
      const written = await this.outcomes.tick();
      if (written > 0) {
        this.logger.log(`Desfechos avaliados: ${written} decisão(ões)`);
      }
      const now = new Date();
      const recovered = await this.actions.recoverStaleExecutions(now);
      if (recovered > 0) {
        this.logger.warn(
          `Execuções de IA recuperadas após claim órfão: ${recovered}`,
        );
      }
      const branches = await this.prisma.branch.findMany({
        select: { id: true, tenantId: true },
      });

      // Escada de autonomia: recomputa o mérito ANTES do autopilot, com os
      // desfechos recém-avaliados. A IA sobe/desce de autonomia sozinha aqui.
      for (const branch of branches) {
        try {
          await this.autonomy.recompute(branch.tenantId, branch.id, now);
        } catch (error) {
          const m = error instanceof Error ? error.message : String(error);
          this.logger.debug(`Autonomy recompute branch=${branch.id}: ${m}`);
        }
      }

      // Piloto automático (Degrau 2): executa ações LIGADAS pela filial E que
      // conquistaram o degrau "piloto automático" na escada de autonomia.
      const executed = await this.autopilot.run(
        now,
        (tenantId, branchId, actionKey) =>
          this.autonomy
            .effectiveLevel(tenantId, branchId, actionKey)
            .then((level) => level === 'auto')
            .catch(() => false),
      );
      if (executed > 0) {
        this.logger.log(`Autopilot: ${executed} ação(ões) aplicada(s)`);
      }
      // Memória episódica (Fase 9): guarda a situação atual SE for memorável.
      let captured = 0;
      for (const branch of branches) {
        const ep = await this.episodes.captureSnapshot(
          branch.tenantId,
          branch.id,
          now,
        );
        if (ep) captured += 1;
      }
      if (captured > 0) {
        this.logger.log(
          `Memória: ${captured} episódio(s) notável(is) capturado(s)`,
        );
      }
    }
  }
}
