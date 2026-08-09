import {
  KitchenTicketStatus,
  OrderItemStatus,
  StationType,
} from '@prisma/client';
import { KitchenService } from './kitchen.service';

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
      },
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

  it('rechecks READY after locking and prevents duplicate delivery effects', async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'ticket-1' }]),
      kitchenTicket: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'ticket-1',
          status: KitchenTicketStatus.DELIVERED,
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

    const lockQuery = tx.$queryRaw.mock.calls[0]?.[0] as {
      values: unknown[];
    };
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

  function build(tx: Record<string, unknown>) {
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

  it('startTicket TRAVA antes de julgar, e recusa o ticket que ja saiu de OPEN', async () => {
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
    const { service } = build(tx);

    await expect(
      service.startTicket(user as never, 'kitchen', 'ticket-1', {}),
    ).rejects.toThrow('Apenas tickets OPEN podem iniciar preparo');

    // A ORDEM e o ponto: travou, releu, e so entao recusou — sem escrever nada.
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(tx.kitchenTicket.findFirst).toHaveBeenCalled();
    expect(tx.kitchenTicket.update).not.toHaveBeenCalled();
    expect(tx.orderItem.updateMany).not.toHaveBeenCalled();
  });

  it('readyTicket TRAVA antes de julgar, e recusa o ticket ja entregue', async () => {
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
    const { service } = build(tx);

    await expect(
      service.readyTicket(user as never, 'kitchen', 'ticket-1', {}),
    ).rejects.toThrow('Apenas tickets OPEN ou IN_PREPARATION');

    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(tx.kitchenTicket.update).not.toHaveBeenCalled();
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
});
