import type { Job } from 'bullmq';
import {
  BackgroundJobName,
  type BackgroundJobData,
} from './background-jobs.types';
import { deadLetterData, deadLetterJobId } from './dead-letter';

describe('dead-letter metadata', () => {
  it('preserva contexto operacional sem payload, mensagem ou identificadores', () => {
    const source = {
      id: 'repeat:tenant-secret:customer@example.com',
      name: BackgroundJobName.DeadlineScan,
      data: {
        schemaVersion: 1,
        source: 'scheduler',
        forbidden: 'customer@example.com',
      },
      attemptsMade: 5,
    } as unknown as Job<BackgroundJobData>;

    const data = deadLetterData(
      source,
      new TypeError('customer@example.com failed at tenant-secret'),
      new Date('2026-07-13T12:00:00.000Z'),
    );
    const serialized = JSON.stringify(data);

    expect(data).toMatchObject({
      sourceJobName: BackgroundJobName.DeadlineScan,
      attempts: 5,
      errorType: 'TypeError',
      failedAt: '2026-07-13T12:00:00.000Z',
    });
    expect(data.sourceJobRef).toMatch(/^[a-f0-9]{24}$/);
    expect(data.errorFingerprint).toMatch(/^[a-f0-9]{64}$/);
    expect(serialized).not.toContain('customer@example.com');
    expect(serialized).not.toContain('tenant-secret');
    expect(deadLetterJobId(data)).toMatch(/^[a-zA-Z0-9_-]+$/);
  });
});
