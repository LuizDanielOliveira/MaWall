import {
  IntegrationAuthorityMode,
  OrderChannel,
  OrderOrigin,
  OrderStatus,
  ProviderCommandStatus,
  ProviderCommandType,
} from '@prisma/client';
import {
  ACCEPT_CONSUMER_CANCELLATION_COMMAND,
  DENY_CONSUMER_CANCELLATION_COMMAND,
  type ChannelConsumerCancellation,
} from './channel-consumer-cancellation';
import {
  consumerCancellationHoldsReady,
  enqueueProviderCommandWithin,
  enqueueReadySignalWithin,
  loadReadySignalFacts,
  partnerPastReady,
  planManualReadySignal,
  planReadySignal,
  readyCommandStep,
  readySignalPlan,
  type ReadySignalFacts,
  type ReadySignalLink,
} from './provider-command-enqueue';
import { deriveCommandIdempotencyKey } from './provider-command-journal';

/**
 * O AVISO DE PRONTO AO PARCEIRO (pronto pelo tempo, 15/11/2026).
 *
 * `readySignalPlan` e a UNICA resposta para "este pronto avisa o parceiro, e
 * como?": o confirmar do pronto e o "Avisar" manual leem a mesma tabela. Estes
 * casos prendem cada linha da tabela e cada condicao da linha 7 (o unico
 * caminho que manda comando sozinho), uma por vez: tirar qualquer condicao do
 * codigo reprova pelo menos um caso.
 */

const NOW = new Date('2026-11-15T15:00:00.000Z');
const SCOPE = { tenantId: 'tenant-1', branchId: 'branch-1' };
const TARGET = {
  connectionId: 'conn-1',
  merchantRef: 'merchant-1',
  externalId: 'ext-1',
};

/** Entrega do iFood com entregador do iFood, tudo pronto para a linha 7. */
function facts(
  overrides: Partial<ReadySignalFacts> = {},
  link: Partial<ReadySignalLink> = {},
): ReadySignalFacts {
  return {
    orderStatus: OrderStatus.READY,
    origin: OrderOrigin.IFOOD,
    channel: OrderChannel.DELIVERY,
    link: {
      ...TARGET,
      externalStatus: 'CONFIRMED',
      deliveredBy: 'IFOOD',
      preparationStartAt: null,
      ...link,
    },
    consumerCancellation: null,
    cancellationRequestOpen: false,
    acceptPending: false,
    mayCommandProvider: true,
    readyCommands: [],
    ...overrides,
  };
}

function consumer(
  state: ChannelConsumerCancellation['state'],
  decision: ChannelConsumerCancellation['decision'] = null,
): ChannelConsumerCancellation {
  return {
    state,
    requestedAt: '2026-11-15T14:50:00.000Z',
    reason: null,
    code: null,
    stage: null,
    expiresAt: null,
    decision,
    commandStatus: null,
    partnerReason: null,
    canDecide: state === 'PENDING',
  };
}

const ALLOWED = { mayNotifyReady: true, now: NOW };

