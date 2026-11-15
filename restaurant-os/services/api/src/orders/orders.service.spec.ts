import { gzipSync } from 'node:zlib';
import {
  BillStatus,
  KitchenTicketStatus,
  OrderChannel,
  OrderItemStatus,
  OrderOrigin,
  OrderStatus,
  Prisma,
  ProductType,
  TableSessionStatus,
  TableStatus,
} from '@prisma/client';
import { OrdersService } from './orders.service';
import { KITCHEN_TICKET_READ_OMIT } from './order-read-omit';
import {
  emptyDeliveryIncidentDelegate,
  emptyDeliveryIncidentEntryDelegate,
} from '../testing/fake-delivery-incident';

describe('OrdersService workflow guards', () => {
  const user = {
    sub: 'user-1',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
  };

  function createService(tableStatus: TableStatus) {
    const prisma = {
      tableSession: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'session-1',
          status: TableSessionStatus.OPEN,
          table: {
            status: tableStatus,
          },
          bill: {
            status: BillStatus.OPEN,
            closedAt: null,
          },
        }),
      },
      order: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn(),
      },
    };

    const service = new OrdersService(
      prisma as never,
      { create: jest.fn() } as never,
      {} as never,
      {
        ensureBranchSettings: jest
          .fn()
          .mockResolvedValue({ blockSaleWithoutStock: false }),
      } as never,
    );

    return { prisma, service };
  }

  it('blocks creating an order after the bill is requested', async () => {
    const { prisma, service } = createService(TableStatus.WAITING_PAYMENT);

    await expect(
      service.create(user as never, { tableSessionId: 'session-1' }),
    ).rejects.toThrow('A conta já foi solicitada');

    expect(prisma.order.create).not.toHaveBeenCalled();
  });

  it('reuses the open draft while another order is in production', async () => {
    const { prisma, service } = createService(TableStatus.ORDER_IN_PROGRESS);
    const draft = {
      id: 'draft-1',
      tableSessionId: 'session-1',
      status: OrderStatus.DRAFT,
    };
    prisma.order.findFirst = jest.fn().mockResolvedValue({ id: draft.id });
    const findOne = jest
      .spyOn(service, 'findOne')
      .mockResolvedValue(draft as never);

    await expect(
      service.create(user as never, { tableSessionId: 'session-1' }),
    ).resolves.toEqual(draft);

    expect(prisma.order.create).not.toHaveBeenCalled();
    expect(findOne).toHaveBeenCalledWith(user, draft.id);
  });

  it('returns paginated orders with relational filters', async () => {
    const findMany = jest.fn().mockResolvedValue([{ id: 'order-1' }]);
    const count = jest.fn().mockResolvedValue(1);
    const prisma = {
      order: {
        findMany,
        count,
      },
      $transaction: jest
        .fn()
        .mockImplementation((operations: Array<Promise<unknown>>) =>
          Promise.all(operations),
        ),
    };
    const service = new OrdersService(
      prisma as never,
      { create: jest.fn() } as never,
      {} as never,
      {
        ensureBranchSettings: jest
          .fn()
          .mockResolvedValue({ blockSaleWithoutStock: false }),
      } as never,
    );

    const result = await service.findAll(user as never, {
      status: OrderStatus.READY,
      tableId: 'table-1',
      search: 'burger',
      page: 2,
      limit: 10,
      sort: 'oldest' as never,
    });

    expect(result).toEqual({
      // `linkPayment` (S2) vem em toda linha; nulo no pedido que nao e do link.
      data: [{ id: 'order-1', linkPayment: null }],
      total: 1,
      page: 2,
      limit: 10,
      // A hora do servidor (pronto pelo tempo): o formato e provado no bloco
      // "o que a lista e o detalhe leem", no fim deste arquivo.
      serverNow: expect.any(String) as unknown,
    });
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        skip: 10,
        take: 10,
        orderBy: [{ createdAt: 'asc' }],
        where: expect.objectContaining({
          status: OrderStatus.READY,
          session: {
            tableId: 'table-1',
          },
          // A busca saiu do topo e passou a viver em `AND`. Antes ela ocupava a
          // chave `OR` do literal — a mesma que a guarda de pedido agendado usa
          // —, e quem chegasse por ultimo apagava o outro. Ver o teste
          // '"so atrasados" MAIS busca' logo abaixo.
          AND: expect.any(Array) as unknown,
        }) as unknown,
      }),
    );
  });

  it('uses a tenant-scoped createdAt/id keyset for cursor pages', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const service = new OrdersService(
      { order: { findMany } } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const asOf = new Date('2026-08-09T12:00:00.000Z');
    const after = new Date('2026-08-09T11:00:00.000Z');

    await service.findCursorPage(
      user as never,
      {
        pagination: 'cursor',
        limit: 25,
        origin: OrderOrigin.IFOOD,
        connectionPublicId: '11111111-1111-4111-8111-111111111111',
      } as never,
      {
        limit: 25,
        asOf,
        after: { createdAt: after, id: 'order-after' },
        scope: 'a'.repeat(64),
        expiresAt: asOf.getTime() + 60_000,
      },
    );

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        take: 26,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        where: {
          tenantId: 'tenant-1',
          branchId: 'branch-1',
          AND: [
            {
              tenantId: 'tenant-1',
              branchId: 'branch-1',
              origin: OrderOrigin.IFOOD,
              channelLink: {
                is: {
                  connection: {
                    publicId: '11111111-1111-4111-8111-111111111111',
                  },
                },
              },
            },
            {
              AND: [
                { createdAt: { lte: asOf } },
                {
                  OR: [
                    { createdAt: { lt: after } },
                    { createdAt: after, id: { lt: 'order-after' } },
                  ],
                },
              ],
            },
          ],
        },
      }),
    );
  });

  it('returns an aggregate orders summary without loading order objects', async () => {
    const groupBy = jest.fn().mockResolvedValue([
      {
        status: OrderStatus.DRAFT,
        origin: OrderOrigin.IFOOD,
        _count: { _all: 3 },
      },
      {
        status: OrderStatus.READY,
        origin: OrderOrigin.INTERNAL,
        _count: { _all: 2 },
      },
    ]);
    const count = jest.fn().mockResolvedValue(1);
    const findMany = jest.fn();
    const service = new OrdersService(
      { order: { groupBy, count, findMany } } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    await expect(service.summary(user as never)).resolves.toMatchObject({
      total: 5,
      byStatus: { DRAFT: 3, READY: 2 },
      byOrigin: { IFOOD: 3, INTERNAL: 2 },
      activeByOrigin: { IFOOD: 3, INTERNAL: 2, PUBLIC_LINK: 0 },
      awaitingChannel: 3,
      lateCount: 1,
    });
    expect(findMany).not.toHaveBeenCalled();
    expect(groupBy).toHaveBeenCalledTimes(1);
    expect(count).toHaveBeenCalledTimes(1);
  });

  it('derives active origin counts from the same grouped statuses, excluding history', async () => {
    const rows = [
      [OrderStatus.DRAFT, OrderOrigin.IFOOD, 3],
      [OrderStatus.SENT, OrderOrigin.PUBLIC_LINK, 2],
      [OrderStatus.IN_PREPARATION, OrderOrigin.INTERNAL, 4],
      [OrderStatus.PARTIALLY_READY, OrderOrigin.PUBLIC_LINK, 1],
      [OrderStatus.READY, OrderOrigin.INTERNAL, 5],
      [OrderStatus.DELIVERED, OrderOrigin.INTERNAL, 20],
      [OrderStatus.CANCELLED, OrderOrigin.IFOOD, 10],
    ] as const;
    const groupBy = jest.fn().mockResolvedValue(
      rows.map(([status, origin, count]) => ({
        status,
        origin,
        _count: { _all: count },
      })),
    );
    const count = jest.fn().mockResolvedValue(2);
    const findMany = jest.fn();
    const service = new OrdersService(
      { order: { groupBy, count, findMany } } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    await expect(service.summary(user as never)).resolves.toMatchObject({
      total: 45,
      byOrigin: { IFOOD: 13, PUBLIC_LINK: 3, INTERNAL: 29 },
      activeByOrigin: { IFOOD: 3, PUBLIC_LINK: 3, INTERNAL: 9 },
      awaitingChannel: 3,
      lateCount: 2,
    });
    expect(groupBy).toHaveBeenCalledTimes(1);
    expect(count).toHaveBeenCalledTimes(1);
    expect(findMany).not.toHaveBeenCalled();
  });

  it('keeps tenant, branch, period, origin and scheduled lateness scope in the shared aggregation', async () => {
    const groupBy = jest
      .fn<Promise<unknown[]>, [Prisma.OrderGroupByArgs]>()
      .mockResolvedValue([]);
    const count = jest
      .fn<Promise<number>, [Prisma.OrderCountArgs]>()
      .mockResolvedValue(0);
    const service = new OrdersService(
      { order: { groupBy, count } } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const query = {
      from: '2026-09-14T00:00:00.000Z',
      to: '2026-09-15T00:00:00.000Z',
      origin: OrderOrigin.PUBLIC_LINK,
      connectionPublicId: 'connection-1',
      lateOnly: true,
    };
    await expect(service.summary(user as never, query)).resolves.toMatchObject({
      total: 0,
      activeByOrigin: { IFOOD: 0, PUBLIC_LINK: 0, INTERNAL: 0 },
    });
    const anyDate = expect.any(Date) as Date;
    for (const operation of [groupBy, count]) {
      expect(operation).toHaveBeenCalledTimes(1);
      const where = operation.mock.calls[0][0].where!;
      const conditions = where.AND as Prisma.OrderWhereInput[];
      expect(where).toMatchObject({
        tenantId: user.tenantId,
        branchId: user.branchId,
      });
      expect(conditions[0]).toMatchObject({
        tenantId: user.tenantId,
        branchId: user.branchId,
        origin: OrderOrigin.PUBLIC_LINK,
        channelLink: { is: { connection: { publicId: 'connection-1' } } },
        createdAt: { gte: new Date(query.from), lte: new Date(query.to) },
        sentAt: { lte: anyDate },
        OR: [
          { channelLink: { is: null } },
          { channelLink: { preparationStartAt: null } },
          { channelLink: { preparationStartAt: { lte: anyDate } } },
        ],
      });
      expect(conditions[1]).toEqual({ createdAt: { lte: anyDate } });
    }
  });

  it('"so atrasados" nao lista AGENDADO cuja hora de preparo ainda nao chegou', async () => {
    // O aceite grava `sentAt = agora` mesmo quando a cozinha fica adiada
    // (aceitar e assumir o compromisso; produzir e outra decisao). Sem esta
    // clausula, um pedido para amanha as 20h aceito as 10h entrava no filtro
    // as 10h20 e ficava la o dia inteiro, misturado com os atrasos reais — e
    // alguem mandava a cozinha produzir.
    const findMany = jest.fn().mockResolvedValue([]);
    const count = jest.fn().mockResolvedValue(0);
    const prisma = {
      order: { findMany, count },
      $transaction: jest
        .fn()
        .mockImplementation((operations: Array<Promise<unknown>>) =>
          Promise.all(operations),
        ),
    };
    const service = new OrdersService(
      prisma as never,
      { create: jest.fn() } as never,
      {} as never,
      {
        ensureBranchSettings: jest
          .fn()
          .mockResolvedValue({ blockSaleWithoutStock: false }),
      } as never,
    );

    await service.findAll(user as never, { lateOnly: true } as never);

    const where = findMany.mock.calls[0][0].where as Record<string, unknown>;
    expect(where.OR).toEqual([
      { channelLink: { is: null } },
      { channelLink: { preparationStartAt: null } },
      { channelLink: { preparationStartAt: { lte: expect.any(Date) } } },
    ]);
  });

  /**
   * O CASO QUE FALTAVA, e sem ele o teste acima passava enquanto a protecao
   * estava quebrada na tela.
   *
   * O teste anterior chama `findAll` SEM busca. Com busca, o filtro montava dois
   * `OR` espalhados no mesmo literal — a guarda de agendado e as clausulas de
   * texto — e a semantica de spread faz o SEGUNDO vencer: a guarda simplesmente
   * desaparecia. E as duas coisas moram na mesma barra de ferramentas, entao
   * marcar "So atrasados" e digitar o nome de um cliente era o caminho normal
   * de uso, nao um caso de borda.
   *
   * Consequencia real: um pedido agendado para amanha as 20h, aceito hoje as
   * 10h, reaparecia na fila de atrasados — e alguem mandava a cozinha produzir
   * um pedido de amanha.
   */
  it('"so atrasados" MAIS busca: a guarda de agendado sobrevive as duas juntas', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const count = jest.fn().mockResolvedValue(0);
    const prisma = {
      order: { findMany, count },
      $transaction: jest
        .fn()
        .mockImplementation((operations: Array<Promise<unknown>>) =>
          Promise.all(operations),
        ),
    };
    const service = new OrdersService(
      prisma as never,
      { create: jest.fn() } as never,
      {} as never,
      {
        ensureBranchSettings: jest
          .fn()
          .mockResolvedValue({ blockSaleWithoutStock: false }),
      } as never,
    );

    await service.findAll(
      user as never,
      {
        lateOnly: true,
        search: 'mesa 4',
      } as never,
    );

    const where = findMany.mock.calls[0][0].where as Record<string, unknown>;

    // A guarda continua no topo, intacta.
    expect(where.OR).toEqual([
      { channelLink: { is: null } },
      { channelLink: { preparationStartAt: null } },
      { channelLink: { preparationStartAt: { lte: expect.any(Date) } } },
    ]);

    // E a busca existe, num ramo proprio — as duas valem JUNTAS.
    const conjuncao = where.AND as Array<{ OR?: unknown[] }>;
    expect(Array.isArray(conjuncao)).toBe(true);
    expect(conjuncao[0]?.OR?.length).toBe(5);
  });

  it('a lista carrega o agendamento do vinculo de canal (o chip sobrevive ao aceite)', async () => {
    // A fila de aceite so devolve DRAFT: sem este include, o chip AGENDADO
    // sumia no exato instante em que o relogio de atraso comecava a contar.
    const findMany = jest.fn().mockResolvedValue([]);
    const count = jest.fn().mockResolvedValue(0);
    const prisma = {
      order: { findMany, count },
      $transaction: jest
        .fn()
        .mockImplementation((operations: Array<Promise<unknown>>) =>
          Promise.all(operations),
        ),
    };
    const service = new OrdersService(
      prisma as never,
      { create: jest.fn() } as never,
      {} as never,
      {
        ensureBranchSettings: jest
          .fn()
          .mockResolvedValue({ blockSaleWithoutStock: false }),
      } as never,
    );

    await service.findAll(user as never, {} as never);

    const include = findMany.mock.calls[0][0].include as Record<string, any>;
    expect(include.channelLink).toEqual({
      select: {
        orderTiming: true,
        scheduledTo: true,
        preparationStartAt: true,
        // Relogio do parceiro para o SLA de aceite do cartao (A-06).
        partnerCreatedAt: true,
        // Estado do cancelamento de canal no cartao: o status do parceiro e
        // os ids que acham a linha do diario (estes dois ficam de fora da
        // resposta — ver `withChannelCancellation`).
        externalStatus: true,
        // Quem leva a entrega (pronto pelo tempo): o cartao de Prontos
        // escolhe o fluxo por ele, e a lista nao o trazia.
        deliveredBy: true,
        connectionId: true,
        externalId: true,
      },
    });
  });

  it('a lista anota o estado do cancelamento de canal e esconde os ids internos do vinculo', async () => {
    const findMany = jest.fn().mockResolvedValue([
      {
        id: 'order-1',
        status: OrderStatus.CANCELLED,
        channelLink: {
          orderTiming: 'IMMEDIATE',
          scheduledTo: null,
          preparationStartAt: null,
          partnerCreatedAt: null,
          externalStatus: 'CONFIRMED',
          deliveredBy: 'IFOOD',
          connectionId: 'conn-1',
          externalId: 'ext-1',
        },
      },
      { id: 'order-2', status: OrderStatus.SENT, channelLink: null },
    ]);
    const journalFindMany = jest.fn().mockResolvedValue([
      {
        id: 'cmd-1',
        connectionId: 'conn-1',
        externalId: 'ext-1',
        status: 'REJECTED',
        payload: { code: '501' },
        createdAt: new Date('2026-08-22T12:00:00.000Z'),
        lastError: 'HTTP 400',
        lastErrorAt: null,
        respondedAt: null,
        abandonReason: null,
      },
    ]);
    const prisma = {
      order: { findMany, count: jest.fn().mockResolvedValue(2) },
      providerCommandJournal: { findMany: journalFindMany },
      // S4 (Onda 2): a lista tambem procura o cancelamento pedido pelo
      // cliente nos vinculos da pagina. Nenhum aqui.
      channelOrderLink: { findMany: jest.fn().mockResolvedValue([]) },
      $transaction: jest
        .fn()
        .mockImplementation((operations: Array<Promise<unknown>>) =>
          Promise.all(operations),
        ),
    };
    const service = new OrdersService(
      prisma as never,
      { create: jest.fn() } as never,
      {} as never,
      {
        ensureBranchSettings: jest
          .fn()
          .mockResolvedValue({ blockSaleWithoutStock: false }),
      } as never,
    );

    const result = await service.findAll(user as never, {} as never);

    // UMA consulta ao diario para a pagina, escopada por tenant e filial.
    expect(journalFindMany).toHaveBeenCalledTimes(1);
    expect(journalFindMany.mock.calls[0][0].where).toMatchObject({
      tenantId: user.tenantId,
      branchId: user.branchId,
      type: 'REQUEST_CANCELLATION',
    });
    expect(result.data[0].channelLink).toEqual({
      orderTiming: 'IMMEDIATE',
      scheduledTo: null,
      preparationStartAt: null,
      partnerCreatedAt: null,
      externalStatus: 'CONFIRMED',
      deliveredBy: 'IFOOD',
      // Pedido cancelado nao tem aviso de pronto: o campo vem, nulo, e o
      // diario nao e consultado por ele (a unica consulta e a do cancelamento).
      readyNotice: null,
      cancellation: 'REFUSED_BY_PARTNER',
      consumerCancellation: null,
    });
    expect(result.data[1].channelLink).toBeNull();
  });

  it('cancels a draft order with audit and timeline', async () => {
    const draftOrder = {
      id: 'order-1',
      tenantId: user.tenantId,
      branchId: user.branchId,
      tableSessionId: 'session-1',
      status: OrderStatus.DRAFT,
      session: {
        tableId: 'table-1',
        status: TableSessionStatus.OPEN,
        table: { currentSessionId: 'session-1' },
        bill: { id: 'bill-1' },
      },
      items: [{ id: 'item-1' }],
    };
    const fullOrder = {
      ...draftOrder,
      status: OrderStatus.CANCELLED,
      session: {
        table: {},
        bill: null,
        events: [],
      },
      kitchenTickets: [],
    };
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: draftOrder.id }]),
      orderItem: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      order: {
        findFirst: jest.fn().mockResolvedValue(draftOrder),
        // CAS de status: o servico reivindica a linha com `updateMany`
        // com o status esperado e rele com `findFirstOrThrow`.
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findFirstOrThrow: jest.fn().mockResolvedValue({
          ...draftOrder,
          status: OrderStatus.CANCELLED,
        }),
      },
      tableSessionEvent: {
        create: jest.fn().mockResolvedValue({ id: 'event-1' }),
      },
      /*
       * A PORTA DA CORRIDA precisa existir mesmo aqui, num pedido de MESA que
       * nao tem entrega nenhuma.
       *
       * O cancelamento passou a propagar para `DeliveryOrder` na mesma
       * transacao (C3-c), e a propagacao comeca por um `findFirst` — que devolve
       * `null`, o caminho certo para "pedido sem corrida". Sem esta porta o fake
       * explode com `Cannot read properties of undefined` e o erro aponta para o
       * SERVICO, quando o incompleto e o teste.
       */
      deliveryOrder: {
        findFirst: jest.fn().mockResolvedValue(null),
      },
    };
    const prisma = {
      order: {
        findFirst: jest
          .fn()
          .mockResolvedValueOnce(draftOrder)
          .mockResolvedValueOnce(fullOrder),
      },
      $transaction: jest
        .fn()
        .mockImplementation((callback: (client: typeof tx) => unknown) =>
          callback(tx),
        ),
    };
    const audit = { create: jest.fn().mockResolvedValue(undefined) };
    const realtime = {
      emitToBranch: jest.fn(),
      emitToSession: jest.fn(),
    };
    const service = new OrdersService(
      prisma as never,
      audit as never,
      realtime as never,
      {
        ensureBranchSettings: jest
          .fn()
          .mockResolvedValue({ blockSaleWithoutStock: false }),
      } as never,
    );

    const result = await service.cancel(user as never, draftOrder.id, {
      reason: 'Cliente desistiu',
    });

    expect(result.status).toBe(OrderStatus.CANCELLED);
    expect(tx.orderItem.updateMany).toHaveBeenCalled();
    expect(tx.tableSessionEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          type: 'order.cancelled',
          tableSessionId: 'session-1',
        }) as unknown,
      }),
    );
    expect(audit.create).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'order.cancelled',
        entityId: draftOrder.id,
      }),
    );
    expect(realtime.emitToBranch).toHaveBeenCalled();
  });

  /*
   * C3(c): O PEDIDO CAIU, A CORRIDA CAI JUNTO — E DENTRO DA MESMA TRANSACAO.
   *
   * `DeliveryStatus.CANCELLED` existia no enum sem escritor nenhum, entao o
   * pedido era cancelado e a corrida ficava presa em PENDING/ASSIGNED contando
   * em `stats.pending` e em `awaitingSettlement` para sempre. Pior que o
   * contador: o entregador seguia para um endereco onde ninguem espera mais
   * nada.
   *
   * O que este teste prende e a FIACAO, nao a regra de cancelamento (essa tem
   * prova propria em `delivery-cancel.spec.ts`): que `OrdersService.cancel`
   * chama a propagacao, que ela recebe o MESMO `tx` — e nao um cliente novo —,
   * e que o aviso da Central sai depois. Sem a chamada, o teste fica vermelho no
   * `updateMany` da entrega.
   */
  it('cancela a corrida do pedido no mesmo tx, e avisa a Central depois', async () => {
    const draftOrder = {
      id: 'order-1',
      tenantId: user.tenantId,
      branchId: user.branchId,
      tableSessionId: null,
      status: OrderStatus.DRAFT,
      items: [{ id: 'item-1' }],
    };
    const fullOrder = {
      ...draftOrder,
      status: OrderStatus.CANCELLED,
      session: null,
      kitchenTickets: [],
    };
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: draftOrder.id }]),
      orderItem: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      order: {
        findFirst: jest.fn().mockResolvedValue(draftOrder),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findFirstOrThrow: jest.fn().mockResolvedValue({
          ...draftOrder,
          status: OrderStatus.CANCELLED,
        }),
      },
      tableSessionEvent: { create: jest.fn() },
      deliveryOrder: {
        // Desta vez o pedido TEM corrida, e ela esta com um entregador.
        findFirst: jest.fn().mockResolvedValue({
          id: 'delivery-1',
          status: 'ASSIGNED',
          courierId: 'courier-1',
          settledAt: null,
        }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        count: jest.fn().mockResolvedValue(0),
      },
      deliveryIncident: emptyDeliveryIncidentDelegate(),
      deliveryIncidentEntry: emptyDeliveryIncidentEntryDelegate(),
      courier: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    };
    const prisma = {
      order: {
        findFirst: jest
          .fn()
          .mockResolvedValueOnce(draftOrder)
          .mockResolvedValueOnce(fullOrder),
      },
      $transaction: jest
        .fn()
        .mockImplementation((callback: (client: typeof tx) => unknown) =>
          callback(tx),
        ),
    };
    const audit = { create: jest.fn().mockResolvedValue(undefined) };
    const realtime = { emitToBranch: jest.fn(), emitToSession: jest.fn() };
    const service = new OrdersService(
      prisma as never,
      audit as never,
      realtime as never,
      {
        ensureBranchSettings: jest
          .fn()
          .mockResolvedValue({ blockSaleWithoutStock: false }),
      } as never,
    );

    await service.cancel(user as never, draftOrder.id, {
      reason: 'Cliente desistiu',
    });

    // A corrida caiu, com motivo e autor — o motivo e o que explica, depois,
    // uma entrega que sumiu da fila.
    expect(tx.deliveryOrder.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'CANCELLED',
          cancelReason: 'Cliente desistiu',
          cancelledById: user.sub,
        }) as unknown,
      }),
    );
    // E o entregador voltou a ficar disponivel, porque nao sobrou nada com ele.
    expect(tx.courier.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { status: 'AVAILABLE' },
      }),
    );
    // O aviso da Central sai DEPOIS do commit. Antes dele o fato ainda pode
    // reverter, e um tablet que apagasse a linha cedo demais mostraria uma
    // entrega que voltou a existir.
    expect(realtime.emitToBranch).toHaveBeenCalledWith(
      user.tenantId,
      user.branchId,
      'delivery.updated',
      { deliveryOrderId: 'delivery-1', transition: 'cancel' },
    );
  });

  it.each([OrderStatus.IN_PREPARATION, OrderStatus.DELIVERED])(
    'refuses a stale draft cancellation after send changes the order to %s',
    async (status) => {
      const snapshot = {
        id: 'order-race',
        tenantId: user.tenantId,
        branchId: user.branchId,
        tableSessionId: 'session-1',
        status: OrderStatus.DRAFT,
        session: {
          tableId: 'table-1',
          status: TableSessionStatus.OPEN,
          table: { currentSessionId: 'session-1' },
          bill: { id: 'bill-1' },
        },
        items: [{ id: 'item-1', status: OrderItemStatus.DRAFT }],
      };
      const tx = {
        $queryRaw: jest.fn().mockResolvedValue([{ id: snapshot.id }]),
        order: {
          findFirst: jest.fn().mockResolvedValue({
            ...snapshot,
            status,
            items: [{ id: 'item-1', status: OrderItemStatus.IN_PREPARATION }],
          }),
          updateMany: jest.fn(),
        },
        orderItem: { updateMany: jest.fn() },
      };
      const audit = { create: jest.fn() };
      const service = new OrdersService(
        {
          order: { findFirst: jest.fn().mockResolvedValue(snapshot) },
          $transaction: jest.fn((callback: (client: typeof tx) => unknown) =>
            callback(tx),
          ),
        } as never,
        audit as never,
        {} as never,
        {
          ensureBranchSettings: jest.fn().mockResolvedValue({
            allowCancelSentOrderBeforePreparation: false,
          }),
        } as never,
        {} as never,
      );

      await expect(
        service.cancel(user as never, snapshot.id, { reason: 'Desistiu' }),
      ).rejects.toMatchObject({
        status: 409,
        response: { code: 'ORDER_CHANGED' },
      });
      const locks = tx.$queryRaw.mock.calls.map(
        ([query]) => (query as { sql: string }).sql,
      );
      expect(locks[0]).toContain('FROM "Bill"');
      expect(locks[1]).toContain('FROM "RestaurantTable"');
      expect(locks[2]).toContain('FROM "Order"');
      expect(tx.order.findFirst.mock.invocationCallOrder[0]).toBeGreaterThan(
        tx.$queryRaw.mock.invocationCallOrder[2],
      );
      expect(tx.orderItem.updateMany).not.toHaveBeenCalled();
      expect(tx.order.updateMany).not.toHaveBeenCalled();
      expect(audit.create).not.toHaveBeenCalled();
    },
  );

  it('blocks cancellation after the draft stage', async () => {
    const prisma = {
      order: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'order-1',
          status: OrderStatus.IN_PREPARATION,
          items: [],
        }),
      },
    };
    const service = new OrdersService(
      prisma as never,
      { create: jest.fn() } as never,
      {} as never,
      {
        ensureBranchSettings: jest
          .fn()
          .mockResolvedValue({ blockSaleWithoutStock: false }),
      } as never,
    );

    await expect(
      service.cancel(user as never, 'order-1', {
        reason: 'Tentativa inválida',
      }),
    ).rejects.toThrow('Somente pedidos em rascunho');
  });

  /*
   * O BYPASS DO IFOOD. Este metodo cancela so localmente; um pedido do iFood
   * com vinculo precisa do cancelamento com aviso ao parceiro (recusa no
   * rascunho, `POST /channel-orders/:id/cancel` depois do aceite). Sem esta
   * guarda a cozinha parava e o iFood seguia com o pedido vivo.
   */
  it('pedido do iFood com vinculo: 409 mandando cancelar pelo parceiro, sem escrever nada', async () => {
    const prisma = {
      order: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'order-1',
          status: OrderStatus.SENT,
          origin: OrderOrigin.IFOOD,
          channelLink: { id: 'link-1' },
          items: [],
        }),
      },
      $transaction: jest.fn(),
    };
    const settings = {
      ensureBranchSettings: jest.fn().mockResolvedValue({
        blockSaleWithoutStock: false,
        allowCancelSentOrderBeforePreparation: true,
      }),
    };
    const service = new OrdersService(
      prisma as never,
      { create: jest.fn() } as never,
      {} as never,
      settings as never,
    );

    await expect(
      service.cancel(user as never, 'order-1', { reason: 'Cliente desistiu' }),
    ).rejects.toMatchObject({
      response: { code: 'CHANNEL_ORDER_USE_PARTNER_CANCELLATION' },
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('pedido do iFood SEM vinculo (reclassificado a mao) continua cancelavel aqui', async () => {
    const prisma = {
      order: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'order-1',
          status: OrderStatus.IN_PREPARATION,
          origin: OrderOrigin.IFOOD,
          channelLink: null,
          items: [],
        }),
      },
    };
    const service = new OrdersService(
      prisma as never,
      { create: jest.fn() } as never,
      {} as never,
      {
        ensureBranchSettings: jest
          .fn()
          .mockResolvedValue({ blockSaleWithoutStock: false }),
      } as never,
    );

    // Passa da guarda do iFood e cai na regra generica da filial — a prova de
    // que o vinculo, e nao a origem sozinha, e o que fecha a porta.
    await expect(
      service.cancel(user as never, 'order-1', { reason: 'Cliente desistiu' }),
    ).rejects.toThrow('Somente pedidos em rascunho');
  });

  it('refuses a regular product without a station only when the branch has no active one', async () => {
    const prisma = {
      order: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'order-1',
          status: OrderStatus.DRAFT,
          tableSessionId: 'session-1',
          session: {
            table: {
              status: TableStatus.OCCUPIED,
            },
            bill: {
              status: BillStatus.OPEN,
              closedAt: null,
            },
          },
        }),
      },
      product: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'product-1',
          name: 'Burger',
          type: ProductType.SIMPLE,
          kitchenStationId: null,
          kitchenStation: null,
          category: {
            isActive: true,
          },
          isActive: true,
          isAvailable: true,
          modifierGroups: [],
        }),
      },
      kitchenStation: { findMany: jest.fn().mockResolvedValue([]) },
      $transaction: jest.fn(),
    };
    const service = new OrdersService(
      prisma as never,
      { create: jest.fn() } as never,
      {} as never,
      {
        ensureBranchSettings: jest
          .fn()
          .mockResolvedValue({ blockSaleWithoutStock: false }),
      } as never,
    );

    await expect(
      service.addItem(user as never, 'order-1', {
        productId: 'product-1',
        quantity: 1,
      }),
    ).rejects.toThrow('não tem nenhuma praça ativa');

    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('requires mandatory modifier groups before adding an item', async () => {
    const prisma = {
      order: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'order-1',
          status: OrderStatus.DRAFT,
          tableSessionId: 'session-1',
          session: {
            table: { status: TableStatus.OCCUPIED },
            bill: { status: BillStatus.OPEN, closedAt: null },
          },
        }),
      },
      product: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'product-1',
          name: 'Burger',
          priceCents: 3200,
          type: ProductType.SIMPLE,
          kitchenStationId: 'station-1',
          kitchenStation: { isActive: true },
          category: { isActive: true },
          isActive: true,
          isAvailable: true,
          modifierGroups: [
            {
              modifierGroup: {
                id: 'group-point',
                name: 'Ponto da carne',
                isActive: true,
                isRequired: true,
                minSelected: 1,
                maxSelected: 1,
                modifiers: [
                  {
                    id: 'modifier-medium',
                    name: 'Ao ponto',
                    priceCents: 0,
                    isActive: true,
                  },
                ],
              },
            },
          ],
        }),
      },
      $transaction: jest.fn(),
    };
    const service = new OrdersService(
      prisma as never,
      { create: jest.fn() } as never,
      {} as never,
      {
        ensureBranchSettings: jest
          .fn()
          .mockResolvedValue({ blockSaleWithoutStock: false }),
      } as never,
    );

    await expect(
      service.addItem(user as never, 'order-1', {
        productId: 'product-1',
        quantity: 1,
        modifiers: [],
      }),
    ).rejects.toThrow('Escolha 1');

    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('blocks selections above the modifier group maximum', async () => {
    const prisma = {
      order: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'order-1',
          status: OrderStatus.DRAFT,
          tableSessionId: 'session-1',
          session: {
            table: { status: TableStatus.OCCUPIED },
            bill: { status: BillStatus.OPEN, closedAt: null },
          },
        }),
      },
      product: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'product-1',
          name: 'Burger',
          priceCents: 3200,
          type: ProductType.SIMPLE,
          kitchenStationId: 'station-1',
          kitchenStation: { isActive: true },
          category: { isActive: true },
          isActive: true,
          isAvailable: true,
          modifierGroups: [
            {
              modifierGroup: {
                id: 'group-extras',
                name: 'Adicionais',
                isActive: true,
                isRequired: false,
                minSelected: 0,
                maxSelected: 1,
                modifiers: [
                  {
                    id: 'modifier-bacon',
                    name: 'Bacon',
                    priceCents: 600,
                    isActive: true,
                  },
                  {
                    id: 'modifier-cheese',
                    name: 'Queijo',
                    priceCents: 400,
                    isActive: true,
                  },
                ],
              },
            },
          ],
        }),
      },
      $transaction: jest.fn(),
    };
    const service = new OrdersService(
      prisma as never,
      { create: jest.fn() } as never,
      {} as never,
      {
        ensureBranchSettings: jest
          .fn()
          .mockResolvedValue({ blockSaleWithoutStock: false }),
      } as never,
    );

    await expect(
      service.addItem(user as never, 'order-1', {
        productId: 'product-1',
        quantity: 1,
        modifiers: [
          { modifierId: 'modifier-bacon' },
          { modifierId: 'modifier-cheese' },
        ],
      }),
    ).rejects.toThrow('Selecione no máximo 1');
  });

  it('stores the final unit price and modifier snapshots', async () => {
    const order = {
      id: 'order-1',
      status: OrderStatus.DRAFT,
      tableSessionId: 'session-1',
      session: {
        id: 'session-1',
        status: TableSessionStatus.OPEN,
        tableId: 'table-1',
        table: {
          id: 'table-1',
          status: TableStatus.OCCUPIED,
          currentSessionId: 'session-1',
        },
        bill: {
          id: 'bill-1',
          status: BillStatus.OPEN,
          closedAt: null,
        },
      },
    };
    const product = {
      id: 'product-1',
      name: 'Burger',
      priceCents: 3200,
      type: ProductType.SIMPLE,
      kitchenStationId: 'station-1',
      kitchenStation: { isActive: true },
      category: { isActive: true },
      isActive: true,
      isAvailable: true,
      modifierGroups: [
        {
          modifierGroup: {
            id: 'group-extras',
            name: 'Adicionais',
            isActive: true,
            isRequired: false,
            minSelected: 0,
            maxSelected: 3,
            modifiers: [
              {
                id: 'modifier-bacon',
                name: 'Bacon',
                priceCents: 600,
                isActive: true,
              },
            ],
          },
        },
      ],
    };
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'locked' }]),
      order: {
        findFirst: jest.fn().mockResolvedValue(order),
      },
      orderItem: {
        create: jest.fn().mockResolvedValue({ id: 'item-1' }),
      },
      orderItemModifier: {
        create: jest.fn().mockResolvedValue({ id: 'item-modifier-1' }),
      },
      tableSessionEvent: {
        create: jest.fn().mockResolvedValue({ id: 'event-1' }),
      },
    };
    const prisma = {
      order: {
        findFirst: jest
          .fn()
          .mockResolvedValueOnce(order)
          .mockResolvedValueOnce({
            ...order,
            items: [],
            session: { table: {}, bill: null, events: [] },
            kitchenTickets: [],
          }),
      },
      product: {
        findFirst: jest.fn().mockResolvedValue(product),
      },
      $transaction: jest
        .fn()
        .mockImplementation((callback: (client: typeof tx) => unknown) =>
          callback(tx),
        ),
    };
    const audit = { create: jest.fn().mockResolvedValue(undefined) };
    const realtime = {
      emitToBranch: jest.fn(),
      emitToSession: jest.fn(),
    };
    const service = new OrdersService(
      prisma as never,
      audit as never,
      realtime as never,
      {
        ensureBranchSettings: jest
          .fn()
          .mockResolvedValue({ blockSaleWithoutStock: false }),
      } as never,
    );

    await service.addItem(user as never, order.id, {
      productId: product.id,
      quantity: 2,
      modifiers: [{ modifierId: 'modifier-bacon' }],
    });

    expect(tx.orderItem.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          quantity: 2,
          unitPriceCents: 3800,
        }) as unknown,
      }),
    );
    expect(tx.orderItemModifier.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          groupNameSnapshot: 'Adicionais',
          nameSnapshot: 'Bacon',
          priceCents: 600,
        }) as unknown,
      }),
    );
  });

  it('delivers a service-only order without a kitchen ticket and preserves its dispatch note for the cashier receipt', async () => {
    const order = {
      id: 'order-service',
      tenantId: user.tenantId,
      branchId: user.branchId,
      tableSessionId: 'session-1',
      status: OrderStatus.DRAFT,
      session: {
        status: TableSessionStatus.OPEN,
        tableId: 'table-1',
        table: {
          status: TableStatus.OCCUPIED,
          // O `send` rele o pedido DENTRO do lock e confere se a mesa ainda
          // aponta para esta sessao. Sem o campo, a re-leitura acusaria troca
          // de sessao e o teste falharia por um motivo que nao esta testando.
          currentSessionId: 'session-1',
        },
        bill: {
          id: 'bill-1',
          status: BillStatus.OPEN,
          closedAt: null,
        },
      },
      items: [
        {
          id: 'item-service',
          kitchenStationId: null,
          quantity: 1,
          unitPriceCents: 1500,
          product: {
            name: 'Taxa de rolha',
            type: ProductType.SERVICE,
          },
          modifiers: [],
        },
      ],
    };
    const fullOrder = {
      ...order,
      status: OrderStatus.DELIVERED,
      kitchenTickets: [],
    };
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'bill-1' }]),
      orderItem: {
        update: jest.fn().mockResolvedValue({}),
      },
      kitchenTicket: {
        create: jest.fn(),
      },
      kitchenTicketItem: {
        create: jest.fn(),
      },
      billItem: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({ id: 'bill-item-1' }),
      },
      bill: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'bill-1',
          items: [{ totalCents: 1500 }],
          serviceFeeCents: 0,
          discountCents: 0,
          paidCents: 0,
          status: BillStatus.OPEN,
          closedAt: null,
        }),
        update: jest.fn().mockResolvedValue({}),
      },
      order: {
        // Re-leitura sob o lock: o servico so confia no estado que leu DEPOIS
        // de adquirir a trava, porque o snapshot anterior pode estar obsoleto.
        findFirst: jest.fn().mockResolvedValue(order),
        update: jest
          .fn()
          .mockImplementation(
            ({ data }: { data: Record<string, unknown> }) => ({
              id: order.id,
              ...data,
            }),
          ),
      },
      restaurantTable: {
        update: jest.fn(),
      },
      tableStatusHistory: {
        create: jest.fn(),
      },
      tableSessionEvent: {
        create: jest.fn().mockResolvedValue({}),
      },
    };
    const prisma = {
      order: {
        findFirst: jest
          .fn()
          .mockResolvedValueOnce(order)
          .mockResolvedValueOnce(fullOrder),
      },
      $transaction: jest
        .fn()
        .mockImplementation((callback: (client: typeof tx) => unknown) =>
          callback(tx),
        ),
    };
    const realtime = {
      emitToBranch: jest.fn(),
      emitToKitchen: jest.fn(),
      emitToBar: jest.fn(),
      emitToSession: jest.fn(),
    };
    const stockService = {
      consumeOrderItemsAtTiming: jest.fn().mockResolvedValue(undefined),
    };
    const service = new OrdersService(
      prisma as never,
      { create: jest.fn() } as never,
      realtime as never,
      {
        ensureBranchSettings: jest
          .fn()
          .mockResolvedValue({ blockSaleWithoutStock: false }),
      } as never,
      stockService as never,
    );

    await service.send(user as never, order.id, {
      note: '  Servir no jardim\nConferir a mesa 12  ',
    });

    expect(tx.order.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: OrderStatus.DELIVERED,
          fulfillmentNote: 'Servir no jardim\nConferir a mesa 12',
        }) as unknown,
      }),
    );
    expect(tx.orderItem.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'DELIVERED',
        }) as unknown,
      }),
    );
    expect(tx.kitchenTicket.create).not.toHaveBeenCalled();
    expect(tx.restaurantTable.update).not.toHaveBeenCalled();
    expect(tx.billItem.create).toHaveBeenCalled();
    // O contrato aqui e a ORDEM, nao a contagem. O `send` percorre a escada de
    // locks documentada (Bill -> Table -> Order) e so entao LE a conta: ler
    // antes de travar devolveria um total que outra transacao ainda pode
    // mudar. Fixar o numero exato de locks fazia este teste reprovar por
    // endurecimento de concorrencia — o oposto do que ele protege.
    expect(tx.$queryRaw.mock.calls.length).toBeGreaterThanOrEqual(3);
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      tx.bill.findUnique.mock.invocationCallOrder[0],
    );
    expect(stockService.consumeOrderItemsAtTiming).toHaveBeenCalledWith(
      tx,
      user,
      ['item-service'],
      'ON_ORDER_SENT',
    );
    expect(stockService.consumeOrderItemsAtTiming.mock.calls).toEqual([
      [tx, user, ['item-service'], 'ON_ORDER_SENT'],
      [tx, user, ['item-service'], 'ON_ITEM_READY'],
      [tx, user, ['item-service'], 'ON_ITEM_DELIVERED'],
    ]);
    // O tempo real avisa O QUE mudou: o pedido inteiro (itens, conta da mesa,
    // telefone do cliente) so sai pela API, com as permissoes da rota.
    const emitted = realtime.emitToBranch.mock.calls as Array<
      [string, string, string, Record<string, Record<string, unknown>>]
    >;
    const sent = emitted.find(([, , event]) => event === 'order.sent');
    expect(sent?.[3]).toEqual({
      order: expect.objectContaining({
        id: order.id,
        status: OrderStatus.DELIVERED,
        tableSessionId: 'session-1',
      }) as unknown,
    });
    expect(sent?.[3].order).not.toHaveProperty('items');
    expect(sent?.[3].order).not.toHaveProperty('session');
    const billUpdated = emitted.find(([, , event]) => event === 'bill.updated');
    expect(billUpdated?.[3].bill).not.toHaveProperty('items');
  });

  it.each([BillStatus.CLOSED, BillStatus.CANCELLED])(
    'rechecks a concurrently %s bill after acquiring the lock',
    async (concurrentStatus) => {
      let releaseLock!: () => void;
      let notifyLockRequested!: () => void;
      const lockRelease = new Promise<void>((resolve) => {
        releaseLock = resolve;
      });
      const lockRequested = new Promise<void>((resolve) => {
        notifyLockRequested = resolve;
      });
      let currentBillStatus: BillStatus = BillStatus.OPEN;
      const order = {
        id: 'order-racing-bill-close',
        tenantId: user.tenantId,
        branchId: user.branchId,
        tableSessionId: 'session-1',
        status: OrderStatus.DRAFT,
        session: {
          status: TableSessionStatus.OPEN,
          tableId: 'table-1',
          table: {
            status: TableStatus.OCCUPIED,
            currentSessionId: 'session-1',
          },
          bill: {
            id: 'bill-1',
            status: BillStatus.OPEN,
            closedAt: null,
          },
        },
        items: [
          {
            id: 'item-service',
            productId: 'product-service',
            kitchenStationId: null,
            quantity: 1,
            unitPriceCents: 1500,
            product: {
              name: 'Taxa de rolha',
              type: ProductType.SERVICE,
            },
            modifiers: [],
          },
        ],
      };
      const tx = {
        $queryRaw: jest.fn().mockImplementation(async () => {
          notifyLockRequested();
          await lockRelease;
          return [{ id: 'bill-1' }];
        }),
        orderItem: {
          update: jest.fn().mockResolvedValue({}),
        },
        kitchenTicket: { create: jest.fn() },
        kitchenTicketItem: { create: jest.fn() },
        billItem: {
          findFirst: jest.fn().mockResolvedValue(null),
          create: jest.fn().mockResolvedValue({ id: 'bill-item-1' }),
        },
        bill: {
          findUnique: jest.fn().mockImplementation(() => ({
            id: 'bill-1',
            items: [{ totalCents: 1500 }],
            serviceFeeCents: 0,
            discountCents: 0,
            paidCents: 0,
            status: currentBillStatus,
            closedAt: null,
          })),
          update: jest.fn(),
        },
        order: {
          // A re-leitura sob o lock devolve o pedido ainda em DRAFT: quem muda
          // no meio da corrida e a CONTA, e e essa mudanca que o teste exerce.
          findFirst: jest.fn().mockResolvedValue(order),
          update: jest.fn(),
        },
        restaurantTable: { update: jest.fn() },
        tableStatusHistory: { create: jest.fn() },
        tableSessionEvent: { create: jest.fn() },
      };
      const prisma = {
        order: { findFirst: jest.fn().mockResolvedValue(order) },
        $transaction: jest
          .fn()
          .mockImplementation((callback: (client: typeof tx) => unknown) =>
            callback(tx),
          ),
      };
      const stockService = {
        consumeOrderItemsAtTiming: jest.fn().mockResolvedValue(undefined),
      };
      const service = new OrdersService(
        prisma as never,
        { create: jest.fn() } as never,
        {} as never,
        {
          ensureBranchSettings: jest
            .fn()
            .mockResolvedValue({ blockSaleWithoutStock: false }),
        } as never,
        stockService as never,
      );

      const sendPromise = service.send(user as never, order.id, {});
      const rejection = expect(sendPromise).rejects.toThrow(
        'Conta não aceita mais alterações',
      );

      await lockRequested;
      currentBillStatus = concurrentStatus;
      releaseLock();
      await rejection;

      // Mesma razao do teste anterior: a escada de locks pode crescer, a
      // garantia de reler DEPOIS de travar nao pode sumir. O que este teste
      // prova e que a conta fechada no meio da corrida foi vista na releitura,
      // e nao no snapshot que o servico tinha antes do lock.
      expect(tx.$queryRaw.mock.calls.length).toBeGreaterThanOrEqual(3);
      expect(tx.bill.findUnique).toHaveBeenCalledTimes(1);
      expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
        tx.bill.findUnique.mock.invocationCallOrder[0],
      );
      expect(tx.bill.update).not.toHaveBeenCalled();
      expect(tx.order.update).not.toHaveBeenCalled();
      expect(tx.tableSessionEvent.create).not.toHaveBeenCalled();
    },
  );

  it('blocks draft quantity updates that would exceed recipe stock', async () => {
    const order = {
      id: 'order-1',
      tenantId: user.tenantId,
      branchId: user.branchId,
      tableSessionId: 'session-1',
      status: OrderStatus.DRAFT,
      session: {
        status: TableSessionStatus.OPEN,
        tableId: 'table-1',
        table: {
          status: TableStatus.OCCUPIED,
        },
        bill: {
          status: BillStatus.OPEN,
          closedAt: null,
        },
      },
    };
    const orderItem = {
      id: 'item-1',
      tenantId: user.tenantId,
      branchId: user.branchId,
      orderId: order.id,
      productId: 'product-1',
      kitchenStationId: 'station-1',
      quantity: 1,
      unitPriceCents: 1000,
      notes: null,
      course: null,
      status: OrderItemStatus.DRAFT,
      sentAt: null,
      startedAt: null,
      readyAt: null,
      deliveredAt: null,
      stockConsumedAt: null,
      cancelledAt: null,
      cancelledBy: null,
      cancelReason: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      product: {
        name: 'Burger',
        recipe: {
          items: [
            {
              quantity: new Prisma.Decimal(2),
              ingredient: {
                name: 'Pao',
                currentStock: new Prisma.Decimal(3),
              },
            },
          ],
        },
      },
    };
    const prisma = {
      order: {
        findFirst: jest.fn().mockResolvedValue(order),
      },
      orderItem: {
        findFirst: jest.fn().mockResolvedValue(orderItem),
        update: jest.fn(),
      },
    };
    const settings = {
      ensureBranchSettings: jest
        .fn()
        .mockResolvedValue({ blockSaleWithoutStock: true }),
    };
    const service = new OrdersService(
      prisma as never,
      { create: jest.fn() } as never,
      {} as never,
      settings as never,
    );

    await expect(
      service.updateItem(user as never, order.id, orderItem.id, {
        quantity: 2,
      }),
    ).rejects.toThrow('Estoque insuficiente');

    expect(settings.ensureBranchSettings).toHaveBeenCalledWith(
      user.tenantId,
      user.branchId,
    );
    expect(prisma.orderItem.update).not.toHaveBeenCalled();
  });
});

