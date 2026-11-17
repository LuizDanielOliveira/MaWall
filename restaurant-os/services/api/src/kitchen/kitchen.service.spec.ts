import { ConflictException } from '@nestjs/common';
import {
  AlertSeverity,
  AlertStatus,
  BillStatus,
  DeliveryStatus,
  KitchenTicketStatus,
  OrderChannel,
  OrderItemStatus,
  OrderOrigin,
  OrderStatus,
  ProductType,
  StationType,
  TableStatus,
} from '@prisma/client';
import {
  ORDER_READY_OVERDUE,
  readyOverdueMessage,
  readyOverdueOpensAt,
  readyOverdueSeverity,
  readyOverdueTarget,
} from '../operational-alerts/ready-overdue-alert';
import { MENU_ORDER_PRODUCT_INCLUDE } from '../orders/order-item-modifiers-menu-order';
import { KITCHEN_TICKET_READ_OMIT } from '../orders/order-read-omit';
import {
  KitchenService,
  READY_CORE_CONCURRENT,
  type ReadyCoreTicket,
  ticketScopeOfStation,
} from './kitchen.service';
import { readyHowAt } from './ready-clock';

const OPEN_ORDER = {
  status: { notIn: [OrderStatus.DELIVERED, OrderStatus.CANCELLED] },
};

const OPEN_OR_IN_PREPARATION_VISIBLE = {
  status: {
    in: [KitchenTicketStatus.OPEN, KitchenTicketStatus.IN_PREPARATION],
  },
  order: OPEN_ORDER,
};

const READY_LEAVES_WITH_CHANNEL = {
  status: KitchenTicketStatus.READY,
  order: {
    ...OPEN_ORDER,
    NOT: [
      {
        channelLink: {
          is: {
            externalStatus: {
              in: ['DISPATCHED', 'DSP', 'CONCLUDED', 'CON', 'CANCELLED', 'CAN'],
            },
          },
        },
      },
      {
        // Pedido de CANAL: os marketplaces (iFood e, desde 13/11/2026,
        // 99Food) e o link publico.
        origin: {
          in: [
            OrderOrigin.IFOOD,
            OrderOrigin.NINETYNINE_FOOD,
            OrderOrigin.PUBLIC_LINK,
          ],
        },
        delivery: {
          is: {
            status: {
              in: [DeliveryStatus.DISPATCHED, DeliveryStatus.DELIVERED],
            },
          },
        },
      },
    ],
  },
};

describe('KitchenService ticket filters', () => {
  const user = {
    sub: 'user-1',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
  };

  function createService() {
    const prisma = {
      kitchenTicket: {
        findMany: jest.fn().mockResolvedValue([]),
        findFirst: jest.fn(),
      },
      user: { findMany: jest.fn().mockResolvedValue([]) },
    };

    const service = new KitchenService(
      prisma as never,
      { create: jest.fn() } as never,
      {} as never,
      {
        consumeOrderItems: jest.fn().mockResolvedValue([]),
        auditConsumption: jest.fn(),
      } as never,
    );

    return { prisma, service };
  }

  it('loads only active kitchen tickets by default', async () => {
    const { prisma, service } = createService();

    await service.findTickets(user as never, 'kitchen');

    expect(prisma.kitchenTicket.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: {
            in: [
              KitchenTicketStatus.OPEN,
              KitchenTicketStatus.IN_PREPARATION,
              KitchenTicketStatus.READY,
            ],
          },
          kitchenStation: {
            type: {
              in: expect.arrayContaining([
                StationType.KITCHEN,
                StationType.GRILL,
              ]) as unknown,
            },
          },
        }) as unknown,
      }),
    );
  });

  it('detail and mutation snapshots preserve the waiter name used in queue cards', async () => {
    const { prisma, service } = createService();
    prisma.kitchenTicket.findFirst.mockResolvedValue({
      id: 'ticket-1',
      order: { session: { waiterId: 'waiter-1' } },
    });
    prisma.user.findMany.mockResolvedValue([{ id: 'waiter-1', name: 'Ana' }]);

    expect(
      await service.findOne(user as never, 'kitchen', 'ticket-1'),
    ).toMatchObject({
      order: { session: { waiterId: 'waiter-1', waiterName: 'Ana' } },
    });
    expect(prisma.user.findMany).toHaveBeenCalledWith({
      where: { id: { in: ['waiter-1'] }, tenantId: user.tenantId },
      select: { id: true, name: true },
    });
  });

  it('applies status, station and table filters to the bar queue', async () => {
    const { prisma, service } = createService();

    await service.findTickets(user as never, 'bar', {
      status: KitchenTicketStatus.READY,
      stationId: 'station-1',
      tableId: 'table-1',
    });

    expect(prisma.kitchenTicket.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: KitchenTicketStatus.READY,
          kitchenStation: {
            type: StationType.BAR,
            id: 'station-1',
          },
          order: {
            session: {
              tableId: 'table-1',
            },
          },
        }) as unknown,
      }),
    );
  });

  /**
   * O TICKET PRESO NO PASSE. Com o passe parando em PRONTO para pedido de
   * canal, quem conclui e o CON do iFood ou a corrida — e nenhum dos dois fecha
   * a comanda. Sem este filtro o trilho "No passe" acumularia cada pedido do
   * iFood e de entrega da loja para sempre.
   */
  it('a fila ativa esconde o pedido que ja saiu da cozinha pelo canal ou pela corrida', async () => {
    const { prisma, service } = createService();

    await service.findTickets(user as never, 'kitchen');

    expect(prisma.kitchenTicket.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          order: OPEN_ORDER,
          OR: [OPEN_OR_IN_PREPARATION_VISIBLE, READY_LEAVES_WITH_CHANNEL],
        }) as unknown,
      }),
    );
  });

  /**
   * O PEDIDO 6124 DO IFOOD (Caserita, 14/11/2026). "Despachar no iFood" com a
   * comida EM PREPARO virou o vinculo para DISPATCHED, e o filtro do passe
   * escondia QUALQUER comanda ativa daquele pedido: ninguem conseguia marcar
   * pronto, e sem pronto a Central recusava a saida. Comanda ABERTA ou EM
   * PREPARO nunca leva o filtro do canal; so a PRONTA sai do passe.
   */
  it('comanda aberta ou em preparo NUNCA some do passe pelo status do canal', async () => {
    const { prisma, service } = createService();

    await service.findTickets(user as never, 'kitchen');

    const [args] = prisma.kitchenTicket.findMany.mock.calls[0] as [
      {
        where: {
          OR: Array<{ status: unknown; order: Record<string, unknown> }>;
        };
      },
    ];
    const naoProntas = args.where.OR.filter(
      (branch) =>
        JSON.stringify(branch.status).includes(KitchenTicketStatus.OPEN) ||
        JSON.stringify(branch.status).includes(
          KitchenTicketStatus.IN_PREPARATION,
        ),
    );
    expect(naoProntas).toHaveLength(1);
    expect(naoProntas[0].order).toEqual(OPEN_ORDER);
    expect(naoProntas[0].order).not.toHaveProperty('NOT');
    expect(JSON.stringify(naoProntas[0].status)).not.toContain(
      KitchenTicketStatus.READY,
    );
  });

  it('historico e status explicito nao ganham o filtro do passe', async () => {
    const { prisma, service } = createService();

    await service.findTickets(user as never, 'kitchen', {
      includeFinished: true,
    });
    await service.findTickets(user as never, 'kitchen', {
      status: KitchenTicketStatus.READY,
      orderId: 'order-1',
    });

    expect(prisma.kitchenTicket.findMany).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        where: expect.objectContaining({ order: {} }) as unknown,
      }),
    );
    expect(prisma.kitchenTicket.findMany).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        where: expect.objectContaining({
          order: { id: 'order-1' },
        }) as unknown,
      }),
    );
  });

  it('dashboard bounds only delivered history using the server clock and retains every scope filter', async () => {
    const { prisma, service } = createService();
    const now = Date.parse('2026-10-15T18:00:00Z');
    const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
    try {
      await service.findTickets(user as never, 'bar', {
        view: 'dashboard',
        includeFinished: true,
        stationId: 'station-1',
        tableId: 'table-1',
        orderId: 'order-1',
      });
      expect(prisma.kitchenTicket.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            tenantId: user.tenantId,
            branchId: user.branchId,
            kitchenStation: { type: StationType.BAR, id: 'station-1' },
            order: { id: 'order-1', session: { tableId: 'table-1' } },
            OR: [
              OPEN_OR_IN_PREPARATION_VISIBLE,
              READY_LEAVES_WITH_CHANNEL,
              {
                status: KitchenTicketStatus.DELIVERED,
                deliveredAt: {
                  gte: new Date(now - 2 * 60 * 60_000),
                  lte: new Date(now),
                },
              },
            ],
          }) as unknown,
        }),
      );
      const [args] = prisma.kitchenTicket.findMany.mock.calls[0] as [
        { take?: number; where: { OR: Array<Record<string, unknown>> } },
      ];
      expect(args.take).toBeUndefined();
      expect(args.where.OR[0].createdAt).toBeUndefined();
    } finally {
      clock.mockRestore();
    }
  });

  it('hydrates complete history in bounded batches and restores the selected order', async () => {
    const { prisma, service } = createService();
    const ids = Array.from({ length: 501 }, (_, index) => ({
      id: `ticket-${index}`,
    }));
    const records = ids.map(({ id }) => ({ id, order: { session: null } }));
    prisma.kitchenTicket.findMany.mockResolvedValueOnce(ids);
    for (let offset = 0; offset < ids.length; offset += 250) {
      prisma.kitchenTicket.findMany.mockResolvedValueOnce(
        records.slice(offset, offset + 250).reverse(),
      );
    }
    expect(
      await service.findTickets(user as never, 'kitchen', {
        includeFinished: true,
        orderId: 'order-1',
      }),
    ).toEqual(records);
    expect(prisma.kitchenTicket.findMany).toHaveBeenCalledTimes(4);
    const calls = prisma.kitchenTicket.findMany.mock.calls as Array<
      [{ where: Record<string, unknown>; select?: unknown; include?: unknown }]
    >;
    expect(calls[0][0].select).toEqual({ id: true });
    expect(calls[0][0].include).toBeUndefined();
    expect(
      calls
        .slice(1)
        .map(([args]) => (args.where.id as { in: string[] }).in.length),
    ).toEqual([250, 250, 1]);
    for (const [args] of calls) {
      expect(args.where).toMatchObject({
        tenantId: user.tenantId,
        branchId: user.branchId,
        order: { id: 'order-1' },
      });
    }
  });

  it('deduplicates and batches historical waiter enrichment within the tenant', async () => {
    const { prisma, service } = createService();
    const ids = Array.from({ length: 501 }, (_, index) => ({
      id: `ticket-${index}`,
    }));
    const records = ids.map(({ id }, index) => ({
      id,
      order: { session: { waiterId: `waiter-${Math.floor(index / 2)}` } },
    }));
    prisma.kitchenTicket.findMany.mockResolvedValueOnce(ids);
    for (let offset = 0; offset < ids.length; offset += 250) {
      prisma.kitchenTicket.findMany.mockResolvedValueOnce(
        records.slice(offset, offset + 250),
      );
    }
    prisma.user.findMany.mockImplementation(
      ({ where }: { where: { id: { in: string[] } } }) =>
        Promise.resolve(where.id.in.map((id) => ({ id, name: `Name ${id}` }))),
    );
    const actual = await service.findTickets(user as never, 'kitchen', {
      includeFinished: true,
    });
    expect(prisma.user.findMany).toHaveBeenCalledTimes(2);
    expect(
      prisma.user.findMany.mock.calls.map(
        ([args]) =>
          (args as { where: { id: { in: string[] } } }).where.id.in.length,
      ),
    ).toEqual([250, 1]);
    for (const [args] of prisma.user.findMany.mock.calls) {
      expect(args).toMatchObject({
        where: { tenantId: user.tenantId },
        select: { id: true, name: true },
      });
    }
    expect(actual[500].order.session).toMatchObject({
      waiterId: 'waiter-250',
      waiterName: 'Name waiter-250',
    });
  });
});

