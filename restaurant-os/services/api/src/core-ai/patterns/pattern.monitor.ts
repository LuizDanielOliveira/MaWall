import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { shouldRunPatternMonitor } from '../../config/runtime-flags';
import { safeErrorDescriptor } from '../../observability/safe-log';
import { LeaderLockService } from '../common/leader-lock.service';
import { PatternCycleService } from './pattern-cycle.service';

/** Timer adapter kept only for the local inline fallback. */
@Injectable()
export class PatternMonitor implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PatternMonitor.name);
  private bootTimer: NodeJS.Timeout | null = null;
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly configService: ConfigService,
    private readonly cycle: PatternCycleService,
    private readonly leaderLock: LeaderLockService,
  ) {}

  onModuleInit() {
    if (!shouldRunPatternMonitor(this.configService)) {
      this.logger.log('Pattern monitor sem timer neste processo');
      return;
    }
    const intervalMs = this.configService.get<number>(
      'PATTERN_MONITOR_INTERVAL_MS',
      30 * 60_000,
    );
    this.timer = setInterval(() => this.runScheduledTick(), intervalMs);
    this.timer.unref?.();
    this.bootTimer = setTimeout(() => {
      this.bootTimer = null;
      this.runScheduledTick();
    }, 15_000);
    this.bootTimer.unref?.();
    this.logger.log(`Pattern monitor ativo (intervalo=${intervalMs}ms)`);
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
      await this.leaderLock.runExclusive('pattern-monitor', async () => {
        await this.cycle.tick(now);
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
      `Pattern tick falhou: ${descriptor.errorType}:${descriptor.errorFingerprint}`,
    );
  }
}
