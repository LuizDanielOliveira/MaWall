import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../database/prisma.service';
import {
  opaqueOperationalRef,
  safeErrorDescriptor,
} from '../../observability/safe-log';
import { InitiativeService } from './initiative.service';
import { LeaderLockService } from '../common/leader-lock.service';
import { shouldRunInitiativeMonitor } from '../../config/runtime-flags';

/**
 * A PROATIVIDADE da Sinapse (Fase 9 · Salto 3): a cada N min a IA revê cada
 * filial e decide, sozinha, se vale te chamar. Mesmo padrão dos outros monitores
 * (setInterval+unref, reentrância protegida, 100% determinístico). Kill-switch
 * por env; a governança fina ("não incomodar") é por filial no InitiativeService.
 */
@Injectable()
export class InitiativeMonitor implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(InitiativeMonitor.name);
  private bootTimer: NodeJS.Timeout | null = null;
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
    private readonly initiative: InitiativeService,
    private readonly leaderLock: LeaderLockService,
  ) {}

  onModuleInit() {
    if (!shouldRunInitiativeMonitor(this.config)) {
      this.logger.log('Initiative monitor sem timer neste processo');
      return;
    }
    const intervalMs = this.config.get<number>(
      'INITIATIVE_INTERVAL_MS',
      10 * 60_000,
    );
    this.timer = setInterval(() => this.runScheduledTick(), intervalMs);
    this.timer.unref?.();
    // Primeiro ciclo logo após o boot (fora do caminho de startup).
    this.bootTimer = setTimeout(() => {
      this.bootTimer = null;
      this.runScheduledTick();
    }, 90_000);
    this.bootTimer.unref?.();
    this.logger.log(`Initiative monitor ativo (intervalo=${intervalMs}ms)`);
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
      // Só o pod líder dispara a proatividade (evita nudge duplicado).
      await this.leaderLock.runExclusive('initiative-monitor', () =>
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
    this.logger.error(
      JSON.stringify({
        event: 'sinapse_initiative_monitor_failed',
        message: 'Initiative tick falhou',
        ...safeErrorDescriptor(error),
      }),
    );
  }

  private async runTick(now: Date): Promise<void> {
    const branches = await this.prisma.branch.findMany({
      select: { id: true, tenantId: true },
    });
    for (const branch of branches) {
      try {
        await this.initiative.run(branch.tenantId, branch.id, now);
      } catch (error) {
        this.logger.error(
          JSON.stringify({
            event: 'sinapse_initiative_branch_failed',
            branchRef: opaqueOperationalRef(branch.id),
            ...safeErrorDescriptor(error),
          }),
        );
      }
    }
  }
}
