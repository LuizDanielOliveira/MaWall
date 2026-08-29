import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import type { BackgroundJobResult } from './background-job.processor';
import { BackgroundJobsService } from './background-jobs.service';
import {
  BackgroundJobName,
  type BackgroundJobData,
  type DeadLetterJobData,
} from './background-jobs.types';
import { deadLetterJobId } from './dead-letter';

function config(values: Record<string, unknown> = {}) {
  return {
    get: jest.fn((key: string, fallback: unknown) => values[key] ?? fallback),
  };
}

function failedJob(
  overrides: Partial<Job<BackgroundJobData, BackgroundJobResult>> = {},
) {
  return {
    id: 'repeat:tenant-secret:customer@example.com',
    name: BackgroundJobName.DeadlineScan,
    data: { schemaVersion: 1, source: 'scheduler' },
    attemptsMade: 5,
    opts: { attempts: 5 },
    timestamp: new Date('2026-07-13T11:59:55.000Z').getTime(),
    finishedOn: new Date('2026-07-13T12:00:00.000Z').getTime(),
    failedReason: 'customer@example.com\u0000 failed using tenant-secret',
    getState: jest.fn().mockResolvedValue('failed'),
    remove: jest.fn().mockResolvedValue(undefined),
    ...overrides,
  } as unknown as Job<BackgroundJobData, BackgroundJobResult>;
}

type ReconciliationInternals = {
  failedJobsQueue: unknown;
  deadLetterQueue: unknown;
  failedJobReconciliationOffset: number;
  failedJobReconciliationTimer: ReturnType<typeof setInterval> | null;
  reconcileFinalFailedJobs(): Promise<void>;
  onJobFailed(
    job: Job<BackgroundJobData, BackgroundJobResult> | undefined,
    error: Error,
  ): void;
  startFailedJobReconciliation(): void;
  requestFailedJobReconciliation(): void;
  reportInfrastructureError(component: string, error: unknown): void;
};

function build(jobs: Job<BackgroundJobData, BackgroundJobResult>[] = []) {
  const observability = {
    status: jest.fn().mockReturnValue({ ready: true }),
    shutdown: jest.fn().mockResolvedValue(undefined),
  };
  const service = new BackgroundJobsService(
    config({
      NODE_ENV: 'production',
      REDIS_URL: 'redis://redis:6379',
      BACKGROUND_JOBS_MODE: 'queue',
      BACKGROUND_JOBS_ROLE: 'worker',
    }) as never,
    {} as never,
    observability as never,
    {} as never,
  );
  const sourceQueue = {
    getJobs: jest.fn().mockResolvedValue(jobs),
  };
  const redis = {
    get: jest.fn().mockResolvedValue(null),
  };
  const deadLetterQueue = {
    client: Promise.resolve(redis),
    getJob: jest.fn().mockResolvedValue(null),
    add: jest.fn().mockResolvedValue({}),
    count: jest.fn().mockResolvedValue(0),
  };
  const internals = service as unknown as ReconciliationInternals;
  internals.failedJobsQueue = sourceQueue;
  internals.deadLetterQueue = deadLetterQueue;

  return { service, internals, sourceQueue, deadLetterQueue, redis };
}