describe('KitchenService delivery concurrency guards', () => {
  const user = {
    sub: 'waiter-1',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
  };

  function createService(tx: Record<string, unknown>) {
    const prisma = {
      $transaction: jest
        .fn()
        .mockImplementation(
          (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
        ),
    };
    const service = new KitchenService(
      prisma as never,
      { create: jest.fn() } as never,
      { emitToBranch: jest.fn() } as never,
      {
        consumeOrderItemsAtTiming: jest.fn(),
        auditConsumption: jest.fn(),
      } as never,
    );

    return { prisma, service };
  }

  it('rechecks READY after locking and refuses a ticket that never got there', async () => {
    // Ate 09/08/2026 este teste usava um ticket DELIVERED. Ele passou a usar
    // IN_PREPARATION porque a REPETICAO da entrega deixou de ser recusa e virou
    // sucesso vazio (ver o teste logo abaixo e `jaCumprido` no servico). O que
    // este caso prova continua sendo o mesmo e continua valendo: transicao que
    // AINDA NAO aconteceu e recusada depois da trava, sem escrever nada.
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'ticket-1' }]),
      kitchenTicket: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'ticket-1',
          status: KitchenTicketStatus.IN_PREPARATION,
        }),
        update: jest.fn(),
      },
      orderItem: { updateMany: jest.fn() },
    };
    const { service } = createService(tx);

    await expect(
      service.deliverTicket(user as never, 'kitchen', 'ticket-1', {}),
    ).rejects.toThrow('Apenas tickets READY podem ser entregues');

    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(tx.kitchenTicket.findFirst).toHaveBeenCalled();
    expect(tx.kitchenTicket.update).not.toHaveBeenCalled();
    expect(tx.orderItem.updateMany).not.toHaveBeenCalled();
  });

  /**
   * A mesma tolerancia que o garcom ja tinha, agora tambem para o passe do KDS
   * — que nao passa `expectedTableSessionId`. Com a fila offline, o KDS reenvia
   * pelo motivo de sempre: a resposta 2xx que se perdeu no caminho de volta.
   */
  it('treats a repeated KDS delivery (no expected session) as success', async () => {
    const deliveredTicket = {
      id: 'ticket-1',
      status: KitchenTicketStatus.DELIVERED,
    };
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'ticket-1' }]),
      kitchenTicket: {
        findFirst: jest.fn().mockResolvedValue(deliveredTicket),
        update: jest.fn(),
      },
      orderItem: { updateMany: jest.fn() },
    };
    const { service } = createService(tx);
    jest.spyOn(service, 'findOne').mockResolvedValue(deliveredTicket as never);

    await expect(
      service.deliverTicket(user as never, 'kitchen', 'ticket-1', {}),
    ).resolves.toBe(deliveredTicket);

    expect(tx.kitchenTicket.update).not.toHaveBeenCalled();
    expect(tx.orderItem.updateMany).not.toHaveBeenCalled();
  });

  it('locks delivery within the waiter table-session scope', async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      kitchenTicket: {
        findFirst: jest.fn(),
        update: jest.fn(),
      },
    };
    const { service } = createService(tx);

    await expect(
      service.deliverTicket(
        user as never,
        'kitchen',
        'ticket-1',
        {},
        'session-expected',
      ),
    ).rejects.toThrow(
      'O ticket mudou de sessao. Atualize a mesa antes de entregar.',
    );

    const [lockQuery] = tx.$queryRaw.mock.calls[0] as [{ values: unknown[] }];
    expect(lockQuery.values).toEqual(
      expect.arrayContaining([
        'ticket-1',
        user.tenantId,
        user.branchId,
        'session-expected',
      ]),
    );
    expect(tx.kitchenTicket.findFirst).not.toHaveBeenCalled();
    expect(tx.kitchenTicket.update).not.toHaveBeenCalled();
  });

  it('treats a repeated waiter delivery for the same session as success', async () => {
    const deliveredTicket = {
      id: 'ticket-1',
      status: KitchenTicketStatus.DELIVERED,
    };
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'ticket-1' }]),
      kitchenTicket: {
        findFirst: jest.fn().mockResolvedValue(deliveredTicket),
        update: jest.fn(),
      },
      orderItem: { updateMany: jest.fn() },
    };
    const { service } = createService(tx);
    const findOne = jest
      .spyOn(service, 'findOne')
      .mockResolvedValue(deliveredTicket as never);

    await expect(
      service.deliverTicket(
        user as never,
        'kitchen',
        'ticket-1',
        {},
        'session-expected',
      ),
    ).resolves.toBe(deliveredTicket);

    expect(findOne).toHaveBeenCalledWith(user, 'kitchen', 'ticket-1');
    expect(tx.kitchenTicket.update).not.toHaveBeenCalled();
    expect(tx.orderItem.updateMany).not.toHaveBeenCalled();
  });
});

/**
 * O PASSE SOB CONCORRENCIA — as tres transicoes que ate 09/08/2026 liam o
 * ticket FORA de transacao, por um `findFirst` sem trava, e so entao avaliavam
 * a guarda de estado. Guarda sobre leitura sem trava nao garante nada, e a
 * cozinha e o lugar do sistema onde dois monitores tocam o mesmo cartao ao
 * mesmo tempo o tempo todo.
 */
