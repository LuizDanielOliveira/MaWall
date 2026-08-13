import { ForbiddenException } from '@nestjs/common';
import {
  BackgroundDeadLetterResolutionOutcome,
  BackgroundDeadLetterResolutionStatus,
} from '@prisma/client';
import { createHash } from 'node:crypto';
import { BackgroundJobsService } from './background-jobs.service';
import { DeadLetterDiscardCategory } from './background-jobs.types';
import { deadLetterJobId } from './dead-letter';

function config(values: Record<string, unknown> = {}) {
  return {
    get: jest.fn((key: string, fallback: unknown) => values[key] ?? fallback),
  };
}

const scheduledAt = '2026-07-13T11:59:55.000Z';
const defaultRef = '0123456789abcdef01234567';

function envelope(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    schemaVersion: 2,
    sourceQueue: 'background-v1',
    sourceJobName: 'deadline.scan',
    sourceJobRef: defaultRef,
    scheduledAt,
    attempts: 5,
    failedAt: '2026-07-13T12:00:00.000Z',
    errorType: 'Error',
    errorFingerprint: 'a'.repeat(64),
    ...overrides,
  };
}

type TestEnvelope = {
  id: string;
  data: Record<string, unknown>;
};

function build(
  options: {
    envelopes?: TestEnvelope[];
    sourceFailures?: Array<Record<string, unknown>>;
    journalFailure?: boolean;
    existing?: Record<string, unknown> | null;
    config?: Record<string, unknown>;
  } = {},
) {
  const envelopes = options.envelopes ?? [
    {
      id: `dlq-deadline-scan-${defaultRef}-5`,
      data: envelope(),
    },
  ];
  const deadLetters = new Map(
    envelopes.map(({ id, data }) => {
      const job = {
        id,
        data,
        timestamp: Date.parse('2026-07-13T12:00:01.000Z'),
        getState: jest.fn().mockResolvedValue('waiting'),
        remove: jest.fn().mockResolvedValue(undefined),
      };
      return [id, job] as const;
    }),
  );
  const sourceFailures = options.sourceFailures ?? [];
  const redriveSource = {
    getState: jest.fn().mockResolvedValue('waiting'),
    retry: jest.fn().mockResolvedValue(undefined),
  };
  const producerQueue = {
    add: jest.fn().mockResolvedValue(redriveSource),
    getJobs: jest.fn().mockResolvedValue(sourceFailures),
  };
  let lockToken: string | null = null;
  const redis = {
    get: jest.fn((key: string) =>
      Promise.resolve(
        key.includes(':ops:resolution:lock-v1:') ? lockToken : null,
      ),
    ),
    set: jest.fn((_key: string, value: string) => {
      lockToken = value;
      return Promise.resolve('OK');
    }),
    eval: jest.fn().mockResolvedValue(1),
  };
  const deadLetterQueue = {
    client: Promise.resolve(redis),
    getJob: jest.fn((id: string) =>
      Promise.resolve(deadLetters.get(id) ?? null),
    ),
    getJobs: jest
      .fn()
      .mockImplementation(() => Promise.resolve([...deadLetters.values()])),
  };
  const observability = {
    status: jest.fn().mockReturnValue({ ready: true }),
    refreshNow: jest.fn().mockResolvedValue(undefined),
  };

  let current = options.existing ?? null;
  let activeRepair: Record<string, unknown> | null = null;
  const resolutions = {
    findByDeadLetterId: jest.fn((id: string) => {
      const items = (current?.items ?? []) as Array<{ deadLetterId: string }>;
      return Promise.resolve(
        items.some((item) => item.deadLetterId === id) ? current : null,
      );
    }),
    findByGroupKey: jest.fn((groupKey: string) =>
      Promise.resolve(current?.groupKey === groupKey ? current : null),
    ),
    begin: options.journalFailure
      ? jest.fn().mockRejectedValue(new Error('journal unavailable'))
      : jest.fn((input: Record<string, unknown>) => {
          current = resolutionRecord(input);
          return Promise.resolve({ record: current, created: true });
        }),
    ensureItems: jest.fn(
      (_resolutionId: string, items: Array<Record<string, unknown>>) => {
        if (!current) throw new Error('missing test journal');
        const byId = new Map(
          ((current.items ?? []) as Array<Record<string, unknown>>).map(
            (item) => [String(item.deadLetterId), item],
          ),
        );
        for (const item of items) byId.set(String(item.deadLetterId), item);
        current = { ...current, items: [...byId.values()] };
        return Promise.resolve(current);
      },
    ),
    expandRequestedScope: jest.fn(
      (input: {
        nextScopeRevision: string;
        observedSourceCount: number;
        items: Array<Record<string, unknown>>;
      }) => {
        if (!current) throw new Error('missing test journal');
        const byId = new Map(
          ((current.items ?? []) as Array<Record<string, unknown>>).map(
            (item) => [String(item.deadLetterId), item],
          ),
        );
        for (const item of input.items) {
          const previous = byId.get(String(item.deadLetterId));
          byId.set(String(item.deadLetterId), {
            ...previous,
            ...item,
            observed: Boolean(previous?.observed || item.observed),
          });
        }
        current = {
          ...current,
          scopeRevision: input.nextScopeRevision,
          observedSourceCount: input.observedSourceCount,
          items: [...byId.values()],
        };
        return Promise.resolve(current);
      },
    ),
    markRedisFenced: jest.fn(() => {
      if (!current) throw new Error('missing test journal');
      current = {
        ...current,
        status: BackgroundDeadLetterResolutionStatus.REDIS_FENCED,
        fencedAt: new Date(),
      };
      return Promise.resolve(current);
    }),
    complete: jest.fn(
      (input: {
        removedDeadLetterCount: number;
        removedSourceCount: number;
      }) => {
        if (!current) throw new Error('missing test journal');
        current = {
          ...current,
          status: BackgroundDeadLetterResolutionStatus.COMPLETED,
          removedDeadLetterCount: input.removedDeadLetterCount,
          removedSourceCount: input.removedSourceCount,
          completedAt: new Date('2026-07-13T12:01:00.000Z'),
        };
        return Promise.resolve(current);
      },
    ),
    findActiveRepair: jest.fn(() => Promise.resolve(activeRepair)),
    beginRepair: jest.fn(
      (input: {
        resolutionId: string;
        observedDeadLetterIds: string[];
        observedSourceCount: number;
      }) => {
        activeRepair = {
          id: 'repair-1',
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
        return Promise.resolve({ record: activeRepair, created: true });
      },
    ),
    ensureRepairScope: jest.fn(
      (input: {
        observedDeadLetterIds: string[];
        observedSourceCount: number;
      }) => {
        if (!activeRepair) throw new Error('missing test repair');
        const ids = new Set(
          (activeRepair.items as Array<{ deadLetterId: string }>).map(
            (item) => item.deadLetterId,
          ),
        );
        for (const id of input.observedDeadLetterIds) ids.add(id);
        activeRepair = {
          ...activeRepair,
          observedSourceCount: Math.max(
            Number(activeRepair.observedSourceCount),
            input.observedSourceCount,
          ),
          items: [...ids].map((deadLetterId) => ({ deadLetterId })),
        };
        return Promise.resolve(activeRepair);
      },
    ),
    markRepairRedisFenced: jest.fn(() => {
      if (!activeRepair) throw new Error('missing test repair');
      activeRepair = {
        ...activeRepair,
        status: BackgroundDeadLetterResolutionStatus.REDIS_FENCED,
      };
      return Promise.resolve(activeRepair);
    }),
    completeRepair: jest.fn(() => {
      if (!activeRepair) throw new Error('missing test repair');
      const completed = {
        ...activeRepair,
        activeResolutionId: null,
        status: BackgroundDeadLetterResolutionStatus.COMPLETED,
        removedDeadLetterCount: (
          activeRepair.items as Array<{ deadLetterId: string }>
        ).length,
        removedSourceCount: Number(activeRepair.observedSourceCount),
      };
      activeRepair = null;
      return Promise.resolve(completed);
    }),
  };
  const service = new BackgroundJobsService(
    config({
      NODE_ENV: 'production',
      BACKGROUND_JOBS_MODE: 'queue',
      BACKGROUND_JOBS_ROLE: 'api',
      // O runtime de producao recusa queue sem configuracao Redis. A fila e o
      // cliente abaixo sao fakes, mas o deployment simulado deve ser valido.
      REDIS_URL: 'redis://background-jobs-unit.test:6379',
      BACKGROUND_JOBS_REDRIVE_ENABLED: 'true',
      BACKGROUND_JOBS_DISCARD_ENABLED: 'true',
      ...options.config,
    }) as never,
    {} as never,
    observability as never,
    resolutions as never,
  );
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
    producerQueue,
    deadLetters,
    deadLetterQueue,
    redis,
    resolutions,
    observability,
  };
}

