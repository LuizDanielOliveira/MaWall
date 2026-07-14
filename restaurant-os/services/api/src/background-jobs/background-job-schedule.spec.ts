import type { Job } from 'bullmq';
import { resolveBackgroundJobSchedule } from './background-job-schedule';
import {
  BackgroundJobName,
  type BackgroundJobData,
} from './background-jobs.types';

const slot = Date.parse('2026-07-14T03:00:00.000Z');
const createdAt = slot - 237;

function scheduledJob(
  overrides: Partial<Job<BackgroundJobData>> = {},
): Job<BackgroundJobData> {
  return {
    id: `repeat:deadline-scan-v2:${slot}`,
    name: BackgroundJobName.DeadlineScan,
    data: {
      schemaVersion: 2,
      source: 'job-scheduler',
      schedulerId: 'deadline-scan-v2',
    },
    opts: {},
    repeatJobKey: 'deadline-scan-v2',
    timestamp: createdAt,
    ...overrides,
  } as Job<BackgroundJobData>;
}

describe('resolveBackgroundJobSchedule', () => {
  it('extrai da ID canonica o slot real de scheduler every sem prevMillis', () => {
    expect(resolveBackgroundJobSchedule(scheduledJob())).toEqual({
      schemaVersion: 1,
      source: 'bullmq-job-scheduler',
      timestamp: slot,
    });
  });

  it('aceita scheduler cron quando prevMillis confirma a ID', () => {
    expect(
      resolveBackgroundJobSchedule(
        scheduledJob({ opts: { prevMillis: slot } }),
      ),
    ).toMatchObject({ timestamp: slot });
  });

  it('aceita schedulerId segmentado com dois-pontos', () => {
    const schedulerId = 'tenant:deadline-scan:v2';
    expect(
      resolveBackgroundJobSchedule(
        scheduledJob({
          id: `repeat:${schedulerId}:${slot}`,
          data: {
            schemaVersion: 2,
            source: 'job-scheduler',
            schedulerId,
          },
          repeatJobKey: schedulerId,
        }),
      ),
    ).toMatchObject({ timestamp: slot });
  });

  it('rejeita v2 sem repeatJobKey mesmo com timestamp valido', () => {
    expect(
      resolveBackgroundJobSchedule(
        scheduledJob({ repeatJobKey: undefined, timestamp: slot }),
      ),
    ).toBeNull();
  });

  it('rejeita ID ausente, malformada ou de outro scheduler', () => {
    expect(
      resolveBackgroundJobSchedule(scheduledJob({ id: undefined })),
    ).toBeNull();
    expect(
      resolveBackgroundJobSchedule(
        scheduledJob({ id: 'repeat:deadline-scan-v2:not-a-slot' }),
      ),
    ).toBeNull();
    expect(
      resolveBackgroundJobSchedule(
        scheduledJob({ id: `repeat:other-scheduler:${slot}` }),
      ),
    ).toBeNull();
  });

  it('rejeita prevMillis divergente da ID canonica', () => {
    expect(
      resolveBackgroundJobSchedule(
        scheduledJob({ opts: { prevMillis: slot + 1 } }),
      ),
    ).toBeNull();
  });

  it('mantem compatibilidade v1 com scheduler real e job manual legado', () => {
    expect(
      resolveBackgroundJobSchedule(
        scheduledJob({ data: { schemaVersion: 1, source: 'scheduler' } }),
      ),
    ).toMatchObject({ timestamp: slot });
    expect(
      resolveBackgroundJobSchedule(
        scheduledJob({
          id: 'legacy-manual',
          data: { schemaVersion: 1, source: 'scheduler' },
          repeatJobKey: undefined,
          timestamp: createdAt,
        }),
      ),
    ).toEqual({
      schemaVersion: 1,
      source: 'legacy-job-timestamp',
      timestamp: createdAt,
    });
  });

  it('prefere scheduledAt canonico do redrive manual', () => {
    expect(
      resolveBackgroundJobSchedule(
        scheduledJob({
          id: 'redrive-1',
          name: BackgroundJobName.OperationalLoadCapture,
          data: {
            schemaVersion: 2,
            source: 'manual-redrive',
            scheduledAt: new Date(slot).toISOString(),
          },
          repeatJobKey: undefined,
          timestamp: createdAt,
        }),
      ),
    ).toMatchObject({ timestamp: slot });
  });

  it('permite timestamp manual somente sem slot e falha fechado em job temporal', () => {
    const manualData: BackgroundJobData = {
      schemaVersion: 2,
      source: 'manual-redrive',
      scheduledAt: null,
    };
    expect(
      resolveBackgroundJobSchedule(
        scheduledJob({
          id: 'redrive-deadline',
          data: manualData,
          repeatJobKey: undefined,
          timestamp: createdAt,
        }),
      ),
    ).toMatchObject({ timestamp: createdAt });
    expect(
      resolveBackgroundJobSchedule(
        scheduledJob({
          id: 'redrive-load',
          name: BackgroundJobName.OperationalLoadCapture,
          data: manualData,
          repeatJobKey: undefined,
          timestamp: createdAt,
        }),
      ),
    ).toBeNull();
  });
});
