import {
  BackgroundJobWatermarkLostError,
  BackgroundJobWatermarkService,
} from './background-job-watermark.service';
import { BackgroundJobName } from './background-jobs.types';

const older = new Date('2026-07-14T10:00:00.000Z');
const current = new Date('2026-07-14T10:05:00.000Z');
const newer = new Date('2026-07-14T10:10:00.000Z');

function build(
  watermark: { lastClaimedAt: Date; lastCompletedAt: Date | null } | null,
  completedCount = 1,
) {
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([{ locked: true }]),
    backgroundJobWatermark: {
      findUnique: jest.fn().mockResolvedValue(watermark),
      upsert: jest.fn().mockResolvedValue(undefined),
      updateMany: jest.fn().mockResolvedValue({ count: completedCount }),
    },
  };
  const prisma = {
    backgroundJobWatermark: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    $transaction: jest.fn((operation: (client: typeof tx) => unknown) =>
      operation(tx),
    ),
  };
  return {
    service: new BackgroundJobWatermarkService(prisma as never),
    prisma,
    tx,
  };
}

describe('BackgroundJobWatermarkService', () => {
  it('claims a new logical slot', async () => {
    const { service, tx } = build(null);

    await expect(
      service.claim(BackgroundJobName.SinapsePatternRefresh, current),
    ).resolves.toBe(true);
    expect(tx.backgroundJobWatermark.upsert).toHaveBeenCalledWith({
      where: { name: 'scheduler:sinapse.pattern.refresh' },
      create: {
        name: 'scheduler:sinapse.pattern.refresh',
        lastClaimedAt: current,
      },
      update: { lastClaimedAt: current },
    });
  });

  it('allows retry of the same unfinished slot', async () => {
    const { service } = build({
      lastClaimedAt: current,
      lastCompletedAt: older,
    });

    await expect(
      service.claim(BackgroundJobName.SinapseOutcomeEvaluate, current),
    ).resolves.toBe(true);
  });

  it('rejects completed or superseded slots', async () => {
    const completed = build({
      lastClaimedAt: current,
      lastCompletedAt: current,
    });
    await expect(
      completed.service.claim(BackgroundJobName.SinapsePatternRefresh, current),
    ).resolves.toBe(false);

    const superseded = build({
      lastClaimedAt: newer,
      lastCompletedAt: null,
    });
    await expect(
      superseded.service.claim(
        BackgroundJobName.SinapsePatternRefresh,
        current,
      ),
    ).resolves.toBe(false);
  });

  it('fails closed when completion lost ownership of the slot', async () => {
    const { service } = build(null, 0);

    await expect(
      service.complete(BackgroundJobName.SinapsePatternRefresh, current),
    ).rejects.toBeInstanceOf(BackgroundJobWatermarkLostError);
  });

  it('reads durable completions by allowlisted scheduler names', async () => {
    const { service, prisma } = build(null);
    prisma.backgroundJobWatermark.findMany.mockResolvedValueOnce([
      {
        name: 'scheduler:sinapse.pattern.refresh',
        lastCompletedAt: current,
      },
      {
        name: 'scheduler:unknown',
        lastCompletedAt: newer,
      },
    ]);

    await expect(
      service.lastCompletedAt([
        BackgroundJobName.SinapsePatternRefresh,
        BackgroundJobName.SinapseOutcomeEvaluate,
      ]),
    ).resolves.toEqual(
      new Map([[BackgroundJobName.SinapsePatternRefresh, current]]),
    );
    expect(prisma.backgroundJobWatermark.findMany).toHaveBeenCalledWith({
      where: {
        name: {
          in: [
            'scheduler:sinapse.pattern.refresh',
            'scheduler:sinapse.outcome.evaluate',
          ],
        },
        lastCompletedAt: { not: null },
      },
      select: { name: true, lastCompletedAt: true },
    });
  });
});
