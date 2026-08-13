import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  PrismaService,
  type DatabaseObservabilityProbe,
} from '../database/prisma.service';
import { MetricsService, type DatabaseMetricSnapshot } from './metrics.service';

const POLL_INTERVAL_MS = 15_000;
const SNAPSHOT_MAX_AGE_SECONDS = 60;
const PROBE_TIMEOUT_MS = 5_000;

@Injectable()
export class DatabaseObservabilityService
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(DatabaseObservabilityService.name);
  private timer: NodeJS.Timeout | null = null;
  private refreshing = false;
  private lastGood: DatabaseMetricSnapshot | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly metrics: MetricsService,
    private readonly config: ConfigService,
  ) {}

  async onModuleInit() {
    const role = this.config.get<string>('FLEET_PROCESS_ROLE', 'api');
    if (role !== 'api') return;
    await this.refresh();
    this.timer = setInterval(() => void this.refresh(), POLL_INTERVAL_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async refresh() {
    if (this.refreshing) return;
    this.refreshing = true;
    const storageLimitBytes = this.config.get<number>(
      'DATABASE_STORAGE_LIMIT_BYTES',
      0,
    );
    try {
      const probe = await withTimeout(
        this.prisma.probeDatabaseObservability(),
        PROBE_TIMEOUT_MS,
      );
      assertProbe(probe);
      const snapshot: DatabaseMetricSnapshot = {
        observedAtMs: Date.now(),
        maxSnapshotAgeSeconds: SNAPSHOT_MAX_AGE_SECONDS,
        probeReady: true,
        storageLimitBytes,
        ...probe,
      };
      this.lastGood = snapshot;
      this.metrics.observeDatabase(snapshot);
    } catch {
      const pool = this.prisma.databasePoolObservability();
      this.metrics.observeDatabase({
        observedAtMs: this.lastGood?.observedAtMs ?? null,
        maxSnapshotAgeSeconds: SNAPSHOT_MAX_AGE_SECONDS,
        probeReady: false,
        databaseSizeBytes: this.lastGood?.databaseSizeBytes ?? -1,
        storageLimitBytes,
        serverConnectionsUsed: this.lastGood?.serverConnectionsUsed ?? -1,
        databaseConnectionsUsed: this.lastGood?.databaseConnectionsUsed ?? -1,
        serverConnectionLimit: this.lastGood?.serverConnectionLimit ?? -1,
        ...pool,
      });
      // Codigo fixo: nenhuma URL, SQL, host ou mensagem de driver chega ao log.
      this.logger.warn('database_observability_probe_failed');
    } finally {
      this.refreshing = false;
    }
  }
}

function assertProbe(probe: DatabaseObservabilityProbe) {
  const nonNegative = [
    probe.databaseSizeBytes,
    probe.serverConnectionsUsed,
    probe.databaseConnectionsUsed,
    probe.poolTotal,
    probe.poolIdle,
    probe.poolWaiting,
  ];
  if (
    nonNegative.some((value) => !Number.isFinite(value) || value < 0) ||
    !Number.isFinite(probe.serverConnectionLimit) ||
    probe.serverConnectionLimit <= 0 ||
    !Number.isFinite(probe.poolLimit) ||
    probe.poolLimit <= 0
  ) {
    throw new Error('DATABASE_OBSERVABILITY_INVALID');
  }
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number) {
  let timer: NodeJS.Timeout | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error('DATABASE_OBSERVABILITY_TIMEOUT')),
          timeoutMs,
        );
        timer.unref();
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