describe('KitchenService: trava e guarda do passe', () => {
  const user = {
    sub: 'cozinheiro-1',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
  };

  function build(tx: Record<string, unknown>, ticketDepois?: unknown) {
    const auditLog = { create: jest.fn() };
    const realtime = { emitToBranch: jest.fn() };
    const prisma = {
      $transaction: jest
        .fn()
        .mockImplementation(
          (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
        ),
      // A releitura de `findOne`, FORA da transacao. Ela existe no dublê porque
      // o caminho idempotente termina exatamente ali: sem escrever nada, o
      // servico ainda devolve a verdade atual do ticket para a tela.
      kitchenTicket: {
        findFirst: jest
          .fn()
          .mockResolvedValue(ticketDepois ?? { id: 'ticket-1' }),
      },
    };
    const service = new KitchenService(
      prisma as never,
      auditLog as never,
      realtime as never,
      {
        consumeOrderItemsAtTiming: jest.fn(),
        auditConsumption: jest.fn(),
      } as never,
    );
    return { prisma, service, auditLog, realtime };
  }

  /**
   * CONVERGENCIA DO PASSE — o contrato mudou em 09/08/2026, junto com a fila
   * offline do KDS, e estes testes existem para travar o novo.
   *
   * Antes, pedir o que ja aconteceu era 4xx. Isso quebrava o reenvio no caso
   * que a fila mais produz: a requisicao chegou, o servidor gravou, e a
   * RESPOSTA se perdeu. Antes de IDEM-02 nao havia receipt HTTP para este retry,
   * nao havia camada HTTP para devolver o resultado guardado — o item da fila
   * virava carta morta e a tela mandava o cozinheiro refazer trabalho feito.
   */
  it('startTicket sobre preparo JA iniciado converge: sem escrita, sem trilha', async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'ticket-1' }]),
      kitchenTicket: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'ticket-1',
          status: KitchenTicketStatus.IN_PREPARATION,
          items: [],
          order: {},
          kitchenStation: { name: 'Cozinha' },
        }),
        update: jest.fn(),
      },
      orderItem: { updateMany: jest.fn() },
      order: { update: jest.fn() },
    };
    const { service, auditLog, realtime } = build(tx, {
      id: 'ticket-1',
      status: KitchenTicketStatus.IN_PREPARATION,
    });

    const devolvido = await service.startTicket(
      user as never,
      'kitchen',
      'ticket-1',
      {},
    );

    expect(devolvido).toMatchObject({
      status: KitchenTicketStatus.IN_PREPARATION,
    });
    // A ORDEM continua sendo o ponto: travou, releu, e so entao decidiu.
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(tx.kitchenTicket.findFirst).toHaveBeenCalled();
    // E o silencio e o resto: repetir nao escreve, nao audita e nao anuncia.
    expect(tx.kitchenTicket.update).not.toHaveBeenCalled();
    expect(tx.orderItem.updateMany).not.toHaveBeenCalled();
    expect(auditLog.create).not.toHaveBeenCalled();
    expect(realtime.emitToBranch).not.toHaveBeenCalled();
  });

  it('readyTicket sobre ticket ja entregue converge: sem escrita, sem trilha', async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'ticket-1' }]),
      kitchenTicket: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'ticket-1',
          status: KitchenTicketStatus.DELIVERED,
          items: [],
          order: {},
          kitchenStation: { name: 'Cozinha' },
        }),
        update: jest.fn(),
      },
      branchSettings: { findUnique: jest.fn() },
      orderItem: { updateMany: jest.fn() },
    };
    const { service, auditLog, realtime } = build(tx, {
      id: 'ticket-1',
      status: KitchenTicketStatus.DELIVERED,
    });

    await service.readyTicket(user as never, 'kitchen', 'ticket-1', {});

    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(tx.kitchenTicket.update).not.toHaveBeenCalled();
    expect(auditLog.create).not.toHaveBeenCalled();
    expect(realtime.emitToBranch).not.toHaveBeenCalled();
    // A config da filial nem chega a ser consultada: a decisao ja acabou antes.
    expect(tx.branchSettings.findUnique).not.toHaveBeenCalled();
  });

  /**
   * A recusa NAO virou permissiva no que importa: pedir uma transicao que ainda
   * NAO aconteceu continua sendo erro. Aqui o ticket esta OPEN e a filial nao
   * permite pular o preparo.
   */
  it('readyTicket sobre ticket OPEN sem permissao da filial continua sendo recusa', async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'ticket-1' }]),
      kitchenTicket: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'ticket-1',
          status: KitchenTicketStatus.OPEN,
          items: [],
          order: {},
          kitchenStation: { name: 'Cozinha' },
        }),
        update: jest.fn(),
      },
      branchSettings: {
        findUnique: jest
          .fn()
          .mockResolvedValue({ allowDirectReadyFromOpen: false }),
      },
      orderItem: { updateMany: jest.fn() },
    };
    const { service } = build(tx);

    await expect(
      service.readyTicket(user as never, 'kitchen', 'ticket-1', {}),
    ).rejects.toThrow('Inicie o preparo antes de marcar como pronto.');

    expect(tx.kitchenTicket.update).not.toHaveBeenCalled();
  });

  /**
   * A RESSURREICAO DO CARTAO, que estava aberta e ninguem via.
   *
   * A recontagem de `readyItem` escreve `status: READY` sempre que todos os
   * itens estao terminais — e item CANCELLED conta como terminal. Num ticket
   * CANCELLED isso o devolvia para a fila da cozinha como pronto para sair. O
   * `throw` que existia so cobria o ticket ENTREGUE; o cancelado passava.
   */
  it('readyItem em ticket CANCELLED nao ressuscita o cartao', async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'ticket-1' }]),
      kitchenTicket: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'ticket-1',
          orderId: 'order-1',
          status: KitchenTicketStatus.CANCELLED,
          order: { tableSessionId: 'sessao-1' },
          kitchenStation: { name: 'Cozinha' },
          items: [
            {
              orderItemId: 'item-1',
              orderItem: { id: 'item-1', status: OrderItemStatus.CANCELLED },
            },
          ],
        }),
        update: jest.fn(),
      },
      orderItem: { updateMany: jest.fn(), findMany: jest.fn() },
    };
    const { service, realtime, auditLog } = build(tx, {
      id: 'ticket-1',
      status: KitchenTicketStatus.CANCELLED,
    });

    await service.readyItem(user as never, 'kitchen', 'ticket-1', 'item-1');

    expect(tx.kitchenTicket.update).not.toHaveBeenCalled();
    // A recontagem nem roda: era ela que escrevia o READY.
    expect(tx.orderItem.findMany).not.toHaveBeenCalled();
    expect(realtime.emitToBranch).not.toHaveBeenCalled();
    // Pronto pelo tempo: o `item_ready` so existe quando algo mudou.
    expect(auditLog.create).not.toHaveBeenCalled();
  });

  /**
   * O caso mais frequente do passe, e o unico que nao tinha guarda nenhuma
   * sobre o ITEM. O `updateMany` ja filtrava status, entao a linha nao era
   * reescrita — mas o evento de dominio saia INCONDICIONALMENTE, e
   * `appendWithin` nao tem dedupe: cada repeticao virava um EventStoreEntry e
   * um OutboxEvent que PUBLICA. Com fila offline, replay deixa de ser excecao.
   */
  it('readyItem nao reemite evento para item que ja estava pronto', async () => {
    let statusEscritoNoTicket: KitchenTicketStatus | undefined;
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'ticket-1' }]),
      kitchenTicket: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'ticket-1',
          orderId: 'order-1',
          status: KitchenTicketStatus.IN_PREPARATION,
          startedAt: new Date(),
          order: { tableSessionId: 'sessao-1' },
          kitchenStation: { name: 'Cozinha' },
          items: [
            {
              orderItemId: 'item-1',
              orderItem: { id: 'item-1', status: OrderItemStatus.READY },
            },
          ],
        }),
        update: jest.fn((args: { data?: { status?: KitchenTicketStatus } }) => {
          statusEscritoNoTicket = args.data?.status;
        }),
      },
      orderItem: {
        updateMany: jest.fn(),
        findMany: jest
          .fn()
          .mockResolvedValue([{ status: OrderItemStatus.READY }]),
      },
    };
    const { service } = build(tx);
    const emit = jest
      .spyOn(
        service as unknown as { emitItemsBatch: () => Promise<void> },
        'emitItemsBatch',
      )
      .mockResolvedValue(undefined);
    jest
      .spyOn(
        service as unknown as { recalculateOrderStatus: () => Promise<void> },
        'recalculateOrderStatus',
      )
      .mockResolvedValue(undefined);
    jest
      .spyOn(
        service as unknown as { findOne: () => Promise<unknown> },
        'findOne',
      )
      .mockResolvedValue({ id: 'ticket-1' });

    await service.readyItem(user as never, 'kitchen', 'ticket-1', 'item-1');

    // Nem evento, nem reescrita da linha do item.
    expect(emit).not.toHaveBeenCalled();
    expect(tx.orderItem.updateMany).not.toHaveBeenCalled();

    // MAS a recontagem rodou: e ela que cura um ticket preso em preparo com
    // todos os itens prontos. Um `return` cedo mataria essa cura junto com o
    // evento duplicado — e este teste existe para impedir essa "simplificacao".
    expect(tx.orderItem.findMany).toHaveBeenCalled();
    // O dublê REGISTRA em vez de a assercao inspecionar `.mock`: ler
    // `.mock.calls` de um `jest.fn()` solto devolve `any`, e `any` entra no
    // orcamento de lint como acesso inseguro. O teto so desce — divida nova
    // nao pode nascer de um teste.
    expect(statusEscritoNoTicket).toBe(KitchenTicketStatus.READY);
  });

  it('readyItem ainda emite normalmente para item que NAO estava pronto', async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'ticket-1' }]),
      kitchenTicket: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'ticket-1',
          orderId: 'order-1',
          status: KitchenTicketStatus.IN_PREPARATION,
          startedAt: new Date(),
          order: { tableSessionId: 'sessao-1' },
          kitchenStation: { name: 'Cozinha' },
          items: [
            {
              orderItemId: 'item-1',
              orderItem: {
                id: 'item-1',
                status: OrderItemStatus.IN_PREPARATION,
              },
            },
          ],
        }),
        update: jest.fn(),
      },
      orderItem: {
        updateMany: jest.fn(),
        findMany: jest
          .fn()
          .mockResolvedValue([{ status: OrderItemStatus.READY }]),
      },
    };
    const { service } = build(tx);
    const emit = jest
      .spyOn(
        service as unknown as { emitItemsBatch: () => Promise<void> },
        'emitItemsBatch',
      )
      .mockResolvedValue(undefined);
    jest
      .spyOn(
        service as unknown as { recalculateOrderStatus: () => Promise<void> },
        'recalculateOrderStatus',
      )
      .mockResolvedValue(undefined);
    jest
      .spyOn(
        service as unknown as { findOne: () => Promise<unknown> },
        'findOne',
      )
      .mockResolvedValue({ id: 'ticket-1' });

    await service.readyItem(user as never, 'kitchen', 'ticket-1', 'item-1');

    expect(emit).toHaveBeenCalledTimes(1);
    expect(tx.orderItem.updateMany).toHaveBeenCalledTimes(1);
  });

  it('replaying a ready item on a READY ticket preserves its timestamp without writes or realtime', async () => {
    const readyAt = new Date('2026-10-16T12:00:00Z');
    const ticket = {
      id: 'ticket-1',
      status: KitchenTicketStatus.READY,
      readyAt,
      items: [
        {
          orderItemId: 'item-1',
          orderItem: { status: OrderItemStatus.READY },
        },
      ],
    };
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'ticket-1' }]),
      kitchenTicket: {
        findFirst: jest.fn().mockResolvedValue(ticket),
        update: jest.fn(),
      },
      orderItem: { findMany: jest.fn(), updateMany: jest.fn() },
    };
    const { service, realtime, auditLog } = build(tx, ticket);

    await expect(
      service.readyItem(user as never, 'kitchen', 'ticket-1', 'item-1'),
    ).resolves.toMatchObject({ readyAt });

    expect(tx.kitchenTicket.update).not.toHaveBeenCalled();
    expect(tx.orderItem.findMany).not.toHaveBeenCalled();
    expect(tx.orderItem.updateMany).not.toHaveBeenCalled();
    expect(realtime.emitToBranch).not.toHaveBeenCalled();
    // O replay nao deixa trilha: `${scope}.item_ready` e so para o que mudou.
    expect(auditLog.create).not.toHaveBeenCalled();
  });
});

describe('KitchenService bounded mutation reads', () => {
  const user = { sub: 'user-1', tenantId: 'tenant-1', branchId: 'branch-1' };

  function build() {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'ticket-1' }]),
      kitchenTicket: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'ticket-1',
          orderId: 'order-1',
          kitchenStationId: 'station-1',
          status: KitchenTicketStatus.OPEN,
          kitchenStation: { name: 'Bar' },
          order: {
            tableSessionId: null,
            origin: OrderOrigin.INTERNAL,
            channel: OrderChannel.DINE_IN,
            delivery: null,
          },
          items: [{ orderItemId: 'item-1' }],
        }),
        update: jest.fn().mockResolvedValue({ id: 'ticket-1' }),
      },
      orderItem: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      order: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'order-1',
          tenantId: user.tenantId,
          branchId: user.branchId,
          tableSessionId: null,
          status: OrderStatus.PARTIALLY_READY,
          items: [
            { status: OrderItemStatus.IN_PREPARATION },
            { status: OrderItemStatus.READY },
          ],
        }),
        update: jest.fn().mockResolvedValue({ id: 'order-1' }),
      },
      tableSession: { findUnique: jest.fn() },
      restaurantTable: {
        update: jest.fn().mockResolvedValue({ id: 'table-1' }),
      },
      tableStatusHistory: { create: jest.fn() },
      tableSessionEvent: { create: jest.fn() },
    };
    const prisma = {
      $transaction: jest.fn((callback: (client: typeof tx) => unknown) =>
        callback(tx),
      ),
      kitchenTicket: {
        findFirst: jest.fn().mockResolvedValue({ id: 'ticket-1' }),
      },
    };
    const events = { appendWithin: jest.fn() };
    const service = new KitchenService(
      prisma as never,
      { create: jest.fn() } as never,
      { emitToBranch: jest.fn() } as never,
      {
        consumeOrderItemsAtTiming: jest.fn().mockResolvedValue([]),
        auditConsumption: jest.fn(),
      } as never,
      events as never,
    );
    return { tx, prisma, events, service };
  }

  it('starting bar preparation preserves an order already partly ready in another station', async () => {
    const { tx, events, service } = build();

    await service.startTicket(user as never, 'bar', 'ticket-1', {});

    expect(tx.order.update).not.toHaveBeenCalled();
    expect(events.appendWithin).not.toHaveBeenCalled();
    expect(tx.kitchenTicket.update).toHaveBeenCalledWith({
      where: { id: 'ticket-1' },
      data: {
        status: KitchenTicketStatus.IN_PREPARATION,
        startedAt: expect.any(Date) as unknown,
      },
    });
    expect(tx.kitchenTicket.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        include: {
          kitchenStation: { select: { name: true } },
          order: {
            select: {
              tableSessionId: true,
              origin: true,
              channel: true,
              delivery: { select: { status: true } },
            },
          },
          items: {
            select: {
              orderItemId: true,
              orderItem: { select: { status: true } },
            },
          },
        },
      }),
    );
  });

  it('starting the first ticket also advances the durable order projection', async () => {
    const { tx, events, service } = build();
    tx.order.findUnique.mockResolvedValue({
      id: 'order-1',
      tenantId: user.tenantId,
      branchId: user.branchId,
      tableSessionId: null,
      status: OrderStatus.SENT,
      items: [{ status: OrderItemStatus.IN_PREPARATION }],
    });

    await service.startTicket(user as never, 'bar', 'ticket-1', {});

    expect(tx.order.update).toHaveBeenCalledWith({
      where: { id: 'order-1' },
      data: { status: OrderStatus.IN_PREPARATION },
    });
    expect(events.appendWithin).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        eventType: 'order.status.changed',
        payload: {
          orderId: 'order-1',
          fromStatus: OrderStatus.SENT,
          status: OrderStatus.IN_PREPARATION,
        },
      }),
    );
  });

  it.each([
    { remaining: true, bill: BillStatus.OPEN, expected: null },
    { remaining: false, bill: BillStatus.OPEN, expected: TableStatus.OCCUPIED },
    {
      remaining: false,
      bill: BillStatus.PARTIALLY_PAID,
      expected: TableStatus.WAITING_PAYMENT,
    },
  ])(
    'delivery recalculates table state from a bounded existence query: %j',
    async ({ remaining, bill, expected }) => {
      const { tx, service } = build();
      tx.kitchenTicket.findFirst.mockResolvedValue({
        id: 'ticket-1',
        orderId: 'order-1',
        kitchenStationId: 'station-1',
        status: KitchenTicketStatus.READY,
        kitchenStation: { name: 'Bar' },
        order: {
          tableSessionId: 'session-1',
          origin: OrderOrigin.INTERNAL,
          channel: OrderChannel.DINE_IN,
          delivery: null,
        },
        items: [{ orderItemId: 'item-1' }],
      });
      tx.tableSession.findUnique.mockResolvedValue({
        table: {
          id: 'table-1',
          status: TableStatus.ORDER_IN_PROGRESS,
          currentSessionId: 'session-1',
        },
        bill: { status: bill },
        orders: remaining ? [{ id: 'order-2' }] : [],
      });

      await service.deliverTicket(user as never, 'bar', 'ticket-1', {});

      expect(tx.tableSession.findUnique).toHaveBeenCalledWith({
        where: { id: 'session-1' },
        select: {
          table: { select: { id: true, status: true, currentSessionId: true } },
          bill: { select: { status: true } },
          orders: {
            where: {
              status: { not: OrderStatus.CANCELLED },
              items: {
                some: {
                  status: {
                    in: [
                      OrderItemStatus.QUEUED,
                      OrderItemStatus.SENT,
                      OrderItemStatus.IN_PREPARATION,
                      OrderItemStatus.READY,
                    ],
                  },
                },
              },
            },
            select: { id: true },
            take: 1,
          },
        },
      });
      if (expected) {
        expect(tx.restaurantTable.update).toHaveBeenCalledWith({
          where: { id: 'table-1' },
          data: { status: expected },
        });
      } else {
        expect(tx.restaurantTable.update).not.toHaveBeenCalled();
      }
    },
  );
});

