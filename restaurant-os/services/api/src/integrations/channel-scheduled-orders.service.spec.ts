import { KitchenTicketStatus } from '@prisma/client';
import {
  ChannelScheduledOrdersService,
  SCHEDULED_MAX_PAGES,
  SCHEDULED_PAGE_SIZE,
} from './channel-scheduled-orders.service';

type AnyRecord = Record<string, any>;

const DUE_LINK = {
  id: 'link-1',
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  connectionId: 'conn-1',
  orderId: 'order-1',
  externalId: 'ext-1',
  preparationStartAt: new Date('2026-08-01T18:20:00.000Z'),
};
type LinkUpdate = {
  where: { id: string };
  data: Record<string, unknown>;
};

/** Politica que concede comanda: o caso em que o tick produz efeito. */
const SOR_POLICY = {
  authorityMode: 'RESTAURANT_OS_SOR',
  ownsOrderLifecycle: true,
  ownsStockEffects: false,
  ownsKitchenTickets: true,
  ownsBilling: false,
  ownsFiscal: false,
};

type ScheduledItem = {
  id: string;
  kitchenStationId: string | null;
  type?: string;
};

const DUE_ITEMS: ScheduledItem[] = [
  { id: 'item-1', kitchenStationId: 'station-kitchen' },
  { id: 'item-2', kitchenStationId: 'station-bar' },
  { id: 'item-3', kitchenStationId: null, type: 'SERVICE' },
];

function buildHarness(
  options: {
    due?: Array<typeof DUE_LINK>;
    policy?: AnyRecord | null;
    existingTickets?: number;
    order?: AnyRecord | null;
    /** Status devolvido pelo SELECT ... FOR UPDATE; null = pedido sumiu. */
    lockedStatus?: string | null;
    /** Pracas ativas da filial (default: nenhuma, sem praca padrao). */
    activeStations?: AnyRecord[];
    mayProcessOrder?: (link: typeof DUE_LINK) => Promise<boolean>;
  } = {},
) {
  const ticketCreates: AnyRecord[] = [];
  const ticketItemCreates: AnyRecord[] = [];
  const itemUpdates: AnyRecord[] = [];
  const stationIssues: AnyRecord[] = [];
  const linkUpdates: LinkUpdate[] = [];
  const emitted: AnyRecord[] = [];
  /** Ordem real das operacoes da transacao — e ela que prova o lock-primeiro. */
  const sequence: string[] = [];
  const tx: AnyRecord = {
    // SELECT ... FOR UPDATE na linha do pedido: e o unico $queryRaw da tx.
    $queryRaw: jest.fn((query: { strings: readonly string[] }) => {
      if (query.strings.join('').includes('"IntegrationConnection"')) {
        sequence.push('connection-lock');
        return Promise.resolve([{ id: DUE_LINK.connectionId }]);
      }
      sequence.push('lock');
      if (options.lockedStatus === null) return Promise.resolve([]);
      return Promise.resolve([
        { id: DUE_LINK.orderId, status: options.lockedStatus ?? 'SENT' },
      ]);
    }),
    kitchenTicket: {
      count: jest.fn(async () => {
        sequence.push('count');
        return options.existingTickets ?? 0;
      }),
      create: jest.fn(async ({ data }: AnyRecord) => {
        sequence.push('create');
        ticketCreates.push(data);
        return { id: `ticket-${ticketCreates.length}` };
      }),
    },
    kitchenTicketItem: {
      create: jest.fn(async ({ data }: AnyRecord) => {
        ticketItemCreates.push(data);
        return data;
      }),
    },
    order: {
      findFirst: jest.fn(async () =>
        options.order === undefined ? { id: DUE_LINK.orderId } : options.order,
      ),
    },
    // A praca e decidida na hora da comanda (`routeChannelOrderItems`). O item 3
    // e servico: nunca vai para a padrao.
    orderItem: {
      findMany: jest.fn(async () =>
        (
          (options.order?.items as ScheduledItem[] | undefined) ?? DUE_ITEMS
        ).map((item) => ({
          id: item.id,
          kitchenStationId: item.kitchenStationId,
          kitchenStation: item.kitchenStationId
            ? { isActive: true, name: item.kitchenStationId }
            : null,
          product: {
            id: `product-${item.id}`,
            name: `Produto ${item.id}`,
            type: item.type ?? 'SIMPLE',
            kitchenStationId: null,
            kitchenStation: null,
          },
        })),
      ),
      updateMany: jest.fn(async (args: AnyRecord) => {
        itemUpdates.push(args);
        return { count: 1 };
      }),
    },
    kitchenStation: {
      findMany: jest.fn(async () => options.activeStations ?? []),
    },
    integrationConnection: {
      findFirst: jest.fn(async () => ({ executionRevision: 1 })),
    },
    integrationReconciliationIssue: {
      upsert: jest.fn(async (args: AnyRecord) => {
        stationIssues.push(args.create);
        return args.create;
      }),
      updateMany: jest.fn(async () => ({ count: 0 })),
      findUnique: jest.fn(async () => null),
      findFirst: jest.fn(async () => null),
    },
    channelOrderLink: {
      updateMany: jest.fn((args: LinkUpdate) => {
        linkUpdates.push(args);
        return Promise.resolve({ count: 1 });
      }),
    },
  };
  const prisma: AnyRecord = {
    $queryRaw: jest.fn((query: { values: readonly unknown[] }) => {
      const rows = options.due ?? [DUE_LINK];
      const cursorId =
        typeof query.values[3] === 'string' ? query.values[3] : null;
      return Promise.resolve(
        rows
          .filter((row) => !cursorId || row.id > cursorId)
          .slice(0, SCHEDULED_PAGE_SIZE),
      );
    }),
    integrationAuthorityPolicy: {
      findUnique: jest.fn(async () =>
        options.policy === undefined ? SOR_POLICY : options.policy,
      ),
    },
    channelOrderLink: {
      updateMany: jest.fn((args: LinkUpdate) => {
        linkUpdates.push(args);
        return Promise.resolve({ count: 1 });
      }),
    },
    $transaction: jest.fn(async (fn: (client: AnyRecord) => Promise<unknown>) =>
      fn(tx),
    ),
  };
  const realtime: AnyRecord = {
    emitToBranch: jest.fn((tenantId, branchId, event, data) => {
      emitted.push({ tenantId, branchId, event, data });
    }),
  };
  const service = new ChannelScheduledOrdersService(
    prisma as never,
    realtime as never,
    {
      mayProcessOrder: options.mayProcessOrder ?? (() => Promise.resolve(true)),
    } as never,
  );
  return {
    service,
    prisma,
    tx,
    ticketCreates,
    ticketItemCreates,
    linkUpdates,
    emitted,
    sequence,
  };
}

