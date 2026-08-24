import { ForbiddenException } from '@nestjs/common';
import {
  BackgroundDeadLetterResolutionOutcome,
  BackgroundDeadLetterResolutionStatus,
} from '@prisma/client';
import { BackgroundJobsService } from './background-jobs.service';
import {
  DEAD_LETTER_BATCH_MAX_GROUPS,
  DeadLetterDiscardCategory,
  type BackgroundSourceQueueName,
} from './background-jobs.types';
import { deadLetterDataFromFailedJob, deadLetterJobId } from './dead-letter';

const SOURCE_QUEUE: BackgroundSourceQueueName = 'background-outbound-v1';
const JOB = 'outbox.relay';
const ATTEMPTS = 5;
const actor = { tenantId: 'tenant-1', branchId: null, userId: 'user-1' };

function ref(index: number): string {
  return index.toString(16).padStart(24, '0');
}

function envelopeId(index: number, sourceJobName: string = JOB): string {
  return deadLetterJobId({
    sourceQueue: SOURCE_QUEUE,
    sourceJobName: sourceJobName as never,
    sourceJobRef: ref(index),
    attempts: ATTEMPTS,
  });
}

function envelope(index: number, sourceJobName: string = JOB) {
  return {
    schemaVersion: 2 as const,
    sourceQueue: SOURCE_QUEUE,
    sourceJobName,
    sourceJobRef: ref(index),
    scheduledAt: '2026-08-02T11:59:55.000Z',
    attempts: ATTEMPTS,
    failedAt: '2026-08-02T12:00:00.000Z',
    errorType: 'ReconciledFailure',
    errorFingerprint: 'a'.repeat(64),
  };
}

type Journal = {
  id: string;
  groupKey: string;
  scopeRevision: string;
  requestedDeadLetterId: string;
  sourceQueue: string;
  sourceJobRef: string;
  sourceJobName: string | null;
  scheduledAt: Date | null;
  attempts: number;
  outcome: BackgroundDeadLetterResolutionOutcome;
  category: string | null;
  reason: string;
  status: BackgroundDeadLetterResolutionStatus;
  actorTenantId: string;
  actorBranchId: string | null;
  actorUserId: string;
  redriveJobId: string | null;
  observedSourceCount: number;
  removedDeadLetterCount: number;
  removedSourceCount: number;
  fencedAt: Date | null;
  completedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  items: Array<Record<string, unknown>>;
};

