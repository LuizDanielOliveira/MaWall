import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { shouldRunOutcomeMonitor } from '../../config/runtime-flags';
import { safeErrorDescriptor } from '../../observability/safe-log';
import { LeaderLockService } from '../common/leader-lock.service';
import { OutcomeEvaluationRunner } from './outcome-evaluation.runner';

/** Timer adapter kept only for the local inline fallback. */
@Injectable()
export class OutcomeMonitor implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OutcomeMonitor.name);
  private bootTimer: NodeJS.Timeout | null = null;
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly configService: ConfigService,
    private readonly runner: OutcomeEvaluationRunner,
    private readonly leaderLock: LeaderLockService,
  ) {}

  onModuleInit() {
    if (!shouldRunOutcomeMonitor(this.configService)) {
      this.logger.log('Outcome monitor sem timer neste processo');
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
    if (this.bootTimer) clearTimeout(this.bootTimer);
    if (this.timer) clearInterval(this.timer);
    this.bootTimer = null;
    this.timer = null;
  }

  async tick(now: Date = new Date()): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.leaderLock.runExclusive('outcome-monitor', async () => {
        await this.runner.run(now);
      });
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
    const descriptor = safeErrorDescriptor(error);
    this.logger.error(
      `Outcome tick falhou: ${descriptor.errorType}:${descriptor.errorFingerprint}`,
    );
  }
}