/**
 * O PASSE NAO CONCLUI PEDIDO DE CANAL — homologacao do iFood, 11/09/2026.
 *
 * O pedido 6374 (iFood, ENTREGA propria, imediato) foi aceito, a cozinha marcou
 * pronto e tocou "Entregue ao salao". `deliverTicket` gravou comanda, itens e
 * pedido DELIVERED sem olhar de onde o pedido veio; o detalhe escondeu "Saiu
 * para entrega" e o diario do parceiro ficou sem DISPATCH_ORDER. O mesmo com
 * 6230 e 7936.
 *
 * A regra do dono: pedido do iFood e pedido de entrega da loja publica vao ate
 * PRONTO no passe. Estes testes travam a recusa (409 com codigo proprio e NADA
 * escrito) e travam o outro lado com o mesmo peso: o salao entrega como sempre.
 */
describe('KitchenService: o passe nao conclui pedido de canal', () => {
  const user = {
    sub: 'cozinheiro-1',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
  };

  function ticketPronto(
    order: Record<string, unknown>,
    status: KitchenTicketStatus = KitchenTicketStatus.READY,
  ) {
    return {
      id: 'ticket-1',
      status,
      orderId: 'order-1',
      kitchenStationId: 'station-1',
      kitchenStation: { name: 'Cozinha' },
      items: [{ orderItemId: 'item-1' }],
      order: { tableSessionId: null, delivery: null, ...order },
    };
  }

  function build(ticket: unknown) {
    // O dublê REGISTRA cada escrita em vez de a assercao ler `.mock.calls`:
    // ler `.mock.calls` de um `jest.fn()` solto devolve `any`, e `any` conta
    // no orcamento de lint.
    const escritas: string[] = [];
    // A CONSULTA tambem vira registro. A guarda depende do que o `include`
    // traz, e os casos acima injetam `delivery` na mao: um `ticketInclude` sem
    // a corrida passava por todos eles. Ver o ultimo teste deste bloco.
    const consultas: Array<{ include?: unknown }> = [];
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'ticket-1' }]),
      kitchenTicket: {
        findFirst: jest.fn((args: { include?: unknown }) => {
          consultas.push(args);
          return Promise.resolve(ticket);
        }),
        update: jest.fn((args: { data: { status: KitchenTicketStatus } }) => {
          escritas.push(`ticket:${args.data.status}`);
          return Promise.resolve({ id: 'ticket-1', status: args.data.status });
        }),
      },
      orderItem: {
        updateMany: jest.fn((args: { data: { status: OrderItemStatus } }) => {
          escritas.push(`itens:${args.data.status}`);
          return Promise.resolve({ count: 1 });
        }),
      },
    };
    const prisma = {
      $transaction: jest
        .fn()
        .mockImplementation(
          (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
        ),
    };
    const auditLog = { create: jest.fn() };
    const realtime = { emitToBranch: jest.fn() };
    const stock = {
      consumeOrderItemsAtTiming: jest.fn().mockResolvedValue([]),
      auditConsumption: jest.fn(),
    };
    const service = new KitchenService(
      prisma as never,
      auditLog as never,
      realtime as never,
      stock as never,
    );
    // O caminho feliz atravessa helpers que escrevem em outras tabelas (evento
    // de dominio, recontagem do pedido e da mesa, linha do tempo). Cada um tem
    // prova propria; aqui a recontagem do PEDIDO vira registro, porque e ela
    // que grava o Order DELIVERED que escondeu o despacho do 6374.
    jest
      .spyOn(
        service as unknown as { emitItemsBatch: () => Promise<void> },
        'emitItemsBatch',
      )
      .mockResolvedValue(undefined);
    jest
      .spyOn(
        service as unknown as { recalculateOrderStatus: () => Promise<void> },
        'recalculateOrderStatus',
      )
      .mockImplementation(() => {
        escritas.push('pedido:recontado');
        return Promise.resolve();
      });
    jest
      .spyOn(
        service as unknown as {
          recalculateSessionTableStatus: () => Promise<null>;
        },
        'recalculateSessionTableStatus',
      )
      .mockResolvedValue(null);
    jest
      .spyOn(
        service as unknown as { createTimelineEvent: () => Promise<void> },
        'createTimelineEvent',
      )
      .mockResolvedValue(undefined);
    jest
      .spyOn(service, 'findOne')
      .mockResolvedValue({ id: 'ticket-1' } as never);
    return { service, tx, stock, escritas, consultas, auditLog, realtime };
  }

  const recusados: Array<[string, Record<string, unknown>, string]> = [
    [
      'iFood entrega propria (o pedido 6374)',
      { origin: OrderOrigin.IFOOD, channel: OrderChannel.DELIVERY },
      'CHANNEL_OWNS_CONCLUSION',
    ],
    [
      'iFood retirada',
      { origin: OrderOrigin.IFOOD, channel: OrderChannel.TAKEAWAY },
      'CHANNEL_OWNS_CONCLUSION',
    ],
    [
      'iFood consumo no local',
      { origin: OrderOrigin.IFOOD, channel: OrderChannel.DINE_IN },
      'CHANNEL_OWNS_CONCLUSION',
    ],
    [
      'loja publica entrega com corrida pendente',
      {
        origin: OrderOrigin.PUBLIC_LINK,
        channel: OrderChannel.DELIVERY,
        delivery: { status: DeliveryStatus.PENDING },
      },
      'ROUTE_OWNS_CONCLUSION',
    ],
    [
      'loja publica entrega com corrida ja em rota',
      {
        origin: OrderOrigin.PUBLIC_LINK,
        channel: OrderChannel.DELIVERY,
        delivery: { status: DeliveryStatus.DISPATCHED },
      },
      'ROUTE_OWNS_CONCLUSION',
    ],
  ];

  it.each(recusados)(
    '%s: o passe recusa com 409 KITCHEN_DELIVER_CHANNEL_ORDER e nao muda ticket, itens nem pedido',
    async (_caso, order, veredito) => {
      const { service, tx, stock, escritas, auditLog, realtime } = build(
        ticketPronto(order),
      );

      const tentativa = service.deliverTicket(
        user as never,
        'kitchen',
        'ticket-1',
        {},
      );

      await expect(tentativa).rejects.toBeInstanceOf(ConflictException);
      await expect(tentativa).rejects.toMatchObject({
        response: { code: 'KITCHEN_DELIVER_CHANNEL_ORDER', verdict: veredito },
      });
      // Nada escrito: nem comanda, nem itens, nem recontagem do pedido.
      expect(escritas).toEqual([]);
      expect(tx.kitchenTicket.update).not.toHaveBeenCalled();
      expect(tx.orderItem.updateMany).not.toHaveBeenCalled();
      expect(stock.consumeOrderItemsAtTiming).not.toHaveBeenCalled();
      expect(auditLog.create).not.toHaveBeenCalled();
      expect(realtime.emitToBranch).not.toHaveBeenCalled();
    },
  );

  it('a recusa do pedido da loja com corrida diz quem conclui desde a V3: o "Entreguei" do entregador', async () => {
    const { service } = build(
      ticketPronto({
        origin: OrderOrigin.PUBLIC_LINK,
        channel: OrderChannel.DELIVERY,
        delivery: { status: DeliveryStatus.DISPATCHED },
      }),
    );
    await expect(
      service.deliverTicket(user as never, 'kitchen', 'ticket-1', {}),
    ).rejects.toMatchObject({
      response: {
        code: 'KITCHEN_DELIVER_CHANNEL_ORDER',
        verdict: 'ROUTE_OWNS_CONCLUSION',
        message: expect.stringContaining(
          'Quem conclui e o "Entreguei" do entregador',
        ) as unknown,
      },
    });
  });

  it('a guarda vale para o bar e para a rota da mesa: as tres rotas convergem aqui', async () => {
    const bar = build(
      ticketPronto({
        origin: OrderOrigin.IFOOD,
        channel: OrderChannel.DELIVERY,
      }),
    );
    await expect(
      bar.service.deliverTicket(user as never, 'bar', 'ticket-1', {}),
    ).rejects.toMatchObject({
      response: { code: 'KITCHEN_DELIVER_CHANNEL_ORDER' },
    });
    expect(bar.escritas).toEqual([]);

    const mesa = build(
      ticketPronto({
        origin: OrderOrigin.PUBLIC_LINK,
        channel: OrderChannel.DELIVERY,
        delivery: { status: DeliveryStatus.ASSIGNED },
        tableSessionId: 'sessao-1',
      }),
    );
    await expect(
      mesa.service.deliverTicket(
        user as never,
        'kitchen',
        'ticket-1',
        {},
        'sessao-1',
      ),
    ).rejects.toMatchObject({
      response: { code: 'KITCHEN_DELIVER_CHANNEL_ORDER' },
    });
    expect(mesa.escritas).toEqual([]);
  });

  it('a guarda le a corrida da CONSULTA que producao executa, nao so da tabela', async () => {
    // Tirar `delivery: { select: { status: true } }` do `ticketInclude` deixava
    // este bloco inteiro verde — e em producao o pedido da loja com corrida
    // chegaria aqui SEM a corrida, viraria CUSTOMER_HANDOFF e o passe gravaria
    // "Entregue ao cliente" com o entregador ainda na loja. `delivery` virou
    // obrigatorio em `PassReleaseOrder` (o tsc recusa o include sem ele) e esta
    // assercao trava a consulta minima usada durante a transacao.
    const { service, consultas } = build(
      ticketPronto({
        origin: OrderOrigin.PUBLIC_LINK,
        channel: OrderChannel.DELIVERY,
        delivery: { status: DeliveryStatus.PENDING },
      }),
    );

    await expect(
      service.deliverTicket(user as never, 'kitchen', 'ticket-1', {}),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(consultas[0]).toMatchObject({
      include: {
        order: {
          select: {
            origin: true,
            channel: true,
            delivery: { select: { status: true } },
          },
        },
      },
    });
  });

  it('reenvio de uma entrega JA gravada (a fila offline do 6374) continua sucesso vazio', async () => {
    const { service, escritas } = build(
      ticketPronto(
        { origin: OrderOrigin.IFOOD, channel: OrderChannel.DELIVERY },
        KitchenTicketStatus.DELIVERED,
      ),
    );

    await expect(
      service.deliverTicket(user as never, 'kitchen', 'ticket-1', {}),
    ).resolves.toEqual({ id: 'ticket-1' });
    expect(escritas).toEqual([]);
  });

  const entregues: Array<
    [string, Record<string, unknown>, string | undefined]
  > = [
    [
      'mesa do salao pelo garcom (com sessao)',
      {
        origin: OrderOrigin.INTERNAL,
        channel: OrderChannel.DINE_IN,
        tableSessionId: 'sessao-1',
      },
      'sessao-1',
    ],
    [
      'mesa do salao pelo passe do KDS',
      {
        origin: OrderOrigin.INTERNAL,
        channel: OrderChannel.DINE_IN,
        tableSessionId: 'sessao-1',
      },
      undefined,
    ],
    [
      'balcao',
      { origin: OrderOrigin.INTERNAL, channel: OrderChannel.COUNTER },
      undefined,
    ],
    [
      'entrega interna (telefone), fora da regra do dono',
      {
        origin: OrderOrigin.INTERNAL,
        channel: OrderChannel.DELIVERY,
        delivery: { status: DeliveryStatus.PENDING },
      },
      undefined,
    ],
    [
      'loja publica retirada (o passe e o unico gatilho)',
      { origin: OrderOrigin.PUBLIC_LINK, channel: OrderChannel.TAKEAWAY },
      undefined,
    ],
    [
      'loja publica entrega SEM corrida (ninguem mais conclui)',
      {
        origin: OrderOrigin.PUBLIC_LINK,
        channel: OrderChannel.DELIVERY,
        delivery: null,
      },
      undefined,
    ],
  ];

  it.each(entregues)(
    '%s: o passe entrega como sempre',
    async (_caso, order, sessao) => {
      const { service, escritas, stock } = build(ticketPronto(order));

      await service.deliverTicket(
        user as never,
        'kitchen',
        'ticket-1',
        {},
        sessao,
      );

      expect(escritas).toEqual([
        'ticket:DELIVERED',
        'itens:DELIVERED',
        'pedido:recontado',
      ]);
      expect(stock.consumeOrderItemsAtTiming).toHaveBeenCalledWith(
        expect.anything(),
        user,
        ['item-1'],
        'ON_ITEM_DELIVERED',
      );
    },
  );
});

