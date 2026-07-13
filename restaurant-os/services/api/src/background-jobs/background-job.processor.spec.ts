import type { Job } from 'bullmq';
import { BackgroundJobProcessor } from './background-job.processor';
import {
  BackgroundJobName,
  type BackgroundJobData,
} from './background-jobs.types';

function job(name: string): Job<BackgroundJobData> {
  return {
    name,
    data: { schemaVersion: 1, source: 'scheduler' },
  } as Job<BackgroundJobData>;
}

describe('BackgroundJobProcessor', () => {
  function build(acquired = true) {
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
        projections as never,
        deadlines as never,
        outbox as never,
        lease as never,
      ),
      projections,
      deadlines,
      outbox,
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

  it('coalesce sobreposicao sem executar o handler', async () => {
    const { processor, projections } = build(false);

    await expect(
      processor.process(job(BackgroundJobName.ProjectionCatchUp) as never),
    ).resolves.toEqual({ executed: false, reason: 'lease-held' });
    expect(projections.tick).not.toHaveBeenCalled();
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
});