/*
 * O STATUS DA CONTA DEPOIS DE RECALCULAR — a fronteira pago == total.
 *
 * `recalculateBill` roda dentro de send/cancel/cancelItem: cancelar o item que
 * faltava pagar deixa o total IGUAL ao recebido, e a conta tem de virar PAID —
 * senao a mesa fica "parcialmente paga" com saldo zero e o fechamento trava.
 * Nenhum teste prendia a igualdade (mutante O2 da auditoria de testes,
 * 10/10/2026). O metodo e privado; o teste chama ele direto com a transacao
 * falsa porque montar cancel/send so para chegar aqui mediria os mocks.
 */
describe('OrdersService.recalculateBill: status pela fronteira pago x total', () => {
  function recalculate(
    bill: {
      status: BillStatus;
      paidCents: number;
      items: Array<{ totalCents: number }>;
      serviceFeeCents?: number;
      serviceFeeOverridePercent?: number | null;
      subtotalCents?: number;
      discountCents?: number;
      orderId?: string | null;
      itemsRemoved?: boolean;
    },
    serviceFeePercent = 10,
  ) {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'bill-1' }]),
      bill: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'bill-1',
          closedAt: null,
          serviceFeeCents: 0,
          discountCents: 0,
          ...bill,
        }),
        update: jest.fn().mockResolvedValue({}),
      },
    };
    const settings = {
      ensureBranchSettings: jest.fn().mockResolvedValue({ serviceFeePercent }),
    };
    const service = new OrdersService(
      {} as never,
      { create: jest.fn() } as never,
      {} as never,
      settings as never,
      {} as never,
    );
    const run = (
      service as unknown as {
        recalculateBill: (
          tx: unknown,
          billId: string,
          tenantId: string,
          branchId: string,
          options?: { itemsRemoved?: boolean },
        ) => Promise<{ status: BillStatus; totalCents: number }>;
      }
    ).recalculateBill.bind(service);
    return {
      tx,
      result: run(tx, 'bill-1', 'tenant-1', 'branch-1', {
        itemsRemoved: bill.itemsRemoved,
      }),
    };
  }

  it('total igual ao recebido fecha a conta como PAID', async () => {
    const { tx, result } = recalculate({
      status: BillStatus.PARTIALLY_PAID,
      paidCents: 3_000,
      items: [{ totalCents: 1_800 }, { totalCents: 1_200 }],
    });

    await expect(result).resolves.toMatchObject({
      totalCents: 3_000,
      status: BillStatus.PAID,
    });
    expect(tx.bill.update).toHaveBeenCalledWith({
      where: { id: 'bill-1' },
      data: {
        subtotalCents: 3_000,
        serviceFeeCents: 0,
        totalCents: 3_000,
        status: BillStatus.PAID,
      },
    });
  });

  it('conta OPEN: a taxa de servico acompanha o subtotal (mesma regra do BillsService)', async () => {
    const { tx, result } = recalculate({
      status: BillStatus.OPEN,
      paidCents: 0,
      items: [{ totalCents: 6_000 }, { totalCents: 1_200 }],
    });

    await expect(result).resolves.toMatchObject({
      serviceFeeCents: 720,
      totalCents: 7_920,
      status: BillStatus.OPEN,
    });
    expect(tx.bill.update).toHaveBeenCalledWith({
      where: { id: 'bill-1' },
      data: {
        subtotalCents: 7_200,
        serviceFeeCents: 720,
        totalCents: 7_920,
        status: BillStatus.OPEN,
      },
    });
  });

  it('servico tirado na conta (PATCH /bills/:id/service): item novo nao traz os 10% de volta', async () => {
    const { result } = recalculate({
      status: BillStatus.OPEN,
      paidCents: 0,
      serviceFeeOverridePercent: 0,
      items: [{ totalCents: 6_000 }, { totalCents: 1_200 }],
    });

    await expect(result).resolves.toMatchObject({
      serviceFeeCents: 0,
      totalCents: 7_200,
    });
  });

  it('servico de 5% na conta vale por cima dos 10% da casa', async () => {
    const { result } = recalculate({
      status: BillStatus.OPEN,
      paidCents: 0,
      serviceFeeOverridePercent: 5,
      items: [{ totalCents: 7_200 }],
    });

    await expect(result).resolves.toMatchObject({
      serviceFeeCents: 360,
      totalCents: 7_560,
    });
  });

  /*
   * A REDE DO DESCONTO NO RECALCULO DO PEDIDO (revisao do #527): cancelar um
   * pedido da mesa com desconto alto nao pode deixar o desconto maior que os
   * itens que sobram - comeria o servico. Recusa com DISCOUNT_OVER_ITEMS, com
   * ou sem motivo; recalcular SEM tirar item nunca e bloqueado.
   */
  it('item que sai deixando o desconto maior que os itens: DISCOUNT_OVER_ITEMS', async () => {
    const { result, tx } = recalculate({
      status: BillStatus.OPEN,
      paidCents: 0,
      // Antes: 10000 de itens, desconto de 10000 (100%, com o gerente).
      subtotalCents: 10_000,
      discountCents: 10_000,
      orderId: null,
      // Depois de cancelar a rodada de 4000: sobram 6000.
      items: [{ totalCents: 6_000 }],
      itemsRemoved: true,
    });
    const error: unknown = await result.catch((caught: unknown) => caught);
    expect(
      (error as { getResponse: () => { code: string } }).getResponse().code,
    ).toBe('DISCOUNT_OVER_ITEMS');
    expect(tx.bill.update).not.toHaveBeenCalled();
  });

  it('recalcular sem tirar item (criar, enviar) nunca recusa, nem com subtotal gravado defasado', async () => {
    const { result } = recalculate({
      status: BillStatus.OPEN,
      paidCents: 0,
      // Subtotal gravado MAIOR que as linhas (dado antigo) e desconto acima
      // dos itens: recalcular sem tirar item nao pode recusar.
      subtotalCents: 20_000,
      discountCents: 7_000,
      orderId: null,
      items: [{ totalCents: 6_000 }],
    });
    await expect(result).resolves.toMatchObject({ totalCents: 0 });
  });

  it('conta ja solicitada: a taxa travada nao muda com o subtotal', async () => {
    const { result } = recalculate({
      status: BillStatus.PAYMENT_REQUESTED,
      paidCents: 0,
      serviceFeeCents: 500,
      items: [{ totalCents: 3_000 }],
    });

    await expect(result).resolves.toMatchObject({
      serviceFeeCents: 500,
      totalCents: 3_500,
    });
  });

  it('um centavo a receber mantem PARTIALLY_PAID', async () => {
    const { result } = recalculate({
      status: BillStatus.PAID,
      paidCents: 2_999,
      items: [{ totalCents: 3_000 }],
    });

    await expect(result).resolves.toMatchObject({
      status: BillStatus.PARTIALLY_PAID,
    });
  });
});