/**
 * O ITEM QUE NUNCA PASSA PELA COZINHA NAO SEGURA O PRONTO (15/11/2026).
 *
 * Pedido de canal com uma pizza na praca e um item de produto SERVICE sem
 * praca: todo item de canal nasce SENT, e nenhuma comanda alcanca o servico.
 * Ate aqui o recalculo exigia TODO item ativo pronto, o pedido ficava
 * PARTIALLY_READY para sempre, a Central recusava a saida e o "Saiu para
 * entrega" sumia. O pedido interno nao muda: la o servico sem praca ja nasce
 * DELIVERED no envio.
 */
describe('KitchenService: o pronto do pedido nao espera quem nao passa pela cozinha', () => {
  type ItemLido = {
    status: OrderItemStatus;
    kitchenStationId: string | null;
    product: { type: ProductType };
  };

  const pizza = (status: OrderItemStatus): ItemLido => ({
    status,
    kitchenStationId: 'station-cozinha',
    product: { type: ProductType.SIMPLE },
  });
  const servicoSemPraca = (status: OrderItemStatus): ItemLido => ({
    status,
    kitchenStationId: null,
    product: { type: ProductType.SERVICE },
  });
  /** Sem praca so porque a filial estava sem nenhuma ativa (UNROUTED). */
  const semPracaQueNaoEServico = (status: OrderItemStatus): ItemLido => ({
    status,
    kitchenStationId: null,
    product: { type: ProductType.SIMPLE },
  });

  function recalcular(status: OrderStatus, items: ItemLido[]) {
    const tx = {
      order: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'order-1',
          tenantId: 'tenant-1',
          branchId: 'branch-1',
          tableSessionId: null,
          status,
          items,
        }),
        update: jest.fn().mockResolvedValue({ id: 'order-1' }),
      },
    };
    const service = new KitchenService(
      {} as never,
      { create: jest.fn() } as never,
      { emitToBranch: jest.fn() } as never,
      {} as never,
      { appendWithin: jest.fn() } as never,
    );
    const privado = service as unknown as {
      recalculateOrderStatus: (
        client: typeof tx,
        orderId: string,
      ) => Promise<unknown>;
    };
    return { tx, run: () => privado.recalculateOrderStatus(tx, 'order-1') };
  }

  /** O status que o recalculo gravou no pedido, ou `null` se nao gravou. */
  async function statusGravado(status: OrderStatus, items: ItemLido[]) {
    const { tx, run } = recalcular(status, items);
    await run();
    const calls = tx.order.update.mock.calls as Array<
      [{ data: { status: OrderStatus } }]
    >;
    return calls.length === 0 ? null : calls[0][0].data.status;
  }

  /** A regra de ANTES, copiada para a prova: todo item ativo contava. */
  function regraDeAntes(atual: OrderStatus, items: ItemLido[]) {
    const ativos = items.filter(
      (item) => item.status !== OrderItemStatus.CANCELLED,
    );
    if (ativos.length === 0) return null;
    const pronto = (status: OrderItemStatus) =>
      status === OrderItemStatus.READY || status === OrderItemStatus.DELIVERED;
    let proximo = atual;
    if (ativos.every((item) => item.status === OrderItemStatus.DELIVERED)) {
      proximo = OrderStatus.DELIVERED;
    } else if (ativos.every((item) => pronto(item.status))) {
      proximo = OrderStatus.READY;
    } else if (ativos.some((item) => pronto(item.status))) {
      proximo = OrderStatus.PARTIALLY_READY;
    } else if (
      ativos.some((item) => item.status === OrderItemStatus.IN_PREPARATION)
    ) {
      proximo = OrderStatus.IN_PREPARATION;
    }
    return proximo === atual ? null : proximo;
  }

  it('le a praca e o tipo do produto de cada item', async () => {
    const { tx, run } = recalcular(OrderStatus.SENT, [
      pizza(OrderItemStatus.SENT),
    ]);
    await run();
    expect(tx.order.findUnique).toHaveBeenCalledWith({
      where: { id: 'order-1' },
      select: expect.objectContaining({
        items: {
          select: {
            status: true,
            kitchenStationId: true,
            product: { select: { type: true } },
          },
        },
      }) as unknown,
    });
  });

  it.each([OrderStatus.IN_PREPARATION, OrderStatus.PARTIALLY_READY])(
    'pedido de canal %s: pizza pronta e servico sem praca ainda SENT, o pedido fica PRONTO',
    async (atual) => {
      await expect(
        statusGravado(atual, [
          pizza(OrderItemStatus.READY),
          servicoSemPraca(OrderItemStatus.SENT),
        ]),
      ).resolves.toBe(OrderStatus.READY);
    },
  );

  it('item sem praca que nao e SERVICE (pedido encalhado) segura o pedido: PARTIALLY_READY', async () => {
    await expect(
      statusGravado(OrderStatus.IN_PREPARATION, [
        pizza(OrderItemStatus.READY),
        semPracaQueNaoEServico(OrderItemStatus.SENT),
      ]),
    ).resolves.toBe(OrderStatus.PARTIALLY_READY);
  });

  it('servico COM praca passa pela cozinha e segura o pedido', async () => {
    await expect(
      statusGravado(OrderStatus.IN_PREPARATION, [
        pizza(OrderItemStatus.READY),
        {
          status: OrderItemStatus.SENT,
          kitchenStationId: 'station-bar',
          product: { type: ProductType.SERVICE },
        },
      ]),
    ).resolves.toBe(OrderStatus.PARTIALLY_READY);
  });

  it('so servico sem praca: nada da cozinha ficou pronto, o pedido nao vira PRONTO', async () => {
    await expect(
      statusGravado(OrderStatus.SENT, [servicoSemPraca(OrderItemStatus.SENT)]),
    ).resolves.toBeNull();
  });

  it('ENTREGUE continua exigindo todo item entregue: o servico SENT segura so o DELIVERED', async () => {
    await expect(
      statusGravado(OrderStatus.READY, [
        pizza(OrderItemStatus.DELIVERED),
        servicoSemPraca(OrderItemStatus.SENT),
      ]),
    ).resolves.toBeNull();
  });

  it('pedido interno (o servico sem praca nasce DELIVERED): o mesmo status de antes em toda combinacao', async () => {
    const statuses = [
      OrderItemStatus.SENT,
      OrderItemStatus.IN_PREPARATION,
      OrderItemStatus.READY,
      OrderItemStatus.DELIVERED,
      OrderItemStatus.CANCELLED,
    ];
    const atuais = [
      OrderStatus.SENT,
      OrderStatus.IN_PREPARATION,
      OrderStatus.PARTIALLY_READY,
      OrderStatus.READY,
    ];
    let casos = 0;
    for (const primeira of statuses) {
      for (const segunda of statuses) {
        for (const servico of [
          OrderItemStatus.DELIVERED,
          OrderItemStatus.CANCELLED,
        ]) {
          for (const atual of atuais) {
            const items = [pizza(primeira), pizza(segunda)];
            items.push(servicoSemPraca(servico));
            const caso = { atual, primeira, segunda, servico };
            expect({
              ...caso,
              status: await statusGravado(atual, items),
            }).toEqual({ ...caso, status: regraDeAntes(atual, items) });
            casos += 1;
          }
        }
      }
    }
    expect(casos).toBe(200);
  });
});

/**
 * AS OPCOES DA COMANDA NA ORDEM DO CARDAPIO, SEM OS CAMPOS DE APOIO
 * (15/11/2026).
 *
 * O banco devolve as opcoes na ordem do uuid (nascem com o mesmo
 * `createdAt`), e a tela da cozinha mostrava a 2a pizza antes da 1a. A
 * leitura pede os passos do produto e a posicao de cada opcao so para
 * ordenar, e os TIRA da resposta: o contrato e `KitchenTicketOrderItem`
 * (apps/web/src/lib/api.ts), sem `product.modifierGroups` e sem `modifier`
 * nem `createdAt` nas opcoes. Dentro do passo da 2a pizza a Marguerita
 * (posicao 6) vem antes da Mucarela (posicao 4) no banco: quem decide e o
 * `sortOrder`, nem o uuid nem o nome.
 */