describe('planReadySignal: a tabela do aviso de pronto, linha por linha', () => {
  it('linha 1: sem vinculo de marketplace nao ha a quem avisar', () => {
    expect(planReadySignal(facts({ link: null }), ALLOWED)).toEqual({
      notice: 'NONE',
      command: null,
    });
    for (const origin of [OrderOrigin.INTERNAL, OrderOrigin.PUBLIC_LINK]) {
      expect(planReadySignal(facts({ origin }), ALLOWED).notice).toBe('NONE');
    }
  });

  it('linha 1: canal sem aviso de pronto no parceiro (balcao) tambem e NONE', () => {
    expect(
      planReadySignal(facts({ channel: OrderChannel.COUNTER }), ALLOWED).notice,
    ).toBe('NONE');
  });

  it.each(['RTP', 'READY_TO_PICKUP', 'READY', 'DISPATCHED', 'CON', 'CAN'])(
    'linha 2: o parceiro ja passou do pronto (%s): NONE, mesmo com cancelamento aberto',
    (externalStatus) => {
      expect(
        planReadySignal(
          facts({ cancellationRequestOpen: true }, { externalStatus }),
          ALLOWED,
        ),
      ).toEqual({ notice: 'NONE', command: null });
    },
  );

  it('linha 3: o cliente pediu cancelamento: HELD, antes da linha 7', () => {
    expect(
      planReadySignal(
        facts({ consumerCancellation: consumer('PENDING') }),
        ALLOWED,
      ),
    ).toEqual({ notice: 'HELD', command: null });
  });

  it('linha 3: nosso REQUEST_CANCELLATION em aberto: HELD, antes da varredura', () => {
    expect(
      planReadySignal(
        facts({
          channel: OrderChannel.TAKEAWAY,
          cancellationRequestOpen: true,
        }),
        ALLOWED,
      ),
    ).toEqual({ notice: 'HELD', command: null });
  });

  it.each([OrderChannel.TAKEAWAY, OrderChannel.DINE_IN])(
    'linha 4: %s de marketplace e da varredura, sem comando direto',
    (channel) => {
      for (const origin of [OrderOrigin.IFOOD, OrderOrigin.NINETYNINE_FOOD]) {
        expect(planReadySignal(facts({ channel, origin }), ALLOWED)).toEqual({
          notice: 'PARTNER_SWEEP',
          command: null,
        });
      }
    },
  );

  it.each(['MERCHANT', null])(
    'linha 5: entrega com motoboy da loja (deliveredBy %s): o parceiro sabe na saida',
    (deliveredBy) => {
      expect(planReadySignal(facts({}, { deliveredBy }), ALLOWED)).toEqual({
        notice: 'ON_DISPATCH',
        command: null,
      });
    },
  );

  it('linha 6: entregador da 99Food e MANUAL, nunca comando, mesmo com tudo pronto', () => {
    expect(
      planReadySignal(
        facts(
          { origin: OrderOrigin.NINETYNINE_FOOD },
          { deliveredBy: '99FOOD' },
        ),
        ALLOWED,
      ),
    ).toEqual({ notice: 'MANUAL', command: null });
  });

  it('linha 7: iFood com entregador do iFood e todas as condicoes: enfileira com epoch 0', () => {
    expect(planReadySignal(facts(), ALLOWED)).toEqual({
      notice: 'IFOOD_COURIER_QUEUED',
      command: { kind: 'ENQUEUE', attemptEpoch: 0 },
    });
  });

  it('linha 7: o preparo ja liberado tambem passa (agendado cuja hora chegou)', () => {
    expect(
      planReadySignal(
        facts({}, { preparationStartAt: new Date(NOW.getTime() - 60_000) }),
        ALLOWED,
      ).notice,
    ).toBe('IFOOD_COURIER_QUEUED');
  });

  it.each<
    [string, Partial<ReadySignalFacts>, Partial<ReadySignalLink>, boolean]
  >([
    [
      'pedido ainda nao PRONTO',
      { orderStatus: OrderStatus.PARTIALLY_READY },
      {},
      true,
    ],
    [
      'preparo agendado no futuro',
      {},
      { preparationStartAt: new Date(NOW.getTime() + 60_000) },
      true,
    ],
    ['matriz sem comando ao parceiro', { mayCommandProvider: false }, {}, true],
    ['ACCEPT_ORDER fora de SUCCEEDED', { acceptPending: true }, {}, true],
    ['quem tocou sem order.notify_ready', {}, {}, false],
  ])(
    'linha 8: a linha 7 sem "%s" e MANUAL, sem comando',
    (_caso, overrides, link, mayNotifyReady) => {
      expect(
        planReadySignal(facts(overrides, link), { mayNotifyReady, now: NOW }),
      ).toEqual({ notice: 'MANUAL', command: null });
    },
  );

  it('linha 7 com o aviso ja na fila: continua IFOOD_COURIER_QUEUED, sem linha nova', () => {
    expect(
      planReadySignal(
        facts({ readyCommands: [{ status: ProviderCommandStatus.PENDING }] }),
        ALLOWED,
      ),
    ).toEqual({
      notice: 'IFOOD_COURIER_QUEUED',
      command: { kind: 'KEEP', status: ProviderCommandStatus.PENDING },
    });
  });

  it('linha 7 com o aviso anterior recusado: linha nova com o epoch da contagem', () => {
    expect(
      planReadySignal(
        facts({
          readyCommands: [
            { status: ProviderCommandStatus.REJECTED },
            { status: ProviderCommandStatus.FAILED },
          ],
        }),
        ALLOWED,
      ).command,
    ).toEqual({ kind: 'ENQUEUE', attemptEpoch: 2 });
  });
});