function createResolutionStore() {
  const byGroup = new Map<string, Journal>();
  const repairs = new Map<string, Record<string, unknown>>();
  let sequence = 0;

  const byId = (resolutionId: string) =>
    [...byGroup.values()].find((record) => record.id === resolutionId);
  const mergeItems = (
    record: Journal,
    items: Array<Record<string, unknown>>,
  ) => {
    const merged = new Map(
      record.items.map((item) => [String(item.deadLetterId), item]),
    );
    for (const item of items) {
      const previous = merged.get(String(item.deadLetterId));
      merged.set(String(item.deadLetterId), {
        ...previous,
        ...item,
        observed: Boolean(previous?.observed || item.observed),
      });
    }
    record.items = [...merged.values()];
    return record;
  };

  return {
    records: byGroup,
    findByDeadLetterId: jest.fn((deadLetterId: string) =>
      Promise.resolve(
        [...byGroup.values()].find((record) =>
          record.items.some((item) => item.deadLetterId === deadLetterId),
        ) ?? null,
      ),
    ),
    findByGroupKey: jest.fn((groupKey: string) =>
      Promise.resolve(byGroup.get(groupKey) ?? null),
    ),
    begin: jest.fn((input: Record<string, unknown>) => {
      sequence += 1;
      const record: Journal = {
        id: `resolution-${sequence}`,
        groupKey: String(input.groupKey),
        scopeRevision: String(input.scopeRevision),
        requestedDeadLetterId: String(input.requestedDeadLetterId),
        sourceQueue: String(input.sourceQueue),
        sourceJobRef: String(input.sourceJobRef),
        sourceJobName: (input.sourceJobName as string | null) ?? null,
        scheduledAt: (input.scheduledAt as Date | null) ?? null,
        attempts: Number(input.attempts),
        outcome: input.outcome as BackgroundDeadLetterResolutionOutcome,
        category: (input.category as string | null) ?? null,
        reason: String(input.reason),
        status: BackgroundDeadLetterResolutionStatus.REQUESTED,
        actorTenantId: 'tenant-1',
        actorBranchId: null,
        actorUserId: 'user-1',
        redriveJobId: (input.redriveJobId as string | null) ?? null,
        observedSourceCount: Number(input.observedSourceCount ?? 0),
        removedDeadLetterCount: 0,
        removedSourceCount: 0,
        fencedAt: null,
        completedAt: null,
        createdAt: new Date('2026-08-03T12:00:00.000Z'),
        updatedAt: new Date('2026-08-03T12:00:00.000Z'),
        items: input.items as Array<Record<string, unknown>>,
      };
      byGroup.set(record.groupKey, record);
      return Promise.resolve({ record, created: true });
    }),
    ensureItems: jest.fn(
      (resolutionId: string, items: Array<Record<string, unknown>>) => {
        const record = byId(resolutionId);
        if (!record) throw new Error('missing test journal');
        return Promise.resolve(mergeItems(record, items));
      },
    ),
    expandRequestedScope: jest.fn(
      (input: {
        resolutionId: string;
        nextScopeRevision: string;
        observedSourceCount: number;
        items: Array<Record<string, unknown>>;
      }) => {
        const record = byId(input.resolutionId);
        if (!record) throw new Error('missing test journal');
        record.scopeRevision = input.nextScopeRevision;
        record.observedSourceCount = input.observedSourceCount;
        return Promise.resolve(mergeItems(record, input.items));
      },
    ),
    markRedisFenced: jest.fn((resolutionId: string) => {
      const record = byId(resolutionId);
      if (!record) throw new Error('missing test journal');
      record.status = BackgroundDeadLetterResolutionStatus.REDIS_FENCED;
      record.fencedAt = new Date('2026-08-03T12:00:01.000Z');
      return Promise.resolve(record);
    }),
    complete: jest.fn(
      (input: {
        resolutionId: string;
        removedDeadLetterCount: number;
        removedSourceCount: number;
      }) => {
        const record = byId(input.resolutionId);
        if (!record) throw new Error('missing test journal');
        record.status = BackgroundDeadLetterResolutionStatus.COMPLETED;
        record.removedDeadLetterCount = input.removedDeadLetterCount;
        record.removedSourceCount = input.removedSourceCount;
        record.completedAt = new Date('2026-08-03T12:00:02.000Z');
        return Promise.resolve(record);
      },
    ),
    findActiveRepair: jest.fn((resolutionId: string) =>
      Promise.resolve(repairs.get(resolutionId) ?? null),
    ),
    beginRepair: jest.fn(
      (input: {
        resolutionId: string;
        observedDeadLetterIds: string[];
        observedSourceCount: number;
      }) => {
        const record = {
          id: `repair-${input.resolutionId}`,
          resolutionId: input.resolutionId,
          activeResolutionId: input.resolutionId,
          status: BackgroundDeadLetterResolutionStatus.REQUESTED,
          observedSourceCount: input.observedSourceCount,
          removedDeadLetterCount: 0,
          removedSourceCount: 0,
          items: input.observedDeadLetterIds.map((deadLetterId) => ({
            deadLetterId,
          })),
        };
        repairs.set(input.resolutionId, record);
        return Promise.resolve({ record, created: true });
      },
    ),
    ensureRepairScope: jest.fn((input: { repairId: string }) =>
      Promise.resolve(
        [...repairs.values()].find((repair) => repair.id === input.repairId),
      ),
    ),
    markRepairRedisFenced: jest.fn((repairId: string) => {
      const repair = [...repairs.values()].find(
        (candidate) => candidate.id === repairId,
      );
      if (!repair) throw new Error('missing test repair');
      repair.status = BackgroundDeadLetterResolutionStatus.REDIS_FENCED;
      return Promise.resolve(repair);
    }),
    completeRepair: jest.fn((input: { repairId: string }) => {
      const entry = [...repairs.entries()].find(
        ([, repair]) => repair.id === input.repairId,
      );
      if (!entry) throw new Error('missing test repair');
      repairs.delete(entry[0]);
      return Promise.resolve({
        ...entry[1],
        status: BackgroundDeadLetterResolutionStatus.COMPLETED,
        removedDeadLetterCount: (
          entry[1].items as Array<{ deadLetterId: string }>
        ).length,
        removedSourceCount: Number(entry[1].observedSourceCount),
      });
    }),
  };
}