describe('ChannelScheduledOrdersService.openDuePreparations', () => {
  it('abre uma comanda POR ESTACAO quando o preparo venceu, e avisa as telas', async () => {
    const h = buildHarness();

    const outcome = await h.service.openDuePreparations(
      new Date('2026-08-01T18:21:00.000Z'),
    );

    expect(outcome).toEqual({ scanned: 1, opened: 1 });
    // Duas estacoes => duas comandas; item sem estacao nao gera comanda.
    expect(h.ticketCreates).toHaveLength(2);
    for (const ticket of h.ticketCreates) {
      expect(ticket).toMatchObject({
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        orderId: 'order-1',
        // Direto em preparo: a hora de comecar E agora.
        status: KitchenTicketStatus.IN_PREPARATION,
      });
      expect(ticket.startedAt).toBeInstanceOf(Date);
    }
    expect(h.ticketItemCreates).toHaveLength(2);
    // POS-commit: a cozinha e o painel atualizam sozinhos.
    expect(h.emitted).toEqual([
      {
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        event: 'order.updated',
        data: { orderId: 'order-1', source: 'channel-scheduled' },
      },
    ]);
    // De-eleicao NA MESMA transacao das comandas: vinculo tratado nunca mais
    // ocupa vaga do LIMIT cross-tenant.
    expect(h.tx.channelOrderLink.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'link-1', tenantId: 'tenant-1' },
        data: { preparationHandledAt: expect.any(Date) },
      }),
    );
  });

  /**
   * A serializacao REAL de dois ticks concorrentes (duas replicas, ou dois
   * processPending sobrepostos): sob READ COMMITTED a comanda nao commitada
   * do primeiro e INVISIVEL para o segundo — recontar sem lock deixava os
   * dois criarem e a cozinha produzia o pedido em dobro. O lock na linha do
   * pedido vem ANTES de qualquer contagem.
   */
  it('tranca a linha do Order (FOR UPDATE) ANTES de recontar comandas', async () => {
    const h = buildHarness();

    await h.service.openDuePreparations(new Date('2026-08-01T18:21:00.000Z'));

    expect(h.sequence.slice(0, 2)).toEqual(['lock', 'count']);
    const lockSql = String(
      (h.tx.$queryRaw.mock.calls[0][0] as AnyRecord)?.strings?.join('?') ??
        h.tx.$queryRaw.mock.calls[0][0],
    );
    expect(lockSql).toContain('FOR UPDATE');
    expect(lockSql).toContain('"Order"');
  });

  it('a eleicao EXCLUI vinculos ja tratados (preparationHandledAt IS NULL)', async () => {
    const h = buildHarness({ due: [] });

    await h.service.openDuePreparations();

    const electionSql = String(
      (h.prisma.$queryRaw.mock.calls[0][0] as AnyRecord)?.strings?.join('?') ??
        h.prisma.$queryRaw.mock.calls[0][0],
    );
    expect(electionSql).toContain('"preparationHandledAt" IS NULL');
  });

  it('IDEMPOTENTE por vinculo: pedido que ja tem comanda nao reabre (e sai da eleicao)', async () => {
    const h = buildHarness({ existingTickets: 2 });

    const outcome = await h.service.openDuePreparations();

    expect(outcome.opened).toBe(0);
    expect(h.ticketCreates).toHaveLength(0);
    expect(h.emitted).toHaveLength(0);
    expect(h.tx.channelOrderLink.updateMany).toHaveBeenCalled();
  });

  /**
   * O cancelamento terminal que venceu a corrida: o lock le o status JA
   * commitado — cozinha de venda morta nunca abre, e o vinculo sai da
   * eleicao porque terminal nao regride.
   */
  it('pedido que saiu de SENT (cancelado na corrida) nao abre cozinha e e tratado', async () => {
    const h = buildHarness({ lockedStatus: 'CANCELLED' });

    const outcome = await h.service.openDuePreparations();

    expect(outcome.opened).toBe(0);
    expect(h.ticketCreates).toHaveLength(0);
    expect(h.tx.channelOrderLink.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { preparationHandledAt: expect.any(Date) },
      }),
    );
  });

  it('pedido que sumiu: nada abre e nada marca', async () => {
    const h = buildHarness({ lockedStatus: null });
    const outcome = await h.service.openDuePreparations();
    expect(outcome.opened).toBe(0);
    expect(h.linkUpdates).toHaveLength(0);
  });

  /**
   * Vinculo que NUNCA produz comanda nao pode ser reeleito por 24h: as 50
   * vagas do tick sao da plataforma inteira, e um tenant com politica negando
   * (ou produto sem estacao) atrasaria os agendados de TODOS os outros.
   */
  it('a matriz negando comanda: nada abre e o vinculo e MARCADO como tratado', async () => {
    const h = buildHarness({
      policy: { ...SOR_POLICY, ownsKitchenTickets: false },
    });

    const outcome = await h.service.openDuePreparations();

    expect(outcome.opened).toBe(0);
    expect(h.prisma.$transaction).not.toHaveBeenCalled();
    expect(h.prisma.channelOrderLink.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'link-1', tenantId: 'tenant-1' },
        data: { preparationHandledAt: expect.any(Date) },
      }),
    );
  });

  it('sem politica carregada, ausencia NUNCA vira permissao — e o vinculo sai da fila', async () => {
    const h = buildHarness({ policy: null });
    const outcome = await h.service.openDuePreparations();
    expect(outcome.opened).toBe(0);
    expect(h.prisma.channelOrderLink.updateMany).toHaveBeenCalled();
  });

  it('item sem estacao abre na praca padrao, decidida na hora de abrir', async () => {
    const h = buildHarness({
      order: { items: [{ id: 'item-1', kitchenStationId: null }] },
      activeStations: [
        { id: 'st-coz', name: 'Cozinha', type: 'KITCHEN', sortOrder: 0 },
      ],
    });

    const outcome = await h.service.openDuePreparations();

    expect(outcome.opened).toBe(1);
    expect(h.ticketCreates.map((data) => data.kitchenStationId)).toEqual([
      'st-coz',
    ]);
  });

  it('pedido sem NENHUMA estacao: nao abre e e tratado (nunca reeleito)', async () => {
    const h = buildHarness({
      order: { items: [{ id: 'item-1', kitchenStationId: null }] },
    });

    const outcome = await h.service.openDuePreparations();

    expect(outcome.opened).toBe(0);
    expect(h.ticketCreates).toHaveLength(0);
    expect(h.tx.channelOrderLink.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { preparationHandledAt: expect.any(Date) },
      }),
    );
  });

  it('nada vencido: tick silencioso', async () => {
    const h = buildHarness({ due: [] });
    const outcome = await h.service.openDuePreparations();
    expect(outcome).toEqual({ scanned: 0, opened: 0 });
  });
});