describe('readyCommandStep: reenvio de verdade, nunca segundo aviso', () => {
  it('sem linha: a chave de sempre (epoch 0)', () => {
    expect(readyCommandStep([])).toEqual({ kind: 'ENQUEUE', attemptEpoch: 0 });
  });

  it.each([
    ProviderCommandStatus.REJECTED,
    ProviderCommandStatus.FAILED,
    ProviderCommandStatus.ABANDONED,
  ])('ultima linha %s: linha nova, epoch = contagem', (status) => {
    expect(
      readyCommandStep([
        { status },
        { status: ProviderCommandStatus.REJECTED },
        { status: ProviderCommandStatus.REJECTED },
      ]),
    ).toEqual({ kind: 'ENQUEUE', attemptEpoch: 3 });
  });

  it.each([
    ProviderCommandStatus.PENDING,
    ProviderCommandStatus.IN_FLIGHT,
    ProviderCommandStatus.SUCCEEDED,
  ])('ultima linha %s: nada (ja na fila ou ja valeu)', (status) => {
    expect(
      readyCommandStep([
        { status },
        { status: ProviderCommandStatus.REJECTED },
      ]),
    ).toEqual({ kind: 'KEEP', status });
  });
});

describe('consumerCancellationHoldsReady: so o pedido negado solta o aviso', () => {
  it('sem pedido do cliente, solta', () => {
    expect(consumerCancellationHoldsReady(null)).toBe(false);
  });

  it.each<[ChannelConsumerCancellation['state'], 'ACCEPT' | 'DENY' | null]>([
    ['PENDING', null],
    ['EXPIRED', null],
    ['ACCEPTED', null],
    ['DECISION_SENT', 'ACCEPT'],
    ['DECISION_REFUSED', 'DENY'],
  ])('%s (%s) segura', (state, decision) => {
    expect(consumerCancellationHoldsReady(consumer(state, decision))).toBe(
      true,
    );
  });

  it.each<[ChannelConsumerCancellation['state'], 'ACCEPT' | 'DENY' | null]>([
    ['DENIED', null],
    ['DECISION_SENT', 'DENY'],
  ])('%s (%s) solta', (state, decision) => {
    expect(consumerCancellationHoldsReady(consumer(state, decision))).toBe(
      false,
    );
  });
});

describe('partnerPastReady', () => {
  it.each(['RTP', 'READY_TO_PICKUP', 'READY', 'DSP', 'CONCLUDED', 'CANCELLED'])(
    '%s: o parceiro ja passou do pronto',
    (status) => {
      expect(partnerPastReady(status)).toBe(true);
    },
  );

  it.each(['CONFIRMED', 'PLACED', '', null, undefined])(
    '%s: ainda nao',
    (status) => {
      expect(partnerPastReady(status)).toBe(false);
    },
  );
});

describe('planManualReadySignal: o "Avisar" manual, regras (c) e (d)', () => {
  it('(c) cancelamento aberto recusa', () => {
    expect(
      planManualReadySignal(
        facts({ consumerCancellation: consumer('PENDING') }),
      ),
    ).toEqual({ kind: 'REFUSE', code: 'CHANNEL_READY_CANCEL_PENDING' });
    expect(
      planManualReadySignal(facts({ cancellationRequestOpen: true })),
    ).toEqual({ kind: 'REFUSE', code: 'CHANNEL_READY_CANCEL_PENDING' });
  });

  it('(d) o parceiro ja publicou o pronto: nada', () => {
    expect(planManualReadySignal(facts({}, { externalStatus: 'RTP' }))).toEqual(
      { kind: 'NOTHING' },
    );
  });

  it('(d) primeira vez: a chave de sempre', () => {
    expect(planManualReadySignal(facts())).toEqual({
      kind: 'ENQUEUE',
      attemptEpoch: 0,
    });
  });

  it('(d) a ultima recusada: linha nova com epoch', () => {
    expect(
      planManualReadySignal(
        facts({ readyCommands: [{ status: ProviderCommandStatus.REJECTED }] }),
      ),
    ).toEqual({ kind: 'ENQUEUE', attemptEpoch: 1 });
  });

  it('(d) a ultima pendente: nada', () => {
    expect(
      planManualReadySignal(
        facts({ readyCommands: [{ status: ProviderCommandStatus.PENDING }] }),
      ),
    ).toEqual({ kind: 'NOTHING' });
  });

  it('as regras do botao nao dependem da linha 7 (99Food com entregador dela avisa)', () => {
    expect(
      planManualReadySignal(
        facts(
          { origin: OrderOrigin.NINETYNINE_FOOD, acceptPending: true },
          { deliveredBy: '99FOOD' },
        ),
      ),
    ).toEqual({ kind: 'ENQUEUE', attemptEpoch: 0 });
  });
});