describe('BackgroundJobsService failed-job reconciliation', () => {
  it('copia somente falhas finais e persiste apenas o envelope sanitizado', async () => {
    const finalFailure = failedJob();
    const retryingGetState = jest.fn().mockResolvedValue('delayed');
    const retrying = failedJob({
      id: 'retrying',
      attemptsMade: 4,
      getState: retryingGetState,
    });
    const { internals, sourceQueue, deadLetterQueue } = build([
      finalFailure,
      retrying,
    ]);

    await internals.reconcileFinalFailedJobs();

    expect(sourceQueue.getJobs).toHaveBeenCalledWith(['failed'], 0, 99, true);
    expect(retryingGetState).toHaveBeenCalledTimes(1);
    expect(deadLetterQueue.add).toHaveBeenCalledTimes(1);
    const [name, data, options] = deadLetterQueue.add.mock
      .calls[0] as unknown as [string, DeadLetterJobData, { jobId: string }];
    expect(name).toBe('background.dead-letter');
    expect(data).toMatchObject({
      schemaVersion: 2,
      sourceJobName: BackgroundJobName.DeadlineScan,
      attempts: 5,
      failedAt: '2026-07-13T12:00:00.000Z',
      errorType: 'ReconciledFailure',
    });
    expect(options.jobId).toBe(deadLetterJobId(data));
    const serialized = JSON.stringify(data);
    expect(serialized).not.toContain('customer@example.com');
    expect(serialized).not.toContain('tenant-secret');
    expect(serialized).not.toContain('failed using');
  });

  it('retoma pelo cursor e limita cada ciclo a cinco paginas de cem', async () => {
    const staleFailedPage = Array.from({ length: 100 }, (_, index) =>
      failedJob({
        id: `pending-${index}`,
        attemptsMade: 4,
        getState: jest.fn().mockResolvedValue('delayed'),
      }),
    );
    const { internals, sourceQueue, deadLetterQueue } = build();
    sourceQueue.getJobs
      .mockResolvedValueOnce(staleFailedPage)
      .mockResolvedValueOnce(staleFailedPage)
      .mockResolvedValueOnce(staleFailedPage)
      .mockResolvedValueOnce(staleFailedPage)
      .mockResolvedValueOnce(staleFailedPage)
      .mockResolvedValueOnce([]);

    await internals.reconcileFinalFailedJobs();

    expect(sourceQueue.getJobs).toHaveBeenCalledTimes(5);
    expect(sourceQueue.getJobs).toHaveBeenNthCalledWith(
      5,
      ['failed'],
      400,
      499,
      true,
    );
    expect(internals.failedJobReconciliationOffset).toBe(500);
    expect(deadLetterQueue.add).not.toHaveBeenCalled();

    await internals.reconcileFinalFailedJobs();

    expect(sourceQueue.getJobs).toHaveBeenNthCalledWith(
      6,
      ['failed'],
      500,
      599,
      true,
    );
    expect(internals.failedJobReconciliationOffset).toBe(0);
  });

  it('nao reescreve falha que o ID deterministico ja garante na DLQ', async () => {
    const job = failedJob();
    const { internals, deadLetterQueue } = build([job]);
    deadLetterQueue.getJob.mockResolvedValueOnce({ id: 'existing' });

    await internals.reconcileFinalFailedJobs();

    expect(deadLetterQueue.getJob).toHaveBeenCalledTimes(1);
    expect(deadLetterQueue.add).not.toHaveBeenCalled();
  });

  it('nao ressuscita DLQ redirigida e remove a falha original', async () => {
    const sourceRemove = jest.fn().mockResolvedValue(undefined);
    const source = failedJob({ remove: sourceRemove as never });
    const recreatedRemove = jest.fn().mockResolvedValue(undefined);
    const { internals, deadLetterQueue, redis } = build([source]);
    // Compatibilidade: o tombstone novo ainda nao existe, mas o legado de
    // redrive continua sendo reconhecido durante sua janela de retencao.
    redis.get.mockResolvedValueOnce(null).mockResolvedValueOnce('v1');
    deadLetterQueue.getJob.mockResolvedValue({ remove: recreatedRemove });

    await internals.reconcileFinalFailedJobs();

    expect(deadLetterQueue.add).not.toHaveBeenCalled();
    expect(recreatedRemove).toHaveBeenCalledTimes(1);
    expect(sourceRemove).toHaveBeenCalledTimes(1);
    expect(redis.get).toHaveBeenCalledTimes(2);
  });

  it('fecha a corrida quando o tombstone aparece depois do add', async () => {
    const sourceRemove = jest.fn().mockResolvedValue(undefined);
    const source = failedJob({ remove: sourceRemove as never });
    const recreatedRemove = jest.fn().mockResolvedValue(undefined);
    const { internals, deadLetterQueue, redis } = build([source]);
    redis.get
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce('discard:resolution-1');
    deadLetterQueue.getJob
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ remove: recreatedRemove });

    await internals.reconcileFinalFailedJobs();

    expect(deadLetterQueue.add).toHaveBeenCalledTimes(1);
    expect(recreatedRemove).toHaveBeenCalledTimes(1);
    expect(sourceRemove).toHaveBeenCalledTimes(1);
    expect(redis.get).toHaveBeenCalledTimes(3);
  });

  it('para de REIDRATAR a DLQ acima do teto de retencao', async () => {
    // O `remove` sai nomeado aqui em vez de ser lido de volta como
    // `source.remove` no expect: ler o metodo do objeto ja tipado como `Job`
    // e o que `@typescript-eslint/unbound-method` acusa (teto ZERO), e o
    // arquivo ja usa esta forma nos casos REC-CLEAN. A prova nao muda — e o
    // MESMO duble, so referenciado direto.
    const sourceRemove = jest.fn().mockResolvedValue(undefined);
    const source = failedJob({ remove: sourceRemove as never });
    const { internals, sourceQueue, deadLetterQueue } = build([source]);
    // 5.000 falhas retidas x 4 filas de origem: acima disso a reconciliacao
    // repovoaria qualquer drenagem antes de o operador terminar o lote.
    deadLetterQueue.count.mockResolvedValue(20_000);

    await internals.reconcileFinalFailedJobs();

    // A falha SEM tombstone continua onde esta: materializa-la e exatamente o
    // que a pausa impede. A varredura acontece — e o preco da limpeza abaixo.
    expect(sourceQueue.getJobs).toHaveBeenCalled();
    expect(deadLetterQueue.add).not.toHaveBeenCalled();
    expect(sourceRemove).not.toHaveBeenCalled();
  });

  it('REC-CLEAN-01: acima do teto ele ainda LIMPA a falha que ja tem tombstone terminal', async () => {
    // Este e o elo que a degradacao do lote promete. Sem esta passada a
    // promessa seria falsa exatamente na condicao que a produz: com 71.347
    // envelopes (incidente de 18-19/07) o reconciliador ficava em ZERO
    // passadas ate a drenagem inteira terminar — horas —, e a falha fonte
    // orfa esperava por todo esse tempo.
    const sourceRemove = jest.fn().mockResolvedValue(undefined);
    const source = failedJob({ remove: sourceRemove as never });
    const { internals, deadLetterQueue, redis } = build([source]);
    deadLetterQueue.count.mockResolvedValue(71_347);
    redis.get.mockResolvedValueOnce('discard:resolution-1');

    await internals.reconcileFinalFailedJobs();

    expect(sourceRemove).toHaveBeenCalledTimes(1);
    // Limpar encolhe os dois lados; nao escreve UM envelope na DLQ. E por isso
    // que a limpeza pode rodar acima do teto sem afrouxar a retencao.
    expect(deadLetterQueue.add).not.toHaveBeenCalled();
  });

  it('REC-CLEAN-02: a limpeza acima do teto nao consome orcamento nem para na primeira fila', async () => {
    // O orcamento e negativo acima do teto. Se ele fosse usado como corte, a
    // passada de limpeza pararia antes do primeiro job — e a promessa voltaria
    // a ser falsa sem nenhum teste ficar vermelho.
    const sourceRemove = jest.fn().mockResolvedValue(undefined);
    const source = failedJob({ remove: sourceRemove as never });
    const { internals, sourceQueue, deadLetterQueue, redis } = build([source]);
    deadLetterQueue.count.mockResolvedValue(1_000_000);
    redis.get.mockResolvedValue('discard:resolution-1');

    await internals.reconcileFinalFailedJobs();

    expect(sourceQueue.getJobs).toHaveBeenCalled();
    expect(sourceRemove).toHaveBeenCalled();
    expect(deadLetterQueue.add).not.toHaveBeenCalled();
  });

  it('o caminho vivo continua gravando a DLQ acima do teto de retencao', async () => {
    const source = failedJob();
    const { internals, deadLetterQueue } = build();
    deadLetterQueue.count.mockResolvedValue(20_000);

    internals.onJobFailed(source, new TypeError('terminal failure'));
    await new Promise<void>((resolve) => setImmediate(resolve));

    // Suprimir a falha viva apagaria `deadLetterNewestAgeSeconds`, que e o
    // sinal de sangramento do readiness: o teto vale so para a reconciliacao.
    expect(deadLetterQueue.add).toHaveBeenCalledTimes(1);
  });

  it('o listener final nao grava DLQ quando o tombstone ja existe', async () => {
    const sourceRemove = jest.fn().mockResolvedValue(undefined);
    const source = failedJob({ remove: sourceRemove as never });
    const recreatedRemove = jest.fn().mockResolvedValue(undefined);
    const { internals, deadLetterQueue, redis } = build();
    redis.get.mockResolvedValueOnce('discard:resolution-1');
    deadLetterQueue.getJob.mockResolvedValueOnce({
      remove: recreatedRemove,
    });

    internals.onJobFailed(source, new TypeError('terminal failure'));
    await new Promise<void>((resolve) => setImmediate(resolve));

    expect(deadLetterQueue.add).not.toHaveBeenCalled();
    expect(recreatedRemove).toHaveBeenCalledTimes(1);
    expect(sourceRemove).toHaveBeenCalledTimes(1);
    expect(redis.get).toHaveBeenCalledTimes(1);
  });

  it('o listener final remove a escrita se o tombstone surgir durante o add', async () => {
    const sourceRemove = jest.fn().mockResolvedValue(undefined);
    const source = failedJob({ remove: sourceRemove as never });
    const recreatedRemove = jest.fn().mockResolvedValue(undefined);
    const { internals, deadLetterQueue, redis } = build();
    redis.get
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce('discard:resolution-1');
    deadLetterQueue.getJob.mockResolvedValueOnce({
      remove: recreatedRemove,
    });

    internals.onJobFailed(source, new TypeError('terminal failure'));
    await new Promise<void>((resolve) => setImmediate(resolve));

    expect(deadLetterQueue.add).toHaveBeenCalledTimes(1);
    expect(recreatedRemove).toHaveBeenCalledTimes(1);
    expect(sourceRemove).toHaveBeenCalledTimes(1);
    expect(redis.get).toHaveBeenCalledTimes(3);
  });

  it('recupera falha do listener com o mesmo ID deterministico', async () => {
    const job = failedJob();
    const { internals, deadLetterQueue } = build([job]);
    deadLetterQueue.add
      .mockRejectedValueOnce(new Error('redis unavailable'))
      .mockResolvedValueOnce({});

    internals.onJobFailed(job, new TypeError('listener failed'));
    await new Promise<void>((resolve) => setImmediate(resolve));
    await internals.reconcileFinalFailedJobs();

    expect(deadLetterQueue.add).toHaveBeenCalledTimes(2);
    const addCalls = deadLetterQueue.add.mock.calls as unknown as Array<
      [string, DeadLetterJobData, { jobId: string }]
    >;
    const firstCall = addCalls[0];
    const reconciledCall = addCalls[1];
    if (!firstCall || !reconciledCall) throw new Error('Missing DLQ calls');
    expect(reconciledCall[2].jobId).toBe(firstCall[2].jobId);
  });

  it('registra falhas com codigo e fingerprint sem expor mensagem', () => {
    const loggerError = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    try {
      const { internals } = build();
      const error = Object.assign(
        new Error('customer@example.com tenant-secret connection failure'),
        {
          name: 'PrismaClientKnownRequestError',
          code: 'P2028',
        },
      );
      internals.onJobFailed(
        failedJob({ attemptsMade: 1, opts: { attempts: 5 } }),
        error,
      );
      internals.reportInfrastructureError('database', error);

      const serialized = loggerError.mock.calls
        .map(([entry]) => String(entry))
        .join('\n');
      expect(serialized).toContain('P2028');
      expect(serialized).toMatch(/[a-f0-9]{64}/);
      expect(serialized).not.toContain('customer@example.com');
      expect(serialized).not.toContain('tenant-secret');
      expect(serialized).not.toContain('connection failure');
    } finally {
      loggerError.mockRestore();
    }
  });

  it('dispara imediatamente e mantem um unico ciclo periodico', () => {
    jest.useFakeTimers();
    try {
      const { internals } = build();
      const request = jest
        .spyOn(internals, 'requestFailedJobReconciliation')
        .mockImplementation(() => undefined);

      internals.startFailedJobReconciliation();
      expect(request).toHaveBeenCalledTimes(1);

      jest.advanceTimersByTime(60_000);
      expect(request).toHaveBeenCalledTimes(2);

      internals.startFailedJobReconciliation();
      jest.advanceTimersByTime(60_000);
      expect(request).toHaveBeenCalledTimes(3);

      if (internals.failedJobReconciliationTimer) {
        clearInterval(internals.failedJobReconciliationTimer);
      }
    } finally {
      jest.useRealTimers();
    }
  });
});
