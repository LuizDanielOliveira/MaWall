import { ConflictException } from '@nestjs/common';
import {
  BillStatus,
  KitchenTicketStatus,
  OrderStatus,
  Prisma,
  StationType,
  TableSessionStatus,
  TableStatus,
} from '@prisma/client';
import { TableSessionsService } from './table-sessions.service';
import { BillsService } from '../bills/bills.service';

describe('TableSessionsService concurrency guards', () => {
  const user = {
    sub: 'user-1',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
  };
  const table = {
    id: 'table-1',
    tenantId: user.tenantId,
    branchId: user.branchId,
    code: '01',
    status: TableStatus.AVAILABLE,
    currentSessionId: null,
  };

  function createService(
    currentTable: {
      id: string;
      tenantId: string;
      branchId: string;
      code: string;
      status: TableStatus;
      currentSessionId: string | null;
    } = table,
  ) {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: table.id }]),
      restaurantTable: {
        findFirst: jest.fn().mockResolvedValue(currentTable),
        update: jest
          .fn()
          .mockImplementation(({ data }) =>
            Promise.resolve({ ...currentTable, ...data }),
          ),
      },
      tableSession: {
        create: jest.fn().mockResolvedValue({
          id: 'session-1',
          tenantId: user.tenantId,
          branchId: user.branchId,
          tableId: table.id,
          status: TableSessionStatus.OPEN,
        }),
      },
      bill: {
        create: jest.fn().mockResolvedValue({ id: 'bill-1' }),
      },
      tableStatusHistory: {
        create: jest.fn().mockResolvedValue({ id: 'history-1' }),
      },
      tableSessionEvent: {
        create: jest.fn().mockResolvedValue({ id: 'event-1' }),
      },
    };
    const prisma = {
      restaurantTable: {
        findFirst: jest.fn().mockResolvedValue(table),
      },
      branchSettings: {
        findUnique: jest.fn().mockResolvedValue({
          requireCleanBeforeNewSession: true,
        }),
      },
      customer: {
        findFirst: jest.fn().mockResolvedValue(null),
      },
      kitchenTicket: {
        findFirst: jest.fn().mockResolvedValue({
          status: KitchenTicketStatus.READY,
          kitchenStation: { type: StationType.KITCHEN },
        }),
      },
      $transaction: jest
        .fn()
        .mockImplementation(
          (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
        ),
    };
    const audit = { create: jest.fn().mockResolvedValue(undefined) };
    const realtime = {
      emitToBranch: jest.fn(),
      emitToSession: jest.fn(),
    };
    const service = new TableSessionsService(
      prisma as never,
      audit as never,
      realtime as never,
      undefined,
      { closeBillWithin: jest.fn() } as never,
    );
    return { audit, prisma, realtime, service, tx };
  }

  it('rechecks the table after locking and rejects a concurrent open', async () => {
    const { service, tx } = createService({
      ...table,
      status: TableStatus.OCCUPIED,
      currentSessionId: 'session-winner',
    });

    // 409 nos dois caminhos (pre-checagem e recheck sob lock): o mesmo fato
    // respondia 400 ou 409 conforme a corrida, e o cliente nao podia confiar
    // no codigo para distinguir "mesa ja aberta" de validacao.
    await expect(
      service.open(user as never, { tableId: table.id }),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(tx.$queryRaw).toHaveBeenCalled();
    expect(tx.tableSession.create).not.toHaveBeenCalled();
  });

  it('mesa ja aberta antes do lock tambem responde 409', async () => {
    const { service, prisma, tx } = createService();
    prisma.restaurantTable.findFirst.mockResolvedValue({
      ...table,
      status: TableStatus.OCCUPIED,
      currentSessionId: 'session-open',
    });

    await expect(
      service.open(user as never, { tableId: table.id }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(tx.tableSession.create).not.toHaveBeenCalled();
  });

  it('takes the row lock before creating the open session', async () => {
    const { service, tx } = createService();
    jest.spyOn(service, 'findOne').mockResolvedValue({
      id: 'session-1',
      table: { ...table, status: TableStatus.OCCUPIED },
    } as never);

    await service.open(user as never, { tableId: table.id });

    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      tx.tableSession.create.mock.invocationCallOrder[0],
    );
  });

  it('confirms that a ready ticket belongs to the requested table session', async () => {
    const { prisma, service } = createService();

    await expect(
      service.readyTicketScope(user as never, 'session-1', 'ticket-1'),
    ).resolves.toBe('kitchen');

    expect(prisma.kitchenTicket.findFirst).toHaveBeenCalledWith({
      where: {
        id: 'ticket-1',
        tenantId: user.tenantId,
        branchId: user.branchId,
        order: { tableSessionId: 'session-1' },
      },
      select: {
        status: true,
        kitchenStation: { select: { type: true } },
      },
    });
  });

  it('routes a ready bar ticket through the bar transition', async () => {
    const { prisma, service } = createService();
    prisma.kitchenTicket.findFirst.mockResolvedValueOnce({
      status: KitchenTicketStatus.READY,
      kitchenStation: { type: StationType.BAR },
    });

    await expect(
      service.readyTicketScope(user as never, 'session-1', 'ticket-bar'),
    ).resolves.toBe('bar');
  });

  it('accepts an already delivered ticket so waiter retries stay idempotent', async () => {
    const { prisma, service } = createService();
    prisma.kitchenTicket.findFirst.mockResolvedValueOnce({
      status: KitchenTicketStatus.DELIVERED,
      kitchenStation: { type: StationType.KITCHEN },
    });

    await expect(
      service.readyTicketScope(user as never, 'session-1', 'ticket-1'),
    ).resolves.toBe('kitchen');
  });

  it('rejects delivery when the ticket is neither ready nor delivered', async () => {
    const { prisma, service } = createService();
    prisma.kitchenTicket.findFirst.mockResolvedValueOnce({
      status: KitchenTicketStatus.CANCELLED,
      kitchenStation: { type: StationType.KITCHEN },
    });

    await expect(
      service.readyTicketScope(user as never, 'session-1', 'ticket-1'),
    ).rejects.toThrow('Apenas tickets prontos podem ser entregues');
  });

  it('rejects a transfer when the session moved after the preflight locks were chosen', async () => {
    const initialSession = {
      id: 'session-transfer',
      tenantId: user.tenantId,
      branchId: user.branchId,
      tableId: 'table-source',
      status: TableSessionStatus.OPEN,
      table: {
        id: 'table-source',
        code: '01',
        status: TableStatus.OCCUPIED,
        currentSessionId: 'session-transfer',
      },
    };
    const target = {
      id: 'table-target',
      tenantId: user.tenantId,
      branchId: user.branchId,
      code: '02',
      status: TableStatus.AVAILABLE,
      currentSessionId: null,
    };
    const movedSession = {
      ...initialSession,
      tableId: 'table-intermediate',
      table: {
        id: 'table-intermediate',
        code: '03',
        status: TableStatus.OCCUPIED,
        currentSessionId: initialSession.id,
      },
    };
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'locked' }]),
      tableSession: {
        findFirst: jest.fn().mockResolvedValue(movedSession),
        update: jest.fn(),
      },
      restaurantTable: {
        findFirst: jest.fn().mockResolvedValue(target),
        update: jest.fn(),
      },
      tableStatusHistory: { create: jest.fn() },
      tableSessionEvent: { create: jest.fn() },
    };
    const prisma = {
      tableSession: { findFirst: jest.fn().mockResolvedValue(initialSession) },
      restaurantTable: { findFirst: jest.fn().mockResolvedValue(target) },
      $transaction: jest
        .fn()
        .mockImplementation(
          (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
        ),
    };
    const service = new TableSessionsService(
      prisma as never,
      { create: jest.fn() } as never,
      { emitToBranch: jest.fn(), emitToSession: jest.fn() } as never,
      undefined,
      { closeBillWithin: jest.fn() } as never,
    );

    await expect(
      service.transfer(user as never, initialSession.id, {
        toTableId: target.id,
      }),
    ).rejects.toThrow('A sessao mudou. Atualize o salao antes de transferir.');

    expect(tx.$queryRaw).toHaveBeenCalledTimes(2);
    expect(tx.restaurantTable.update).not.toHaveBeenCalled();
    expect(tx.tableSession.update).not.toHaveBeenCalled();
    expect(tx.tableStatusHistory.create).not.toHaveBeenCalled();
  });

  it('transferir mesa com conta pedida mantem a destino aguardando pagamento', async () => {
    const session = {
      id: 'session-paying',
      tenantId: user.tenantId,
      branchId: user.branchId,
      tableId: 'table-source',
      status: TableSessionStatus.OPEN,
      table: {
        id: 'table-source',
        code: '01',
        status: TableStatus.WAITING_PAYMENT,
        currentSessionId: 'session-paying',
      },
    };
    const target = {
      id: 'table-target',
      tenantId: user.tenantId,
      branchId: user.branchId,
      code: '02',
      status: TableStatus.AVAILABLE,
      currentSessionId: null,
    };
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'locked' }]),
      tableSession: {
        findFirst: jest.fn().mockResolvedValue(session),
        update: jest.fn().mockResolvedValue({ ...session, tableId: target.id }),
      },
      restaurantTable: {
        findFirst: jest.fn().mockResolvedValue(target),
        update: jest.fn(),
      },
      tableStatusHistory: { create: jest.fn() },
      tableSessionEvent: { create: jest.fn() },
    };
    const prisma = {
      tableSession: { findFirst: jest.fn().mockResolvedValue(session) },
      restaurantTable: { findFirst: jest.fn().mockResolvedValue(target) },
      $transaction: jest
        .fn()
        .mockImplementation(
          (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
        ),
    };
    const service = new TableSessionsService(
      prisma as never,
      { create: jest.fn() } as never,
      { emitToBranch: jest.fn(), emitToSession: jest.fn() } as never,
      undefined,
      { closeBillWithin: jest.fn() } as never,
    );

    await service.transfer(user as never, session.id, {
      toTableId: target.id,
    });

    expect(tx.restaurantTable.update).toHaveBeenCalledWith({
      where: { id: target.id },
      data: {
        status: TableStatus.WAITING_PAYMENT,
        currentSessionId: session.id,
      },
    });
    const historico = tx.tableStatusHistory.create.mock.calls.map(
      ([arg]) => (arg as { data: { tableId: string; toStatus: string } }).data,
    );
    expect(historico).toContainEqual(
      expect.objectContaining({
        tableId: target.id,
        toStatus: TableStatus.WAITING_PAYMENT,
      }),
    );
  });

  it('rejects close when a transfer moved the session after preflight', async () => {
    const initialSession = {
      id: 'session-close',
      tenantId: user.tenantId,
      branchId: user.branchId,
      tableId: 'table-source',
      status: TableSessionStatus.OPEN,
      bill: null,
      table: {
        id: 'table-source',
        code: '01',
        status: TableStatus.OCCUPIED,
        currentSessionId: 'session-close',
      },
    };
    const movedSession = {
      ...initialSession,
      tableId: 'table-target',
      table: {
        id: 'table-target',
        code: '02',
        status: TableStatus.OCCUPIED,
        currentSessionId: initialSession.id,
      },
    };
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'table-source' }]),
      tableSession: {
        findFirst: jest.fn().mockResolvedValue(movedSession),
        update: jest.fn(),
      },
      restaurantTable: { update: jest.fn() },
      kitchenTicket: { findFirst: jest.fn() },
      bill: { update: jest.fn() },
      tableStatusHistory: { create: jest.fn() },
      tableSessionEvent: { create: jest.fn() },
    };
    const prisma = {
      tableSession: {
        findFirst: jest.fn().mockResolvedValue(initialSession),
      },
      branchSettings: {
        findUnique: jest.fn().mockResolvedValue({
          autoSetTableDirtyAfterSessionClose: true,
        }),
      },
      $transaction: jest
        .fn()
        .mockImplementation(
          (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
        ),
    };
    const service = new TableSessionsService(
      prisma as never,
      { create: jest.fn() } as never,
      { emitToBranch: jest.fn(), emitToSession: jest.fn() } as never,
      undefined,
      { closeBillWithin: jest.fn() } as never,
    );

    await expect(
      service.close(user as never, initialSession.id, {}),
    ).rejects.toThrow('A sessao mudou. Atualize o salao antes de fechar.');

    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(tx.tableSession.findFirst).toHaveBeenCalled();
    expect(tx.tableSession.update).not.toHaveBeenCalled();
    expect(tx.restaurantTable.update).not.toHaveBeenCalled();
    expect(tx.kitchenTicket.findFirst).not.toHaveBeenCalled();
  });

  it('locks bill before table and blocks a draft before closing the session', async () => {
    const closeSession = {
      id: 'session-close-draft',
      tenantId: user.tenantId,
      branchId: user.branchId,
      tableId: 'table-close-draft',
      status: TableSessionStatus.OPEN,
      bill: {
        id: 'bill-close-draft',
        totalCents: 0,
        status: BillStatus.OPEN,
      },
      table: {
        id: 'table-close-draft',
        code: '04',
        status: TableStatus.OCCUPIED,
        currentSessionId: 'session-close-draft',
      },
    };
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'locked' }]),
      tableSession: {
        findFirst: jest.fn().mockResolvedValue(closeSession),
        update: jest.fn(),
      },
      order: {
        findFirst: jest.fn().mockResolvedValue({ id: 'order-draft' }),
      },
      kitchenTicket: { findFirst: jest.fn() },
      bill: { update: jest.fn() },
      restaurantTable: { update: jest.fn() },
      tableStatusHistory: { create: jest.fn() },
      tableSessionEvent: { create: jest.fn() },
    };
    const prisma = {
      tableSession: {
        findFirst: jest.fn().mockResolvedValue(closeSession),
      },
      branchSettings: {
        findUnique: jest.fn().mockResolvedValue({
          autoSetTableDirtyAfterSessionClose: true,
        }),
      },
      $transaction: jest
        .fn()
        .mockImplementation(
          (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
        ),
    };
    const service = new TableSessionsService(
      prisma as never,
      { create: jest.fn() } as never,
      { emitToBranch: jest.fn(), emitToSession: jest.fn() } as never,
      undefined,
      { closeBillWithin: jest.fn() } as never,
    );

    await expect(
      service.close(user as never, closeSession.id, {}),
    ).rejects.toThrow('Existe um pedido em rascunho');

    const lockTargets = tx.$queryRaw.mock.calls.map(
      ([query]) => (query as { values: unknown[] }).values[0],
    );
    expect(lockTargets).toEqual([closeSession.bill.id, closeSession.table.id]);
    expect(tx.order.findFirst).toHaveBeenCalledWith({
      where: {
        tenantId: user.tenantId,
        branchId: user.branchId,
        tableSessionId: closeSession.id,
        status: OrderStatus.DRAFT,
      },
      select: { id: true },
    });
    expect(tx.tableSession.update).not.toHaveBeenCalled();
    expect(tx.restaurantTable.update).not.toHaveBeenCalled();
    expect(tx.bill.update).not.toHaveBeenCalled();
    expect(tx.kitchenTicket.findFirst).not.toHaveBeenCalled();
  });

  /**
   * CONTA ZERADA NÃO É CONTA VAZIA.
   *
   * `totalCents = max(subtotal + taxa - desconto, 0)` com desconto posto pelo
   * operador: uma cortesia de 100% produz uma conta zerada COM itens reais. O
   * salão fechava essa conta com um `tx.bill.update` cru — sem o gatilho de
   * estoque `ON_BILL_CLOSED` e sem o evento `bill.closed`. Numa filial que
   * consome no fechamento, o insumo da mesa cortesia nunca saía do sistema, e
   * o caminho do comp virava a rota de menor resistência para mover mercadoria
   * sem lastro. É o mesmo defeito que o fechamento canônico eliminou na porta
   * do cliente, alcançado pelo salão.
   */
  function createZeroBillCloseService() {
    const closeSession = {
      id: 'session-comp',
      tenantId: user.tenantId,
      branchId: user.branchId,
      tableId: 'table-comp',
      status: TableSessionStatus.OPEN,
      orders: [],
      bill: {
        id: 'bill-comp',
        totalCents: 0,
        status: BillStatus.PAYMENT_REQUESTED,
      },
      table: {
        id: 'table-comp',
        code: '07',
        status: TableStatus.OCCUPIED,
        currentSessionId: 'session-comp',
      },
    };
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'locked' }]),
      tableSession: {
        findFirst: jest.fn().mockResolvedValue(closeSession),
        update: jest.fn().mockResolvedValue({ id: closeSession.id }),
      },
      order: { findFirst: jest.fn().mockResolvedValue(null) },
      billItem: { findFirst: jest.fn().mockResolvedValue(null) },
      billReceiptDeclaration: { count: jest.fn().mockResolvedValue(0) },
      orderItem: { findFirst: jest.fn().mockResolvedValue(null) },
      kitchenTicket: { findFirst: jest.fn().mockResolvedValue(null) },
      bill: { update: jest.fn().mockResolvedValue({ id: 'bill-comp' }) },
      restaurantTable: { update: jest.fn().mockResolvedValue({}) },
      tableStatusHistory: { create: jest.fn().mockResolvedValue({}) },
      tableSessionEvent: { create: jest.fn().mockResolvedValue({}) },
    };
    const prisma = {
      tableSession: { findFirst: jest.fn().mockResolvedValue(closeSession) },
      branchSettings: {
        findUnique: jest.fn().mockResolvedValue({
          autoSetTableDirtyAfterSessionClose: true,
        }),
      },
      $transaction: jest
        .fn()
        .mockImplementation(
          (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
        ),
    };
    const bills = {
      closeBillWithin: jest.fn().mockResolvedValue({ id: 'bill-comp' }),
    };
    const service = new TableSessionsService(
      prisma as never,
      { create: jest.fn() } as never,
      { emitToBranch: jest.fn(), emitToSession: jest.fn() } as never,
      undefined,
      bills as never,
    );
    jest.spyOn(service, 'findOne').mockResolvedValue({
      id: closeSession.id,
      table: { ...closeSession.table, status: TableStatus.DIRTY },
    } as never);
    return { bills, closeSession, prisma, service, tx };
  }

  it('fecha a conta realmente vazia pelo fechamento canônico, nunca por update cru', async () => {
    const { bills, closeSession, service, tx } = createZeroBillCloseService();

    await service.close(user as never, closeSession.id, {});

    // Um `bill.update` aqui é o defeito: fecha o status e pula o gatilho de
    // estoque e o evento de domínio que a projeção da conta espera.
    expect(tx.bill.update).not.toHaveBeenCalled();
    expect(bills.closeBillWithin).toHaveBeenCalledTimes(1);
    expect(bills.closeBillWithin).toHaveBeenCalledWith(tx, user, {
      billId: closeSession.bill.id,
      // O escopo do gatilho é a SESSÃO: os itens da mesa cortesia são de vários
      // pedidos. Sem escopo, `closeBillWithin` recusa consumir qualquer coisa.
      orderId: null,
      tableSessionId: closeSession.id,
      source: 'TableSessionsService.close',
    });
  });

  it.each(['billItem', 'orderItem'] as const)(
    'recusa conta zerada com consumo em %s, mesmo com force',
    async (source) => {
      const { bills, closeSession, service, tx } = createZeroBillCloseService();
      tx[source].findFirst.mockResolvedValue({ id: 'consumed-item' });
      await expect(
        service.close(user as never, closeSession.id, { force: true }),
      ).rejects.toMatchObject({
        response: { code: 'SESSION_BILL_REQUIRES_CASHIER' },
      });
      expect(tx.tableSession.update).not.toHaveBeenCalled();
      expect(tx.restaurantTable.update).not.toHaveBeenCalled();
      expect(bills.closeBillWithin).not.toHaveBeenCalled();
    },
  );

  it('não refecha a conta zerada que já estava fechada', async () => {
    const { bills, closeSession, service, tx } = createZeroBillCloseService();
    tx.tableSession.findFirst.mockResolvedValue({
      ...closeSession,
      bill: { ...closeSession.bill, status: BillStatus.CLOSED },
    });

    await service.close(user as never, closeSession.id, {});

    // Repetir o primitivo numa conta já fechada duplicaria o evento
    // `bill.closed` sem fechar nada de novo.
    expect(bills.closeBillWithin).not.toHaveBeenCalled();
    expect(tx.bill.update).not.toHaveBeenCalled();
  });

  it.each(['close', 'cancel'] as const)(
    'não permite %s com recebimento pendente mesmo após zerar e cancelar a conta',
    async (action) => {
      const { bills, closeSession, service, tx } = createZeroBillCloseService();
      tx.tableSession.findFirst.mockResolvedValue({
        ...closeSession,
        bill: { ...closeSession.bill, status: BillStatus.CANCELLED },
      });
      tx.billReceiptDeclaration.count.mockResolvedValue(1);

      await expect(
        action === 'close'
          ? service.close(user as never, closeSession.id, { force: true })
          : service.cancel(user as never, closeSession.id, {}),
      ).rejects.toMatchObject({
        response: { code: 'RECEIPT_DECLARATION_PENDING' },
      });

      expect(tx.billReceiptDeclaration.count).toHaveBeenCalledWith({
        where: {
          tenantId: user.tenantId,
          branchId: user.branchId,
          billId: closeSession.bill.id,
          status: 'PENDING_REVIEW',
        },
      });
      expect(tx.$queryRaw).toHaveBeenCalledTimes(2);
      expect(tx.$queryRaw.mock.invocationCallOrder[1]).toBeLessThan(
        tx.billReceiptDeclaration.count.mock.invocationCallOrder[0],
      );
      expect(tx.tableSession.update).not.toHaveBeenCalled();
      expect(tx.restaurantTable.update).not.toHaveBeenCalled();
      expect(tx.bill.update).not.toHaveBeenCalled();
      expect(bills.closeBillWithin).not.toHaveBeenCalled();
    },
  );

  it('locks bill before table and rejects cancel when send won the race', async () => {
    const cancelSession = {
      id: 'session-cancel',
      tenantId: user.tenantId,
      branchId: user.branchId,
      tableId: 'table-cancel',
      status: TableSessionStatus.OPEN,
      bill: {
        id: 'bill-cancel',
        status: BillStatus.OPEN,
      },
      table: {
        id: 'table-cancel',
        code: '05',
        status: TableStatus.OCCUPIED,
        currentSessionId: 'session-cancel',
      },
      orders: [{ id: 'order-1', status: OrderStatus.DRAFT }],
    };
    const sentSession = {
      ...cancelSession,
      orders: [{ id: 'order-1', status: OrderStatus.IN_PREPARATION }],
    };
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'locked' }]),
      tableSession: {
        findFirst: jest.fn().mockResolvedValue(sentSession),
        update: jest.fn(),
      },
      order: { updateMany: jest.fn() },
      bill: { update: jest.fn() },
      restaurantTable: { update: jest.fn() },
      tableStatusHistory: { create: jest.fn() },
      tableSessionEvent: { create: jest.fn() },
    };
    const prisma = {
      tableSession: {
        findFirst: jest.fn().mockResolvedValue(cancelSession),
      },
      $transaction: jest
        .fn()
        .mockImplementation(
          (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
        ),
    };
    const service = new TableSessionsService(
      prisma as never,
      { create: jest.fn() } as never,
      { emitToBranch: jest.fn(), emitToSession: jest.fn() } as never,
      undefined,
      { closeBillWithin: jest.fn() } as never,
    );

    await expect(
      service.cancel(user as never, cancelSession.id, {}),
    ).rejects.toThrow(
      'A sessao recebeu pedidos enquanto era cancelada. Atualize o atendimento.',
    );

    const lockTargets = tx.$queryRaw.mock.calls.map(
      ([query]) => (query as { values: unknown[] }).values[0],
    );
    expect(lockTargets).toEqual([
      cancelSession.bill.id,
      cancelSession.table.id,
    ]);
    expect(tx.tableSession.update).not.toHaveBeenCalled();
    expect(tx.order.updateMany).not.toHaveBeenCalled();
    expect(tx.restaurantTable.update).not.toHaveBeenCalled();
    expect(tx.bill.update).not.toHaveBeenCalled();
  });
});