type JournalRow = {
  id: string;
  type: ProviderCommandType;
  status: ProviderCommandStatus;
  createdAt: Date;
  lastError: string | null;
  abandonReason: string | null;
};

type StoredOrder = {
  status: OrderStatus;
  origin: OrderOrigin;
  channel: OrderChannel;
  channelLink: {
    connectionId: string;
    merchantRef: string;
    externalId: string;
    externalStatus: string;
    deliveredBy: string | null;
    preparationStartAt: Date | null;
    logisticsEvents: unknown;
    connection: {
      authorityPolicies: Array<{
        authorityMode: IntegrationAuthorityMode;
        ownsOrderLifecycle: boolean;
        ownsStockEffects: boolean;
        ownsKitchenTickets: boolean;
        ownsBilling: boolean;
        ownsFiscal: boolean;
      }>;
    };
  } | null;
};

const ASSISTED = {
  authorityMode: IntegrationAuthorityMode.ASSISTED_WRITE,
  ownsOrderLifecycle: false,
  ownsStockEffects: false,
  ownsKitchenTickets: false,
  ownsBilling: false,
  ownsFiscal: false,
};

function storedOrder(
  link: Partial<NonNullable<StoredOrder['channelLink']>> = {},
): StoredOrder {
  return {
    status: OrderStatus.READY,
    origin: OrderOrigin.IFOOD,
    channel: OrderChannel.DELIVERY,
    channelLink: {
      ...TARGET,
      externalStatus: 'CONFIRMED',
      deliveredBy: 'IFOOD',
      preparationStartAt: null,
      logisticsEvents: [],
      connection: { authorityPolicies: [ASSISTED] },
      ...link,
    },
  };
}

function journalRow(
  type: ProviderCommandType,
  status: ProviderCommandStatus,
  minute: number,
): JournalRow {
  return {
    id: `cmd-${type}-${minute}`,
    type,
    status,
    createdAt: new Date(Date.UTC(2026, 10, 15, 14, minute)),
    lastError: null,
    abandonReason: null,
  };
}

type JournalWhere = {
  tenantId?: string;
  branchId?: string;
  connectionId?: string;
  merchantRef?: string;
  externalId?: string;
  type?: { in?: ProviderCommandType[] };
};

/**
 * Um banco de mentira que confere o escopo de cada leitura (conta, filial e o
 * alvo do vinculo) e filtra o diario pelo `type.in`, como o Postgres faria.
 * O diario volta na ordem dada (a mais nova primeiro, como o `orderBy`).
 */
function factsDb(order: StoredOrder | null, journal: JournalRow[] = []) {
  const orderFindFirst = jest.fn((args: { where: Record<string, unknown> }) => {
    expect(args.where).toEqual({ id: 'order-1', ...SCOPE });
    return Promise.resolve(order);
  });
  const journalFindMany = jest.fn((args: { where: JournalWhere }) => {
    expect(args.where).toMatchObject({ ...SCOPE, ...TARGET });
    const types = args.where.type?.in ?? [];
    return Promise.resolve(journal.filter((row) => types.includes(row.type)));
  });
  const db = {
    order: { findFirst: orderFindFirst },
    providerCommandJournal: { findMany: journalFindMany },
  };
  return { db: db as never, orderFindFirst, journalFindMany };
}

