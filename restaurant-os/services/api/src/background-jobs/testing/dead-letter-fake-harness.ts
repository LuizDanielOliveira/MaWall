import {
  BackgroundDeadLetterResolutionOutcome,
  BackgroundDeadLetterResolutionStatus,
} from '@prisma/client';
import { BackgroundJobsService } from '../background-jobs.service';
import type { BackgroundSourceQueueName } from '../background-jobs.types';
import { deadLetterJobId } from '../dead-letter';
import type {
  DrainFenceOps,
  DrainInventoryEnvelope,
  DrainInventorySource,
} from '../dead-letter-drain.runner';

/**
 * DLQ FAKE completa para exercitar o ferramental de drenagem SEM Redis, SEM
 * Postgres e SEM fila real: fila DLQ em Map, Redis fake com NX/eval, journal
 * de resolucao em memoria e o BackgroundJobsService REAL por cima (mesmo shim
 * de internals usado por background-jobs-batch.spec.ts). Livre de jest de
 * proposito: o harness roda em qualquer contexto (spec de integracao, CLI em
 * modo demonstracao) sem depender de globals de teste.
 */

export const FAKE_DLQ_SOURCE_QUEUE: BackgroundSourceQueueName =
  'background-outbound-v1';

export interface FakeEnvelopeSeed {
  index: number;
  sourceJobName?: string;
  sourceQueue?: BackgroundSourceQueueName;
  schemaVersion?: 1 | 2;
  scheduledAt?: string | null;
  failedAt?: string;
  attempts?: number;
  state?: string;
  /** Substitui o corpo inteiro (caso malformado). Exige `id`. */
  rawData?: Record<string, unknown>;
  id?: string;
}

export interface FakeDeadLetterJob {
  id: string;
  data: Record<string, unknown>;
  timestamp: number;
  getState(): Promise<string>;
  remove(): Promise<void>;
}

export function fakeEnvelopeRef(index: number): string {
  return index.toString(16).padStart(24, '0');
}

export function fakeEnvelopeId(seed: FakeEnvelopeSeed): string {
  if (seed.id) return seed.id;
  return deadLetterJobId({
    sourceQueue: seed.sourceQueue ?? FAKE_DLQ_SOURCE_QUEUE,
    sourceJobName: (seed.sourceJobName ?? 'outbox.relay') as never,
    sourceJobRef: fakeEnvelopeRef(seed.index),
    attempts: seed.attempts ?? 5,
  });
}

export function fakeEnvelopeData(
  seed: FakeEnvelopeSeed,
): Record<string, unknown> {
  if (seed.rawData) return seed.rawData;
  return {
    schemaVersion: seed.schemaVersion ?? 2,
    sourceQueue: seed.sourceQueue ?? FAKE_DLQ_SOURCE_QUEUE,
    sourceJobName: seed.sourceJobName ?? 'outbox.relay',
    sourceJobRef: fakeEnvelopeRef(seed.index),
    scheduledAt:
      seed.scheduledAt !== undefined
        ? seed.scheduledAt
        : '2026-08-02T11:59:55.000Z',
    attempts: seed.attempts ?? 5,
    failedAt: seed.failedAt ?? '2026-08-02T12:00:00.000Z',
    errorType: 'ReconciledFailure',
    errorFingerprint: 'a'.repeat(64),
  };
}

/**
 * Cercamento de resolucao: os dois scripts Lua do runtime recebem
 * KEYS[1]=lock, KEYS[2..count+1]=tombstones terminais e
 * KEYS[count+2..2*count+1]=tombstones legados. O script de LEITURA
 * (assertResolutionFenceAvailable) traz 3 ARGV (count, allowed_legacy,
 * lock_token); o de ESCRITA (fenceDeadLetterResolution) traz 5 (count, marker,
 * ttl, allowed_legacy, lock_token) e carimba os tombstones.
 *
 * O fake executa EXATAMENTE o programa que recebeu: cada guarda so vale se
 * estiver escrita no script. E isso que torna o corpo do Lua load-bearing —
 * esvaziar um dos scripts deixa de ser invisivel para as provas.
 */
