import { createHash } from 'node:crypto';
import {
  ConflictException,
  ForbiddenException,
  HttpException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { BackgroundDeadLetterResolutionStatus } from '@prisma/client';
import {
  DEAD_LETTER_BATCH_MAX_GROUPS,
  DeadLetterDiscardCategory,
  type BackgroundSourceQueueName,
  type DeadLetterBatchItemReport,
  type DeadLetterBatchReport,
  type DiscardDeadLetterBatchRequest,
  type RedriveBatchRequest,
} from './background-jobs.types';
import {
  FAKE_DLQ_SOURCE_QUEUE,
  createFakeDeadLetterWorld,
  fakeEnvelopeId,
  fakeEnvelopeRef,
  type FakeDeadLetterJob,
  type FakeDeadLetterWorld,
  type FakeEnvelopeSeed,
} from './testing/dead-letter-fake-harness';

/**
 * OPS-DLQ-001 — a DLQ vista como ADAPTADOR de infraestrutura (fila BullMQ +
 * Redis). Tudo aqui roda contra a DLQ fake do harness: nenhuma conexao real e
 * aberta, e o servico so conversa com as interfaces de fila/Redis.
 *
 * O que estas provas cobrem, nesta ordem:
 *  - CONTRACT: inventario somente-leitura (forma projetada, estados lidos,
 *    contagem, zero payload) e o contrato de redrive/descarte por assinatura,
 *    com erros tipados por classe de falha e sem vazamento de dado sensivel.
 *  - FAKE_ADAPTER: a fila e o Redis sao fakes que REGISTRAM cada chamada, e
 *    nenhuma fila real e criada por baixo.
 *  - FAULT_INJECTION: Redis cai no meio do lote, tombstone de outra resolucao
 *    ja cerca o grupo, posse do lock e perdida antes da remocao, envelope
 *    malformado chega a selecao.
 *  - REPLAY_IDEMPOTENCY: repetir o mesmo comando com a mesma assinatura N
 *    vezes produz exatamente um efeito; em estado terminal vira no-op; e o
 *    envelope que RESSURGE e removido pelo reparo, sem segundo redrive.
 *  - CONCURRENCY: duas maos no mesmo grupo ao mesmo tempo — uma vence, a outra
 *    recebe conflito tipado, e o efeito continua sendo um so.
 */

const QUEUE_PREFIX = 'restaurant-os';
const JOB = 'outbox.relay';
const ATTEMPTS = 5;
const SOURCE_QUEUE: BackgroundSourceQueueName = FAKE_DLQ_SOURCE_QUEUE;
const ACTOR = {
  tenantId: 'tenant-ops',
  branchId: null,
  userId: 'operador-dlq',
};
const REASON = 'Drenagem operacional da DLQ sob prova de adaptador';

/** Chaves derivadas exatamente como o runtime deriva (sha256 do id). */
function terminalTombstoneKey(deadLetterId: string): string {
  const digest = createHash('sha256').update(deadLetterId).digest('hex');
  return `${QUEUE_PREFIX}:ops:resolution:terminal-v1:${digest}`;
}

/** Tombstone da geracao anterior (so redrive), ainda respeitado pelo fence. */
function legacyTombstoneKey(deadLetterId: string): string {
  const digest = createHash('sha256').update(deadLetterId).digest('hex');
  return `${QUEUE_PREFIX}:ops:redrive:completed-v1:${digest}`;
}

function envelopeId(index: number): string {
  return fakeEnvelopeId({
    index,
    sourceQueue: SOURCE_QUEUE,
    attempts: ATTEMPTS,
  });
}

/** Campos que um envelope da DLQ pode carregar. Nada alem disto pode sair. */
const ENVELOPE_KEYS = [
  'schemaVersion',
  'sourceQueue',
  'sourceJobName',
  'sourceJobRef',
  'scheduledAt',
  'attempts',
  'failedAt',
  'errorType',
  'errorFingerprint',
];

/** Campos operacionais do item de lote — nenhum carrega corpo de envelope. */
const BATCH_ITEM_KEYS = [
  'deadLetterJobId',
  'groupKey',
  'sourceJobName',
  'sourceQueue',
  'attempts',
  'status',
  'resolutionId',
  'redriveJobId',
  'resolvedEnvelopeCount',
  'removedDeadLetterCount',
  'removedSourceCount',
  'failureType',
  'failureStatus',
  'failureReason',
];

/**
 * Envelope BEM FORMADO que ainda carrega tres chaves proibidas. A guarda de
 * forma do servico aceita este corpo (todos os campos obrigatorios estao la),
 * entao quem impede o vazamento e a projecao do inventario, nao o fixture.
 */
function leakyEnvelopeSeed(index: number): FakeEnvelopeSeed {
  return {
    index,
    id: envelopeId(index),
    rawData: {
      schemaVersion: 2,
      sourceQueue: SOURCE_QUEUE,
      sourceJobName: JOB,
      sourceJobRef: fakeEnvelopeRef(index),
      scheduledAt: '2026-08-02T11:59:55.000Z',
      attempts: ATTEMPTS,
      failedAt: '2026-08-02T12:00:00.000Z',
      errorType: 'ReconciledFailure',
      errorFingerprint: 'b'.repeat(64),
      payload: { pedido: 'SEGREDO-DE-PAYLOAD' },
      stack: 'Error: SEGREDO-DE-STACK',
      tenantId: 'SEGREDO-DE-TENANT',
    },
  };
}

interface RecordedRedriveJob {
  name: string;
  jobId: string;
}

interface ServiceInternals {
  producerQueue: unknown;
  producerQueues: Map<string, unknown>;
  deadLetterQueue: DeadLetterQueueSurface;
}

interface DeadLetterQueueSurface {
  client: Promise<unknown>;
  getJob(id: string): Promise<FakeDeadLetterJob | null>;
  getJobs(
    states: string[],
    start: number,
    end: number,
    asc?: boolean,
  ): Promise<FakeDeadLetterJob[]>;
}

interface FakeRedisSurface {
  get(key: string): Promise<string | null>;
  set(
    key: string,
    value: string,
    expiryMode: 'PX',
    durationMs: number,
    condition: 'NX',
  ): Promise<'OK' | null>;
  eval(
    script: string,
    numberOfKeys: number,
    ...args: string[]
  ): Promise<unknown>;
}

interface DlqFaults {
  /** Redis rejeita qualquer eval cujo argumento seja esta chave. */
  failEvalWhenArg: string | null;
  /** `set NX` do lock passa a responder ocupado (outro operador ja entrou). */
  lockAlreadyHeld: boolean;
  /** A posse do lock e perdida assim que o redrive e enfileirado. */
  loseLockAfterEnqueue: boolean;
  /**
   * Outro operador toma o lock DEPOIS da conferencia de posse e ANTES do
   * cercamento: a conferencia enxerga o token valido, o Redis ja tem outro.
   */
  stealLockAfterOwnershipCheck: boolean;
}

interface DlqRig {
  world: FakeDeadLetterWorld;
  calls: string[];
  /** Todo script Lua que o runtime mandou para o Redis, na ordem. */
  evalScripts: string[];
  faults: DlqFaults;
  producer: {
    /** A UNICA fila produtora deste mundo; qualquer outra seria real. */
    queue: unknown;
    /** Um job por jobId — modela a deduplicacao por jobId do BullMQ. */
    jobs: Map<string, RecordedRedriveJob>;
    addCalls: string[];
  };
}

/**
 * FAKE_ADAPTER: fila da DLQ, fila produtora e Redis instrumentados. Cada
 * chamada vai para `calls`, e os jobs de redrive vao para um Map por jobId —
 * e essa deduplicacao (a mesma do BullMQ) que define "um efeito".
 */
function createRig(seeds: FakeEnvelopeSeed[]): DlqRig {
  const world = createFakeDeadLetterWorld({ envelopes: seeds });
  const calls: string[] = [];
  const evalScripts: string[] = [];
  const faults: DlqFaults = {
    failEvalWhenArg: null,
    lockAlreadyHeld: false,
    loseLockAfterEnqueue: false,
    stealLockAfterOwnershipCheck: false,
  };
  let lockOwnershipLost = false;

  const jobs = new Map<string, RecordedRedriveJob>();
  const addCalls: string[] = [];
  const producerQueue = {
    add: (
      name: string,
      _data: Record<string, unknown>,
      options: { jobId: string },
    ) => {
      calls.push('producer.add');
      addCalls.push(options.jobId);
      if (!jobs.has(options.jobId)) {
        jobs.set(options.jobId, { name, jobId: options.jobId });
      }
      if (faults.loseLockAfterEnqueue) lockOwnershipLost = true;
      return Promise.resolve({
        id: options.jobId,
        getState: () => Promise.resolve('waiting'),
        retry: () => Promise.resolve(undefined),
        remove: () => Promise.resolve(undefined),
      });
    },
    getJobs: () => {
      calls.push('producer.getJobs');
      return Promise.resolve([] as unknown[]);
    },
  };

  const internals = world.service as unknown as ServiceInternals;
  internals.producerQueue = producerQueue;
  for (const queueName of [
    'background-v1',
    'background-critical-v1',
    'background-outbound-v1',
    'background-analytics-v1',
  ]) {
    internals.producerQueues.set(queueName, producerQueue);
  }

  const baseQueue = internals.deadLetterQueue;
  const instrument = (job: FakeDeadLetterJob | null) => {
    if (!job) return null;
    return {
      ...job,
      remove: () => {
        calls.push('dlq.remove');
        return job.remove();
      },
    };
  };
  internals.deadLetterQueue = {
    client: baseQueue.client,
    getJob: async (id) => {
      calls.push('dlq.getJob');
      return instrument(await baseQueue.getJob(id));
    },
    getJobs: async (states, start, end, asc) => {
      calls.push('dlq.getJobs');
      const page = await baseQueue.getJobs(states, start, end, asc);
      return page.map((job) => instrument(job) as FakeDeadLetterJob);
    },
  };

  const redis = world.redis as FakeRedisSurface;
  const baseGet = redis.get.bind(redis);
  const baseSet = redis.set.bind(redis);
  const baseEval = redis.eval.bind(redis);
  redis.get = (key) => {
    calls.push('redis.get');
    if (lockOwnershipLost && key.includes(':ops:resolution:lock-v1:')) {
      return Promise.resolve('POSSE-DE-OUTRO-OPERADOR');
    }
    if (
      faults.stealLockAfterOwnershipCheck &&
      key.includes(':ops:resolution:lock-v1:')
    ) {
      // A conferencia de posse recebe o token ainda valido; um instante
      // depois o lock ja e de outro. Quem tem de recusar dai em diante e o
      // proprio script, dentro do Redis.
      return baseGet(key).then((value) => {
        world.redis.store.set(key, 'TOKEN-DE-OUTRO-OPERADOR');
        return value;
      });
    }
    return baseGet(key);
  };
  redis.set = (key, value, expiryMode, durationMs, condition) => {
    calls.push('redis.set');
    if (faults.lockAlreadyHeld && key.includes(':ops:resolution:lock-v1:')) {
      return Promise.resolve(null);
    }
    return baseSet(key, value, expiryMode, durationMs, condition);
  };
  redis.eval = (script, numberOfKeys, ...args) => {
    calls.push('redis.eval');
    evalScripts.push(script);
    if (
      faults.failEvalWhenArg !== null &&
      args.includes(faults.failEvalWhenArg)
    ) {
      return Promise.reject(
        new Error('ECONNRESET: conexao com o Redis caiu no meio da operacao'),
      );
    }
    return baseEval(script, numberOfKeys, ...args);
  };

  return {
    world,
    calls,
    evalScripts,
    faults,
    producer: { queue: producerQueue, jobs, addCalls },
  };
}

function redriveBatch(
  deadLetterJobIds: readonly string[],
  overrides: Partial<RedriveBatchRequest> = {},
): RedriveBatchRequest {
  return {
    sourceJobName: JOB,
    sourceQueue: SOURCE_QUEUE,
    attempts: ATTEMPTS,
    deadLetterJobIds,
    limit: Math.max(deadLetterJobIds.length, 1),
    confirmation: `REDRIVE-BATCH:${JOB}`,
    reason: REASON,
    actor: ACTOR,
    ...overrides,
  };
}

function discardBatch(
  deadLetterJobIds: readonly string[],
  overrides: Partial<DiscardDeadLetterBatchRequest> = {},
): DiscardDeadLetterBatchRequest {
  return {
    sourceJobName: JOB,
    sourceQueue: SOURCE_QUEUE,
    attempts: ATTEMPTS,
    deadLetterJobIds,
    limit: Math.max(deadLetterJobIds.length, 1),
    confirmation: `DISCARD-BATCH:${JOB}`,
    reason: REASON,
    category: DeadLetterDiscardCategory.ObsoleteJob,
    actor: ACTOR,
    ...overrides,
  };
}

function itemFor(
  report: DeadLetterBatchReport,
  deadLetterJobId: string,
): DeadLetterBatchItemReport {
  const item = report.items.find(
    (candidate) => candidate.deadLetterJobId === deadLetterJobId,
  );
  if (!item) throw new Error(`relatorio sem item para ${deadLetterJobId}`);
  return item;
}

function removals(rig: DlqRig): number {
  return rig.calls.filter((call) => call === 'dlq.remove').length;
}

/** Captura a excecao tipada de uma recusa, para conferir CLASSE e CORPO. */
async function refusal(operation: Promise<unknown>): Promise<HttpException> {
  const thrown = await operation.then(
    () => null,
    (error: unknown) => error,
  );
  if (!(thrown instanceof HttpException)) {
    throw new Error('esperava excecao HTTP tipada e nao veio nenhuma');
  }
  return thrown;
}

describe('OPS-DLQ-001 DLQ de jobs como adaptador de fila', () => {
  it('CONTRACT: inventario read-only projeta o envelope declarado, mesmo quando o corpo do job carrega payload, stack ou tenant', async () => {
    const rig = createRig([
      { index: 1 },
      { index: 2 },
      // Bem formado, porem com tres chaves a mais: a guarda de forma aceita.
      leakyEnvelopeSeed(4),
      {
        index: 3,
        id: 'dlq-envelope-malformado-000001',
        rawData: {
          schemaVersion: 99,
          payload: { pedido: 'SEGREDO-DO-MALFORMADO' },
          stack: 'Error: SEGREDO-DO-MALFORMADO',
          tenantId: 'SEGREDO-DO-MALFORMADO',
        },
      },
    ]);

    const inventory = await rig.world.service.listDeadLetters(50);

    expect(inventory).toHaveLength(4);
    for (const entry of inventory) {
      expect(Object.keys(entry).sort()).toEqual([
        'actionable',
        'data',
        'id',
        'queuedAt',
        'state',
        'verdict',
      ]);
      // O veredito e a UNICA chave nova da projecao, e ela e derivada: cinco
      // campos declarados, nenhum deles vindo do corpo do job. A guarda vale
      // para ele exatamente como vale para o envelope — o classificador le o
      // corpo cru, entao um veredito frouxo seria a mesma fuga por outra porta.
      expect(Object.keys(entry.verdict).sort()).toEqual([
        'classification',
        'reason',
        'recommendedAction',
        'rule',
        'severity',
        'suggestedDiscardCategory',
      ]);
    }
    const sane = inventory.filter((entry) => entry.data !== null);
    expect(sane).toHaveLength(3);
    for (const entry of sane) {
      const data = entry.data;
      if (data === null) throw new Error('envelope sao esperado');
      expect(Object.keys(data).sort()).toEqual([...ENVELOPE_KEYS].sort());
      expect(data.errorFingerprint).toMatch(/^[a-f0-9]{64}$/);
      expect(data.sourceQueue).toBe(SOURCE_QUEUE);
      expect(data.attempts).toBe(ATTEMPTS);
    }
    // Envelope sem forma nao vira excecao nem vaza corpo: vira `data: null`.
    const malformed = inventory.find(
      (entry) => entry.id === 'dlq-envelope-malformado-000001',
    );
    expect(malformed?.data).toBeNull();

    const serialized = JSON.stringify(inventory);
    for (const secret of [
      'SEGREDO-DE-PAYLOAD',
      'SEGREDO-DE-STACK',
      'SEGREDO-DE-TENANT',
      'SEGREDO-DO-MALFORMADO',
    ]) {
      expect(serialized).not.toContain(secret);
    }
    // Read-only de verdade: nada removido, nada enfileirado, nada journalado.
    expect(rig.calls).not.toContain('dlq.remove');
    expect(rig.calls).not.toContain('producer.add');
    expect(rig.world.deadLetters.size).toBe(4);
    expect(rig.world.resolutions.records.size).toBe(0);
  });

  it('CONTRACT: inventario le a fila em ordem de chegada, so nos estados de DLQ, com teto de 100 e piso de 1', async () => {
    // O envelope CONCLUIDO entra primeiro: se a lista de estados pedida ao
    // adaptador nao valesse, ele apareceria no topo do inventario.
    const seeds: FakeEnvelopeSeed[] = [{ index: 999, state: 'completed' }];
    for (let index = 1; index <= 120; index += 1) seeds.push({ index });
    const rig = createRig(seeds);

    const capped = await rig.world.service.listDeadLetters(500);
    expect(capped).toHaveLength(100);
    expect(capped.map((entry) => entry.id)).toEqual(
      Array.from({ length: 100 }, (_, offset) => envelopeId(offset + 1)),
    );
    for (const entry of capped) {
      expect(entry.state).toBe('waiting');
      expect(entry.actionable).toBe(true);
    }

    await expect(rig.world.service.listDeadLetters(0)).resolves.toHaveLength(1);
    await expect(rig.world.service.listDeadLetters(-7)).resolves.toHaveLength(
      1,
    );
    await expect(rig.world.service.listDeadLetters(3)).resolves.toHaveLength(3);
    // A fila continua com os 121; o teto e de leitura, nao de descarte.
    expect(rig.world.deadLetters.size).toBe(121);
  });

  it('CONTRACT: cada classe de falha do comando por assinatura vira excecao tipada, com motivo fixo e sem eco de envelope', async () => {
    const rig = createRig([{ index: 1 }]);
    const id = envelopeId(1);
    const service = rig.world.service;

    const refusals: Array<[Promise<unknown>, string]> = [
      [
        service.redriveDeadLetterBatch(
          redriveBatch([id], { confirmation: 'REDRIVE-BATCH:outra-tarefa' }),
        ),
        'Confirmacao de lote invalida',
      ],
      [
        service.redriveDeadLetterBatch(redriveBatch([id], { reason: 'curto' })),
        'Motivo de redrive invalido',
      ],
      [
        service.redriveDeadLetterBatch(
          redriveBatch([id], {
            sourceJobName: 'unknown',
            confirmation: 'REDRIVE-BATCH:unknown',
          }),
        ),
        'Job desconhecido nao pode ser refeito',
      ],
      [
        service.redriveDeadLetterBatch(
          redriveBatch([id], { limit: DEAD_LETTER_BATCH_MAX_GROUPS + 1 }),
        ),
        `Limite do lote fora do teto de ${DEAD_LETTER_BATCH_MAX_GROUPS} grupos`,
      ],
    ];

    for (const [operation, expectedMessage] of refusals) {
      const error = await refusal(operation);
      expect(error).toBeInstanceOf(ForbiddenException);
      expect(error.getStatus()).toBe(403);
      expect(error.message).toBe(expectedMessage);
      // O corpo da resposta nao carrega identidade nem dado do envelope.
      const body = JSON.stringify(error.getResponse());
      expect(body).not.toContain(id);
      expect(body).not.toContain(SOURCE_QUEUE);
      expect(body).not.toContain(ACTOR.tenantId);
    }

    // Lock ocupado por outro operador: conflito tipado, nunca escrita as cegas.
    rig.faults.lockAlreadyHeld = true;
    await expect(
      service.redriveDeadLetterBatch(redriveBatch([id])),
    ).resolves.toMatchObject({ totals: { failed: 1, resolved: 0 } });
    const conflicted = await refusal(
      service.redriveDeadLetter({
        deadLetterJobId: id,
        confirmation: `REDRIVE:${id}`,
        reason: REASON,
        actor: ACTOR,
      }),
    );
    expect(conflicted).toBeInstanceOf(ConflictException);
    expect(conflicted.message).toBe('Resolucao da DLQ ja esta em andamento');

    // Nenhuma das recusas tocou a fila nem o journal.
    expect(rig.calls).not.toContain('dlq.remove');
    expect(rig.producer.addCalls).toHaveLength(0);
    expect(rig.world.deadLetters.has(id)).toBe(true);
    expect(rig.world.resolutions.records.size).toBe(0);
  });

  it('CONTRACT: relatorio do lote identifica cada grupo pela assinatura, carrega jobId deterministico e so campos operacionais', async () => {
    const rig = createRig([{ index: 1 }, { index: 2 }]);
    const ids = [envelopeId(1), envelopeId(2)];

    const report = await rig.world.service.redriveDeadLetterBatch(
      redriveBatch(ids),
    );

    expect(report.outcome).toBe('REDRIVE');
    expect(report.sourceJobName).toBe(JOB);
    expect(report.sourceQueue).toBe(SOURCE_QUEUE);
    expect(report.attempts).toBe(ATTEMPTS);
    expect(report.selection.mode).toBe('identities');
    expect(report.selection.selectedGroups).toBe(2);
    expect(report.totals.resolved).toBe(2);
    expect(report.totals.failed).toBe(0);
    for (const id of ids) {
      const item = itemFor(report, id);
      // O item e OPERACIONAL: qualquer campo novo com corpo de envelope
      // (payload, stack, fingerprint) reprova esta conferencia de forma.
      expect(Object.keys(item).sort()).toEqual([...BATCH_ITEM_KEYS].sort());
      expect(item.status).toBe('RESOLVED');
      expect(item.groupKey).toMatch(/^[a-f0-9]{64}$/);
      expect(item.sourceJobName).toBe(JOB);
      expect(item.sourceQueue).toBe(SOURCE_QUEUE);
      expect(item.attempts).toBe(ATTEMPTS);
      expect(item.redriveJobId).toMatch(/^redrive-[a-f0-9]{64}$/);
      expect(item.failureReason).toBeNull();
    }
  });

  it('FAKE_ADAPTER: o servico so fala com as interfaces injetadas — nenhuma fila real e criada — e a DLQ fake registra cada chamada', async () => {
    const rig = createRig([{ index: 1 }, { index: 2 }]);
    const ids = [envelopeId(1), envelopeId(2)];

    await rig.world.service.redriveDeadLetterBatch(redriveBatch(ids));

    // Toda interacao com infraestrutura passou pelos fakes registradores.
    for (const call of [
      'dlq.getJob',
      'dlq.remove',
      'producer.add',
      'producer.getJobs',
      'redis.set',
      'redis.get',
      'redis.eval',
    ]) {
      expect(rig.calls).toContain(call);
    }
    expect(new Set(rig.calls)).toEqual(
      new Set([
        'dlq.getJob',
        'dlq.remove',
        'producer.add',
        'producer.getJobs',
        'redis.set',
        'redis.get',
        'redis.eval',
      ]),
    );
    // Prova dura de que nada real foi aberto: `sourceQueue()` cria uma Queue
    // BullMQ de verdade e a GUARDA no mapa quando falta a fila pedida. Toda
    // entrada do mapa continua sendo a MESMA instancia fake injetada.
    const internals = rig.world.service as unknown as ServiceInternals;
    expect(internals.producerQueue).toBe(rig.producer.queue);
    expect(internals.producerQueues.size).toBe(4);
    for (const queue of internals.producerQueues.values()) {
      expect(queue).toBe(rig.producer.queue);
    }
    // Regra de producao: a DLQ e enumerada por pagina da fila e cercada por
    // chave derivada — nenhum script pede KEYS nem SCAN ao Redis.
    expect(rig.evalScripts.length).toBeGreaterThan(0);
    for (const script of rig.evalScripts) {
      expect(script).not.toMatch(/redis\.call\(\s*'(keys|scan)'/i);
    }
    // Um job de redrive por grupo, com jobId deterministico (dedupe do BullMQ).
    expect(rig.producer.jobs.size).toBe(2);
    for (const job of rig.producer.jobs.values()) {
      expect(job.name).toBe(JOB);
      expect(job.jobId).toMatch(/^redrive-[a-f0-9]{64}$/);
    }
    // O lock de cada grupo foi devolvido ao final; o fake guarda o estado real.
    const remainingLocks = [...rig.world.redis.store.keys()].filter((key) =>
      key.includes(':ops:resolution:lock-v1:'),
    );
    expect(remainingLocks).toEqual([]);
    // O cercamento deixou tombstone terminal de cada envelope resolvido.
    for (const id of ids) {
      expect(rig.world.redis.store.has(terminalTombstoneKey(id))).toBe(true);
      expect(rig.world.redis.store.has(legacyTombstoneKey(id))).toBe(true);
    }
    expect(rig.world.deadLetters.size).toBe(0);
  });

  it('FAULT_INJECTION: Redis cai no meio do lote — o grupo afetado falha isolado, nada e perdido nem duplicado, e a operacao e retomavel', async () => {
    const rig = createRig([{ index: 1 }, { index: 2 }]);
    const idA = envelopeId(1);
    const idB = envelopeId(2);
    // A queda atinge SOMENTE o cercamento do grupo B, antes de qualquer
    // escrita dele — e o instante mais perigoso da operacao.
    rig.faults.failEvalWhenArg = terminalTombstoneKey(idB);

    const partial = await rig.world.service.redriveDeadLetterBatch(
      redriveBatch([idA, idB]),
    );

    expect(partial.totals.groups).toBe(2);
    expect(partial.totals.resolved).toBe(1);
    expect(partial.totals.failed).toBe(1);
    expect(itemFor(partial, idA).status).toBe('RESOLVED');
    const failed = itemFor(partial, idB);
    expect(failed.status).toBe('FAILED');
    // Erro de infraestrutura vira motivo OPACO: nunca o texto cru do driver.
    expect(failed.failureStatus).toBeNull();
    expect(failed.failureReason).toMatch(
      /^Falha nao classificada \(fingerprint [a-f0-9]{16}\)$/,
    );
    expect(JSON.stringify(partial)).not.toContain('ECONNRESET');

    // Nada perdido: o envelope de B continua na DLQ e sem journal aberto.
    expect(rig.world.deadLetters.has(idB)).toBe(true);
    expect(rig.world.deadLetters.has(idA)).toBe(false);
    expect(rig.world.resolutions.records.size).toBe(1);
    // Nada cercado para B: o tombstone dele nao existe, e por isso a retomada
    // pode fechar o grupo sem esbarrar em conflito terminal.
    expect(rig.world.redis.store.has(terminalTombstoneKey(idB))).toBe(false);
    // Nada duplicado: so o grupo que concluiu enfileirou redrive.
    expect(rig.producer.jobs.size).toBe(1);
    expect(rig.producer.addCalls).toHaveLength(1);

    // Retomavel: o MESMO comando, depois do Redis voltar, fecha o que faltou.
    rig.faults.failEvalWhenArg = null;
    const resumed = await rig.world.service.redriveDeadLetterBatch(
      redriveBatch([idA, idB]),
    );
    expect(itemFor(resumed, idA).status).toBe('ALREADY_RESOLVED');
    expect(itemFor(resumed, idB).status).toBe('RESOLVED');
    expect(rig.world.deadLetters.size).toBe(0);
    expect(rig.producer.jobs.size).toBe(2);
    expect(rig.producer.addCalls).toHaveLength(2);
  });

  it('FAULT_INJECTION: tombstone de OUTRA resolucao cerca o grupo — o lote falha isolado sem remover nem reenfileirar', async () => {
    const rig = createRig([{ index: 1 }, { index: 2 }, { index: 3 }]);
    const [idA, idB, idC] = [envelopeId(1), envelopeId(2), envelopeId(3)];
    // A: decisao TERMINAL de outra campanha ja carimbada no Redis.
    rig.world.redis.store.set(
      terminalTombstoneKey(idA),
      'discard:resolution-de-outra-campanha',
    );
    // B: tombstone LEGADO de um redrive da geracao anterior, ainda vivo.
    rig.world.redis.store.set(legacyTombstoneKey(idB), 'redrive-legado');

    const report = await rig.world.service.redriveDeadLetterBatch(
      redriveBatch([idA, idB, idC]),
    );

    expect(report.totals.groups).toBe(3);
    expect(report.totals.resolved).toBe(1);
    expect(report.totals.failed).toBe(2);
    expect(itemFor(report, idC).status).toBe('RESOLVED');
    for (const blocked of [idA, idB]) {
      const item = itemFor(report, blocked);
      expect(item.status).toBe('FAILED');
      expect(item.failureStatus).toBeNull();
      expect(item.failureReason).toMatch(
        /^Falha nao classificada \(fingerprint [a-f0-9]{16}\)$/,
      );
      // Cercado antes de qualquer escrita: envelope intacto na fila.
      expect(rig.world.deadLetters.has(blocked)).toBe(true);
    }
    // O motivo do fence nao vaza para o relatorio do operador.
    expect(JSON.stringify(report)).not.toContain('RESOLUTION_CONFLICT');
    // Um unico grupo passou: um journal, um redrive, uma remocao.
    expect(rig.world.resolutions.records.size).toBe(1);
    expect(rig.producer.addCalls).toHaveLength(1);
    expect(removals(rig)).toBe(1);
    expect(rig.world.deadLetters.size).toBe(2);
    // O carimbo alheio continua exatamente como estava.
    expect(rig.world.redis.store.get(terminalTombstoneKey(idA))).toBe(
      'discard:resolution-de-outra-campanha',
    );
  });

  it('FAULT_INJECTION: lock roubado entre a conferencia de posse e o cercamento — o proprio script recusa antes de abrir journal', async () => {
    const rig = createRig([{ index: 1 }]);
    const id = envelopeId(1);
    rig.faults.stealLockAfterOwnershipCheck = true;

    const report = await rig.world.service.redriveDeadLetterBatch(
      redriveBatch([id]),
    );

    expect(report.totals.failed).toBe(1);
    expect(report.totals.resolved).toBe(0);
    const item = itemFor(report, id);
    expect(item.status).toBe('FAILED');
    expect(item.failureReason).toMatch(
      /^Falha nao classificada \(fingerprint [a-f0-9]{16}\)$/,
    );
    // A recusa veio ANTES de qualquer escrita: sem journal, sem tombstone,
    // sem redrive e com o envelope intacto na fila.
    expect(rig.world.resolutions.records.size).toBe(0);
    expect(rig.world.redis.store.has(terminalTombstoneKey(id))).toBe(false);
    expect(rig.producer.addCalls).toHaveLength(0);
    expect(removals(rig)).toBe(0);
    expect(rig.world.deadLetters.has(id)).toBe(true);
  });

  it('FAULT_INJECTION: perder a posse do lock antes da remocao devolve erro tipado e preserva os envelopes da DLQ', async () => {
    const rig = createRig([{ index: 1 }]);
    const id = envelopeId(1);
    // A posse cai no pior instante possivel: o redrive JA foi enfileirado, a
    // remocao dos envelopes ainda nao aconteceu.
    rig.faults.loseLockAfterEnqueue = true;

    const failure = await rig.world.service
      .redriveDeadLetter({
        deadLetterJobId: id,
        confirmation: `REDRIVE:${id}`,
        reason: REASON,
        actor: ACTOR,
      })
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(ServiceUnavailableException);
    // Estado anterior preservado: o envelope continua na DLQ e ninguem removeu.
    expect(rig.world.deadLetters.has(id)).toBe(true);
    expect(rig.calls).not.toContain('dlq.remove');
    // O journal para em REDIS_FENCED — nunca declara COMPLETED sem remover.
    const records = [...rig.world.resolutions.records.values()];
    expect(records).toHaveLength(1);
    expect(records[0].status).toBe(
      BackgroundDeadLetterResolutionStatus.REDIS_FENCED,
    );
    expect(records[0].completedAt).toBeNull();
    // O redrive enfileirado tem jobId deterministico: retomar nao duplica job.
    expect(rig.producer.addCalls).toHaveLength(1);
    expect(rig.producer.jobs.size).toBe(1);
  });

  it('FAULT_INJECTION: envelope malformado nao explode a leitura nem a selecao do lote, e nunca e removido as escuras', async () => {
    const malformedSeeds: FakeEnvelopeSeed[] = [
      { index: 101, id: 'dlq-malformado-vazio-000001', rawData: {} },
      {
        index: 102,
        id: 'dlq-malformado-avulso-000002',
        rawData: { qualquer: 'coisa' },
      },
      {
        index: 103,
        id: 'dlq-malformado-versao-000003',
        rawData: { schemaVersion: 3, sourceQueue: SOURCE_QUEUE },
      },
      {
        index: 104,
        id: 'dlq-malformado-fila-000004',
        rawData: { schemaVersion: 2, sourceQueue: 'fila-que-nao-existe' },
      },
      {
        index: 105,
        id: 'dlq-malformado-campos-000005',
        rawData: {
          schemaVersion: 2,
          sourceQueue: SOURCE_QUEUE,
          sourceJobName: JOB,
          sourceJobRef: '',
          scheduledAt: null,
          attempts: -1,
          failedAt: 'nao-e-data',
          errorType: 7,
          errorFingerprint: null,
        },
      },
      {
        index: 106,
        id: 'dlq-malformado-sem-instante-000006',
        rawData: {
          schemaVersion: 2,
          sourceQueue: SOURCE_QUEUE,
          sourceJobName: JOB,
          sourceJobRef: fakeEnvelopeRef(106),
          attempts: 5,
          failedAt: '2026-08-02T12:00:00.000Z',
          errorType: 'Error',
          errorFingerprint: 'a'.repeat(64),
          // schemaVersion 2 exige `scheduledAt` declarado; a ausencia e recusada.
        },
      },
    ];
    const rig = createRig([{ index: 1 }, ...malformedSeeds]);

    // Leitura: cada malformado vira `data: null`, sem excecao e sem corpo.
    const inventory = await rig.world.service.listDeadLetters(50);
    expect(inventory).toHaveLength(malformedSeeds.length + 1);
    for (const seed of malformedSeeds) {
      const entry = inventory.find((candidate) => candidate.id === seed.id);
      expect(entry?.data).toBeNull();
    }

    // Selecao: o servico recusa cada identidade malformada NOMEANDO a recusa,
    // resolve so o envelope sao e nao remove nenhum dos malformados.
    const report = await rig.world.service.redriveDeadLetterBatch(
      redriveBatch([
        envelopeId(1),
        ...malformedSeeds.map((seed) => String(seed.id)),
      ]),
    );

    expect(report.selection.rejected).toEqual(
      malformedSeeds.map((seed) => ({
        deadLetterJobId: seed.id,
        reason: 'Dead letter nao encontrada',
      })),
    );
    expect(report.totals.resolved).toBe(1);
    expect(report.totals.failed).toBe(0);
    for (const seed of malformedSeeds) {
      expect(rig.world.deadLetters.has(String(seed.id))).toBe(true);
    }
    expect(removals(rig)).toBe(1);
  });

  it('REPLAY_IDEMPOTENCY: o mesmo redrive em lote, com a mesma assinatura, repetido 3x produz exatamente 1 efeito por grupo', async () => {
    const rig = createRig([{ index: 1 }, { index: 2 }]);
    const ids = [envelopeId(1), envelopeId(2)];

    const first = await rig.world.service.redriveDeadLetterBatch(
      redriveBatch(ids),
    );
    const second = await rig.world.service.redriveDeadLetterBatch(
      redriveBatch(ids),
    );
    const third = await rig.world.service.redriveDeadLetterBatch(
      redriveBatch(ids),
    );

    expect(first.totals.resolved).toBe(2);
    expect(first.totals.alreadyResolved).toBe(0);
    expect(second.totals.resolved).toBe(0);
    expect(second.totals.alreadyResolved).toBe(2);
    expect(third.totals.resolved).toBe(0);
    expect(third.totals.alreadyResolved).toBe(2);
    // Um unico efeito: um journal, um job de redrive e uma remocao por grupo.
    expect(rig.world.resolutions.records.size).toBe(2);
    expect(rig.producer.addCalls).toHaveLength(2);
    expect(rig.producer.jobs.size).toBe(2);
    expect(new Set(rig.producer.addCalls).size).toBe(2);
    expect(removals(rig)).toBe(2);
    expect(rig.world.deadLetters.size).toBe(0);
  });

  it('REPLAY_IDEMPOTENCY: envelope que RESSURGE depois da decisao terminal e removido pelo reparo, sem segundo redrive', async () => {
    const rig = createRig([{ index: 1 }]);
    const ids = [envelopeId(1)];

    const first = await rig.world.service.redriveDeadLetterBatch(
      redriveBatch(ids),
    );
    expect(first.totals.resolved).toBe(1);
    expect(removals(rig)).toBe(1);
    expect(rig.world.deadLetters.size).toBe(0);

    // O envelope VOLTA para a fila (reentrega do BullMQ, restore da fila) e o
    // MESMO comando roda de novo: e o unico caminho em que o replay ainda tem
    // efeito — o de reparo, que remove outra vez e soma contadores.
    rig.world.seed([{ index: 1 }]);
    expect(rig.world.deadLetters.size).toBe(1);

    const second = await rig.world.service.redriveDeadLetterBatch(
      redriveBatch(ids),
    );

    expect(second.totals.resolved).toBe(0);
    expect(second.totals.alreadyResolved).toBe(1);
    // O reparo removeu o ressuscitado EXATAMENTE uma vez...
    expect(removals(rig)).toBe(2);
    expect(rig.world.deadLetters.size).toBe(0);
    // ...sem segundo redrive e sem segundo journal de resolucao.
    expect(rig.producer.addCalls).toHaveLength(1);
    expect(rig.producer.jobs.size).toBe(1);
    expect(rig.world.resolutions.records.size).toBe(1);
    // O reparo FECHOU: nenhum aberto, um concluido, com o envelope contado.
    expect(rig.world.resolutions.openRepairs.size).toBe(0);
    expect(rig.world.resolutions.completedRepairs).toHaveLength(1);
    expect(rig.world.resolutions.completedRepairs[0]).toMatchObject({
      status: BackgroundDeadLetterResolutionStatus.COMPLETED,
      removedDeadLetterCount: 1,
    });

    // Terceira passada, ja sem ressurreicao: no-op puro, nenhum reparo novo.
    const third = await rig.world.service.redriveDeadLetterBatch(
      redriveBatch(ids),
    );
    expect(third.totals.alreadyResolved).toBe(1);
    expect(removals(rig)).toBe(2);
    expect(rig.world.resolutions.completedRepairs).toHaveLength(1);
  });

  it('REPLAY_IDEMPOTENCY: descarte repetido com a mesma assinatura em estado terminal e no-op e nunca enfileira job', async () => {
    const rig = createRig([{ index: 1 }]);
    const ids = [envelopeId(1)];

    const first = await rig.world.service.discardDeadLetterBatch(
      discardBatch(ids),
    );
    const removalsAfterFirst = removals(rig);
    const second = await rig.world.service.discardDeadLetterBatch(
      discardBatch(ids),
    );
    const removalsAfterSecond = removals(rig);

    expect(first.totals.resolved).toBe(1);
    expect(first.totals.removedDeadLetterCount).toBe(1);
    expect(second.totals.resolved).toBe(0);
    expect(second.totals.alreadyResolved).toBe(1);
    // A segunda passada NAO remove nada de novo: o total do relatorio e o
    // acumulado do journal, e a contagem real de remocoes fica em 1.
    expect(removalsAfterFirst).toBe(1);
    expect(removalsAfterSecond).toBe(1);
    expect(second.byCategory).toEqual({
      [DeadLetterDiscardCategory.ObsoleteJob]: 1,
    });
    // Descarte nunca reprocessa: zero jobs enfileirados nas duas passadas.
    expect(rig.producer.addCalls).toHaveLength(0);
    expect(rig.world.resolutions.records.size).toBe(1);
    expect(rig.world.deadLetters.size).toBe(0);
  });

  it('REPLAY_IDEMPOTENCY: redrive unitario repetido no mesmo envelope devolve alreadyResolved sem reenfileirar', async () => {
    const rig = createRig([{ index: 1 }]);
    const id = envelopeId(1);
    const command = {
      deadLetterJobId: id,
      confirmation: `REDRIVE:${id}`,
      reason: REASON,
      actor: ACTOR,
    };

    const first = await rig.world.service.redriveDeadLetter(command);
    const second = await rig.world.service.redriveDeadLetter(command);

    expect(first).toMatchObject({ redriven: true, alreadyResolved: false });
    expect(second).toMatchObject({ redriven: true, alreadyResolved: true });
    expect(second.resolutionId).toBe(first.resolutionId);
    expect(second.redriveJobId).toBe(first.redriveJobId);
    expect(rig.producer.addCalls).toHaveLength(1);
    expect(rig.producer.jobs.size).toBe(1);
    expect(rig.world.resolutions.records.size).toBe(1);
  });

  it('CONCURRENCY: duas resolucoes do MESMO grupo ao mesmo tempo — uma vence, a outra recebe conflito tipado, e o efeito continua sendo um so', async () => {
    const rig = createRig([{ index: 1 }]);
    const id = envelopeId(1);
    const command = {
      deadLetterJobId: id,
      confirmation: `REDRIVE:${id}`,
      reason: REASON,
      actor: ACTOR,
    };

    const settled = await Promise.allSettled([
      rig.world.service.redriveDeadLetter(command),
      rig.world.service.redriveDeadLetter(command),
    ]);

    expect(
      settled.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1);
    const rejected = settled.filter(
      (result): result is PromiseRejectedResult => result.status === 'rejected',
    );
    expect(rejected).toHaveLength(1);
    // O perdedor nao escreve nada as cegas: recebe o conflito do lock.
    expect(rejected[0].reason).toBeInstanceOf(ConflictException);
    expect((rejected[0].reason as ConflictException).message).toBe(
      'Resolucao da DLQ ja esta em andamento',
    );
    // Um unico efeito, com duas maos no mesmo grupo.
    expect(rig.producer.addCalls).toHaveLength(1);
    expect(removals(rig)).toBe(1);
    expect(rig.world.resolutions.records.size).toBe(1);
    expect(rig.world.deadLetters.size).toBe(0);
    // O lock foi devolvido: ninguem herda o grupo travado.
    expect(
      [...rig.world.redis.store.keys()].filter((key) =>
        key.includes(':ops:resolution:lock-v1:'),
      ),
    ).toEqual([]);
  });
});