interface BuildOptions {
  envelopes?: Array<{
    index: number;
    sourceJobName?: string;
    state?: string;
  }>;
  sourceFailureIndexes?: number[];
  config?: Record<string, unknown>;
}

function build(options: BuildOptions = {}) {
  const deadLetters = new Map<
    string,
    {
      id: string;
      data: Record<string, unknown>;
      timestamp: number;
      getState: jest.Mock;
      remove: jest.Mock;
    }
  >();
  for (const item of options.envelopes ?? []) {
    const id = envelopeId(item.index, item.sourceJobName);
    const job = {
      id,
      data: envelope(item.index, item.sourceJobName),
      timestamp: Date.parse('2026-08-02T12:00:01.000Z'),
      getState: jest.fn().mockResolvedValue(item.state ?? 'waiting'),
      remove: jest.fn(() => {
        deadLetters.delete(id);
        return Promise.resolve(undefined);
      }),
    };
    deadLetters.set(id, job);
  }

  const sourceFailures = (options.sourceFailureIndexes ?? []).map((index) => {
    const job = {
      // O ID bruto do job fonte e o que vira `sourceJobRef` por sha256; o
      // teste usa o mesmo caminho do runtime para nao inventar identidade.
      id: `repeat:outbox-relay-v1:${index}`,
      name: JOB,
      data: { schemaVersion: 2, source: 'job-scheduler', schedulerId: 'x' },
      attemptsMade: ATTEMPTS,
      opts: { attempts: ATTEMPTS },
      timestamp: Date.parse('2026-08-02T11:59:55.000Z'),
      finishedOn: Date.parse('2026-08-02T12:00:00.000Z'),
      failedReason: 'Redis connection lost',
      getState: jest.fn().mockResolvedValue('failed'),
      remove: jest.fn(() => {
        const position = failedJobs.indexOf(job);
        if (position >= 0) failedJobs.splice(position, 1);
        return Promise.resolve(undefined);
      }),
    };
    return job;
  });
  const failedJobs = [...sourceFailures];

  const redriveSource = {
    getState: jest.fn().mockResolvedValue('waiting'),
    retry: jest.fn().mockResolvedValue(undefined),
  };
  const producerQueue = {
    add: jest.fn().mockResolvedValue(redriveSource),
    getJobs: jest.fn((_states: string[], start: number, end: number) =>
      Promise.resolve(failedJobs.slice(start, end + 1)),
    ),
  };

  const redisStore = new Map<string, string>();
  const redis = {
    get: jest.fn((key: string) => Promise.resolve(redisStore.get(key) ?? null)),
    set: jest.fn((key: string, value: string, ...args: unknown[]) => {
      if (args.includes('NX') && redisStore.has(key)) {
        return Promise.resolve(null);
      }
      redisStore.set(key, value);
      return Promise.resolve('OK');
    }),
    eval: jest.fn((script: string, _keys: number, ...args: unknown[]) => {
      if (script.includes("redis.call('del'")) {
        const key = String(args[0]);
        if (redisStore.get(key) === String(args[1])) redisStore.delete(key);
      }
      return Promise.resolve(1);
    }),
  };

  const deadLetterQueue = {
    client: Promise.resolve(redis),
    getJob: jest.fn((id: string) =>
      Promise.resolve(deadLetters.get(id) ?? null),
    ),
    getJobs: jest.fn((_states: string[], start: number, end: number) =>
      Promise.resolve([...deadLetters.values()].slice(start, end + 1)),
    ),
  };
  const observability = {
    status: jest.fn().mockReturnValue({ ready: true }),
    refreshNow: jest.fn().mockResolvedValue(undefined),
  };
  const resolutions = createResolutionStore();

  const config = {
    get: jest.fn((key: string, fallback: unknown) => {
      const values: Record<string, unknown> = {
        NODE_ENV: 'production',
        BACKGROUND_JOBS_MODE: 'queue',
        BACKGROUND_JOBS_ROLE: 'api',
        // Mantem a decisao de runtime equivalente a um deploy configurado;
        // as operacoes de rede continuam integralmente substituidas por fakes.
        REDIS_URL: 'redis://background-jobs-unit.test:6379',
        BACKGROUND_JOBS_TOPOLOGY: 'lanes',
        BACKGROUND_JOBS_REDRIVE_ENABLED: 'true',
        BACKGROUND_JOBS_DISCARD_ENABLED: 'true',
        ...options.config,
      };
      return values[key] ?? fallback;
    }),
  };

  const service = new BackgroundJobsService(
    config as never,
    {} as never,
    observability as never,
    resolutions as never,
  );
  const internals = service as unknown as {
    producerState: string;
    producerQueue: unknown;
    producerQueues: Map<string, unknown>;
    deadLetterQueue: unknown;
  };
  internals.producerState = 'up';
  internals.producerQueue = producerQueue;
  internals.producerQueues.set(SOURCE_QUEUE, producerQueue);
  internals.deadLetterQueue = deadLetterQueue;

  return {
    service,
    deadLetters,
    deadLetterQueue,
    producerQueue,
    sourceFailures,
    resolutions,
    redis,
    observability,
  };
}