function evalResolutionFence(
  script: string,
  store: Map<string, string>,
  keys: string[],
  argv: string[],
): Promise<number> {
  const count = Number(argv[0]);
  const writes = argv.length >= 5;
  const marker = writes ? argv[1] : null;
  const allowedLegacy = writes ? argv[3] : argv[1];
  const lockToken = writes ? argv[4] : argv[2];
  const terminalKeys = keys.slice(1, count + 1);
  const legacyKeys = keys.slice(count + 1, count * 2 + 1);
  if (
    script.includes('RESOLUTION_LOCK_LOST') &&
    store.get(keys[0]) !== lockToken
  ) {
    return Promise.reject(new Error('RESOLUTION_LOCK_LOST'));
  }
  if (script.includes('TERMINAL_RESOLUTION_CONFLICT')) {
    for (const key of terminalKeys) {
      const current = store.get(key);
      if (current !== undefined && current !== marker) {
        return Promise.reject(new Error('TERMINAL_RESOLUTION_CONFLICT'));
      }
    }
  }
  if (script.includes('LEGACY_RESOLUTION_CONFLICT')) {
    for (const key of legacyKeys) {
      const current = store.get(key);
      if (
        current !== undefined &&
        current !== marker &&
        current !== allowedLegacy
      ) {
        return Promise.reject(new Error('LEGACY_RESOLUTION_CONFLICT'));
      }
    }
  }
  if (marker !== null && script.includes("redis.call('set'")) {
    for (const key of [...terminalKeys, ...legacyKeys]) store.set(key, marker);
  }
  return Promise.resolve(count);
}

/**
 * Redis fake minimo: get/set(NX,PX)/eval com os scripts usados pelo runtime e
 * pelo fence da campanha — renovacao por pexpire, release por del condicional,
 * takeover por compare-and-set (todos de UMA chave) e os dois scripts de
 * cercamento de resolucao (multi-chave, delegados acima). TTL nao e simulado —
 * os testes provam posse, CAS e tombstone, nao expiracao por relogio.
 */
export function createFakeRedis() {
  const store = new Map<string, string>();
  const ops: DrainFenceOps & { store: Map<string, string> } = {
    store,
    get: (key) => Promise.resolve(store.get(key) ?? null),
    set: (key, value, _px, _ttl, condition) => {
      if (condition === 'NX' && store.has(key)) {
        return Promise.resolve(null);
      }
      store.set(key, value);
      return Promise.resolve('OK' as const);
    },
    eval: (script, numberOfKeys, ...args) => {
      const keys = args.slice(0, numberOfKeys).map(String);
      const argv = args.slice(numberOfKeys).map(String);
      if (numberOfKeys !== 1) {
        return evalResolutionFence(script, store, keys, argv);
      }
      const key = keys[0];
      if (store.get(key) !== argv[0]) return Promise.resolve(0);
      if (script.includes('pexpire')) return Promise.resolve(1);
      if (script.includes("redis.call('set'")) {
        store.set(key, argv[1]);
        return Promise.resolve(1);
      }
      if (script.includes("redis.call('del'")) {
        store.delete(key);
        return Promise.resolve(1);
      }
      return Promise.resolve(0);
    },
  };
  return ops;
}

interface FakeResolutionRecord {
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
}

/**
 * Journal de resolucao em memoria, com a MESMA semantica observavel do store
 * Prisma que o runtime usa (portado de background-jobs-batch.spec.ts, sem
 * jest.fn). `records` fica exposto para o teste conferir contagens e atores.
 */