/*
 * O SUBTOTAL DO PEDIDO DO LINK QUE ENTRA NA MESA — preco vezes QUANTIDADE.
 *
 * `createSentForSession` e o aceite do pedido de mesa feito pelo QR: o total
 * que ele grava e o que o `extend` do inbox compara com o que o cliente
 * confirmou. Somar o preco de uma unidade por linha (mutante O1 da auditoria
 * de testes, 10/10/2026) gravava o pedido barato e fazia o aceite recusar
 * "o total nao bate" — e nenhum teste unitario chegava a este metodo. A
 * integracao `table-qr` pega o mesmo defeito, mas so no gate com banco.
 */
describe('OrdersService.createSentForSession: subtotal do pedido de mesa', () => {
  it('grava e entrega ao extend o subtotal de preco vezes quantidade de cada linha', async () => {
    const user = { sub: 'user-1', tenantId: 'tenant-1', branchId: 'branch-1' };
    const session = {
      id: 'session-1',
      status: TableSessionStatus.OPEN,
      tableId: 'table-1',
      table: { status: TableStatus.OCCUPIED, currentSessionId: 'session-1' },
      bill: { id: 'bill-1', status: BillStatus.OPEN, closedAt: null },
    };
    const product = (id: string, name: string, priceCents: number) => ({
      id,
      name,
      priceCents,
      isAvailable: true,
      isActive: true,
      type: ProductType.SIMPLE,
      builderKind: null,
      category: { isActive: true },
      kitchenStationId: 'grill',
      kitchenStation: { id: 'grill', isActive: true },
      recipe: null,
      modifierGroups: [],
    });
    let serial = 0;
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'locked' }]),
      tableSession: { findFirst: jest.fn().mockResolvedValue(session) },
      order: {
        create: jest.fn().mockResolvedValue({ id: 'order-abcdef' }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      orderItem: {
        create: jest
          .fn()
          .mockImplementation(() =>
            Promise.resolve({ id: `item-${(serial += 1)}` }),
          ),
      },
      orderItemModifier: { createMany: jest.fn() },
      billItem: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({}),
      },
      kitchenTicket: { create: jest.fn().mockResolvedValue({ id: 'ticket' }) },
      kitchenTicketItem: { createMany: jest.fn() },
      bill: {
        updateMany: jest.fn(),
        findUnique: jest.fn().mockResolvedValue({
          id: 'bill-1',
          status: BillStatus.OPEN,
          closedAt: null,
          serviceFeeCents: 0,
          discountCents: 0,
          paidCents: 0,
          items: [{ totalCents: 4_580 }, { totalCents: 4_990 }],
        }),
        update: jest.fn().mockResolvedValue({}),
      },
      restaurantTable: { updateMany: jest.fn() },
      tableStatusHistory: { create: jest.fn() },
      tableSessionEvent: { create: jest.fn() },
    };
    const prisma = {
      tableSession: { findFirst: jest.fn().mockResolvedValue(session) },
      product: {
        findMany: jest
          .fn()
          .mockResolvedValue([
            product('burger', 'Burger', 2_290),
            product('pizza', 'Pizza', 4_990),
          ]),
      },
      $transaction: jest
        .fn()
        .mockImplementation((callback: (client: typeof tx) => unknown) =>
          callback(tx),
        ),
    };
    const service = new OrdersService(
      prisma as never,
      { create: jest.fn() } as never,
      {
        emitToBranch: jest.fn(),
        emitToKitchen: jest.fn(),
        emitToBar: jest.fn(),
        emitToSession: jest.fn(),
      } as never,
      {
        ensureBranchSettings: jest.fn().mockResolvedValue({
          blockSaleWithoutStock: false,
          allowNewOrdersAfterBillRequested: true,
        }),
      } as never,
      { consumeOrderItemsAtTiming: jest.fn() } as never,
    );
    jest.spyOn(service, 'findOne').mockResolvedValue({
      id: 'order-abcdef',
      kitchenTickets: [],
      session: null,
    } as never);
    const extend = jest.fn().mockResolvedValue('claimed');

    await service.createSentForSession(
      user as never,
      {
        tableSessionId: 'session-1',
        items: [
          { productId: 'burger', quantity: 2 },
          { productId: 'pizza', quantity: 1 },
        ],
      },
      extend,
    );

    const expected = 2 * 2_290 + 4_990;
    const [orderCreate] = tx.order.create.mock.calls[0] as [
      { data: { subtotalCents: number; totalCents: number } },
    ];
    expect(orderCreate.data.subtotalCents).toBe(expected);
    expect(orderCreate.data.totalCents).toBe(expected);
    expect(extend).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        subtotalCents: expected,
        totalCents: expected,
      }),
    );
  });
});