function discardBatch(overrides: Record<string, unknown> = {}) {
  return {
    sourceJobName: JOB,
    sourceQueue: SOURCE_QUEUE,
    attempts: ATTEMPTS,
    limit: 50,
    confirmation: `DISCARD-BATCH:${JOB}`,
    reason: 'Acervo historico conferido: outbox 100% publicado',
    category: DeadLetterDiscardCategory.OperatorConfirmedNoReplay,
    actor,
    ...overrides,
  } as never;
}

describe('BackgroundJobsService drenagem em lote da DLQ', () => {
  it('resolve varios grupos numa unica chamada e devolve o relatorio da janela', async () => {
    const { service, deadLetters, producerQueue, resolutions } = build({
      envelopes: [
        { index: 1 },
        { index: 2 },
        { index: 3 },
        { index: 4, sourceJobName: 'projection.catch-up' },
      ],
    });

    const report = await service.discardDeadLetterBatch(discardBatch());

    expect(report.outcome).toBe('DISCARD');
    expect(report.totals).toMatchObject({
      groups: 3,
      resolved: 3,
      alreadyResolved: 0,
      failed: 0,
      removedDeadLetterCount: 3,
    });
    expect(report.byCategory).toEqual({ OPERATOR_CONFIRMED_NO_REPLAY: 3 });
    expect(report.byJob[JOB]).toMatchObject({ groups: 3, resolved: 3 });
    expect(report.selection).toMatchObject({
      mode: 'filter',
      selectedGroups: 3,
      truncatedByLimit: false,
      scanExhausted: true,
      // Varredura completa: nada ficou para o reconciliador.
      sourceScanBudgetExhausted: false,
    });
    expect(report.items).toHaveLength(3);
    expect(report.items.every((item) => item.status === 'RESOLVED')).toBe(true);

    // Um grupo por envelope da tarefa declarada; a tarefa de fora permanece.
    expect(resolutions.begin).toHaveBeenCalledTimes(3);
    expect(resolutions.complete).toHaveBeenCalledTimes(3);
    expect(deadLetters.has(envelopeId(4, 'projection.catch-up'))).toBe(true);
    // O lote paga UMA varredura da fila de falhas, nao uma por grupo.
    expect(producerQueue.getJobs).toHaveBeenCalledTimes(1);
  });

  it('remove tambem as falhas fonte pareadas, contadas em separado', async () => {
    const built = build({ envelopes: [], sourceFailureIndexes: [] });
    // A identidade do grupo vem do job fonte real: derivamos o envelope a
    // partir da mesma funcao usada pelo runtime.
    const failure = {
      id: 'repeat:outbox-relay-v1:1783943995000',
      name: JOB,
      data: { schemaVersion: 2, source: 'job-scheduler', schedulerId: 'x' },
      attemptsMade: ATTEMPTS,
      opts: { attempts: ATTEMPTS },
      timestamp: Date.parse('2026-08-02T11:59:55.000Z'),
      finishedOn: Date.parse('2026-08-02T12:00:00.000Z'),
      failedReason: 'Redis connection lost',
      getState: jest.fn().mockResolvedValue('failed'),
      remove: jest.fn().mockResolvedValue(undefined),
    };
    const data = deadLetterDataFromFailedJob(
      failure as never,
      undefined,
      SOURCE_QUEUE,
    );
    const id = deadLetterJobId(data);
    built.deadLetters.set(id, {
      id,
      data: data as unknown as Record<string, unknown>,
      timestamp: Date.parse('2026-08-02T12:00:01.000Z'),
      getState: jest.fn().mockResolvedValue('waiting'),
      remove: jest.fn(() => {
        built.deadLetters.delete(id);
        return Promise.resolve(undefined);
      }),
    });
    built.producerQueue.getJobs.mockImplementation(
      (_states: string[], start: number, end: number) =>
        Promise.resolve([failure].slice(start, end + 1)),
    );

    const report = await built.service.discardDeadLetterBatch(discardBatch());

    expect(report.totals).toMatchObject({
      groups: 1,
      resolved: 1,
      removedDeadLetterCount: 1,
      removedSourceCount: 1,
    });
    expect(failure.remove).toHaveBeenCalledTimes(1);
  });

  it('isola o grupo que falha e conclui os demais', async () => {
    const { service, deadLetters, resolutions } = build({
      envelopes: [
        { index: 1 },
        // Envelope em estado nao acionavel: o grupo dele precisa falhar
        // sozinho, sem derrubar a requisicao inteira.
        { index: 2, state: 'active' },
        { index: 3 },
      ],
    });

    const report = await service.discardDeadLetterBatch(discardBatch());

    expect(report.totals).toMatchObject({ groups: 3, resolved: 2, failed: 1 });
    const failed = report.items.find((item) => item.status === 'FAILED');
    expect(failed).toMatchObject({
      deadLetterJobId: envelopeId(2),
      failureStatus: 409,
      failureReason: 'Dead letter nao esta disponivel',
    });
    expect(report.failures).toEqual({ 'Dead letter nao esta disponivel': 1 });
    expect(resolutions.complete).toHaveBeenCalledTimes(2);
    // O envelope do grupo que falhou continua na fila, intacto.
    expect(deadLetters.has(envelopeId(2))).toBe(true);
    expect(deadLetters.has(envelopeId(1))).toBe(false);
    expect(deadLetters.has(envelopeId(3))).toBe(false);
  });

  it('nao resolve duas vezes quando o mesmo lote e reexecutado', async () => {
    const { service, resolutions } = build({
      envelopes: [{ index: 1 }, { index: 2 }],
    });

    const first = await service.discardDeadLetterBatch(discardBatch());
    expect(first.totals).toMatchObject({ resolved: 2, alreadyResolved: 0 });

    const replay = await service.discardDeadLetterBatch(
      discardBatch({
        deadLetterJobIds: [envelopeId(1), envelopeId(2)],
      }),
    );

    expect(replay.totals).toMatchObject({
      groups: 2,
      resolved: 0,
      alreadyResolved: 2,
      failed: 0,
    });
    expect(
      replay.items.every((item) => item.status === 'ALREADY_RESOLVED'),
    ).toBe(true);
    // A prova de idempotencia: nenhuma decisao nova, nenhuma conclusao nova.
    expect(resolutions.begin).toHaveBeenCalledTimes(2);
    expect(resolutions.complete).toHaveBeenCalledTimes(2);
  });

  it('respeita o teto por requisicao', async () => {
    const { service, resolutions } = build({
      envelopes: [1, 2, 3, 4, 5].map((index) => ({ index })),
    });

    await expect(
      service.discardDeadLetterBatch(
        discardBatch({ limit: DEAD_LETTER_BATCH_MAX_GROUPS + 1 }),
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(resolutions.begin).not.toHaveBeenCalled();

    const report = await service.discardDeadLetterBatch(
      discardBatch({ limit: 2 }),
    );

    expect(report.selection).toMatchObject({
      selectedGroups: 2,
      truncatedByLimit: true,
      scanExhausted: false,
    });
    expect(report.totals).toMatchObject({ groups: 2, resolved: 2 });
    expect(resolutions.begin).toHaveBeenCalledTimes(2);
  });

  it('mantem o kill switch e a confirmacao valendo para o lote', async () => {
    const disabled = build({
      envelopes: [{ index: 1 }],
      config: { BACKGROUND_JOBS_DISCARD_ENABLED: 'false' },
    });
    await expect(
      disabled.service.discardDeadLetterBatch(discardBatch()),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(disabled.resolutions.begin).not.toHaveBeenCalled();
    expect(disabled.redis.set).not.toHaveBeenCalled();

    const enabled = build({ envelopes: [{ index: 1 }] });
    await expect(
      enabled.service.discardDeadLetterBatch(
        discardBatch({ confirmation: 'DISCARD-BATCH:projection.catch-up' }),
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(enabled.resolutions.begin).not.toHaveBeenCalled();
    expect(enabled.redis.set).not.toHaveBeenCalled();
  });

  it('recusa identidade fora da tarefa declarada antes de qualquer escrita', async () => {
    const foreignId = envelopeId(4, 'projection.catch-up');
    const { service, deadLetters, resolutions } = build({
      envelopes: [
        { index: 1 },
        { index: 4, sourceJobName: 'projection.catch-up' },
      ],
    });

    const report = await service.discardDeadLetterBatch(
      discardBatch({
        deadLetterJobIds: [
          envelopeId(1),
          foreignId,
          'dlq-nao-existe-1234567890',
        ],
      }),
    );

    expect(report.selection.mode).toBe('identities');
    expect(report.selection.rejected).toEqual([
      {
        deadLetterJobId: foreignId,
        reason: 'Envelope fora do escopo declarado no lote',
      },
      {
        deadLetterJobId: 'dlq-nao-existe-1234567890',
        reason: 'Dead letter nao encontrada',
      },
    ]);
    expect(report.totals).toMatchObject({ groups: 1, resolved: 1 });
    expect(deadLetters.has(foreignId)).toBe(true);
    expect(resolutions.begin).toHaveBeenCalledTimes(1);
  });

  it('reprocessa em lote pelo mesmo caminho de escrita', async () => {
    const { service, producerQueue, resolutions } = build({
      envelopes: [{ index: 1 }, { index: 2 }],
    });

    const report = await service.redriveDeadLetterBatch({
      sourceJobName: JOB,
      sourceQueue: SOURCE_QUEUE,
      attempts: ATTEMPTS,
      limit: 10,
      confirmation: `REDRIVE-BATCH:${JOB}`,
      reason: 'Causa corrigida e idempotencia provada',
      actor,
    });

    expect(report.outcome).toBe('REDRIVE');
    expect(report.totals).toMatchObject({ groups: 2, resolved: 2, failed: 0 });
    expect(report.byCategory).toEqual({});
    expect(producerQueue.add).toHaveBeenCalledTimes(2);
    expect(resolutions.begin).toHaveBeenCalledTimes(2);
    expect(
      resolutions.begin.mock.calls.every(
        (call) =>
          (call[0] as { outcome: string }).outcome ===
          BackgroundDeadLetterResolutionOutcome.REDRIVE,
      ),
    ).toBe(true);
    expect(report.items.every((item) => item.redriveJobId !== null)).toBe(true);
  });

  it('recusa lote de redrive para job desconhecido', async () => {
    const { service, resolutions } = build({ envelopes: [{ index: 1 }] });

    await expect(
      service.redriveDeadLetterBatch({
        sourceJobName: 'unknown',
        sourceQueue: SOURCE_QUEUE,
        attempts: ATTEMPTS,
        limit: 10,
        confirmation: 'REDRIVE-BATCH:unknown',
        reason: 'Tentativa de reprocessar envelope legado',
        actor,
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(resolutions.begin).not.toHaveBeenCalled();
  });
  it('DEG-01: fila de falhas maior que o orcamento nao derruba a janela - resolve e AVISA no relatorio', async () => {
    const built = build({
      envelopes: [{ index: 1 }, { index: 2 }, { index: 3 }],
    });
    // Medido em producao em 24/08/2026: com a lista de falhas no teto de
    // retencao (5.000) e o CLI falando com o Redis por um proxy TCP, a
    // varredura custa 25s em background-outbound-v1 e 53s em
    // background-critical-v1. Com o orcamento antigo de 15s o lote inteiro era
    // RECUSADO com ConflictException, e a campanha das 71.347 mensagens do
    // incidente de julho nao descartava uma unica: as duas maiores familias
    // nem chegavam a escrever.
    const pagina = Array.from({ length: 100 }, (_, i) => ({
      id: `repeat:outbox-relay-v1:orfa-${i}`,
      name: JOB,
      data: { schemaVersion: 2, source: 'job-scheduler', schedulerId: 'x' },
      attemptsMade: ATTEMPTS,
      opts: { attempts: ATTEMPTS },
      timestamp: Date.parse('2026-08-02T11:59:55.000Z'),
      finishedOn: Date.parse('2026-08-02T12:00:00.000Z'),
      failedReason: 'Redis connection lost',
      getState: jest.fn().mockResolvedValue('failed'),
      remove: jest.fn().mockResolvedValue(undefined),
    }));
    // Uma falha fonte PAREADA com um envelope real, na PRIMEIRA pagina — ou
    // seja, DENTRO do pedaco varrido antes do corte. Sem ela a prova aceitaria
    // um indice vazio: os 100 jobs orfaos nao pareiam com envelope nenhum, e
    // `removedSourceCount` seria 0 com indice cheio, parcial OU jogado fora.
    const pareada = {
      id: 'repeat:outbox-relay-v1:1783943995000',
      name: JOB,
      data: { schemaVersion: 2, source: 'job-scheduler', schedulerId: 'x' },
      attemptsMade: ATTEMPTS,
      opts: { attempts: ATTEMPTS },
      timestamp: Date.parse('2026-08-02T11:59:55.000Z'),
      finishedOn: Date.parse('2026-08-02T12:00:00.000Z'),
      failedReason: 'Redis connection lost',
      getState: jest.fn().mockResolvedValue('failed'),
      remove: jest.fn().mockResolvedValue(undefined),
    };
    const dadosPareada = deadLetterDataFromFailedJob(
      pareada as never,
      undefined,
      SOURCE_QUEUE,
    );
    const idPareada = deadLetterJobId(dadosPareada);
    built.deadLetters.set(idPareada, {
      id: idPareada,
      data: dadosPareada as unknown as Record<string, unknown>,
      timestamp: Date.parse('2026-08-02T12:00:01.000Z'),
      getState: jest.fn().mockResolvedValue('waiting'),
      remove: jest.fn(() => {
        built.deadLetters.delete(idPareada);
        return Promise.resolve(undefined);
      }),
    });

    // Relogio controlado: cada pagina custa 40s, entao o orcamento de 90s
    // acaba NO MEIO da varredura, e nao no fim de uma fila curta.
    let agora = Date.parse('2026-08-24T12:00:00.000Z');
    const relogio = jest.spyOn(Date, 'now').mockImplementation(() => agora);
    let chamada = 0;
    built.producerQueue.getJobs.mockImplementation(() => {
      agora += 40_000;
      chamada += 1;
      return Promise.resolve(
        chamada === 1 ? [pareada, ...pagina.slice(1)] : pagina,
      );
    });

    try {
      const report = await built.service.discardDeadLetterBatch(discardBatch());

      // O trabalho foi FEITO: nem excecao, nem janela perdida.
      expect(report.totals).toMatchObject({
        groups: 4,
        resolved: 4,
        failed: 0,
        removedDeadLetterCount: 4,
      });
      // O corte aparece — a falha fonte da cauda nao varrida fica para o
      // reconciliador, e quem le o relatorio sabe disso sem precisar deduzir.
      expect(report.selection.sourceScanBudgetExhausted).toBe(true);
      // E o pedaco JA varrido nao e jogado fora: a falha pareada da primeira
      // pagina foi removida junto, com o corte ligado.
      expect(report.totals.removedSourceCount).toBe(1);
      expect(pareada.remove).toHaveBeenCalledTimes(1);
      expect(built.producerQueue.getJobs.mock.calls.length).toBeGreaterThan(1);
    } finally {
      relogio.mockRestore();
    }
  });

  it('DEG-02: o grupo UNICO continua recusando varredura incompleta', async () => {
    // A degradacao vale para o LOTE, que existe justamente para a fila grande.
    // No caminho interativo o operador espera a resposta de UMA resolucao:
    // responder "esse grupo nao tem falha fonte" sem ter olhado a fila inteira
    // seria mentira, entao ali o estouro continua sendo erro.
    const built = build({ envelopes: [{ index: 1 }] });
    const pagina = Array.from({ length: 100 }, (_, i) => ({
      id: `repeat:outbox-relay-v1:orfa-${i}`,
      name: JOB,
      data: { schemaVersion: 2, source: 'job-scheduler', schedulerId: 'x' },
      attemptsMade: ATTEMPTS,
      opts: { attempts: ATTEMPTS },
      timestamp: Date.parse('2026-08-02T11:59:55.000Z'),
      finishedOn: Date.parse('2026-08-02T12:00:00.000Z'),
      failedReason: 'Redis connection lost',
      getState: jest.fn().mockResolvedValue('failed'),
      remove: jest.fn().mockResolvedValue(undefined),
    }));
    let agora = Date.parse('2026-08-24T12:00:00.000Z');
    const relogio = jest.spyOn(Date, 'now').mockImplementation(() => agora);
    built.producerQueue.getJobs.mockImplementation(() => {
      agora += 20_000;
      return Promise.resolve(pagina);
    });

    try {
      await expect(
        built.service.redriveDeadLetter({
          deadLetterJobId: envelopeId(1),
          confirmation: `REDRIVE:${envelopeId(1)}`,
          reason: 'Reprocessamento interativo de um grupo unico pelo operador',
          actor,
        } as never),
      ).rejects.toThrow('Fila de falhas excede o limite seguro de resolucao');
    } finally {
      relogio.mockRestore();
    }
  });
});
