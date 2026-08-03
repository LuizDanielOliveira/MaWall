import type { Job } from 'bullmq';
import {
  BACKGROUND_LANE_QUEUE_NAMES,
  BackgroundJobName,
  type BackgroundJobData,
} from './background-jobs.types';
import {
  deadLetterData,
  deadLetterDataFromFailedJob,
  deadLetterGroupJobIds,
  deadLetterJobId,
} from './dead-letter';

describe('dead-letter metadata', () => {
  it('preserva contexto operacional sem payload, mensagem ou identificadores', () => {
    const source = {
      id: 'repeat:tenant-secret:customer@example.com',
      name: BackgroundJobName.DeadlineScan,
      data: {
        schemaVersion: 2,
        source: 'job-scheduler',
        schedulerId: 'deadline-scan-v1',
        forbidden: 'customer@example.com',
      },
      attemptsMade: 5,
      timestamp: new Date('2026-07-13T12:00:01.000Z').getTime(),
      id: `repeat:deadline-scan-v1:${new Date(
        '2026-07-13T11:59:55.000Z',
      ).getTime()}`,
      repeatJobKey: 'deadline-scan-v1',
      opts: {},
    } as unknown as Job<BackgroundJobData>;

    const data = deadLetterData(
      source,
      new TypeError('customer@example.com failed at tenant-secret'),
      new Date('2026-07-13T12:00:00.000Z'),
    );
    const serialized = JSON.stringify(data);

    expect(data).toMatchObject({
      schemaVersion: 2,
      sourceJobName: BackgroundJobName.DeadlineScan,
      attempts: 5,
      errorType: 'TypeError',
      failedAt: '2026-07-13T12:00:00.000Z',
      scheduledAt: '2026-07-13T11:59:55.000Z',
    });
    expect(data.sourceJobRef).toMatch(/^[a-f0-9]{24}$/);
    expect(data.errorFingerprint).toMatch(/^[a-f0-9]{64}$/);
    expect(serialized).not.toContain('customer@example.com');
    expect(serialized).not.toContain('tenant-secret');
    expect(deadLetterJobId(data)).toMatch(/^[a-zA-Z0-9_-]+$/);
  });

  it('falha fechado no envelope quando scheduler v2 perde repeatJobKey', () => {
    const source = {
      id: 'job-sem-timestamp',
      name: BackgroundJobName.OperationalLoadCapture,
      data: {
        schemaVersion: 2,
        source: 'job-scheduler',
        schedulerId: 'operational-load-v1',
      },
      attemptsMade: 5,
      timestamp: new Date('2026-07-13T11:59:55.000Z').getTime(),
      opts: {},
    } as unknown as Job<BackgroundJobData>;

    expect(deadLetterData(source, new Error('failed')).scheduledAt).toBeNull();
  });

  it('sanitiza o failedReason persistido antes de reconciliar', () => {
    const source = {
      id: 'failed-job-secret',
      name: BackgroundJobName.DeadlineScan,
      data: { schemaVersion: 1, source: 'scheduler' },
      attemptsMade: 5,
      timestamp: new Date('2026-07-13T11:59:55.000Z').getTime(),
      finishedOn: new Date('2026-07-13T12:00:00.000Z').getTime(),
      failedReason: `customer@example.com\u0000${'x'.repeat(4_096)}`,
    } as unknown as Job<BackgroundJobData>;

    const data = deadLetterDataFromFailedJob(source);
    const serialized = JSON.stringify(data);

    expect(data.errorType).toBe('ReconciledFailure');
    expect(data.failedAt).toBe('2026-07-13T12:00:00.000Z');
    expect(data.errorFingerprint).toMatch(/^[a-f0-9]{64}$/);
    expect(serialized).not.toContain('customer@example.com');
    expect(serialized.length).toBeLessThan(500);
  });

  it('separa a identidade da DLQ por fila de origem', () => {
    const source = {
      id: 'same-job-id',
      name: BackgroundJobName.DeadlineScan,
      data: { schemaVersion: 1, source: 'scheduler' },
      attemptsMade: 5,
      timestamp: Date.now(),
      opts: {},
    } as unknown as Job<BackgroundJobData>;

    const critical = deadLetterData(
      source,
      new Error('failed'),
      new Date(),
      BACKGROUND_LANE_QUEUE_NAMES.critical,
    );
    const analytics = deadLetterData(
      source,
      new Error('failed'),
      new Date(),
      BACKGROUND_LANE_QUEUE_NAMES.analytics,
    );

    expect(critical.sourceQueue).toBe(BACKGROUND_LANE_QUEUE_NAMES.critical);
    expect(deadLetterJobId(critical)).not.toBe(deadLetterJobId(analytics));
  });

  it('enumera todo envelope possivel do grupo a partir da identidade', () => {
    const identity = {
      sourceQueue: BACKGROUND_LANE_QUEUE_NAMES.critical,
      sourceJobRef: '0123456789abcdef01234567',
      attempts: 5,
    };
    const ids = deadLetterGroupJobIds(identity);

    expect(new Set(ids).size).toBe(Object.values(BackgroundJobName).length + 1);
    expect(ids).toContain(
      deadLetterJobId({ ...identity, sourceJobName: 'unknown' }),
    );
    expect(ids).toContain(
      deadLetterJobId({
        ...identity,
        sourceJobName: BackgroundJobName.DeadlineScan,
      }),
    );
    // Cada ID carrega o prefixo da fila: sem ele o grupo de uma lane e cercado
    // numa chave que a DLQ nunca escreveu.
    expect(ids.every((id) => id.startsWith('dlq-'))).toBe(true);
    expect(ids).not.toContain(`dlq-unknown-${identity.sourceJobRef}-5`);
  });
});
