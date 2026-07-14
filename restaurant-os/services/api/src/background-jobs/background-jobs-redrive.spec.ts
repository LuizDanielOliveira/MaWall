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
    schemaVersion: 2,
    sourceQueue: 'background-v1',
    sourceJobName: 'deadline.scan',
    sourceJobRef: '0123456789abcdef01234567',
    scheduledAt: '2026-07-13T11:59:55.000Z',
    attempts: 5,
    failedAt: '2026-07-13T12:00:00.000Z',
    errorType: 'Error',
    errorFingerprint: 'a'.repeat(64),
  };

  function build(
    auditFailure = false,
    envelope: Record<string, unknown> = data,
  ) {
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
      data: envelope,
      getState: jest.fn().mockResolvedValue('waiting'),
      remove: jest.fn().mockResolvedValue(undefined),
    };
    const redis = {
      get: jest.fn().mockResolvedValue(null),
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
    const { service, audit, producerQueue, deadLetter, redis, observability } =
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
    expect(producerQueue.add).toHaveBeenCalledWith(
      'deadline.scan',
      {
        schemaVersion: 2,
        source: 'manual-redrive',
        scheduledAt: data.scheduledAt,
      },
      expect.objectContaining({
        priority: 1,
        timestamp: Date.parse(data.scheduledAt),
      }),
    );
    const redisSetCalls = redis.set.mock.calls as unknown as Array<
      [string, string, string, number, string]
    >;
    const tombstoneCall = redisSetCalls.find((call) =>
      String(call[0]).includes(':ops:redrive:completed-v1:'),
    );
    expect(tombstoneCall).toEqual([
      expect.stringMatching(/:ops:redrive:completed-v1:[a-f0-9]{64}$/),
      'v1',
      'PX',
      30 * 24 * 60 * 60 * 1_000,
      'NX',
    ]);
    const tombstoneOrder = redis.set.mock.invocationCallOrder[1];
    expect(audit.create.mock.invocationCallOrder[1]).toBeLessThan(
      tombstoneOrder,
    );
    expect(tombstoneOrder).toBeLessThan(
      deadLetter.remove.mock.invocationCallOrder[0],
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

  it('recusa redrive temporal legado sem instante logico', async () => {
    const legacyData: Record<string, unknown> = { ...data };
    delete legacyData.scheduledAt;
    const { service, audit, producerQueue, deadLetter } = build(false, {
      ...legacyData,
      schemaVersion: 1,
      sourceJobName: 'operational-load.capture',
    });

    await expect(service.redriveDeadLetter(request)).rejects.toThrow(
      'Job temporal sem instante logico nao pode ser refeito',
    );

    expect(audit.create).not.toHaveBeenCalled();
    expect(producerQueue.add).not.toHaveBeenCalled();
    expect(deadLetter.remove).not.toHaveBeenCalled();
  });

  it('aceita envelope v1 nao temporal sem instante logico', async () => {
    const legacyData: Record<string, unknown> = {
      ...data,
      schemaVersion: 1,
    };
    delete legacyData.scheduledAt;
    const { service, producerQueue, deadLetter } = build(false, legacyData);

    await expect(service.redriveDeadLetter(request)).resolves.toMatchObject({
      redriven: true,
      sourceJobName: 'deadline.scan',
    });

    expect(producerQueue.add).toHaveBeenCalledWith(
      'deadline.scan',
      {
        schemaVersion: 2,
        source: 'manual-redrive',
        scheduledAt: null,
      },
      expect.objectContaining({ priority: 1 }),
    );
    const queuedCalls = producerQueue.add.mock.calls as unknown as Array<
      [string, unknown, Record<string, unknown>]
    >;
    const queuedOptions = queuedCalls[0]?.[2];
    expect(queuedOptions).not.toHaveProperty('timestamp');
    expect(deadLetter.remove).toHaveBeenCalledTimes(1);
  });

  it('rejeita envelope v2 sem scheduledAt antes de auditar ou enfileirar', async () => {
    const malformedV2: Record<string, unknown> = { ...data };
    delete malformedV2.scheduledAt;
    const { service, audit, producerQueue, deadLetter } = build(
      false,
      malformedV2,
    );

    await expect(service.redriveDeadLetter(request)).rejects.toThrow(
      'Dead letter nao encontrada',
    );

    expect(audit.create).not.toHaveBeenCalled();
    expect(producerQueue.add).not.toHaveBeenCalled();
    expect(deadLetter.remove).not.toHaveBeenCalled();
  });
});