describe('loadReadySignalFacts: duas leituras, as duas com conta e filial', () => {
  it('pedido fora da conta e filial: null, sem ler o diario', async () => {
    const h = factsDb(null);
    await expect(
      loadReadySignalFacts(h.db, SCOPE, 'order-1', NOW),
    ).resolves.toBeNull();
    expect(h.journalFindMany).not.toHaveBeenCalled();
  });

  it('pedido sem vinculo: fatos sem alvo, sem ler o diario', async () => {
    const h = factsDb({ ...storedOrder(), channelLink: null });
    const read = await loadReadySignalFacts(h.db, SCOPE, 'order-1', NOW);
    expect(read?.link).toBeNull();
    expect(read?.mayCommandProvider).toBe(false);
    expect(h.journalFindMany).not.toHaveBeenCalled();
  });

  it('le o diario do vinculo numa consulta so e separa cada fato', async () => {
    const h = factsDb(storedOrder(), [
      journalRow(
        ProviderCommandType.READY_TO_PICKUP,
        ProviderCommandStatus.REJECTED,
        30,
      ),
      journalRow(
        ProviderCommandType.REQUEST_CANCELLATION,
        ProviderCommandStatus.SUCCEEDED,
        20,
      ),
      journalRow(
        ProviderCommandType.ACCEPT_ORDER,
        ProviderCommandStatus.SUCCEEDED,
        10,
      ),
      journalRow(
        ProviderCommandType.READY_TO_PICKUP,
        ProviderCommandStatus.FAILED,
        5,
      ),
    ]);
    const read = await loadReadySignalFacts(h.db, SCOPE, 'order-1', NOW);
    expect(h.journalFindMany).toHaveBeenCalledTimes(1);
    expect(read?.readyCommands.map((row) => row.status)).toEqual([
      ProviderCommandStatus.REJECTED,
      ProviderCommandStatus.FAILED,
    ]);
    // REQUEST_CANCELLATION com desfecho nao segura; o aceite confirmado nao pende.
    expect(read?.cancellationRequestOpen).toBe(false);
    expect(read?.acceptPending).toBe(false);
    expect(read?.mayCommandProvider).toBe(true);
    expect(read?.consumerCancellation).toBeNull();
  });

  it.each([ProviderCommandStatus.PENDING, ProviderCommandStatus.IN_FLIGHT])(
    'REQUEST_CANCELLATION %s e cancelamento aberto',
    async (status) => {
      const h = factsDb(storedOrder(), [
        journalRow(ProviderCommandType.REQUEST_CANCELLATION, status, 20),
      ]);
      const read = await loadReadySignalFacts(h.db, SCOPE, 'order-1', NOW);
      expect(read?.cancellationRequestOpen).toBe(true);
    },
  );

  it('ACCEPT_ORDER ainda pendente no parceiro aparece', async () => {
    const h = factsDb(storedOrder(), [
      journalRow(
        ProviderCommandType.ACCEPT_ORDER,
        ProviderCommandStatus.PENDING,
        10,
      ),
    ]);
    const read = await loadReadySignalFacts(h.db, SCOPE, 'order-1', NOW);
    expect(read?.acceptPending).toBe(true);
  });

  it('matriz ausente: sem comando ao parceiro (negar por ausencia)', async () => {
    const h = factsDb(storedOrder({ connection: { authorityPolicies: [] } }));
    const read = await loadReadySignalFacts(h.db, SCOPE, 'order-1', NOW);
    expect(read?.mayCommandProvider).toBe(false);
  });

  it('o pedido do cliente sai da linha do tempo e da decisao da loja, pela funcao da lista', async () => {
    const requested = {
      fullCode: 'CONSUMER_CANCELLATION_REQUESTED',
      at: '2026-11-15T14:40:00.000Z',
    };
    const pending = factsDb(storedOrder({ logisticsEvents: [requested] }));
    const asked = await loadReadySignalFacts(pending.db, SCOPE, 'order-1', NOW);
    expect(asked?.consumerCancellation?.state).toBe('PENDING');

    const denied = factsDb(storedOrder({ logisticsEvents: [requested] }), [
      journalRow(
        DENY_CONSUMER_CANCELLATION_COMMAND,
        ProviderCommandStatus.SUCCEEDED,
        45,
      ),
    ]);
    const answered = await loadReadySignalFacts(
      denied.db,
      SCOPE,
      'order-1',
      NOW,
    );
    expect(answered?.consumerCancellation).toMatchObject({
      state: 'DECISION_SENT',
      decision: 'DENY',
    });

    const accepted = factsDb(storedOrder({ logisticsEvents: [requested] }), [
      journalRow(
        ACCEPT_CONSUMER_CANCELLATION_COMMAND,
        ProviderCommandStatus.PENDING,
        45,
      ),
    ]);
    const agreed = await loadReadySignalFacts(
      accepted.db,
      SCOPE,
      'order-1',
      NOW,
    );
    expect(agreed?.consumerCancellation).toMatchObject({
      state: 'DECISION_SENT',
      decision: 'ACCEPT',
    });
  });
});