describe('KitchenService: opcoes da comanda na ordem do cardapio', () => {
  const user = { sub: 'user-1', tenantId: 'tenant-1', branchId: 'branch-1' };
  const MESMA_HORA = new Date('2026-11-14T23:34:00.000Z');
  const grupoDe: Record<string, string> = {
    'primeira-sabores': '1a pizza classica - sabores',
    'primeira-borda': '1a pizza classica - borda',
    'segunda-sabores': '2a pizza classica - sabores',
  };

  /** A opcao como `ticketInclude` a le: o contrato mais a posicao e a data. */
  function opcao(id: string, nome: string, grupo: string, posicao: number) {
    return {
      id,
      modifierId: `mod-${id}`,
      groupNameSnapshot: grupoDe[grupo],
      nameSnapshot: nome,
      priceCents: 0,
      quantity: 1,
      createdAt: MESMA_HORA,
      modifier: { modifierGroupId: grupo, sortOrder: posicao },
    };
  }

  /** A comanda como o banco a devolve: opcoes na ordem do uuid. */
  function comandaDoBanco() {
    return {
      id: 'ticket-1',
      orderId: 'order-1',
      kitchenStationId: 'station-1',
      status: KitchenTicketStatus.IN_PREPARATION,
      priority: 0,
      order: { id: 'order-1', session: null },
      items: [
        {
          id: 'linha-1',
          kitchenTicketId: 'ticket-1',
          orderItemId: 'item-pizza',
          orderItem: {
            id: 'item-pizza',
            orderId: 'order-1',
            productId: 'pizza-2',
            quantity: 1,
            status: OrderItemStatus.IN_PREPARATION,
            product: {
              id: 'pizza-2',
              name: '2 Pizzas Classicas',
              preparationTimeMinutes: 20,
              modifierGroups: [
                {
                  id: 'passo-3',
                  modifierGroupId: 'segunda-sabores',
                  sortOrder: 2,
                  createdAt: MESMA_HORA,
                },
                {
                  id: 'passo-1',
                  modifierGroupId: 'primeira-sabores',
                  sortOrder: 0,
                  createdAt: MESMA_HORA,
                },
                {
                  id: 'passo-2',
                  modifierGroupId: 'primeira-borda',
                  sortOrder: 1,
                  createdAt: MESMA_HORA,
                },
              ],
            },
            modifiers: [
              opcao('0a', 'Marguerita', 'segunda-sabores', 6),
              opcao('1b', 'Sem borda', 'primeira-borda', 2),
              opcao('2c', 'Cala Catu', 'primeira-sabores', 2),
              opcao('3d', 'Muçarela', 'segunda-sabores', 4),
            ],
          },
        },
      ],
    };
  }

  const ORDEM_DO_CARDAPIO = [
    'Cala Catu',
    'Sem borda',
    'Muçarela',
    'Marguerita',
  ];

  function createService() {
    const prisma = {
      kitchenTicket: {
        findMany: jest.fn(() => Promise.resolve([comandaDoBanco()])),
        findFirst: jest.fn(() => Promise.resolve(comandaDoBanco())),
      },
      user: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const service = new KitchenService(
      prisma as never,
      { create: jest.fn() } as never,
      {} as never,
      {} as never,
    );
    return { prisma, service };
  }

  type PrismaFalso = ReturnType<typeof createService>['prisma'];
  type ItemDaTela = {
    product: Record<string, unknown>;
    modifiers: Array<Record<string, unknown>>;
  };
  /** Um no do argumento de uma chamada, navegavel sem `any`. */
  type No = { [chave: string]: No };

  const leituras: Array<
    [
      string,
      (service: KitchenService) => Promise<unknown>,
      (prisma: PrismaFalso) => jest.Mock,
    ]
  > = [
    [
      'findTickets (fila do KDS)',
      async (service) =>
        (await service.findTickets(user as never, 'kitchen'))[0],
      (prisma) => prisma.kitchenTicket.findMany,
    ],
    [
      'findTickets com historico (lotes)',
      async (service) =>
        (
          await service.findTickets(user as never, 'kitchen', {
            includeFinished: true,
          })
        )[0],
      (prisma) => prisma.kitchenTicket.findMany,
    ],
    [
      'findOne (resposta das acoes do KDS)',
      (service) => service.findOne(user as never, 'kitchen', 'ticket-1'),
      (prisma) => prisma.kitchenTicket.findFirst,
    ],
  ];

  async function ler(
    leitura: (service: KitchenService) => Promise<unknown>,
  ): Promise<{ prisma: PrismaFalso; item: ItemDaTela }> {
    const { prisma, service } = createService();
    const ticket = (await leitura(service)) as {
      items: Array<{ orderItem: ItemDaTela }>;
    };
    return { prisma, item: ticket.items[0].orderItem };
  }

  describe.each(leituras)('%s', (_nome, leitura, consulta) => {
    it('devolve as opcoes na ordem do cardapio, nao na do uuid', async () => {
      const { item } = await ler(leitura);
      expect(item.modifiers.map((option) => option.nameSnapshot)).toEqual(
        ORDEM_DO_CARDAPIO,
      );
    });

    it('nao devolve os campos lidos so para ordenar', async () => {
      const { item } = await ler(leitura);
      expect(Object.keys(item.product).sort()).toEqual([
        'id',
        'name',
        'preparationTimeMinutes',
      ]);
      for (const option of item.modifiers) {
        expect(Object.keys(option).sort()).toEqual([
          'groupNameSnapshot',
          'id',
          'modifierId',
          'nameSnapshot',
          'priceCents',
          'quantity',
        ]);
      }
    });

    it('pede ao banco os passos do produto e a posicao e a data de cada opcao', async () => {
      const { prisma } = await ler(leitura);
      const calls = consulta(prisma).mock.calls as unknown as Array<[No]>;
      const orderItem = calls[calls.length - 1][0].include.items.include
        .orderItem.select as unknown as Record<string, No>;
      expect(orderItem.product.select).toEqual(
        expect.objectContaining(MENU_ORDER_PRODUCT_INCLUDE),
      );
      expect(orderItem.modifiers.select).toEqual(
        expect.objectContaining({
          createdAt: true,
          modifier: { select: { modifierGroupId: true, sortOrder: true } },
        }),
      );
    });
  });
});

/**
 * O NUCLEO DO PRONTO (pronto pelo tempo, 15/11/2026).
 *
 * `readyTicketsWithin` e o unico lugar que leva comanda viva a PRONTA: o KDS
 * (`readyTicket`) e o confirmar da Tela de Tudo passam por ele. Estes testes
 * travam o que ele grava (COMO o pronto foi dado e POR QUEM, sempre o ator
 * efetivo), o escopo da escrita (conta, filial, pedido e status vivo, nunca o
 * id solto), a recusa quando a comanda deixou de estar viva e o fechamento do
 * aviso de atraso na mesma transacao. E o `readyItem`: o ultimo item grava
 * `KITCHEN` e o autor, e a trilha `item_ready` so nasce quando algo mudou.
 */
describe('KitchenService: o nucleo do pronto grava como e por quem', () => {
  const cozinheiro = {
    sub: 'cozinheiro-1',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
  };
  /** Sessao de suporte dentro da conta: quem toca de verdade e o suporte. */
  const suporte = { ...cozinheiro, act: { sub: 'suporte-1' } };
  const ENTRADA = new Date('2026-11-15T19:00:00.000Z');
  const DEVE = new Date('2026-11-15T19:40:00.000Z');
  const PRAZO = new Date('2026-11-15T20:00:00.000Z');
  const VIVAS = {
    in: [KitchenTicketStatus.OPEN, KitchenTicketStatus.IN_PREPARATION],
  };

  type Registro = Record<string, unknown>;
  type Escrita = { where: Registro; data: Registro };

  /** A comanda como o KDS a le depois da trava (`ticketActionInclude`). */
  function comandaTravada(extra: Registro = {}) {
    return {
      id: 'ticket-1',
      orderId: 'order-1',
      kitchenStationId: 'station-1',
      status: KitchenTicketStatus.IN_PREPARATION,
      startedAt: ENTRADA,
      readyDueAt: null,
      readyDeadlineAt: null,
      kitchenStation: { name: 'Cozinha' },
      order: {
        tableSessionId: null,
        origin: OrderOrigin.INTERNAL,
        channel: OrderChannel.TAKEAWAY,
        delivery: null,
      },
      items: [
        {
          orderItemId: 'item-1',
          orderItem: { status: OrderItemStatus.IN_PREPARATION },
        },
      ],
      ...extra,
    };
  }

  /** Uma comanda no formato do nucleo (o que o confirmar entrega a ele). */
  function comandaDoNucleo(
    extra: Pick<ReadyCoreTicket, 'id' | 'scope' | 'readyDueAt'> &
      Partial<ReadyCoreTicket>,
  ): ReadyCoreTicket {
    return {
      orderId: 'order-1',
      kitchenStationId: `station-${extra.scope}`,
      status: KitchenTicketStatus.IN_PREPARATION,
      startedAt: ENTRADA,
      readyDeadlineAt: PRAZO,
      stationName: extra.scope === 'bar' ? 'Bar' : 'Cozinha',
      tableSessionId: null,
      orderItemIds: [`item-${extra.id}`],
      ...extra,
    };
  }

  /*
   * Os dubles REGISTRAM cada chamada em listas tipadas em vez de as
   * assercoes lerem `.mock.calls` (que devolve `any` e conta no orcamento de
   * lint), como no resto deste arquivo.
   */
  function montar(
    opcoes: {
      travada?: Registro;
      claimed?: number;
      vivasRestantes?: number;
      avisosAbertos?: number;
      itensDepois?: OrderItemStatus[];
    } = {},
  ) {
    const comandas: Escrita[] = [];
    const comandasPorId: Escrita[] = [];
    const itens: Escrita[] = [];
    const contagens: Registro[] = [];
    const avisos: Escrita[] = [];
    const trilha: Registro[] = [];
    const trilhaNaTransacao: Registro[] = [];
    const eventos: Registro[] = [];
    const estoque: Array<{ ids: string[]; momento: string }> = [];
    const tempoReal: Array<{ evento: string; dados: unknown }> = [];
    const recontados: string[] = [];
    const travada = comandaTravada(opcoes.travada);
    let escrito: Registro = {};

    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'ticket-1' }]),
      kitchenTicket: {
        // Com `include` e a releitura travada do KDS; sem, e a linha como
        // ficou, lida pelo nucleo para o `after` da trilha.
        findFirst: jest.fn(
          (args: { include?: unknown; where?: { id?: string } }) =>
            Promise.resolve(
              args.include
                ? travada
                : { id: args.where?.id, orderId: 'order-1', ...escrito },
            ),
        ),
        updateMany: jest.fn((args: Escrita) => {
          comandas.push(args);
          escrito = args.data;
          return Promise.resolve({ count: opcoes.claimed ?? 1 });
        }),
        update: jest.fn((args: Escrita) => {
          comandasPorId.push(args);
          return Promise.resolve({ id: 'ticket-1' });
        }),
        count: jest.fn((args: Registro) => {
          contagens.push(args);
          return Promise.resolve(opcoes.vivasRestantes ?? 0);
        }),
      },
      orderItem: {
        updateMany: jest.fn((args: Escrita) => {
          itens.push(args);
          return Promise.resolve({ count: 1 });
        }),
        findMany: jest.fn(() =>
          Promise.resolve(
            (opcoes.itensDepois ?? [OrderItemStatus.READY]).map((status) => ({
              status,
            })),
          ),
        ),
      },
      operationalAlert: {
        updateMany: jest.fn((args: Escrita) => {
          avisos.push(args);
          return Promise.resolve({ count: opcoes.avisosAbertos ?? 1 });
        }),
      },
      branchSettings: { findUnique: jest.fn() },
    };
    const prisma = {
      $transaction: jest.fn(
        (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
      ),
    };
    const auditLog = {
      create: jest.fn((entrada: Registro) => {
        trilha.push(entrada);
        return Promise.resolve();
      }),
      createWithin: jest.fn((_client: unknown, entrada: Registro) => {
        trilhaNaTransacao.push(entrada);
        return Promise.resolve();
      }),
    };
    const realtime = {
      emitToBranch: jest.fn(
        (_tenant: string, _branch: string, evento: string, dados: unknown) => {
          tempoReal.push({ evento, dados });
        },
      ),
    };
    const stock = {
      consumeOrderItemsAtTiming: jest.fn(
        (_client: unknown, _user: unknown, ids: string[], momento: string) => {
          estoque.push({ ids, momento });
          return Promise.resolve([]);
        },
      ),
      auditConsumption: jest.fn(),
    };
    const events = {
      appendWithin: jest.fn((_client: unknown, evento: Registro) => {
        eventos.push(evento);
        return Promise.resolve(null);
      }),
    };
    const service = new KitchenService(
      prisma as never,
      auditLog as never,
      realtime as never,
      stock as never,
      events as never,
    );
    // A recontagem do pedido tem prova propria (bloco "o pronto do pedido nao
    // espera..."); aqui ela so registra QUEM foi recontado.
    jest
      .spyOn(
        service as unknown as {
          recalculateOrderStatus: (
            client: unknown,
            orderId: string,
          ) => Promise<{ status: OrderStatus }>;
        },
        'recalculateOrderStatus',
      )
      .mockImplementation((_client, orderId) => {
        recontados.push(orderId);
        return Promise.resolve({ status: OrderStatus.READY });
      });
    jest.spyOn(service, 'findOne').mockImplementation((_user, _scope, id) =>
      Promise.resolve({
        id,
        orderId: 'order-1',
        kitchenStationId: 'station-1',
        status: KitchenTicketStatus.READY,
        priority: 0,
      } as never),
    );
    return {
      service,
      tx,
      comandas,
      comandasPorId,
      itens,
      contagens,
      avisos,
      trilha,
      trilhaNaTransacao,
      eventos,
      estoque,
      tempoReal,
      recontados,
    };
  }

  it('o pronto do KDS grava KITCHEN e o autor, preso a conta, filial, pedido e status vivo', async () => {
    const m = montar();

    await m.service.readyTicket(cozinheiro as never, 'kitchen', 'ticket-1', {});

    expect(m.comandas).toEqual([
      {
        where: {
          id: 'ticket-1',
          tenantId: 'tenant-1',
          branchId: 'branch-1',
          orderId: 'order-1',
          status: VIVAS,
        },
        data: {
          status: KitchenTicketStatus.READY,
          readyAt: expect.any(Date) as unknown,
          startedAt: ENTRADA,
          readyHow: 'KITCHEN',
          readyById: 'cozinheiro-1',
        },
      },
    ]);
    // A escrita por id solto (sem conta nem filial) saiu do pronto.
    expect(m.comandasPorId).toEqual([]);
    expect(m.itens).toEqual([
      expect.objectContaining({
        where: expect.objectContaining({
          id: { in: ['item-1'] },
          tenantId: 'tenant-1',
          branchId: 'branch-1',
        }) as unknown,
      }),
    ]);
    expect(m.eventos).toEqual([
      expect.objectContaining({
        eventType: 'order.item.ready',
        payload: {
          orderId: 'order-1',
          orderItemIds: ['item-1'],
          status: OrderItemStatus.READY,
          readyHow: 'KITCHEN',
        },
      }),
    ]);
    expect(m.estoque).toEqual([{ ids: ['item-1'], momento: 'ON_ITEM_READY' }]);
    expect(m.recontados).toEqual(['order-1']);
    // No KDS a trilha continua saindo DEPOIS do commit, agora com o como e
    // o quem no `after`.
    expect(m.trilhaNaTransacao).toEqual([]);
    expect(m.trilha).toEqual([
      expect.objectContaining({
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        userId: 'cozinheiro-1',
        action: 'kitchen.ticket_ready',
        entity: 'KitchenTicket',
        entityId: 'ticket-1',
        before: { status: KitchenTicketStatus.IN_PREPARATION },
        after: expect.objectContaining({
          status: KitchenTicketStatus.READY,
          readyHow: 'KITCHEN',
          readyById: 'cozinheiro-1',
        }) as unknown,
        metadata: { readyHow: 'KITCHEN' },
      }),
    ]);
    // Comanda fora do relogio: nem a contagem das vivas nem o aviso.
    expect(m.contagens).toEqual([]);
    expect(m.avisos).toEqual([]);
    expect(m.tempoReal.map((item) => item.evento)).toEqual([
      'kitchen.ticket.ready',
    ]);
  });

  it('na impersonacao grava o ATOR (o suporte), e a trilha guarda quem era o sujeito', async () => {
    const m = montar();

    await m.service.readyTicket(suporte as never, 'bar', 'ticket-1', {});

    expect(m.comandas[0].data).toMatchObject({
      readyHow: 'KITCHEN',
      readyById: 'suporte-1',
    });
    expect(m.trilha).toEqual([
      expect.objectContaining({
        userId: 'suporte-1',
        action: 'bar.ticket_ready',
        after: expect.objectContaining({ readyById: 'suporte-1' }) as unknown,
        metadata: { readyHow: 'KITCHEN', subjectUserId: 'cozinheiro-1' },
      }),
    ]);
  });

  it('count diferente de 1 lanca 409 ORDER_READY_CONCURRENT e nao escreve mais nada', async () => {
    expect(READY_CORE_CONCURRENT).toBe('ORDER_READY_CONCURRENT');
    const m = montar({ claimed: 0 });

    const tentativa = m.service.readyTicket(
      cozinheiro as never,
      'kitchen',
      'ticket-1',
      {},
    );

    await expect(tentativa).rejects.toBeInstanceOf(ConflictException);
    await expect(tentativa).rejects.toMatchObject({
      response: { code: READY_CORE_CONCURRENT },
    });
    expect(m.comandas).toHaveLength(1);
    expect(m.itens).toEqual([]);
    expect(m.eventos).toEqual([]);
    expect(m.estoque).toEqual([]);
    expect(m.recontados).toEqual([]);
    expect(m.avisos).toEqual([]);
    expect(m.trilha).toEqual([]);
    expect(m.trilhaNaTransacao).toEqual([]);
    expect(m.tempoReal).toEqual([]);
  });

  it('o nucleo fecha o aviso de atraso do pedido que ficou sem comanda viva, na transacao', async () => {
    const m = montar({
      travada: { readyDueAt: DEVE, readyDeadlineAt: PRAZO },
    });

    await m.service.readyTicket(cozinheiro as never, 'kitchen', 'ticket-1', {});

    expect(m.contagens).toEqual([
      {
        where: {
          tenantId: 'tenant-1',
          branchId: 'branch-1',
          orderId: 'order-1',
          status: VIVAS,
        },
      },
    ]);
    expect(m.avisos).toEqual([
      {
        where: {
          tenantId: 'tenant-1',
          branchId: 'branch-1',
          type: ORDER_READY_OVERDUE,
          entity: 'Order',
          entityId: 'order-1',
          status: { in: [AlertStatus.OPEN, AlertStatus.ACKNOWLEDGED] },
        },
        data: {
          status: AlertStatus.RESOLVED,
          resolvedAt: expect.any(Date) as unknown,
          autoResolved: true,
          resolvedReason: 'O pedido ficou pronto.',
        },
      },
    ]);
    // A Central fica sabendo depois do commit, pelo mesmo par de eventos de
    // `OperationalAlertsService.resolveByReference`.
    expect(m.tempoReal).toEqual([
      { evento: 'kitchen.ticket.ready', dados: expect.anything() as unknown },
      {
        evento: 'operational_alert.resolved',
        dados: { entity: 'Order', entityId: 'order-1' },
      },
      { evento: 'operational_alert.summary_updated', dados: {} },
    ]);
  });

  it('com outra comanda viva o aviso fica: quem decide se ele ainda vale e o vigia', async () => {
    const m = montar({
      travada: { readyDueAt: DEVE, readyDeadlineAt: PRAZO },
      vivasRestantes: 1,
    });

    await m.service.readyTicket(cozinheiro as never, 'kitchen', 'ticket-1', {});

    expect(m.contagens).toHaveLength(1);
    expect(m.avisos).toEqual([]);
    expect(m.tempoReal.map((item) => item.evento)).toEqual([
      'kitchen.ticket.ready',
    ]);
  });

  it('sem aviso aberto nada e anunciado a Central', async () => {
    const m = montar({
      travada: { readyDueAt: DEVE, readyDeadlineAt: PRAZO },
      avisosAbertos: 0,
    });

    await m.service.readyTicket(cozinheiro as never, 'kitchen', 'ticket-1', {});

    expect(m.avisos).toHaveLength(1);
    expect(m.tempoReal.map((item) => item.evento)).toEqual([
      'kitchen.ticket.ready',
    ]);
  });

  it('o confirmar: varias comandas, o relogio do servidor decide o readyHow e a trilha fica na transacao', async () => {
    const m = montar();
    const agora = DEVE;

    const resultado = await m.service.readyTicketsWithin(
      m.tx as never,
      cozinheiro as never,
      {
        tickets: [
          comandaDoNucleo({
            id: 'ticket-1',
            scope: 'kitchen',
            readyDueAt: DEVE,
          }),
          comandaDoNucleo({
            id: 'ticket-2',
            scope: 'bar',
            readyDueAt: new Date('2026-11-15T19:45:00.000Z'),
            orderItemIds: ['item-ticket-2', 'item-ticket-2'],
          }),
          // A mesma comanda duas vezes: o nucleo grava uma so.
          comandaDoNucleo({
            id: 'ticket-1',
            scope: 'kitchen',
            readyDueAt: DEVE,
          }),
        ],
        howOf: (ticket) => readyHowAt(ticket, agora),
        now: agora,
      },
    );

    // Na fronteira (19:40 com "deve" 19:40) ja e no tempo; o bar, antes.
    expect(m.comandas.map((escrita) => escrita.data.readyHow)).toEqual([
      'TIME_CONFIRMED',
      'EARLY',
    ]);
    expect(m.trilha).toEqual([]);
    expect(m.trilhaNaTransacao).toEqual([
      expect.objectContaining({
        action: 'kitchen.ticket_ready',
        entityId: 'ticket-1',
        metadata: { readyHow: 'TIME_CONFIRMED' },
      }),
      expect.objectContaining({
        action: 'bar.ticket_ready',
        entityId: 'ticket-2',
        metadata: { readyHow: 'EARLY' },
      }),
    ]);
    // Uma baixa de estoque e uma recontagem para o pedido inteiro.
    expect(m.estoque).toEqual([
      { ids: ['item-ticket-1', 'item-ticket-2'], momento: 'ON_ITEM_READY' },
    ]);
    expect(m.recontados).toEqual(['order-1']);
    expect(resultado).toEqual({
      readyById: 'cozinheiro-1',
      tickets: [
        {
          id: 'ticket-1',
          orderId: 'order-1',
          scope: 'kitchen',
          statusBefore: KitchenTicketStatus.IN_PREPARATION,
          readyHow: 'TIME_CONFIRMED',
          readyAt: agora,
        },
        {
          id: 'ticket-2',
          orderId: 'order-1',
          scope: 'bar',
          statusBefore: KitchenTicketStatus.IN_PREPARATION,
          readyHow: 'EARLY',
          readyAt: agora,
        },
      ],
      orders: [{ orderId: 'order-1', status: OrderStatus.READY }],
      resolvedOverdueOrderIds: ['order-1'],
      pendingAudits: [],
    });
    // O nucleo nunca anuncia nada: o tempo real e depois do commit.
    expect(m.tempoReal).toEqual([]);
  });

  it('o ultimo item pronto grava KITCHEN e o autor na comanda, audita item_ready e fecha o aviso', async () => {
    const m = montar({
      travada: { readyDueAt: DEVE, readyDeadlineAt: PRAZO },
    });

    await m.service.readyItem(
      cozinheiro as never,
      'kitchen',
      'ticket-1',
      'item-1',
    );

    expect(m.comandasPorId).toEqual([
      {
        where: { id: 'ticket-1' },
        data: {
          status: KitchenTicketStatus.READY,
          readyAt: expect.any(Date) as unknown,
          startedAt: ENTRADA,
          readyHow: 'KITCHEN',
          readyById: 'cozinheiro-1',
        },
      },
    ]);
    expect(m.eventos).toEqual([
      expect.objectContaining({
        payload: {
          orderId: 'order-1',
          orderItemIds: ['item-1'],
          status: OrderItemStatus.READY,
          readyHow: 'KITCHEN',
        },
      }),
    ]);
    expect(m.trilha).toEqual([
      {
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        userId: 'cozinheiro-1',
        action: 'kitchen.item_ready',
        entity: 'KitchenTicket',
        entityId: 'ticket-1',
        before: {
          status: KitchenTicketStatus.IN_PREPARATION,
          itemStatus: OrderItemStatus.IN_PREPARATION,
        },
        after: {
          status: KitchenTicketStatus.READY,
          itemStatus: OrderItemStatus.READY,
          readyAt: expect.any(String) as unknown,
          readyHow: 'KITCHEN',
          readyById: 'cozinheiro-1',
        },
        metadata: { orderItemId: 'item-1' },
      },
    ]);
    expect(m.avisos).toHaveLength(1);
    expect(m.tempoReal.map((item) => item.evento)).toEqual([
      'kitchen.ticket.updated',
      'operational_alert.resolved',
      'operational_alert.summary_updated',
    ]);
  });

  it('item pronto que nao fecha a comanda audita so o item, sem readyHow nem aviso', async () => {
    const m = montar({
      travada: {
        readyDueAt: DEVE,
        readyDeadlineAt: PRAZO,
        items: [
          {
            orderItemId: 'item-1',
            orderItem: { status: OrderItemStatus.IN_PREPARATION },
          },
          {
            orderItemId: 'item-2',
            orderItem: { status: OrderItemStatus.IN_PREPARATION },
          },
        ],
      },
      itensDepois: [OrderItemStatus.READY, OrderItemStatus.IN_PREPARATION],
    });

    await m.service.readyItem(
      cozinheiro as never,
      'kitchen',
      'ticket-1',
      'item-1',
    );

    expect(m.comandasPorId).toEqual([]);
    expect(m.trilha).toEqual([
      expect.objectContaining({
        action: 'kitchen.item_ready',
        after: {
          status: KitchenTicketStatus.IN_PREPARATION,
          itemStatus: OrderItemStatus.READY,
        },
      }),
    ]);
    expect(m.contagens).toEqual([]);
    expect(m.avisos).toEqual([]);
  });

  it('toque repetido num item ja pronto que nao fecha a comanda nao deixa trilha', async () => {
    const m = montar({
      travada: {
        items: [
          {
            orderItemId: 'item-1',
            orderItem: { status: OrderItemStatus.READY },
          },
          {
            orderItemId: 'item-2',
            orderItem: { status: OrderItemStatus.IN_PREPARATION },
          },
        ],
      },
      itensDepois: [OrderItemStatus.READY, OrderItemStatus.IN_PREPARATION],
    });

    await m.service.readyItem(
      cozinheiro as never,
      'kitchen',
      'ticket-1',
      'item-1',
    );

    expect(m.itens).toEqual([]);
    expect(m.eventos).toEqual([]);
    expect(m.comandasPorId).toEqual([]);
    expect(m.trilha).toEqual([]);
  });

  it('a fila, o historico e o detalhe nunca devolvem o autor nem a memoria do +5', async () => {
    const consultas: Array<{ omit?: unknown; select?: unknown }> = [];
    const prisma = {
      kitchenTicket: {
        findMany: jest.fn((args: { omit?: unknown; select?: unknown }) => {
          consultas.push(args);
          return Promise.resolve(args.select ? [{ id: 'ticket-1' }] : []);
        }),
        findFirst: jest.fn((args: { omit?: unknown }) => {
          consultas.push(args);
          return Promise.resolve({ id: 'ticket-1', order: { session: null } });
        }),
      },
      user: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const service = new KitchenService(
      prisma as never,
      { create: jest.fn() } as never,
      {} as never,
      {} as never,
    );

    await service.findTickets(cozinheiro as never, 'kitchen');
    await service.findTickets(cozinheiro as never, 'kitchen', {
      includeFinished: true,
    });
    await service.findOne(cozinheiro as never, 'kitchen', 'ticket-1');

    expect(KITCHEN_TICKET_READ_OMIT).toEqual({
      readyById: true,
      readySnoozedAt: true,
      readySnoozedFromAt: true,
    });
    // Fila ativa, ids do historico (so `id`), lote do historico e detalhe.
    expect(consultas.map((consulta) => consulta.omit)).toEqual([
      KITCHEN_TICKET_READ_OMIT,
      undefined,
      KITCHEN_TICKET_READ_OMIT,
      KITCHEN_TICKET_READ_OMIT,
    ]);
  });

  it('le as comandas vivas do pedido no formato do nucleo, com o escopo de cada praca', async () => {
    const lidas: Registro[] = [];
    const tx = {
      kitchenTicket: {
        findMany: jest.fn((args: Registro) => {
          lidas.push(args);
          return Promise.resolve([
            {
              id: 'ticket-1',
              orderId: 'order-1',
              kitchenStationId: 'station-bar',
              status: KitchenTicketStatus.OPEN,
              startedAt: null,
              readyDueAt: DEVE,
              readyDeadlineAt: DEVE,
              kitchenStation: { name: 'Bar', type: StationType.BAR },
              order: { tableSessionId: null },
              items: [{ orderItemId: 'item-1' }],
            },
            {
              id: 'ticket-2',
              orderId: 'order-1',
              kitchenStationId: 'station-grill',
              status: KitchenTicketStatus.IN_PREPARATION,
              startedAt: ENTRADA,
              readyDueAt: DEVE,
              readyDeadlineAt: PRAZO,
              kitchenStation: { name: 'Grelha', type: StationType.GRILL },
              order: { tableSessionId: null },
              items: [{ orderItemId: 'item-2' }, { orderItemId: 'item-3' }],
            },
          ]);
        }),
      },
    };
    const service = new KitchenService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    const vivas = await service.liveReadyTicketsWithin(
      tx as never,
      cozinheiro as never,
      'order-1',
    );

    expect(lidas[0]).toMatchObject({
      where: {
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        orderId: 'order-1',
        status: VIVAS,
      },
    });
    expect(
      vivas.map((ticket) => [ticket.id, ticket.scope, ticket.stationType]),
    ).toEqual([
      ['ticket-1', 'bar', StationType.BAR],
      ['ticket-2', 'kitchen', StationType.GRILL],
    ]);
    expect(vivas[1]).toMatchObject({
      stationName: 'Grelha',
      tableSessionId: null,
      readyDeadlineAt: PRAZO,
      orderItemIds: ['item-2', 'item-3'],
    });
    expect(ticketScopeOfStation(StationType.KITCHEN)).toBe('kitchen');
    expect(ticketScopeOfStation(StationType.BAR)).toBe('bar');
  });
});

