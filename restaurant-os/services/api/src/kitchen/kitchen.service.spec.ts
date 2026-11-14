import { ConflictException } from '@nestjs/common';
import {
  BillStatus,
  DeliveryStatus,
  KitchenTicketStatus,
  OrderChannel,
  OrderItemStatus,
  OrderOrigin,
  OrderStatus,
  StationType,
  TableStatus,
} from '@prisma/client';
import { KitchenService } from './kitchen.service';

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
    const { service, realtime } = build(tx, {
      id: 'ticket-1',
      status: KitchenTicketStatus.CANCELLED,
    });

    await service.readyItem(user as never, 'kitchen', 'ticket-1', 'item-1');

    expect(tx.kitchenTicket.update).not.toHaveBeenCalled();
    // A recontagem nem roda: era ela que escrevia o READY.
    expect(tx.orderItem.findMany).not.toHaveBeenCalled();
    expect(realtime.emitToBranch).not.toHaveBeenCalled();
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
    const { service, realtime } = build(tx, ticket);

    await expect(
      service.readyItem(user as never, 'kitchen', 'ticket-1', 'item-1'),
    ).resolves.toMatchObject({ readyAt });

    expect(tx.kitchenTicket.update).not.toHaveBeenCalled();
    expect(tx.orderItem.findMany).not.toHaveBeenCalled();
    expect(tx.orderItem.updateMany).not.toHaveBeenCalled();
    expect(realtime.emitToBranch).not.toHaveBeenCalled();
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