type UpsertArgs = {
  where: {
    connectionId_idempotencyKey: {
      connectionId: string;
      idempotencyKey: string;
    };
  };
  create: {
    tenantId: string;
    branchId: string;
    type: ProviderCommandType;
    idempotencyKey: string;
    requestedBy: string;
    executionRevision?: number;
    payload?: unknown;
    status?: ProviderCommandStatus;
    abandonReason?: string;
  };
  update: Record<string, never>;
};

/** O que `enqueueProviderCommandWithin` le e escreve, e mais nada. */
function enqueueTx(provider = 'ifood') {
  const upserts: UpsertArgs[] = [];
  const tx = {
    integrationConnection: {
      findUniqueOrThrow: jest.fn(() =>
        Promise.resolve({
          tenantId: 'tenant-1',
          branchId: 'branch-1',
          executionRevision: 3,
          provider,
        }),
      ),
    },
    integrationExternalRecord: {
      findFirst: jest.fn(() => Promise.resolve({ executionRevision: 3 })),
    },
    providerCommandJournal: {
      upsert: jest.fn((args: UpsertArgs) => {
        upserts.push(args);
        return Promise.resolve(args.create);
      }),
    },
  };
  return { tx: tx as never, upserts };
}

describe('enqueueProviderCommandWithin: a mesma escrita de antes, fora do servico', () => {
  it('a chave de sempre, quem pediu padrao e a linha que nunca reabre', async () => {
    const h = enqueueTx();
    await enqueueProviderCommandWithin(
      h.tx,
      TARGET,
      ProviderCommandType.READY_TO_PICKUP,
    );
    expect(h.upserts).toHaveLength(1);
    const [args] = h.upserts;
    expect(args.create.idempotencyKey).toBe(
      deriveCommandIdempotencyKey({
        ...TARGET,
        type: ProviderCommandType.READY_TO_PICKUP,
      }),
    );
    expect(args.create.requestedBy).toBe('revisao-de-canal');
    expect(args.create.executionRevision).toBe(3);
    expect(args.create).not.toHaveProperty('status');
    expect(args.update).toEqual({});
  });

  it('o epoch muda a chave; quem pediu e o payload vao como vieram', async () => {
    const h = enqueueTx();
    await enqueueProviderCommandWithin(
      h.tx,
      TARGET,
      ProviderCommandType.READY_TO_PICKUP,
      {
        attemptEpoch: 2,
        requestedBy: 'pronto-confirmado',
        payload: { motivo: 'teste' },
      },
    );
    const [args] = h.upserts;
    expect(args.create.idempotencyKey).toBe(
      deriveCommandIdempotencyKey({
        ...TARGET,
        type: ProviderCommandType.READY_TO_PICKUP,
        attemptEpoch: 2,
      }),
    );
    expect(args.create.requestedBy).toBe('pronto-confirmado');
    expect(args.create.payload).toEqual({ motivo: 'teste' });
  });

  it('comando que nasce encerrado: ABANDONED com o motivo', async () => {
    const h = enqueueTx();
    await enqueueProviderCommandWithin(
      h.tx,
      TARGET,
      ProviderCommandType.REQUEST_CANCELLATION,
      { disposition: { abandonReason: 'sem suporte' } },
    );
    expect(h.upserts[0].create).toMatchObject({
      status: ProviderCommandStatus.ABANDONED,
      abandonReason: 'sem suporte',
    });
  });

  it('fora do iFood nao procura a revisao do registro de origem', async () => {
    const h = enqueueTx('ninetynine-food');
    await enqueueProviderCommandWithin(
      h.tx,
      TARGET,
      ProviderCommandType.READY_TO_PICKUP,
    );
    expect(h.upserts[0].create.executionRevision).toBeUndefined();
  });

  it('sem vinculo: nada', async () => {
    const h = enqueueTx();
    await enqueueProviderCommandWithin(
      h.tx,
      null,
      ProviderCommandType.READY_TO_PICKUP,
    );
    expect(h.upserts).toHaveLength(0);
  });
});