describe('TableSessionsService merge', () => {
  const user = {
    sub: 'manager-1',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
  };

  function session(
    id: string,
    tableId: string,
    tableCode: string,
    billId: string,
    overrides: Record<string, unknown> = {},
  ) {
    return {
      id,
      tenantId: user.tenantId,
      branchId: user.branchId,
      tableId,
      customerId: null,
      partySize: 2,
      status: TableSessionStatus.OPEN,
      table: {
        id: tableId,
        code: tableCode,
        status: TableStatus.OCCUPIED,
        currentSessionId: id,
      },
      bill: {
        id: billId,
        status: BillStatus.OPEN,
        subtotalCents: 2_000,
        serviceFeeCents: 200,
        discountCents: 0,
        totalCents: 2_200,
        paidCents: 0,
        items: [],
        payments: [],
        splits: [],
        paymentCharges: [],
        receiptDeclarations: [],
      },
      ...overrides,
    };
  }

  function createMergeService(sourceOverride: Record<string, unknown> = {}) {
    const source = session(
      'session-source',
      'table-source',
      '01',
      'bill-source',
      sourceOverride,
    );
    const target = session(
      'session-target',
      'table-target',
      '02',
      'bill-target',
    );
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'locked' }]),
      tableSession: {
        findMany: jest.fn().mockResolvedValue([source, target]),
        update: jest.fn().mockResolvedValue({}),
      },
      billItem: { createMany: jest.fn().mockResolvedValue({ count: 1 }) },
      order: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      bill: { update: jest.fn().mockResolvedValue({}) },
      paymentCharge: { findFirst: jest.fn().mockResolvedValue(null) },
      restaurantTable: { update: jest.fn().mockResolvedValue({}) },
      tableStatusHistory: { create: jest.fn().mockResolvedValue({}) },
      tableSessionEvent: {
        createMany: jest.fn().mockResolvedValue({ count: 2 }),
      },
      // Ajustes do pedido (11/11/2026): a trilha dos dois descontos somados.
      auditLog: { create: jest.fn().mockResolvedValue({}) },
    };
    const prisma = {
      tableSession: { findMany: jest.fn().mockResolvedValue([source, target]) },
      $transaction: jest
        .fn()
        .mockImplementation(
          (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
        ),
    };
    const audit = {
      create: jest.fn().mockResolvedValue(undefined),
      // A trilha dos descontos somados passa pela redacao.
      createWithin: jest.fn().mockResolvedValue(undefined),
    };
    const realtime = { emitToBranch: jest.fn(), emitToSession: jest.fn() };
    const events = { appendWithin: jest.fn().mockResolvedValue({}) };
    const bills = {
      closeBillWithin: jest.fn(),
      recalculateForReceiptWithin: jest.fn(),
    };
    const service = new TableSessionsService(
      prisma as never,
      audit as never,
      realtime as never,
      events as never,
      bills as never,
    );
    jest.spyOn(service, 'findOne').mockResolvedValue({
      id: target.id,
      tableId: target.tableId,
      table: target.table,
    } as never);
    return {
      audit,
      bills,
      events,
      prisma,
      realtime,
      service,
      source,
      target,
      tx,
    };
  }

  it('emits only session references after merging while returning the full session', async () => {
    const fixture = createMergeService();
    const fullSession = {
      ...fixture.target,
      closedAt: null,
      updatedAt: new Date('2026-10-20T12:00:00Z'),
      customer: { name: 'Cliente', phone: '5511999999999' },
      orders: [{ items: [{ recipeSnapshot: { privateRecipe: true } }] }],
    };
    jest
      .spyOn(fixture.service, 'findOne')
      .mockResolvedValue(fullSession as never);

    const result = await fixture.service.merge(
      user as never,
      fixture.source.id,
      {
        targetSessionId: fixture.target.id,
      },
    );

    const reference = {
      id: fixture.target.id,
      tableId: fixture.target.tableId,
      status: TableSessionStatus.OPEN,
      closedAt: null,
      updatedAt: fullSession.updatedAt,
    };
    expect(fixture.realtime.emitToBranch).toHaveBeenCalledWith(
      user.tenantId,
      user.branchId,
      'table_session.merged',
      {
        session: reference,
        sourceSessionId: fixture.source.id,
        sourceTableId: fixture.source.tableId,
        targetTableId: fixture.target.tableId,
      },
    );
    expect(fixture.realtime.emitToSession).toHaveBeenCalledWith(
      user.tenantId,
      user.branchId,
      fixture.target.id,
      'table_session.updated',
      { session: reference },
    );
    expect(result.session).toBe(fullSession);
  });

  it.each([
    { serviceFeePercent: 10, serviceFeeCents: 21, totalCents: 216 },
    { serviceFeePercent: 20, serviceFeeCents: 42, totalCents: 237 },
    { serviceFeePercent: 0, serviceFeeCents: 0, totalCents: 195 },
  ])(
    'recalculates merged OPEN consumption using the canonical current $serviceFeePercent% fee',
    async ({ serviceFeePercent, serviceFeeCents, totalCents }) => {
      const fixture = createMergeService();
      const scope = { tenantId: user.tenantId, branchId: user.branchId };
      for (const [index, bill] of [
        fixture.source.bill,
        fixture.target.bill,
      ].entries()) {
        Object.assign(bill, scope, {
          subtotalCents: 105,
          serviceFeeCents: 11,
          discountCents: index === 0 ? 5 : 10,
          totalCents: index === 0 ? 111 : 106,
          items: [
            {
              id: `item-${index}`,
              orderItemId: `order-item-${index}`,
              nameSnapshot: 'Prato',
              quantity: 1,
              unitPriceCents: 105,
              totalCents: 105,
            },
          ],
        });
      }
      // Model only persistence; use BillsService itself for the financial rule.
      fixture.tx.billItem.createMany.mockImplementation(
        ({ data }: { data: Prisma.BillItemCreateManyInput[] }) => {
          Object.assign(fixture.target.bill, {
            items: [...fixture.target.bill.items, ...data],
          });
          return Promise.resolve({ count: data.length });
        },
      );
      fixture.tx.bill.update.mockImplementation(
        ({
          where,
          data,
        }: {
          where: { id: string };
          data: Prisma.BillUpdateInput;
        }) => {
          const bill =
            where.id === fixture.target.bill.id
              ? fixture.target.bill
              : fixture.source.bill;
          Object.assign(bill, data);
          return Promise.resolve(bill);
        },
      );
      Object.assign(fixture.tx.bill, {
        findUnique: jest.fn().mockResolvedValue(fixture.target.bill),
      });
      const settings = {
        ensureBranchSettings: jest
          .fn()
          .mockResolvedValue({ serviceFeePercent }),
      };
      const canonicalBills = new BillsService(
        fixture.prisma as never,
        fixture.audit as never,
        fixture.realtime as never,
        settings as never,
        {} as never,
        {} as never,
      );
      fixture.bills.recalculateForReceiptWithin.mockImplementation(
        canonicalBills.recalculateForReceiptWithin.bind(canonicalBills),
      );

      await fixture.service.merge(user as never, fixture.source.id, {
        targetSessionId: fixture.target.id,
      });

      expect(fixture.target.bill).toMatchObject({
        status: BillStatus.OPEN,
        subtotalCents: 210,
        discountCents: 15,
        serviceFeeCents,
        totalCents,
      });
      expect(settings.ensureBranchSettings).toHaveBeenCalledWith(
        user.tenantId,
        user.branchId,
      );
      expect(fixture.source.bill.status).toBe(BillStatus.CANCELLED);
    },
  );

  it.each(['source', 'target'] as const)(
    'preserves a frozen PAYMENT_REQUESTED bill on the %s side by refusing the merge',
    async (side) => {
      const fixture = createMergeService();
      fixture[side].bill.status = BillStatus.PAYMENT_REQUESTED;

      await expect(
        fixture.service.merge(user as never, fixture.source.id, {
          targetSessionId: fixture.target.id,
        }),
      ).rejects.toThrow(
        'Nao e possivel juntar mesas depois de dividir, cobrar ou receber a conta.',
      );
      expect(fixture.prisma.$transaction).not.toHaveBeenCalled();
      expect(fixture.bills.recalculateForReceiptWithin).not.toHaveBeenCalled();
      expect(fixture[side].bill.serviceFeeCents).toBe(200);
    },
  );

  it('preserves the source bill history and moves the operational truth once', async () => {
    const sourceItem = {
      id: 'source-item',
      tenantId: user.tenantId,
      branchId: user.branchId,
      billId: 'bill-source',
      orderItemId: 'order-item-1',
      nameSnapshot: 'Prato',
      quantity: 1,
      unitPriceCents: 2_000,
      totalCents: 2_000,
    };
    const fixture = createMergeService({
      bill: {
        ...session('x', 'x', 'x', 'bill-source').bill,
        items: [sourceItem],
      },
    });

    const result = await fixture.service.merge(
      user as never,
      fixture.source.id,
      {
        targetSessionId: fixture.target.id,
        reason: 'Juntar grupo',
      },
    );

    expect(fixture.tx.billItem.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          billId: fixture.target.bill.id,
          orderItemId: sourceItem.orderItemId,
        }),
      ],
    });
    expect(fixture.tx.order.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { tableSessionId: fixture.target.id },
      }),
    );
    expect(fixture.tx.bill.update).toHaveBeenCalledWith({
      where: { id: fixture.source.bill.id, tenantId: user.tenantId },
      data: expect.objectContaining({
        status: BillStatus.CANCELLED,
      }) as Prisma.BillUpdateInput,
    });
    expect(fixture.tx.restaurantTable.update).toHaveBeenCalledWith({
      where: { id: fixture.source.tableId, tenantId: user.tenantId },
      data: { status: TableStatus.DIRTY, currentSessionId: null },
    });
    expect(fixture.events.appendWithin).toHaveBeenCalledWith(
      fixture.tx,
      expect.objectContaining({ eventType: 'table_session.merged' }),
    );
    expect(result).toEqual(
      expect.objectContaining({
        mergedSessionId: fixture.source.id,
        releasedTableId: fixture.source.tableId,
      }),
    );
  });

  it('locks sorted bills before sorted tables during merge', async () => {
    const fixture = createMergeService();

    await fixture.service.merge(user as never, fixture.source.id, {
      targetSessionId: fixture.target.id,
    });

    const lockTargets = fixture.tx.$queryRaw.mock.calls.map(
      ([query]) => (query as { values: unknown[] }).values[0],
    );
    expect(lockTargets).toEqual([
      fixture.source.bill.id,
      fixture.target.bill.id,
      fixture.source.table.id,
      fixture.target.table.id,
    ]);
  });

  it('refuses to merge after a payment, split or external charge exists', async () => {
    const fixture = createMergeService({
      bill: {
        ...session('x', 'x', 'x', 'bill-source').bill,
        paidCents: 500,
        payments: [{ id: 'payment-1' }],
      },
    });

    await expect(
      fixture.service.merge(user as never, fixture.source.id, {
        targetSessionId: fixture.target.id,
      }),
    ).rejects.toThrow(
      'Nao e possivel juntar mesas depois de dividir, cobrar ou receber a conta.',
    );
    expect(fixture.prisma.$transaction).not.toHaveBeenCalled();
  });

  // Auditoria de testes (item 12, fase 2, continuacao): divisao e cobranca
  // externa recusam SOZINHAS — antes so o texto `splits.length > 0` e
  // `paymentCharges.length > 0` era procurado (floor-operations-contract).
  it.each([
    ['uma divisao', { splits: [{ id: 'split-1' }] }],
    ['uma cobranca externa', { paymentCharges: [{ id: 'charge-1' }] }],
    ['um pagamento sem valor somado', { payments: [{ id: 'payment-1' }] }],
    [
      'um recebimento declarado',
      { receiptDeclarations: [{ id: 'receipt-1' }] },
    ],
  ])('refuses to merge a bill with only %s', async (_label, monetized) => {
    const fixture = createMergeService({
      bill: { ...session('x', 'x', 'x', 'bill-source').bill, ...monetized },
    });

    await expect(
      fixture.service.merge(user as never, fixture.source.id, {
        targetSessionId: fixture.target.id,
      }),
    ).rejects.toThrow(
      'Nao e possivel juntar mesas depois de dividir, cobrar ou receber a conta.',
    );
    expect(fixture.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('runs the merge transaction as serializable', async () => {
    const fixture = createMergeService();

    await fixture.service.merge(user as never, fixture.source.id, {
      targetSessionId: fixture.target.id,
    });

    expect(fixture.prisma.$transaction).toHaveBeenCalledWith(
      expect.any(Function),
      expect.objectContaining({
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      }),
    );
  });

  it('refuses a receipt declared after merge preflight without moving consumption', async () => {
    const fixture = createMergeService();
    fixture.tx.tableSession.findMany.mockResolvedValue([
      {
        ...fixture.source,
        bill: {
          ...fixture.source.bill,
          receiptDeclarations: [{ id: 'receipt-during-merge' }],
        },
      },
      fixture.target,
    ]);

    await expect(
      fixture.service.merge(user as never, fixture.source.id, {
        targetSessionId: fixture.target.id,
      }),
    ).rejects.toThrow(
      'Nao e possivel juntar mesas depois de dividir, cobrar ou receber a conta.',
    );
    expect(fixture.tx.order.updateMany).not.toHaveBeenCalled();
    expect(fixture.tx.bill.update).not.toHaveBeenCalled();
    expect(fixture.events.appendWithin).not.toHaveBeenCalled();
  });

  it.each([
    ['origem', 'source'],
    ['destino', 'target'],
  ] as const)(
    'rejects merge when the %s session moved to an unlocked table after preflight',
    async (_label, movedSide) => {
      const fixture = createMergeService();
      const moved = session(
        movedSide === 'source' ? fixture.source.id : fixture.target.id,
        `table-intermediate-${movedSide}`,
        movedSide === 'source' ? '03' : '04',
        movedSide === 'source'
          ? fixture.source.bill.id
          : fixture.target.bill.id,
      );
      fixture.tx.tableSession.findMany.mockResolvedValue(
        movedSide === 'source'
          ? [moved, fixture.target]
          : [fixture.source, moved],
      );

      await expect(
        fixture.service.merge(user as never, fixture.source.id, {
          targetSessionId: fixture.target.id,
        }),
      ).rejects.toThrow(
        'As sessoes mudaram de mesa ou conta. Atualize o salao antes de juntar.',
      );

      expect(fixture.tx.$queryRaw).toHaveBeenCalledTimes(4);
      expect(fixture.tx.order.updateMany).not.toHaveBeenCalled();
      expect(fixture.tx.bill.update).not.toHaveBeenCalled();
      expect(fixture.tx.restaurantTable.update).not.toHaveBeenCalled();
      expect(fixture.events.appendWithin).not.toHaveBeenCalled();
    },
  );
});