export function createFakeResolutionStore() {
  const byGroup = new Map<string, FakeResolutionRecord>();
  const repairs = new Map<string, Record<string, unknown>>();
  /** Reparos que FECHARAM — o teste confere que o replay nao duplicou efeito. */
  const completedRepairs: Array<Record<string, unknown>> = [];
  let sequence = 0;

  const byId = (resolutionId: string) =>
    [...byGroup.values()].find((record) => record.id === resolutionId);
  const mergeItems = (
    record: FakeResolutionRecord,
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
    openRepairs: repairs,
    completedRepairs,
    findByDeadLetterId: (deadLetterId: string) =>
      Promise.resolve(
        [...byGroup.values()].find((record) =>
          record.items.some((item) => item.deadLetterId === deadLetterId),
        ) ?? null,
      ),
    findByGroupKey: (groupKey: string) =>
      Promise.resolve(byGroup.get(groupKey) ?? null),
    begin: (input: Record<string, unknown>) => {
      sequence += 1;
      const actor = input.actor as
        { tenantId?: unknown; userId?: unknown } | undefined;
      const record: FakeResolutionRecord = {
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
        actorTenantId:
          typeof actor?.tenantId === 'string' ? actor.tenantId : 'tenant-fake',
        actorBranchId: null,
        actorUserId:
          typeof actor?.userId === 'string' ? actor.userId : 'user-fake',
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
    },
    ensureItems: (
      resolutionId: string,
      items: Array<Record<string, unknown>>,
    ) => {
      const record = byId(resolutionId);
      if (!record) throw new Error('missing fake journal');
      return Promise.resolve(mergeItems(record, items));
    },
    expandRequestedScope: (input: {
      resolutionId: string;
      nextScopeRevision: string;
      observedSourceCount: number;
      items: Array<Record<string, unknown>>;
    }) => {
      const record = byId(input.resolutionId);
      if (!record) throw new Error('missing fake journal');
      record.scopeRevision = input.nextScopeRevision;
      record.observedSourceCount = input.observedSourceCount;
      return Promise.resolve(mergeItems(record, input.items));
    },
    markRedisFenced: (resolutionId: string) => {
      const record = byId(resolutionId);
      if (!record) throw new Error('missing fake journal');
      record.status = BackgroundDeadLetterResolutionStatus.REDIS_FENCED;
      record.fencedAt = new Date('2026-08-03T12:00:01.000Z');
      return Promise.resolve(record);
    },
    complete: (input: {
      resolutionId: string;
      removedDeadLetterCount: number;
      removedSourceCount: number;
    }) => {
      const record = byId(input.resolutionId);
      if (!record) throw new Error('missing fake journal');
      record.status = BackgroundDeadLetterResolutionStatus.COMPLETED;
      record.removedDeadLetterCount = input.removedDeadLetterCount;
      record.removedSourceCount = input.removedSourceCount;
      record.completedAt = new Date('2026-08-03T12:00:02.000Z');
      return Promise.resolve(record);
    },
    findActiveRepair: (resolutionId: string) =>
      Promise.resolve(repairs.get(resolutionId) ?? null),
    beginRepair: (input: {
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
    ensureRepairScope: (input: { repairId: string }) =>
      Promise.resolve(
        [...repairs.values()].find((repair) => repair.id === input.repairId),
      ),
    markRepairRedisFenced: (repairId: string) => {
      const repair = [...repairs.values()].find(
        (candidate) => candidate.id === repairId,
      );
      if (!repair) throw new Error('missing fake repair');
      repair.status = BackgroundDeadLetterResolutionStatus.REDIS_FENCED;
      return Promise.resolve(repair);
    },
    completeRepair: (input: { repairId: string }) => {
      const entry = [...repairs.entries()].find(
        ([, repair]) => repair.id === input.repairId,
      );
      if (!entry) throw new Error('missing fake repair');
      repairs.delete(entry[0]);
      const closed = {
        ...entry[1],
        status: BackgroundDeadLetterResolutionStatus.COMPLETED,
        removedDeadLetterCount: (
          entry[1].items as Array<{ deadLetterId: string }>
        ).length,
        removedSourceCount: Number(entry[1].observedSourceCount),
      };
      completedRepairs.push(closed);
      return Promise.resolve(closed);
    },
  };
}

export interface FakeDeadLetterWorldOptions {
  envelopes?: FakeEnvelopeSeed[];
  config?: Record<string, unknown>;
}

export interface FakeDeadLetterWorld {
  service: BackgroundJobsService;
  deadLetters: Map<string, FakeDeadLetterJob>;
  redis: ReturnType<typeof createFakeRedis>;
  resolutions: ReturnType<typeof createFakeResolutionStore>;
  inventorySource: DrainInventorySource;
  fenceOps: DrainFenceOps;
  seed(seeds: FakeEnvelopeSeed[]): void;
}

export function createFakeDeadLetterWorld(
  options: FakeDeadLetterWorldOptions = {},
): FakeDeadLetterWorld {
  const deadLetters = new Map<string, FakeDeadLetterJob>();
  const seed = (seeds: FakeEnvelopeSeed[]) => {
    for (const item of seeds) {
      const id = fakeEnvelopeId(item);
      const job: FakeDeadLetterJob = {
        id,
        data: fakeEnvelopeData(item),
        timestamp: Date.parse('2026-08-02T12:00:01.000Z'),
        getState: () => Promise.resolve(item.state ?? 'waiting'),
        remove: () => {
          deadLetters.delete(id);
          return Promise.resolve(undefined);
        },
      };
      deadLetters.set(id, job);
    }
  };
  seed(options.envelopes ?? []);

  const redriveSource = {
    getState: () => Promise.resolve('waiting'),
    retry: () => Promise.resolve(undefined),
  };
  const producerQueue = {
    add: () => Promise.resolve(redriveSource),
    getJobs: () => Promise.resolve([] as unknown[]),
  };

  const redis = createFakeRedis();
  // BullMQ chama o estado de espera de 'wait' na CONSULTA e de 'waiting' na
  // leitura por job. A fila fake honra os dois lados para que a lista de
  // estados pedida pelo runtime seja load-bearing: um envelope em estado fora
  // da lista nao aparece no inventario.
  const queryState = (state: string) => (state === 'waiting' ? 'wait' : state);
  const deadLetterQueue = {
    client: Promise.resolve(redis),
    /** Profundidade real da fila — o que o resumo mostra no lugar da pagina. */
    count: () => Promise.resolve(deadLetters.size),
    getJob: (id: string) => Promise.resolve(deadLetters.get(id) ?? null),
    getJobs: async (
      states: string[],
      start: number,
      end: number,
      asc?: boolean,
    ) => {
      const wanted = new Set(states.map(queryState));
      const matching: FakeDeadLetterJob[] = [];
      for (const job of deadLetters.values()) {
        if (wanted.has(queryState(await job.getState()))) matching.push(job);
      }
      // `asc` verdadeiro = do mais antigo para o mais novo (ordem de entrada).
      const ordered = asc === false ? matching.reverse() : matching;
      return ordered.slice(start, end + 1);
    },
  };
  const observability = {
    status: () => ({ ready: true }),
    refreshNow: () => Promise.resolve(undefined),
    markNotApplicable: () => undefined,
    shutdown: () => Promise.resolve(undefined),
  };
  const resolutions = createFakeResolutionStore();

  const config = {
    get: (key: string, fallback: unknown) => {
      const values: Record<string, unknown> = {
        NODE_ENV: 'production',
        BACKGROUND_JOBS_MODE: 'queue',
        BACKGROUND_JOBS_ROLE: 'api',
        BACKGROUND_JOBS_TOPOLOGY: 'lanes',
        BACKGROUND_JOBS_REDRIVE_ENABLED: 'true',
        BACKGROUND_JOBS_DISCARD_ENABLED: 'true',
        // JOB-01: sem Redis declarado o runtime resolve producer=false em
        // producao e assertOperationalQueue recusaria o redrive. O valor
        // nunca e discado — todas as filas deste mundo sao fakes acima.
        REDIS_URL: 'redis://localhost:6379',
        ...options.config,
      };
      return values[key] ?? fallback;
    },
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
  // Todas as filas de origem apontam para o fake: um miss aqui faria o
  // servico tentar criar uma Queue BullMQ REAL (conexao de verdade).
  internals.producerQueues.set('background-v1', producerQueue);
  internals.producerQueues.set('background-critical-v1', producerQueue);
  internals.producerQueues.set('background-outbound-v1', producerQueue);
  internals.producerQueues.set('background-analytics-v1', producerQueue);
  internals.deadLetterQueue = deadLetterQueue;

  const inventorySource: DrainInventorySource = {
    page: (start, end) =>
      Promise.resolve(
        [...deadLetters.values()]
          .slice(start, end + 1)
          .map((job): DrainInventoryEnvelope => ({
            id: job.id,
            data: job.data,
          })),
      ),
  };

  return {
    service,
    deadLetters,
    redis,
    resolutions,
    inventorySource,
    fenceOps: redis,
    seed,
  };
}