describe('readySignalPlan + enqueueReadySignalWithin (o confirmar do pronto)', () => {
  it('iFood com entregador do iFood: enfileira o readyToPickup com quem pediu', async () => {
    const read = factsDb(storedOrder());
    const plan = await readySignalPlan(read.db, SCOPE, {
      orderId: 'order-1',
      mayNotifyReady: true,
      now: NOW,
    });
    expect(plan.notice).toBe('IFOOD_COURIER_QUEUED');
    const write = enqueueTx();
    await expect(
      enqueueReadySignalWithin(write.tx, plan, 'pronto-confirmado'),
    ).resolves.toBe(true);
    expect(write.upserts).toHaveLength(1);
    expect(write.upserts[0].create).toMatchObject({
      type: ProviderCommandType.READY_TO_PICKUP,
      requestedBy: 'pronto-confirmado',
      idempotencyKey: deriveCommandIdempotencyKey({
        ...TARGET,
        type: ProviderCommandType.READY_TO_PICKUP,
      }),
    });
  });

  it('aviso ja na fila: o plano nao escreve', async () => {
    const read = factsDb(storedOrder(), [
      journalRow(
        ProviderCommandType.READY_TO_PICKUP,
        ProviderCommandStatus.IN_FLIGHT,
        30,
      ),
    ]);
    const plan = await readySignalPlan(read.db, SCOPE, {
      orderId: 'order-1',
      mayNotifyReady: true,
      now: NOW,
    });
    expect(plan.notice).toBe('IFOOD_COURIER_QUEUED');
    const write = enqueueTx();
    await expect(
      enqueueReadySignalWithin(write.tx, plan, 'pronto-confirmado'),
    ).resolves.toBe(false);
    expect(write.upserts).toHaveLength(0);
  });

  it('cliente pediu cancelamento: HELD e nenhuma linha', async () => {
    const read = factsDb(
      storedOrder({
        logisticsEvents: [
          {
            fullCode: 'CONSUMER_CANCELLATION_REQUESTED',
            at: '2026-11-15T14:40:00.000Z',
          },
        ],
      }),
    );
    const plan = await readySignalPlan(read.db, SCOPE, {
      orderId: 'order-1',
      mayNotifyReady: true,
      now: NOW,
    });
    expect(plan.notice).toBe('HELD');
    const write = enqueueTx();
    await expect(
      enqueueReadySignalWithin(write.tx, plan, 'pronto-confirmado'),
    ).resolves.toBe(false);
    expect(write.upserts).toHaveLength(0);
  });

  it('99Food com entregador dela: MANUAL e nenhuma linha', async () => {
    const read = factsDb({
      ...storedOrder({ deliveredBy: '99FOOD' }),
      origin: OrderOrigin.NINETYNINE_FOOD,
    });
    const plan = await readySignalPlan(read.db, SCOPE, {
      orderId: 'order-1',
      mayNotifyReady: true,
      now: NOW,
    });
    expect(plan.notice).toBe('MANUAL');
    const write = enqueueTx();
    await expect(
      enqueueReadySignalWithin(write.tx, plan, 'pronto-confirmado'),
    ).resolves.toBe(false);
    expect(write.upserts).toHaveLength(0);
  });

  it('pedido que nao existe na conta: NONE, sem fatos', async () => {
    const read = factsDb(null);
    await expect(
      readySignalPlan(read.db, SCOPE, {
        orderId: 'order-1',
        mayNotifyReady: true,
        now: NOW,
      }),
    ).resolves.toEqual({
      notice: 'NONE',
      command: null,
      link: null,
      facts: null,
    });
  });
});