function resolutionRecord(input: Record<string, unknown>) {
  return {
    id: 'resolution-1',
    groupKey: input.groupKey,
    scopeRevision: input.scopeRevision ?? 'd'.repeat(64),
    requestedDeadLetterId: input.requestedDeadLetterId,
    sourceQueue: input.sourceQueue,
    sourceJobRef: input.sourceJobRef,
    sourceJobName: input.sourceJobName,
    scheduledAt: input.scheduledAt,
    attempts: input.attempts,
    outcome: input.outcome,
    category: input.category,
    reason: input.reason,
    status: BackgroundDeadLetterResolutionStatus.REQUESTED,
    actorTenantId: 'tenant-1',
    actorBranchId: null,
    actorUserId: 'user-1',
    redriveJobId: input.redriveJobId,
    observedSourceCount: input.observedSourceCount ?? 0,
    removedDeadLetterCount: 0,
    removedSourceCount: 0,
    fencedAt: null,
    completedAt: null,
    createdAt: new Date('2026-07-13T12:00:00.000Z'),
    updatedAt: new Date('2026-07-13T12:00:00.000Z'),
    items: input.items,
  };
}

const actor = { tenantId: 'tenant-1', branchId: null, userId: 'user-1' };
const defaultId = `dlq-deadline-scan-${defaultRef}-5`;
const defaultGroupKey = createHash('sha256')
  .update(`restaurant-os\nbackground-v1\n${defaultRef}\n5`)
  .digest('hex');
