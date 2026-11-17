import {
  IntegrationAuthorityMode,
  IntegrationConnectionStatus,
  OrderChannel,
  OrderOrigin,
  OrderStatus,
  Prisma,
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
      /** O status da conexao: o kill switch nega comando fora do ar. */
      status: IntegrationConnectionStatus;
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
      connection: {
        status: IntegrationConnectionStatus.ACTIVE,
        authorityPolicies: [ASSISTED],
      },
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
    const h = factsDb(
      storedOrder({
        connection: {
          status: IntegrationConnectionStatus.ACTIVE,
          authorityPolicies: [],
        },
      }),
    );
    const read = await loadReadySignalFacts(h.db, SCOPE, 'order-1', NOW);
    expect(read?.mayCommandProvider).toBe(false);
  });

  /**
   * H2-3 (conta de teste local, 16/11/2026): com a conexao PAUSADA pelo dono,
   * o confirmar respondia IFOOD_COURIER_QUEUED e enfileirava um readyToPickup
   * que o escoamento represava (kill switch) e soltava sozinho, 77 s depois,
   * quando o dono reativava. O status entra na mesma decisao do escoamento
   * (`resolveKillSwitch`, COMMAND_PROVIDER): fora do ar, sem comando.
   */
  it.each([
    [IntegrationConnectionStatus.PAUSED, false],
    [IntegrationConnectionStatus.DISCONNECTED, false],
    [IntegrationConnectionStatus.DRAFT, false],
    [IntegrationConnectionStatus.DEGRADED, true],
    [IntegrationConnectionStatus.ACTIVE, true],
  ] as const)(
    'conexao %s: comando ao parceiro %s (o mesmo kill switch do escoamento)',
    async (status, allowed) => {
      const h = factsDb(
        storedOrder({ connection: { status, authorityPolicies: [ASSISTED] } }),
      );
      const read = await loadReadySignalFacts(h.db, SCOPE, 'order-1', NOW);
      expect(read?.mayCommandProvider).toBe(allowed);
    },
  );

  it('le o status da conexao junto do vinculo, na mesma consulta', async () => {
    const h = factsDb(storedOrder());
    await loadReadySignalFacts(h.db, SCOPE, 'order-1', NOW);
    expect(h.orderFindFirst).toHaveBeenCalledTimes(1);
    expect(h.orderFindFirst.mock.calls[0][0]).toMatchObject({
      select: {
        channelLink: {
          select: { connection: { select: { status: true } } },
        },
      },
    });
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

/** Uma escrita no diario: a linha gravada e se a chave repetida e pulada. */
type JournalWrite = {
  create: UpsertArgs['create'];
  skipDuplicates?: boolean;
};

/**
 * O que `enqueueProviderCommandWithin` le e escreve, e mais nada. As escritas
 * ficam em `upserts` (o nome e de antes do `createMany`, 16/11/2026).
 */
function enqueueTx(provider = 'ifood') {
  const upserts: JournalWrite[] = [];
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
      createMany: jest.fn(
        (args: {
          data: Array<UpsertArgs['create']>;
          skipDuplicates?: boolean;
        }) => {
          for (const row of args.data) {
            upserts.push({ create: row, skipDuplicates: args.skipDuplicates });
          }
          return Promise.resolve({ count: args.data.length });
        },
      ),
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
    // `ON CONFLICT DO NOTHING`: a chave que ja existe nao reabre.
    expect(args.skipDuplicates).toBe(true);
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

  it('H2-3: conexao pausada pelo dono: MANUAL e nenhuma linha que saia sozinha ao reativar', async () => {
    const read = factsDb(
      storedOrder({
        connection: {
          status: IntegrationConnectionStatus.PAUSED,
          authorityPolicies: [ASSISTED],
        },
      }),
    );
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

  it('H2-1: 99Food retirada, lembrete do mesmo apply_id depois da negativa: a varredura avisa (nao HELD)', async () => {
    const apply = {
      fullCode: 'CONSUMER_CANCELLATION_REQUESTED',
      at: '2026-11-15T14:40:00.000Z',
      metadata: { CANCEL_CODE: '711195' },
    };
    const read = factsDb(
      {
        ...storedOrder({
          deliveredBy: null,
          logisticsEvents: [
            apply,
            { ...apply, at: '2026-11-15T14:42:00.000Z' },
          ],
        }),
        origin: OrderOrigin.NINETYNINE_FOOD,
        channel: OrderChannel.TAKEAWAY,
      },
      [
        journalRow(
          DENY_CONSUMER_CANCELLATION_COMMAND,
          ProviderCommandStatus.SUCCEEDED,
          41,
        ),
      ],
    );
    const plan = await readySignalPlan(read.db, SCOPE, {
      orderId: 'order-1',
      mayNotifyReady: true,
      now: NOW,
    });
    expect(plan.facts?.consumerCancellation).toMatchObject({
      state: 'DECISION_SENT',
      decision: 'DENY',
      requestedAt: apply.at,
    });
    expect(plan.notice).toBe('PARTNER_SWEEP');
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

/**
 * DOIS TOQUES NA MESMA CHAVE AO MESMO TEMPO (H1-2 e H1-3, 16/11/2026).
 *
 * Medido na conta de teste local: dois aparelhos tocando "Avisar o iFood"
 * juntos, no primeiro aviso ou no reenvio depois da recusa, respondiam
 * [202, 500]. O upsert do Prisma com `update: {}` nao vira `ON CONFLICT` no
 * banco: e um SELECT e depois um INSERT. As duas transacoes leem "nao existe"
 * e o INSERT da segunda estoura P2002 na chave unica
 * (connectionId, idempotencyKey).
 *
 * O falso modela o banco: a chave unica, o upsert em duas idas (com o outro
 * toque andando entre elas) e o `INSERT ... ON CONFLICT DO NOTHING` do
 * `createMany` com `skipDuplicates`, uma ida so e atomica.
 */
type JournalInsert = UpsertArgs['create'] & { connectionId: string };

function journalWithUniqueKey() {
  const rows = new Map<string, Record<string, unknown>>();
  const keyOf = (row: { connectionId: string; idempotencyKey: string }) =>
    `${row.connectionId}:${row.idempotencyKey}`;
  const uniqueViolation = () =>
    new Prisma.PrismaClientKnownRequestError(
      'Unique constraint failed on the fields: (`connectionId`,`idempotencyKey`)',
      { code: 'P2002', clientVersion: 'teste' },
    );
  // A outra transacao anda entre a ida ao banco e a volta.
  const otherTurn = () =>
    new Promise<void>((resolve) => setImmediate(() => resolve()));
  const tx = {
    integrationConnection: {
      findUniqueOrThrow: jest.fn(() =>
        Promise.resolve({
          tenantId: 'tenant-1',
          branchId: 'branch-1',
          executionRevision: 3,
          provider: 'ifood',
        }),
      ),
    },
    integrationExternalRecord: {
      findFirst: jest.fn(() => Promise.resolve({ executionRevision: 3 })),
    },
    providerCommandJournal: {
      upsert: jest.fn(async (args: UpsertArgs) => {
        const key = keyOf(args.where.connectionId_idempotencyKey);
        const found = rows.get(key);
        await otherTurn();
        if (found) return found;
        if (rows.has(key)) throw uniqueViolation();
        rows.set(key, args.create);
        return args.create;
      }),
      createMany: jest.fn(
        async (args: { data: JournalInsert[]; skipDuplicates?: boolean }) => {
          await otherTurn();
          let count = 0;
          for (const row of args.data) {
            const key = keyOf(row);
            if (rows.has(key)) {
              if (!args.skipDuplicates) throw uniqueViolation();
              continue;
            }
            rows.set(key, row);
            count += 1;
          }
          return { count };
        },
      ),
    },
  };
  return { tx: tx as never, rows };
}

describe('dois toques na mesma chave ao mesmo tempo (H1-2, H1-3)', () => {
  it.each([0, 1])(
    'epoch %i: os dois terminam sem erro, o diario guarda UMA linha e so um diz que escreveu',
    async (attemptEpoch) => {
      const journal = journalWithUniqueKey();
      const toque = () =>
        enqueueProviderCommandWithin(
          journal.tx,
          TARGET,
          ProviderCommandType.READY_TO_PICKUP,
          { attemptEpoch, requestedBy: 'revisao-de-canal' },
        );
      const results = await Promise.all([toque(), toque()]);
      expect(journal.rows.size).toBe(1);
      expect(results.filter((written) => written === true)).toHaveLength(1);
      expect(results.filter((written) => written === false)).toHaveLength(1);
    },
  );

  it('o confirmar e o "Avisar" no mesmo pedido: enqueueReadySignalWithin diz true para um so', async () => {
    const read = factsDb(storedOrder(), [
      journalRow(
        ProviderCommandType.READY_TO_PICKUP,
        ProviderCommandStatus.REJECTED,
        30,
      ),
    ]);
    const plan = await readySignalPlan(read.db, SCOPE, {
      orderId: 'order-1',
      mayNotifyReady: true,
      now: NOW,
    });
    expect(plan.command).toEqual({ kind: 'ENQUEUE', attemptEpoch: 1 });
    const journal = journalWithUniqueKey();
    const results = await Promise.all([
      enqueueReadySignalWithin(journal.tx, plan, 'pronto-confirmado'),
      enqueueReadySignalWithin(journal.tx, plan, 'revisao-de-canal'),
    ]);
    expect(journal.rows.size).toBe(1);
    expect(results.filter((written) => written === true)).toHaveLength(1);
  });
});

/**
 * O SEGUNDO PEDIDO DE CANCELAMENTO DO CLIENTE NO iFOOD (H2-2, 16/11/2026).
 * Medido na conta de teste: depois do primeiro Negar (DENIED publicado), o
 * cliente pede de novo; o segundo Negar respondia 202 sem gravar linha, e o
 * pronto ficava HELD para sempre. A negativa NOVA no diario (epoch 1, depois
 * do segundo pedido) solta o aviso; so a velha, nao.
 */
describe('segundo pedido de cancelamento do cliente (H2-2)', () => {
  const requested = (at: string) => ({
    fullCode: 'CONSUMER_CANCELLATION_REQUESTED',
    at,
    metadata: { CANCEL_REASON: 'Pedi errado', CANCEL_CODE: '902' },
  });
  const timeline = [
    requested('2026-11-15T14:00:00.000Z'),
    {
      fullCode: 'CONSUMER_CANCELLATION_DENIED',
      at: '2026-11-15T14:05:00.000Z',
    },
    requested('2026-11-15T14:20:00.000Z'),
  ];
  const oldDeny = journalRow(
    DENY_CONSUMER_CANCELLATION_COMMAND,
    ProviderCommandStatus.SUCCEEDED,
    1,
  );
  const plan = (journal: JournalRow[]) =>
    readySignalPlan(
      factsDb(storedOrder({ logisticsEvents: timeline }), journal).db,
      SCOPE,
      { orderId: 'order-1', mayNotifyReady: true, now: NOW },
    );

  it('so a negativa do primeiro pedido no diario: o segundo esta PENDING e o pronto fica HELD', async () => {
    const held = await plan([oldDeny]);
    expect(held.facts?.consumerCancellation).toMatchObject({
      state: 'PENDING',
      canDecide: true,
      requestedAt: '2026-11-15T14:20:00.000Z',
    });
    expect(held.notice).toBe('HELD');
  });

  it('a negativa nova (depois do segundo pedido) solta o aviso: o entregador do iFood e chamado', async () => {
    const released = await plan([
      journalRow(
        DENY_CONSUMER_CANCELLATION_COMMAND,
        ProviderCommandStatus.PENDING,
        21,
      ),
      oldDeny,
    ]);
    expect(released.facts?.consumerCancellation).toMatchObject({
      state: 'DECISION_SENT',
      decision: 'DENY',
    });
    expect(released.notice).toBe('IFOOD_COURIER_QUEUED');
  });
});
