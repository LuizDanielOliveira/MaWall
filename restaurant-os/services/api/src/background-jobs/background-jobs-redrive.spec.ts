import { ForbiddenException } from '@nestjs/common';
import { BackgroundJobsService } from './background-jobs.service';

function config(values: Record<string, unknown> = {}) {
  return {
    get: jest.fn((key: string, fallback: unknown) => values[key] ?? fallback),
  };
}

describe('BackgroundJobsService redrive', () => {
  const deadLetterJobId = 'dlq-deadline-scan-0123456789abcdef01234567-5';
  const data = {
    schemaVersion: 1,
    sourceQueue: 'background-v1',
    sourceJobName: 'deadline.scan',
    sourceJobRef: '0123456789abcdef01234567',
    attempts: 5,
    failedAt: '2026-07-13T12:00:00.000Z',
    errorType: 'Error',
    errorFingerprint: 'a'.repeat(64),
  };

  function build(auditFailure = false) {
    const configService = config({
      NODE_ENV: 'production',
      BACKGROUND_JOBS_MODE: 'queue',
      BACKGROUND_JOBS_ROLE: 'api',
      BACKGROUND_JOBS_REDRIVE_ENABLED: 'true',
    });
    const observability = {
      status: jest.fn().mockReturnValue({ ready: true }),
      refreshNow: jest.fn().mockResolvedValue(undefined),
    };
    const audit = {
      create: auditFailure
        ? jest.fn().mockRejectedValue(new Error('audit unavailable'))
        : jest.fn().mockResolvedValue({ id: 'audit-1' }),
    };
    const service = new BackgroundJobsService(
      configService as never,
      {} as never,
      observability as never,
      audit as never,
    );
    const sourceJob = {
      getState: jest.fn().mockResolvedValue('waiting'),
      retry: jest.fn(),
    };
    const producerQueue = {
      add: jest.fn().mockResolvedValue(sourceJob),
    };
    const deadLetter = {
      data,
      getState: jest.fn().mockResolvedValue('waiting'),
      remove: jest.fn().mockResolvedValue(undefined),
    };
    const redis = {
      set: jest.fn().mockResolvedValue('OK'),
      eval: jest.fn().mockResolvedValue(1),
    };
    const deadLetterQueue = {
      client: Promise.resolve(redis),
      getJob: jest.fn().mockResolvedValue(deadLetter),
    };
    const internals = service as unknown as {
      producerState: string;
      producerQueue: unknown;
      deadLetterQueue: unknown;
    };
    internals.producerState = 'up';
    internals.producerQueue = producerQueue;
    internals.deadLetterQueue = deadLetterQueue;

    return {
      service,
      audit,
      producerQueue,
      deadLetter,
      redis,
      observability,
    };
  }

  const request = {
    deadLetterJobId,
    confirmation: `REDRIVE:${deadLetterJobId}`,
    reason: 'Incidente corrigido e validado',
    actor: { tenantId: 'tenant-1', branchId: null, userId: 'user-1' },
  };

  it('falha fechado antes do enqueue quando a auditoria de intencao falha', async () => {
    const { service, audit, producerQueue, deadLetter, redis } = build(true);

    await expect(service.redriveDeadLetter(request)).rejects.toThrow(
      'audit unavailable',
    );

    expect(audit.create).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'background_job.redrive_requested' }),
    );
    expect(producerQueue.add).not.toHaveBeenCalled();
    expect(deadLetter.remove).not.toHaveBeenCalled();
    expect(redis.eval).toHaveBeenCalledTimes(1);
  });

  it('exige confirmacao exata antes de adquirir o lock', async () => {
    const { service, redis } = build();

    await expect(
      service.redriveDeadLetter({ ...request, confirmation: 'REDRIVE:errado' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(redis.set).not.toHaveBeenCalled();
  });

  it('audita intencao e conclusao, reenfileira e so entao remove a DLQ', async () => {
    const { service, audit, producerQueue, deadLetter, observability } =
      build();

    await expect(service.redriveDeadLetter(request)).resolves.toMatchObject({
      redriven: true,
      sourceJobName: 'deadline.scan',
    });

    expect(audit.create).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ action: 'background_job.redrive_requested' }),
    );
    expect(audit.create).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ action: 'background_job.redrive_queued' }),
    );
    expect(audit.create.mock.invocationCallOrder[0]).toBeLessThan(
      producerQueue.add.mock.invocationCallOrder[0],
    );
    expect(deadLetter.remove).toHaveBeenCalledTimes(1);
    expect(observability.refreshNow).toHaveBeenCalledTimes(1);
  });

  it('nao mascara o resultado quando a liberacao do lock falha', async () => {
    const { service, redis } = build();
    redis.eval.mockRejectedValueOnce(new Error('redis unavailable'));

    await expect(service.redriveDeadLetter(request)).resolves.toMatchObject({
      redriven: true,
    });
  });
});