/*
 * PRONTO PELO TEMPO (15/11/2026): O QUE A LISTA E O DETALHE LEEM.
 *
 * A Tela de Tudo conta o "deve estar pronta" contra a hora do SERVIDOR, mostra
 * quem deu o pronto e o que aconteceu com o aviso ao parceiro ("Avisando o
 * iFood...", "Esperando o cliente", o "Avisar" de volta), e escolhe o fluxo
 * depois do pronto por quem leva a entrega. Tudo isso chega na MESMA leitura
 * da lista, sem chamada por pedido: uma consulta ao diario e uma a `User` por
 * pagina, e nenhuma quando a pagina nao tem pedido pronto de canal nem comanda
 * pronta com autor. O id de quem deu o pronto e a memoria do +5 nunca saem do
 * servidor.
 */
describe('OrdersService: o que a lista e o detalhe leem do pronto pelo tempo', () => {
  const user = { sub: 'user-1', tenantId: 'tenant-1', branchId: 'branch-1' };
  const ACEITE = new Date('2026-11-15T15:00:00.000Z');
  const PRONTO = new Date('2026-11-15T15:30:00.000Z');
  const AVISO_RECUSADO = new Date('2026-11-15T15:30:30.000Z');
  const AVISO_CONFIRMADO = new Date('2026-11-15T15:31:00.000Z');
  // Pessoas da equipe de teste (nomes genericos, nenhuma conta real).
  const AUTORES = [
    { id: 'autor-cozinha-1', name: 'Operadora da cozinha' },
    { id: 'autor-cozinha-2', name: 'Operador do turno' },
  ];

  /** Um no do argumento de uma chamada, navegavel sem `any`. */
  type No = { [chave: string]: No };
  function argsOf(mock: jest.Mock, call = 0): No {
    return (mock.mock.calls as unknown as Array<[No]>)[call][0];
  }

  type ConsultaAoDiario = {
    where: {
      tenantId: string;
      branchId: string;
      type: string;
      OR: Array<{ connectionId: string; externalId: string }>;
    };
    select: Record<string, boolean>;
  };
  /** So as consultas do aviso de pronto (o diario tambem serve o cancelamento). */
  function consultasDoAviso(mock: jest.Mock): ConsultaAoDiario[] {
    return (mock.mock.calls as unknown as Array<[ConsultaAoDiario]>)
      .map(([args]) => args)
      .filter((args) => args.where.type === 'READY_TO_PICKUP');
  }

  type ComandaLida = Record<string, unknown> & { readyByName?: unknown };
  type PedidoLido = {
    id: string;
    kitchenTickets: ComandaLida[];
    channelLink: Record<string, unknown> | null;
  };

  function vinculo(externalId: string, deliveredBy: string | null = 'IFOOD') {
    return {
      orderTiming: 'IMMEDIATE',
      scheduledTo: null,
      preparationStartAt: null,
      partnerCreatedAt: null,
      externalStatus: 'CFM',
      deliveredBy,
      connectionId: 'conn-1',
      externalId,
    };
  }

  /**
   * A comanda como o banco a devolve com o recorte da lista e do detalhe:
   * com o relogio e o `readyById`, sem a memoria do +5 (o `omit` do Prisma).
   */
  function comanda(
    id: string,
    status: KitchenTicketStatus,
    readyById: string | null,
  ) {
    const pronta =
      status === KitchenTicketStatus.READY ||
      status === KitchenTicketStatus.DELIVERED;
    return {
      id,
      status,
      kitchenStationId: 'cozinha',
      kitchenStation: { id: 'cozinha', name: 'Cozinha', type: 'KITCHEN' },
      changeKind: null,
      startedAt: ACEITE,
      readyAt: pronta ? PRONTO : null,
      readyDueAt: new Date('2026-11-15T15:40:00.000Z'),
      readyDeadlineAt: new Date('2026-11-15T16:00:00.000Z'),
      readyHow: pronta ? 'TIME_CONFIRMED' : null,
      readyById,
    };
  }

  function pedido(
    id: string,
    status: OrderStatus,
    extra: Record<string, unknown> = {},
  ) {
    return {
      id,
      code: id.toUpperCase(),
      status,
      origin: OrderOrigin.IFOOD,
      channel: OrderChannel.DELIVERY,
      items: [],
      kitchenTickets: [],
      channelLink: null,
      ...extra,
    };
  }

  function linhaDoDiario(externalId: string, status: string, createdAt: Date) {
    return { connectionId: 'conn-1', externalId, status, createdAt };
  }

  function servicoDeLeitura(
    rows: unknown[],
    opts: { diario?: unknown[]; autores?: unknown[] } = {},
  ) {
    const journalFindMany = jest.fn().mockResolvedValue(opts.diario ?? []);
    const userFindMany = jest.fn().mockResolvedValue(opts.autores ?? []);
    const orderFindMany = jest.fn().mockResolvedValue(rows);
    const orderFindFirst = jest.fn().mockResolvedValue(rows[0] ?? null);
    const prisma = {
      order: {
        findMany: orderFindMany,
        findFirst: orderFindFirst,
        count: jest.fn().mockResolvedValue(rows.length),
      },
      providerCommandJournal: { findMany: journalFindMany },
      user: { findMany: userFindMany },
      // O cancelamento pedido pelo cliente (S4) procura nos vinculos da
      // pagina; nenhum aqui.
      channelOrderLink: { findMany: jest.fn().mockResolvedValue([]) },
      tableSession: {
        findFirst: jest.fn().mockResolvedValue({ id: 'session-1' }),
      },
      $transaction: jest
        .fn()
        .mockImplementation((ops: Array<Promise<unknown>>) => Promise.all(ops)),
    };
    const service = new OrdersService(
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    return {
      service,
      journalFindMany,
      userFindMany,
      orderFindMany,
      orderFindFirst,
    };
  }

  /** A pagina do meio de servico: pronto, entregue, em preparo e da casa. */
  function paginaMista() {
    return [
      pedido('pedido-a', OrderStatus.READY, {
        channelLink: vinculo('ext-a'),
        kitchenTickets: [
          comanda('t-a1', KitchenTicketStatus.READY, 'autor-cozinha-1'),
          comanda('t-a2', KitchenTicketStatus.READY, 'autor-cozinha-2'),
        ],
      }),
      pedido('pedido-b', OrderStatus.DELIVERED, {
        channelLink: vinculo('ext-b', 'MERCHANT'),
        kitchenTickets: [
          comanda('t-b1', KitchenTicketStatus.DELIVERED, 'autor-cozinha-1'),
        ],
      }),
      pedido('pedido-c', OrderStatus.IN_PREPARATION, {
        channelLink: vinculo('ext-c'),
        kitchenTickets: [
          comanda('t-c1', KitchenTicketStatus.IN_PREPARATION, null),
        ],
      }),
      pedido('pedido-d', OrderStatus.READY, {
        origin: OrderOrigin.INTERNAL,
        kitchenTickets: [
          comanda('t-d1', KitchenTicketStatus.READY, 'autor-cozinha-1'),
        ],
      }),
    ];
  }

  // O diario como o banco o devolve: mais novo primeiro (`createdAt desc`).
  const DIARIO_DA_PAGINA = [
    linhaDoDiario('ext-a', 'SUCCEEDED', AVISO_CONFIRMADO),
    linhaDoDiario('ext-a', 'REJECTED', AVISO_RECUSADO),
  ];

  it('a lista seleciona quem leva a entrega e le o autor so para virar nome', async () => {
    const { service, orderFindMany } = servicoDeLeitura([]);

    await service.findAll(user as never, {} as never);

    const include = argsOf(orderFindMany).include;
    expect(include.channelLink.select).toMatchObject({ deliveredBy: true });
    // A comanda de topo le o `readyById` (para o nome) e nunca a memoria do
    // +5; o relogio (`readyDueAt`, `readyDeadlineAt`, `readyHow`) vem inteiro.
    expect(include.kitchenTickets.omit).toEqual({
      readySnoozedAt: true,
      readySnoozedFromAt: true,
    });
  });

  it('o detalhe e a mesa omitem os tres campos onde nao ha nome a resolver', async () => {
    const detalhe = servicoDeLeitura([pedido('pedido-a', OrderStatus.READY)]);
    await detalhe.service.findOne(user as never, 'pedido-a');
    const doDetalhe = argsOf(detalhe.orderFindFirst).include;
    expect(doDetalhe.kitchenTickets.omit).toEqual({
      readySnoozedAt: true,
      readySnoozedFromAt: true,
    });
    // A comanda pendurada no item nao passa por `withReadyByNames`: sai sem
    // os tres.
    expect(
      doDetalhe.items.include.kitchenTicketItems.include.kitchenTicket.omit,
    ).toEqual(KITCHEN_TICKET_READ_OMIT);

    const mesa = servicoDeLeitura([]);
    await mesa.service.findBySession(user as never, 'session-1');
    const daMesa = argsOf(mesa.orderFindMany).include;
    expect(daMesa.kitchenTickets.omit).toEqual(KITCHEN_TICKET_READ_OMIT);
    expect(
      daMesa.items.include.kitchenTicketItems.include.kitchenTicket.omit,
    ).toEqual(KITCHEN_TICKET_READ_OMIT);
    expect(KITCHEN_TICKET_READ_OMIT).toEqual({
      readyById: true,
      readySnoozedAt: true,
      readySnoozedFromAt: true,
    });
  });

  it('a pagina traz a hora do servidor em ISO', async () => {
    const { service } = servicoDeLeitura([]);
    const antes = Date.now();

    const result = await service.findAll(user as never, {} as never);

    const depois = Date.now();
    expect(typeof result.serverNow).toBe('string');
    expect(new Date(result.serverNow).toISOString()).toBe(result.serverNow);
    const instante = new Date(result.serverNow).getTime();
    expect(instante).toBeGreaterThanOrEqual(antes);
    expect(instante).toBeLessThanOrEqual(depois);
  });

  it('uma consulta ao diario e uma a User por pagina, escopadas, e o id do autor nunca sai', async () => {
    const { service, journalFindMany, userFindMany } = servicoDeLeitura(
      paginaMista(),
      { diario: DIARIO_DA_PAGINA, autores: AUTORES },
    );

    const result = await service.findAll(user as never, {} as never);

    // O diario: so os pedidos PRONTOS (ou entregues) COM vinculo.
    const avisos = consultasDoAviso(journalFindMany);
    expect(avisos).toHaveLength(1);
    expect(avisos[0].where).toEqual({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      type: 'READY_TO_PICKUP',
      OR: [
        { connectionId: 'conn-1', externalId: 'ext-a' },
        { connectionId: 'conn-1', externalId: 'ext-b' },
      ],
    });
    // `sequence` e bigint: ordena, mas nunca vai ao `select`.
    expect(avisos[0].select).toEqual({
      connectionId: true,
      externalId: true,
      status: true,
      createdAt: true,
    });

    // `User`: uma consulta, pela conta, com os autores distintos das
    // comandas prontas.
    expect(userFindMany).toHaveBeenCalledTimes(1);
    const porAutor = argsOf(userFindMany).where as unknown as {
      id: { in: string[] };
      tenantId: string;
    };
    expect(porAutor.tenantId).toBe('tenant-1');
    expect([...porAutor.id.in].sort()).toEqual([
      'autor-cozinha-1',
      'autor-cozinha-2',
    ]);

    const [a, b, c, d] = result.data as unknown as PedidoLido[];
    // A linha mais nova do diario vence: o reenvio confirmado depois da
    // recusa.
    expect(a.channelLink?.readyNotice).toEqual({
      status: 'SUCCEEDED',
      at: AVISO_CONFIRMADO.toISOString(),
    });
    expect(a.channelLink?.deliveredBy).toBe('IFOOD');
    expect(a.kitchenTickets.map((t) => t.readyByName)).toEqual([
      'Operadora da cozinha',
      'Operador do turno',
    ]);
    // O relogio da comanda chega inteiro ao cartao.
    expect(a.kitchenTickets[0]).toMatchObject({
      readyDueAt: new Date('2026-11-15T15:40:00.000Z'),
      readyDeadlineAt: new Date('2026-11-15T16:00:00.000Z'),
      readyHow: 'TIME_CONFIRMED',
      kitchenStation: { type: 'KITCHEN' },
    });
    // Entregue, sem linha no diario: o campo vem, nulo.
    expect(b.channelLink?.readyNotice).toBeNull();
    expect(b.channelLink?.deliveredBy).toBe('MERCHANT');
    expect(b.kitchenTickets[0].readyByName).toBe('Operadora da cozinha');
    // Em preparo: nem aviso nem autor.
    expect(c.channelLink?.readyNotice).toBeNull();
    expect(c.kitchenTickets[0].readyByName).toBeNull();
    // Pedido da casa: sem vinculo, o nome do autor vem igual.
    expect(d.channelLink).toBeNull();
    expect(d.kitchenTickets[0].readyByName).toBe('Operadora da cozinha');

    // Nada de id interno na resposta.
    const corpo = JSON.stringify(result);
    expect(corpo).not.toContain('readyById');
    expect(corpo).not.toContain('readySnoozed');
    expect(corpo).not.toContain('connectionId');
    expect(corpo).not.toContain('autor-cozinha-');
    for (const row of result.data as unknown as PedidoLido[]) {
      for (const ticket of row.kitchenTickets) {
        expect(ticket).not.toHaveProperty('readyById');
        expect(ticket).toHaveProperty('readyByName');
      }
    }
  });

  it('autor de fora da conta (o suporte na impersonacao) sai com o nome nulo', async () => {
    const { service, userFindMany } = servicoDeLeitura(
      [
        pedido('pedido-a', OrderStatus.READY, {
          kitchenTickets: [
            comanda('t-a1', KitchenTicketStatus.READY, 'autor-cozinha-1'),
            comanda('t-a2', KitchenTicketStatus.READY, 'suporte-da-plataforma'),
          ],
        }),
      ],
      // A consulta e pela conta: o suporte, que e de outra, nao volta.
      { autores: [AUTORES[0]] },
    );

    const result = await service.findAll(user as never, {} as never);

    expect(userFindMany).toHaveBeenCalledTimes(1);
    expect(argsOf(userFindMany).where).toMatchObject({ tenantId: 'tenant-1' });
    const [a] = result.data as unknown as PedidoLido[];
    expect(a.kitchenTickets.map((t) => t.readyByName)).toEqual([
      'Operadora da cozinha',
      null,
    ]);
    expect(JSON.stringify(result)).not.toContain('suporte-da-plataforma');
  });

  it('nenhuma consulta sem pedido pronto de canal nem comanda pronta com autor', async () => {
    const { service, journalFindMany, userFindMany } = servicoDeLeitura(
      [
        // De canal, ainda em preparo.
        pedido('pedido-c', OrderStatus.IN_PREPARATION, {
          channelLink: vinculo('ext-c'),
          kitchenTickets: [
            comanda('t-c1', KitchenTicketStatus.IN_PREPARATION, null),
          ],
        }),
        // Pronto da casa com a comanda de antes da coluna (sem autor).
        pedido('pedido-d', OrderStatus.READY, {
          origin: OrderOrigin.INTERNAL,
          kitchenTickets: [comanda('t-d1', KitchenTicketStatus.READY, null)],
        }),
        pedido('pedido-e', OrderStatus.SENT),
      ],
      { diario: DIARIO_DA_PAGINA, autores: AUTORES },
    );

    const result = await service.findAll(user as never, {} as never);

    expect(consultasDoAviso(journalFindMany)).toHaveLength(0);
    expect(userFindMany).not.toHaveBeenCalled();
    const [c, d] = result.data as unknown as PedidoLido[];
    expect(c.channelLink?.readyNotice).toBeNull();
    expect(c.kitchenTickets[0].readyByName).toBeNull();
    expect(d.kitchenTickets[0].readyByName).toBeNull();
  });

  it('o detalhe le o mesmo aviso e o mesmo nome, numa consulta cada', async () => {
    const [pronto] = paginaMista();
    const { service, journalFindMany, userFindMany } = servicoDeLeitura(
      [pronto],
      { diario: DIARIO_DA_PAGINA, autores: AUTORES },
    );

    const detail = await service.findOne(user as never, 'pedido-a');

    expect(consultasDoAviso(journalFindMany)).toHaveLength(1);
    expect(userFindMany).toHaveBeenCalledTimes(1);
    const lido = detail as unknown as PedidoLido;
    expect(lido.channelLink).toMatchObject({
      deliveredBy: 'IFOOD',
      readyNotice: {
        status: 'SUCCEEDED',
        at: AVISO_CONFIRMADO.toISOString(),
      },
    });
    expect(lido.channelLink).not.toHaveProperty('connectionId');
    expect(lido.channelLink).not.toHaveProperty('externalId');
    expect(lido.kitchenTickets.map((t) => t.readyByName)).toEqual([
      'Operadora da cozinha',
      'Operador do turno',
    ]);
    expect(JSON.stringify(detail)).not.toContain('readyById');
  });

  it('a lista por cursor faz as mesmas anotacoes, numa consulta cada', async () => {
    const { service, journalFindMany, userFindMany } = servicoDeLeitura(
      paginaMista(),
      { diario: DIARIO_DA_PAGINA, autores: AUTORES },
    );
    const asOf = new Date('2026-11-15T16:00:00.000Z');

    const rows = await service.findCursorPage(
      user as never,
      { pagination: 'cursor', limit: 25 } as never,
      {
        limit: 25,
        asOf,
        after: null,
        scope: 'a'.repeat(64),
        expiresAt: asOf.getTime() + 60_000,
      },
    );

    expect(consultasDoAviso(journalFindMany)).toHaveLength(1);
    expect(userFindMany).toHaveBeenCalledTimes(1);
    const [a] = rows as unknown as PedidoLido[];
    expect(a.channelLink?.readyNotice).toEqual({
      status: 'SUCCEEDED',
      at: AVISO_CONFIRMADO.toISOString(),
    });
    expect(a.kitchenTickets[0].readyByName).toBe('Operadora da cozinha');
    expect(JSON.stringify(rows)).not.toContain('readyById');
  });

  /*
   * MEDIDA DE BYTES, ANTES E DEPOIS: 60 pedidos prontos do iFood, cada um com
   * duas comandas prontas e aviso confirmado (o pior caso da lista). "Antes" e
   * a mesma resposta sem o que esta onda acrescentou.
   *
   * A conta, por pedido: `deliveredBy` 22 B, `readyNotice` 69 B e, por
   * comanda, `readyDueAt` 40 B, `readyDeadlineAt` 45 B, `readyHow` 28 B e
   * `readyByName` 34-37 B; mais `serverNow` (39 B) uma vez por pagina. Da
   * cerca de 389 B por pedido sem compressao; o teto de 420 B deixa folga para
   * o nome e reprova se alguem devolver o autor inteiro ou o id junto.
   */
  it('medida de bytes da lista com 60 pedidos, antes e depois', async () => {
    const rows = Array.from({ length: 60 }, (_, index) =>
      pedido(`pedido-${index}`, OrderStatus.READY, {
        channelLink: vinculo(`ext-${index}`),
        kitchenTickets: [
          comanda(`t-${index}-1`, KitchenTicketStatus.READY, 'autor-cozinha-1'),
          comanda(`t-${index}-2`, KitchenTicketStatus.READY, 'autor-cozinha-2'),
        ],
      }),
    );
    const diario = rows.map((_, index) =>
      linhaDoDiario(`ext-${index}`, 'SUCCEEDED', AVISO_CONFIRMADO),
    );
    const { service, journalFindMany, userFindMany } = servicoDeLeitura(rows, {
      diario,
      autores: AUTORES,
    });

    const depois = await service.findAll(user as never, { limit: 60 } as never);

    // Uma consulta de cada para os 60, e nao 60.
    expect(consultasDoAviso(journalFindMany)).toHaveLength(1);
    expect(userFindMany).toHaveBeenCalledTimes(1);

    type Medido = {
      serverNow?: unknown;
      data: Array<{
        channelLink: { deliveredBy?: unknown; readyNotice?: unknown } | null;
        kitchenTickets: Array<{
          readyDueAt?: unknown;
          readyDeadlineAt?: unknown;
          readyHow?: unknown;
          readyByName?: unknown;
        }>;
      }>;
    };
    const corpoDepois = JSON.stringify(depois);
    const antes = JSON.parse(corpoDepois) as Medido;
    delete antes.serverNow;
    for (const row of antes.data) {
      if (row.channelLink) {
        delete row.channelLink.deliveredBy;
        delete row.channelLink.readyNotice;
      }
      for (const ticket of row.kitchenTickets) {
        delete ticket.readyDueAt;
        delete ticket.readyDeadlineAt;
        delete ticket.readyHow;
        delete ticket.readyByName;
      }
    }
    const corpoAntes = JSON.stringify(antes);

    const cresceu =
      Buffer.byteLength(corpoDepois) - Buffer.byteLength(corpoAntes);
    const porPedido = cresceu / 60;
    expect(porPedido).toBeGreaterThan(300);
    expect(porPedido).toBeLessThanOrEqual(420);
    // Comprimida, a lista cresce bem menos: as chaves se repetem em todo
    // pedido.
    const cresceuComprimida =
      gzipSync(Buffer.from(corpoDepois)).length -
      gzipSync(Buffer.from(corpoAntes)).length;
    expect(cresceuComprimida).toBeLessThan(cresceu);
  });
});
