import type { Job } from 'bullmq';
import { BackgroundJobProcessor } from './background-job.processor';
import {
  BackgroundJobName,
  type BackgroundJobData,
} from './background-jobs.types';

const scheduledAt = new Date('2026-07-13T12:00:00.000Z');

function job(
  name: string,
  timestamp = scheduledAt.getTime(),
  opts: Record<string, unknown> = {},
  data: BackgroundJobData = { schemaVersion: 1, source: 'scheduler' },
  id?: string,
): Job<BackgroundJobData> {
  const { repeatJobKey, ...persistedOpts } = opts;
  return {
    name,
    timestamp,
    opts: persistedOpts,
    repeatJobKey: typeof repeatJobKey === 'string' ? repeatJobKey : undefined,
    data,
    id,
  } as Job<BackgroundJobData>;
}

describe('BackgroundJobProcessor', () => {
  function build(acquired = true, configValues: Record<string, string> = {}) {
    const config = {
      get: jest.fn(
        (key: string, fallback?: string) =>
          configValues[key] ??
          ({
            NODE_ENV: 'production',
            REDIS_URL: 'redis://redis:6379',
            BACKGROUND_JOBS_MODE: 'queue',
            BACKGROUND_JOBS_ROLE: 'worker',
          }[key] ||
            fallback),
      ),
    };
    const projections = {
      tick: jest.fn().mockResolvedValue({
        projections: 4,
        applied: 7,
        failures: [],
        skipped: false,
      }),
    };
    const deadlines = {
      scanBreaches: jest.fn().mockResolvedValue({ scanned: 2, breached: 1 }),
    };
    const outbox = {
      flushPending: jest.fn().mockResolvedValue({
        claimed: 3,
        published: 2,
        failed: 1,
        ownershipLost: 0,
      }),
    };
    const loadMonitor = {
      tick: jest.fn().mockResolvedValue({
        branches: 2,
        captured: 1,
        deduplicated: 1,
        superseded: 0,
        failed: 0,
      }),
    };
    const alertsEngine = {
      runAllChecks: jest.fn().mockResolvedValue({
        branches: 2,
        checked: 2,
        disabled: 0,
        superseded: 0,
        failed: 0,
        skipped: false,
      }),
    };
    const lease = {
      runExclusive: jest.fn(
        async (_name: string, operation: () => Promise<unknown>) =>
          acquired
            ? { acquired: true, value: await operation() }
            : { acquired: false },
      ),
    };
    return {
      processor: new BackgroundJobProcessor(
        config as never,
        projections as never,
        deadlines as never,
        outbox as never,
        loadMonitor as never,
        alertsEngine as never,
        lease as never,
      ),
      config,
      projections,
      deadlines,
      outbox,
      loadMonitor,
      alertsEngine,
      lease,
    };
  }

  it('propaga falhas de projecao para retries', async () => {
    const { processor, projections } = build();

    await expect(
      processor.process(job(BackgroundJobName.ProjectionCatchUp) as never),
    ).resolves.toEqual({
      executed: true,
      detail: { projections: 4, applied: 7 },
    });
    expect(projections.tick).toHaveBeenCalledWith({ throwOnFailure: true });
  });

  it('executa scan idempotente de deadlines', async () => {
    const { processor, deadlines } = build();

    await expect(
      processor.process(job(BackgroundJobName.DeadlineScan) as never),
    ).resolves.toEqual({
      executed: true,
      detail: { scanned: 2, breached: 1 },
    });
    expect(deadlines.scanBreaches).toHaveBeenCalledTimes(1);
  });

  it('captura carga operacional no worker sob lease distribuido', async () => {
    const { processor, loadMonitor, lease } = build();

    await expect(
      processor.process(job(BackgroundJobName.OperationalLoadCapture) as never),
    ).resolves.toEqual({
      executed: true,
      detail: {
        branches: 2,
        captured: 1,
        deduplicated: 1,
        superseded: 0,
        failed: 0,
      },
    });
    expect(loadMonitor.tick).toHaveBeenCalledWith(scheduledAt, {
      throwOnFailure: true,
    });
    expect(lease.runExclusive).toHaveBeenCalledWith(
      BackgroundJobName.OperationalLoadCapture,
      expect.any(Function),
    );
  });

  it('usa o slot logico do Job Scheduler em vez do horario de criacao', async () => {
    const { processor, loadMonitor } = build();
    const createdAt = scheduledAt.getTime() + 42_000;

    await processor.process(
      job(
        BackgroundJobName.OperationalLoadCapture,
        createdAt,
        {
          repeatJobKey: 'operational-load-v1',
        },
        {
          schemaVersion: 2,
          source: 'job-scheduler',
          schedulerId: 'operational-load-v1',
        },
        `repeat:operational-load-v1:${scheduledAt.getTime()}`,
      ) as never,
    );

    expect(loadMonitor.tick).toHaveBeenCalledWith(scheduledAt, {
      throwOnFailure: true,
    });
  });

  it('varre alertas operacionais no worker sob lease distribuido', async () => {
    const { processor, alertsEngine, lease } = build();

    await expect(
      processor.process(job(BackgroundJobName.OperationalAlertsScan) as never),
    ).resolves.toEqual({
      executed: true,
      detail: {
        branches: 2,
        checked: 2,
        disabled: 0,
        superseded: 0,
        failed: 0,
        skipped: false,
      },
    });
    expect(alertsEngine.runAllChecks).toHaveBeenCalledWith({
      throwOnFailure: true,
      now: scheduledAt,
    });
    expect(lease.runExclusive).toHaveBeenCalledWith(
      BackgroundJobName.OperationalAlertsScan,
      expect.any(Function),
    );
  });

  it('coalesce sobreposicao sem executar o handler', async () => {
    const { processor, projections } = build(false);

    await expect(
      processor.process(job(BackgroundJobName.ProjectionCatchUp) as never),
    ).resolves.toEqual({ executed: false, reason: 'lease-held' });
    expect(projections.tick).not.toHaveBeenCalled();
  });

  it('revalida kill switch antes de executar job ja enfileirado', async () => {
    const { processor, loadMonitor, lease } = build(true, {
      LOAD_MONITOR_ENABLED: 'false',
    });

    await expect(
      processor.process(job(BackgroundJobName.OperationalLoadCapture) as never),
    ).resolves.toEqual({ executed: false, reason: 'disabled' });
    expect(loadMonitor.tick).not.toHaveBeenCalled();
    expect(lease.runExclusive).not.toHaveBeenCalled();

    const alerts = build(true, { ALERTS_ENGINE_ENABLED: 'false' });
    await expect(
      alerts.processor.process(
        job(BackgroundJobName.OperationalAlertsScan) as never,
      ),
    ).resolves.toEqual({ executed: false, reason: 'disabled' });
    expect(alerts.alertsEngine.runAllChecks).not.toHaveBeenCalled();
    expect(alerts.lease.runExclusive).not.toHaveBeenCalled();
  });

  it('executa o relay sem manter transacao durante I/O com Kafka', async () => {
    const { processor, outbox, lease } = build();

    await expect(
      processor.process(job(BackgroundJobName.OutboxRelay) as never),
    ).resolves.toEqual({
      executed: true,
      detail: {
        claimed: 3,
        published: 2,
        failed: 1,
        ownershipLost: 0,
      },
    });
    expect(outbox.flushPending).toHaveBeenCalledTimes(1);
    expect(lease.runExclusive).not.toHaveBeenCalled();
  });

  it('rejeita nomes desconhecidos', async () => {
    const { processor } = build();

    await expect(processor.process(job('unknown') as never)).rejects.toThrow(
      'Unknown background job',
    );
  });

  it('rejeita job sem timestamp estavel', async () => {
    const { processor } = build();

    await expect(
      processor.process(
        job(BackgroundJobName.OperationalLoadCapture, 0) as never,
      ),
    ).rejects.toThrow('Invalid background job schedule');
  });

  it('falha fechado quando prevMillis diverge da ID recorrente', async () => {
    const { processor, loadMonitor } = build();

    await expect(
      processor.process(
        job(
          BackgroundJobName.OperationalLoadCapture,
          scheduledAt.getTime(),
          {
            repeatJobKey: 'operational-load-v1',
            prevMillis: scheduledAt.getTime() + 1,
          },
          {
            schemaVersion: 2,
            source: 'job-scheduler',
            schedulerId: 'operational-load-v1',
          },
          `repeat:operational-load-v1:${scheduledAt.getTime()}`,
        ) as never,
      ),
    ).rejects.toThrow('Invalid background job schedule');
    expect(loadMonitor.tick).not.toHaveBeenCalled();
  });

  it('rejeita scheduler v2 sem repeatJobKey mesmo com timestamp valido', async () => {
    const { processor, loadMonitor } = build();

    await expect(
      processor.process(
        job(
          BackgroundJobName.OperationalLoadCapture,
          scheduledAt.getTime(),
          {},
          {
            schemaVersion: 2,
            source: 'job-scheduler',
            schedulerId: 'operational-load-v1',
          },
          `repeat:operational-load-v1:${scheduledAt.getTime()}`,
        ) as never,
      ),
    ).rejects.toThrow('Invalid background job schedule');
    expect(loadMonitor.tick).not.toHaveBeenCalled();
  });
});