/**
 * O AVISO QUE O NUCLEO FECHA (`operational-alerts/ready-overdue-alert.ts`,
 * puro). Quem abre e o vigia; aqui ficam travados os numeros e os textos que
 * os dois lados leem do mesmo lugar.
 */
describe('ready-overdue-alert: o aviso de atraso do pronto (puro)', () => {
  const PRAZO = new Date('2026-11-15T20:00:00.000Z');

  it('nasce no prazo mais a folga escolhida; "Nao avisar" nunca nasce', () => {
    expect(readyOverdueOpensAt(PRAZO, 'AT_DEADLINE')).toEqual(PRAZO);
    expect(readyOverdueOpensAt(PRAZO, 'AFTER_5')).toEqual(
      new Date('2026-11-15T20:05:00.000Z'),
    );
    expect(readyOverdueOpensAt(PRAZO, 'AFTER_10')).toEqual(
      new Date('2026-11-15T20:10:00.000Z'),
    );
    expect(readyOverdueOpensAt(PRAZO, 'OFF')).toBeNull();
  });

  it('WARNING ao nascer e CRITICAL depois do intervalo entre atrasado e critico', () => {
    const base = {
      deadlineAt: PRAZO,
      alert: 'AFTER_5' as const,
      lateAfterMinutes: 20,
      criticalAfterMinutes: 35,
    };
    const em = (iso: string) =>
      readyOverdueSeverity({ ...base, now: new Date(iso) });

    expect(em('2026-11-15T20:04:59.999Z')).toBeNull();
    expect(em('2026-11-15T20:05:00.000Z')).toBe(AlertSeverity.WARNING);
    expect(em('2026-11-15T20:19:59.999Z')).toBe(AlertSeverity.WARNING);
    expect(em('2026-11-15T20:20:00.000Z')).toBe(AlertSeverity.CRITICAL);
    expect(
      readyOverdueSeverity({
        ...base,
        alert: 'OFF',
        now: new Date('2026-11-15T23:00:00.000Z'),
      }),
    ).toBeNull();
    // Critico configurado abaixo do atrasado: intervalo zero, critico ao nascer.
    expect(
      readyOverdueSeverity({
        ...base,
        criticalAfterMinutes: 10,
        now: new Date('2026-11-15T20:05:00.000Z'),
      }),
    ).toBe(AlertSeverity.CRITICAL);
  });

  it('leva a Tela de Tudo nas ultimas 24 h e a cozinha depois disso', () => {
    const now = new Date('2026-11-15T20:00:00.000Z');

    expect(
      readyOverdueTarget({
        orderId: 'order-1',
        orderCreatedAt: new Date('2026-11-14T20:00:00.000Z'),
        now,
      }),
    ).toEqual({
      section: 'tudo',
      entity: 'order',
      entityId: 'order-1',
      label: 'Confirmar o pronto na Tela de Tudo',
    });
    // R2-3: fora da Tela de Tudo o alvo e a COMANDA viva que governa o prazo
    // (o KDS procura `data-kds-ticket-id`), como nos outros avisos da cozinha.
    expect(
      readyOverdueTarget({
        orderId: 'order-1',
        orderCreatedAt: new Date('2026-11-14T19:59:59.999Z'),
        now,
        ticket: { id: 'ticket-1', stationType: 'KITCHEN' },
      }),
    ).toEqual({
      section: 'kitchen',
      entity: 'KitchenTicket',
      entityId: 'ticket-1',
      label: 'Confirmar o pronto na cozinha',
    });
    expect(
      readyOverdueTarget({
        orderId: 'order-1',
        orderCreatedAt: new Date('2026-11-14T19:59:59.999Z'),
        now,
        ticket: { id: 'ticket-bar', stationType: 'BAR' },
      }),
    ).toEqual({
      section: 'bar',
      entity: 'KitchenTicket',
      entityId: 'ticket-bar',
      label: 'Confirmar o pronto no bar',
    });
    // Aviso gravado sem a comanda: abre a cozinha sem focar um id que o KDS
    // nao tem (o id do pedido trocava o filtro e nao achava nada).
    expect(
      readyOverdueTarget({
        orderId: 'order-1',
        orderCreatedAt: new Date('2026-11-14T19:59:59.999Z'),
        now,
      }),
    ).toEqual({
      section: 'kitchen',
      entity: 'KitchenTicket',
      entityId: null,
      label: 'Confirmar o pronto na cozinha',
    });
  });

  it('a mensagem e estavel e diz o canal e a forma de atendimento', () => {
    expect(
      readyOverdueMessage({
        name: 'Cliente Teste',
        origin: OrderOrigin.NINETYNINE_FOOD,
        channel: OrderChannel.DELIVERY,
        deadlineClock: '20:00',
      }),
    ).toBe('Cliente Teste · 99Food Entrega · prazo era 20:00');
    expect(
      readyOverdueMessage({
        name: 'Cliente Teste',
        origin: OrderOrigin.PUBLIC_LINK,
        channel: OrderChannel.TAKEAWAY,
        deadlineClock: '19:30',
      }),
    ).toBe('Cliente Teste · Loja online Retirada · prazo era 19:30');
    expect(
      readyOverdueMessage({
        name: '  ',
        origin: OrderOrigin.INTERNAL,
        channel: OrderChannel.COUNTER,
        deadlineClock: '19:30',
      }),
    ).toBe('Pedido · Painel Balcão · prazo era 19:30');
    expect(
      readyOverdueMessage({
        name: 'Cliente Teste',
        origin: OrderOrigin.IFOOD,
        channel: null,
        deadlineClock: '19:30',
      }),
    ).toBe('Cliente Teste · iFood · prazo era 19:30');
  });
});