const redriveRequest = {
  deadLetterJobId: defaultId,
  confirmation: `REDRIVE:${defaultId}`,
  reason: 'Incidente corrigido e validado',
  actor,
};

describe('BackgroundJobsService terminal DLQ resolution', () => {
  it('mantem o descarte desabilitado por padrao antes de consultar o journal', async () => {
    const { service, resolutions, redis } = build({
      config: { BACKGROUND_JOBS_DISCARD_ENABLED: 'false' },
    });

    await expect(
      service.discardDeadLetter({
        deadLetterJobId: defaultId,
        confirmation: `DISCARD:${defaultId}`,
        expectedGroupKey: 'a'.repeat(64),
        expectedScopeRevision: 'b'.repeat(64),
        reason: 'Artefato confirmado do deploy anterior',
        category: DeadLetterDiscardCategory.DeploymentVersionSkew,
        actor,
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(resolutions.findByDeadLetterId).not.toHaveBeenCalled();
    expect(redis.set).not.toHaveBeenCalled();
  });

  it('exige confirmacao exata antes de consultar Redis ou journal', async () => {
    const { service, resolutions, redis } = build();

    await expect(
      service.redriveDeadLetter({
        ...redriveRequest,
        confirmation: 'REDRIVE:errado',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(resolutions.findByDeadLetterId).not.toHaveBeenCalled();
    expect(redis.set).not.toHaveBeenCalled();
  });

  it('falha fechado antes do enqueue e do fence quando o journal falha', async () => {
    const { service, producerQueue, deadLetters, redis } = build({
      journalFailure: true,
    });

    await expect(service.redriveDeadLetter(redriveRequest)).rejects.toThrow(
      'journal unavailable',
    );

    expect(producerQueue.add).not.toHaveBeenCalled();
    expect(deadLetters.get(defaultId)?.remove).not.toHaveBeenCalled();
    expect(
      (redis.eval.mock.calls as unknown[][]).some((call) =>
        String(call[0]).includes("redis.call('set'"),
      ),
    ).toBe(false);
  });

  it('persiste a intencao, reenfileira, cerca e conclui o redrive', async () => {
    const {
      service,
      producerQueue,
      deadLetters,
      redis,
      resolutions,
      observability,
    } = build();

    await expect(
      service.redriveDeadLetter(redriveRequest),
    ).resolves.toMatchObject({
      redriven: true,
      alreadyResolved: false,
      sourceJobName: 'deadline.scan',
    });

    expect(resolutions.begin).toHaveBeenCalledTimes(1);
    expect(resolutions.begin.mock.invocationCallOrder[0]).toBeLessThan(
      producerQueue.add.mock.invocationCallOrder[0],
    );
    expect(producerQueue.add).toHaveBeenCalledWith(
      'deadline.scan',
      {
        schemaVersion: 2,
        source: 'manual-redrive',
        scheduledAt,
      },
      expect.objectContaining({
        priority: 1,
        timestamp: Date.parse(scheduledAt),
      }),
    );
    expect(resolutions.markRedisFenced).toHaveBeenCalledTimes(1);
    expect(deadLetters.get(defaultId)?.remove).toHaveBeenCalledTimes(1);
    expect(resolutions.complete).toHaveBeenCalledWith(
      expect.objectContaining({ removedDeadLetterCount: 1 }),
    );
    expect(observability.refreshNow).toHaveBeenCalledTimes(1);
    expect(
      (redis.eval.mock.calls as unknown[][]).some((call) =>
        String(call[0]).includes('TERMINAL_RESOLUTION_CONFLICT'),
      ),
    ).toBe(true);
  });

  it('resolve como um grupo o par legado v1/v2 e a falha fonte', async () => {
    const rawSourceId = 'repeat:operational-load-capture-v1:1783943995000';
    const sourceRef = createHash('sha256')
      .update(rawSourceId)
      .digest('hex')
      .slice(0, 24);
    const v2Id = `dlq-operational-load-capture-${sourceRef}-5`;
    const v1Id = `dlq-unknown-${sourceRef}-5`;
    const v2 = envelope({
      sourceJobName: 'operational-load.capture',
      sourceJobRef: sourceRef,
    });
    const v1 = envelope({
      schemaVersion: 1,
      sourceJobName: 'unknown',
      sourceJobRef: sourceRef,
    });
    delete v1.scheduledAt;
    const sourceFailure = {
      id: rawSourceId,
      name: 'operational-load.capture',
      data: {
        schemaVersion: 2,
        source: 'manual-redrive',
        scheduledAt,
      },
      attemptsMade: 5,
      opts: { attempts: 5 },
      timestamp: Date.parse(scheduledAt),
      finishedOn: Date.parse('2026-07-13T12:00:00.000Z'),
      failedReason: 'Unknown background job',
      getState: jest.fn().mockResolvedValue('failed'),
      remove: jest.fn().mockResolvedValue(undefined),
    };
    const { service, producerQueue, deadLetters, resolutions } = build({
      envelopes: [
        { id: v1Id, data: v1 },
        { id: v2Id, data: v2 },
      ],
      sourceFailures: [sourceFailure],
    });
    const preview = await service.previewDeadLetterResolution(v2Id);

    await expect(
      service.discardDeadLetter({
        deadLetterJobId: v2Id,
        confirmation: `DISCARD:${v2Id}`,
        expectedGroupKey: preview.groupKey,
        expectedScopeRevision: preview.scopeRevision,
        reason: 'Incompatibilidade comprovada entre API e worker no deploy',
        category: DeadLetterDiscardCategory.DeploymentVersionSkew,
        actor,
      }),
    ).resolves.toMatchObject({
      discarded: true,
      alreadyResolved: false,
      removedDeadLetterCount: 2,
      removedSourceCount: 1,
    });

    expect(producerQueue.add).not.toHaveBeenCalled();
    expect(deadLetters.get(v1Id)?.remove).toHaveBeenCalledTimes(1);
    expect(deadLetters.get(v2Id)?.remove).toHaveBeenCalledTimes(1);
    expect(sourceFailure.remove).toHaveBeenCalledTimes(1);
    expect(resolutions.begin).toHaveBeenCalledWith(
      expect.objectContaining({
        outcome: BackgroundDeadLetterResolutionOutcome.DISCARD,
        category: DeadLetterDiscardCategory.DeploymentVersionSkew,
        items: expect.arrayContaining([
          expect.objectContaining({ deadLetterId: v1Id }),
          expect.objectContaining({ deadLetterId: v2Id }),
        ]) as unknown,
      }),
    );
  });

  it('resolve o grupo por derivacao mesmo com a DLQ acima do teto de varredura', async () => {
    const noise = Array.from({ length: 5_100 }, (_, index) => {
      const ref = index.toString(16).padStart(24, '0');
      return {
        id: `dlq-deadline-scan-${ref}-5`,
        data: envelope({ sourceJobRef: ref }),
      };
    });
    const { service, deadLetterQueue, deadLetters } = build({
      envelopes: [...noise, { id: defaultId, data: envelope() }],
    });
    const ordered = [...deadLetters.values()];
    // A varredura por paginas so parava quando a pagina voltava curta. Um fake
    // que ignora a janela devolve tudo de uma vez e nunca exercita o teto que
    // travou producao; este respeita [start, end].
    deadLetterQueue.getJobs.mockImplementation(
      (_states: string[], start: number, end: number) =>
        Promise.resolve(ordered.slice(start, end + 1)),
    );

    await expect(
      service.previewDeadLetterResolution(defaultId),
    ).resolves.toMatchObject({
      groupKey: defaultGroupKey,
      sourceJobName: 'deadline.scan',
      deadLetterCount: 1,
    });
    expect(deadLetterQueue.getJobs).not.toHaveBeenCalled();
  });

  it('deriva o envelope legado da fila de lane com o prefixo da fila', async () => {
    const laneQueue = 'background-critical-v1';
    const laneId = deadLetterJobId({
      sourceQueue: laneQueue,
      sourceJobName: 'deadline.scan',
      sourceJobRef: defaultRef,
      attempts: 5,
    });
    const laneLegacyId = deadLetterJobId({
      sourceQueue: laneQueue,
      sourceJobName: 'unknown',
      sourceJobRef: defaultRef,
      attempts: 5,
    });
    const { service, producerQueue, resolutions } = build({
      envelopes: [{ id: laneId, data: envelope({ sourceQueue: laneQueue }) }],
    });
    (
      service as unknown as { producerQueues: Map<string, unknown> }
    ).producerQueues.set(laneQueue, producerQueue);

    const preview = await service.previewDeadLetterResolution(laneId);
    await expect(
      service.discardDeadLetter({
        deadLetterJobId: laneId,
        confirmation: `DISCARD:${laneId}`,
        expectedGroupKey: preview.groupKey,
        expectedScopeRevision: preview.scopeRevision,
        reason: 'Artefato confirmado do deploy anterior',
        category: DeadLetterDiscardCategory.DeploymentVersionSkew,
        actor,
      }),
    ).resolves.toMatchObject({ discarded: true });

    const begun = resolutions.begin.mock.calls[0] as unknown as [
      { items: Array<{ deadLetterId: string }> },
    ];
    const ids = begun[0].items.map((item) => item.deadLetterId);
    expect(ids).toContain(laneLegacyId);
    expect(ids).not.toContain(`dlq-unknown-${defaultRef}-5`);
  });

  it('recusa redrive temporal legado sem instante logico', async () => {
    const legacy = envelope({
      schemaVersion: 1,
      sourceJobName: 'operational-load.capture',
    });
    delete legacy.scheduledAt;
    const { service, resolutions, producerQueue } = build({
      envelopes: [{ id: defaultId, data: legacy }],
    });

    await expect(service.redriveDeadLetter(redriveRequest)).rejects.toThrow(
      'Job temporal sem instante logico nao pode ser refeito',
    );
    expect(resolutions.begin).not.toHaveBeenCalled();
    expect(producerQueue.add).not.toHaveBeenCalled();
  });

  it('repara Redis e BullMQ quando o journal ja esta concluido', async () => {
    const existing = {
      ...resolutionRecord({
        groupKey: defaultGroupKey,
        requestedDeadLetterId: defaultId,
        sourceQueue: 'background-v1',
        sourceJobRef: defaultRef,
        sourceJobName: 'deadline.scan',
        scheduledAt: new Date(scheduledAt),
        attempts: 5,
        outcome: BackgroundDeadLetterResolutionOutcome.REDRIVE,
        category: null,
        reason: redriveRequest.reason,
        redriveJobId: `redrive-${'c'.repeat(64)}`,
        items: [
          {
            deadLetterId: defaultId,
            schemaVersion: 2,
            sourceJobName: 'deadline.scan',
            observed: true,
          },
        ],
      }),
      status: BackgroundDeadLetterResolutionStatus.COMPLETED,
      completedAt: new Date('2026-07-13T12:01:00.000Z'),
    };
    const { service, redis, resolutions, producerQueue, deadLetters } = build({
      existing,
    });

    await expect(
      service.redriveDeadLetter(redriveRequest),
    ).resolves.toMatchObject({ redriven: true, alreadyResolved: true });
    expect(redis.set).toHaveBeenCalledTimes(1);
    expect(deadLetters.get(defaultId)?.remove).toHaveBeenCalledTimes(1);
    expect(resolutions.begin).not.toHaveBeenCalled();
    expect(resolutions.beginRepair).toHaveBeenCalledWith(
      expect.objectContaining({ observedDeadLetterIds: [defaultId] }),
    );
    expect(resolutions.completeRepair).toHaveBeenCalledWith(
      expect.objectContaining({ repairId: 'repair-1' }),
    );
    expect(producerQueue.add).not.toHaveBeenCalled();
  });

  it('recusa preview stale antes de criar journal ou tombstone', async () => {
    const { service, resolutions, redis } = build();

    await expect(
      service.discardDeadLetter({
        deadLetterJobId: defaultId,
        confirmation: `DISCARD:${defaultId}`,
        expectedGroupKey: defaultGroupKey,
        expectedScopeRevision: 'f'.repeat(64),
        reason: 'Escopo conferido pelo operador antes da mudanca',
        category: DeadLetterDiscardCategory.DeploymentVersionSkew,
        actor,
      }),
    ).rejects.toThrow('O escopo da DLQ mudou');

    expect(resolutions.begin).not.toHaveBeenCalled();
    expect(
      (redis.eval.mock.calls as unknown[][]).some((call) =>
        String(call[0]).includes("redis.call('set'"),
      ),
    ).toBe(false);
  });

  it('exige novo preview quando um envelope previsto aparece apos REQUESTED', async () => {
    const legacyId = `dlq-unknown-${defaultRef}-5`;
    const baseline = build();
    const approvedPreview =
      await baseline.service.previewDeadLetterResolution(defaultId);
    const existing = resolutionRecord({
      groupKey: approvedPreview.groupKey,
      scopeRevision: approvedPreview.scopeRevision,
      requestedDeadLetterId: defaultId,
      sourceQueue: 'background-v1',
      sourceJobRef: defaultRef,
      sourceJobName: 'deadline.scan',
      scheduledAt: new Date(scheduledAt),
      attempts: 5,
      outcome: BackgroundDeadLetterResolutionOutcome.DISCARD,
      category: DeadLetterDiscardCategory.DeploymentVersionSkew,
      reason: 'Artefato confirmado do deploy anterior',
      redriveJobId: null,
      observedSourceCount: 0,
      items: [
        {
          deadLetterId: defaultId,
          schemaVersion: 2,
          sourceJobName: 'deadline.scan',
          observed: true,
        },
        {
          deadLetterId: legacyId,
          schemaVersion: 1,
          sourceJobName: 'unknown',
          observed: false,
        },
      ],
    });
    const legacy = envelope({
      schemaVersion: 1,
      sourceJobName: 'unknown',
    });
    delete legacy.scheduledAt;
    const { service, resolutions, deadLetters } = build({
      existing,
      envelopes: [
        { id: defaultId, data: envelope() },
        { id: legacyId, data: legacy },
      ],
    });

    await expect(
      service.discardDeadLetter({
        deadLetterJobId: defaultId,
        confirmation: `DISCARD:${defaultId}`,
        expectedGroupKey: approvedPreview.groupKey,
        expectedScopeRevision: approvedPreview.scopeRevision,
        reason: 'Artefato confirmado do deploy anterior',
        category: DeadLetterDiscardCategory.DeploymentVersionSkew,
        actor,
      }),
    ).rejects.toThrow('O escopo da DLQ mudou');

    expect(resolutions.expandRequestedScope).not.toHaveBeenCalled();
    expect(deadLetters.get(defaultId)?.remove).not.toHaveBeenCalled();
    expect(deadLetters.get(legacyId)?.remove).not.toHaveBeenCalled();
  });

  it('nao reenfileira quando existe tombstone legado de redrive', async () => {
    const { service, redis, resolutions, producerQueue } = build();
    redis.eval.mockImplementation((script: string) => {
      if (script.includes('allowed_legacy')) {
        return Promise.reject(new Error('LEGACY_RESOLUTION_CONFLICT'));
      }
      return Promise.resolve(1);
    });

    await expect(service.redriveDeadLetter(redriveRequest)).rejects.toThrow(
      'LEGACY_RESOLUTION_CONFLICT',
    );
    expect(resolutions.begin).not.toHaveBeenCalled();
    expect(producerQueue.add).not.toHaveBeenCalled();
  });

  it('nao mascara o sucesso quando apenas a liberacao do lock falha', async () => {
    const { service, redis } = build();
    redis.eval.mockImplementation((script: string) => {
      if (script.includes("redis.call('del'")) {
        return Promise.reject(new Error('redis unavailable'));
      }
      return Promise.resolve(1);
    });

    await expect(
      service.redriveDeadLetter(redriveRequest),
    ).resolves.toMatchObject({ redriven: true });
  });

  it('rejeita envelope v2 malformado antes do journal', async () => {
    const malformed = envelope();
    delete malformed.scheduledAt;
    const { service, resolutions, producerQueue } = build({
      envelopes: [{ id: defaultId, data: malformed }],
    });

    await expect(service.redriveDeadLetter(redriveRequest)).rejects.toThrow(
      'Dead letter nao encontrada',
    );
    expect(resolutions.begin).not.toHaveBeenCalled();
    expect(producerQueue.add).not.toHaveBeenCalled();
  });
});