describe('scheduled authorization and bounded fairness', () => {
  const previousEnvironment = process.env.NODE_ENV;
  beforeEach(() => {
    process.env.NODE_ENV = 'production';
  });
  afterEach(() => {
    process.env.NODE_ENV = previousEnvironment;
  });
  const links = (count: number) =>
    Array.from({ length: count }, (_, index) => ({
      ...DUE_LINK,
      id: `link-${String(index).padStart(4, '0')}`,
      orderId: `order-${index}`,
    }));

  it('passes 50 temporarily denied orders and revisits them after grant renewal', async () => {
    let renewed = false;
    const due = links(51);
    const mayProcessOrder = jest.fn((link: typeof DUE_LINK) =>
      Promise.resolve(renewed || link.id === due[50].id),
    );
    const h = buildHarness({ due, mayProcessOrder });
    expect(await h.service.openDuePreparations()).toEqual({
      scanned: 51,
      opened: 1,
    });
    expect(h.linkUpdates.map((entry) => entry.where.id)).toEqual([due[50].id]);
    renewed = true;
    expect(await h.service.openDuePreparations()).toEqual({
      scanned: 50,
      opened: 50,
    });
    expect(h.linkUpdates.some((entry) => entry.where.id === due[0].id)).toBe(
      true,
    );
  });

  it('retains progress beyond the per-tick budget, including equal timestamps', async () => {
    const bound = SCHEDULED_MAX_PAGES * SCHEDULED_PAGE_SIZE;
    const due = links(bound + 1);
    const h = buildHarness({
      due,
      mayProcessOrder: (link) => Promise.resolve(link.id === due[bound].id),
    });
    expect(await h.service.openDuePreparations()).toEqual({
      scanned: bound,
      opened: 0,
    });
    expect(h.prisma.$queryRaw).toHaveBeenCalledTimes(SCHEDULED_MAX_PAGES);
    expect(await h.service.openDuePreparations()).toEqual({
      scanned: 1,
      opened: 1,
    });
    expect(h.linkUpdates.map((entry) => entry.where.id)).toEqual([
      due[bound].id,
    ]);
  });

  it('rechecks a paused/revoked grant after locking and leaves the order retryable', async () => {
    const mayProcessOrder = jest
      .fn()
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false);
    const h = buildHarness({ mayProcessOrder });
    expect(await h.service.openDuePreparations()).toEqual({
      scanned: 1,
      opened: 0,
    });
    expect(h.sequence).toEqual(['connection-lock', 'lock']);
    expect(h.linkUpdates).toHaveLength(0);
    expect(h.ticketCreates).toHaveLength(0);
    mayProcessOrder.mockResolvedValue(true);
    expect((await h.service.openDuePreparations()).opened).toBe(1);
  });

  it('coalesces overlapping local ticks instead of racing the fairness cursor', async () => {
    const h = buildHarness();
    const first = h.service.openDuePreparations();
    const second = h.service.openDuePreparations();
    expect(first).toBe(second);
    await Promise.all([first, second]);
    expect(h.prisma.$queryRaw).toHaveBeenCalledTimes(1);
    expect(h.ticketCreates).toHaveLength(2);
  });
});
