import { RealtimeService } from './realtime.service';

describe('RealtimeService', () => {
  it('emits and logs through a Socket.IO namespace', () => {
    const emit = jest.fn();
    const to = jest.fn().mockReturnValue({ emit });
    const room = 'tenant:tenant-1:branch:branch-1:permission:order.view';
    const namespace = {
      to,
      adapter: {
        rooms: new Map([[room, new Set(['socket-1'])]]),
      },
      server: {
        engine: {
          clientsCount: 1,
        },
      },
    };
    const service = new RealtimeService();
    service.bindNamespace(namespace as never);

    expect(() =>
      service.emitToBranch('tenant-1', 'branch-1', 'order.sent', {
        orderId: 'order-1',
      }),
    ).not.toThrow();

    expect(to).toHaveBeenCalledWith([room]);
    expect(emit).toHaveBeenCalledWith(
      'order.sent',
      expect.objectContaining({
        event: 'order.sent',
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        data: { orderId: 'order-1' },
      }),
    );
  });

  it('emits session events to permission-scoped rooms', () => {
    const emit = jest.fn();
    const to = jest.fn().mockReturnValue({ emit });
    const billRoom =
      'tenant:tenant-1:branch:branch-1:session:session-1:permission:bill.view';
    const cashRoom =
      'tenant:tenant-1:branch:branch-1:session:session-1:permission:cash_register.view';
    const namespace = {
      to,
      adapter: {
        rooms: new Map([
          [billRoom, new Set(['socket-1'])],
          [cashRoom, new Set(['socket-2'])],
        ]),
      },
      server: {
        engine: {
          clientsCount: 2,
        },
      },
    };
    const service = new RealtimeService();
    service.bindNamespace(namespace as never);

    service.emitToSession('tenant-1', 'branch-1', 'session-1', 'bill.updated', {
      billId: 'bill-1',
    });

    expect(to).toHaveBeenCalledWith([billRoom, cashRoom]);
    expect(to).not.toHaveBeenCalledWith([
      'tenant:tenant-1:branch:branch-1:session:session-1',
    ]);
    expect(emit).toHaveBeenCalledWith(
      'bill.updated',
      expect.objectContaining({
        event: 'bill.updated',
        data: { billId: 'bill-1' },
      }),
    );
  });

  it('never broadcasts receipt evidence to shared bill/cash/table rooms or mutates the REST result', () => {
    const emit = jest.fn();
    const to = jest.fn().mockReturnValue({ emit });
    const service = new RealtimeService();
    service.bindNamespace({
      to,
      adapter: { rooms: new Map() },
      server: { engine: { clientsCount: 0 } },
    } as never);
    const evidence = [
      {
        id: 'receipt-1',
        note: 'private-proof',
        proofReference: 'private-proof',
        declaredByName: 'private-proof',
      },
    ];
    const bill = {
      id: 'bill-1',
      totalCents: 1000,
      receiptDeclarations: evidence,
    };
    service.emitToSession('tenant-1', 'branch-1', 'session-1', 'bill.updated', {
      bill,
    });
    expect(to).toHaveBeenCalledWith([
      'tenant:tenant-1:branch:branch-1:session:session-1:permission:bill.view',
      'tenant:tenant-1:branch:branch-1:session:session-1:permission:cash_register.view',
    ]);
    expect(emit).toHaveBeenLastCalledWith(
      'bill.updated',
      expect.objectContaining({
        data: { bill: { id: 'bill-1', totalCents: 1000 } },
      }),
    );
    service.emitToBranch('tenant-1', 'branch-1', 'table_session.updated', {
      session: {
        id: 'session-1',
        bill,
        orders: [{ id: 'order-1', session: { bill } }],
      },
      note: 'legacy-operational-note',
    });
    expect(JSON.stringify(emit.mock.calls)).not.toContain('private-proof');
    expect(emit).toHaveBeenLastCalledWith(
      'table_session.updated',
      expect.objectContaining({
        data: {
          session: {
            id: 'session-1',
            bill: { id: 'bill-1', totalCents: 1000 },
            orders: [
              {
                id: 'order-1',
                session: { bill: { id: 'bill-1', totalCents: 1000 } },
              },
            ],
          },
          note: 'legacy-operational-note',
        },
      }),
    );
    expect(bill.receiptDeclarations).toBe(evidence);
    expect(evidence[0].proofReference).toBe('private-proof');
  });

  it('routes Sinapse revision events (ai.*) to the report.view room, never to the whole branch', () => {
    const emit = jest.fn();
    const to = jest.fn().mockReturnValue({ emit });
    const reportRoom = 'tenant:tenant-1:branch:branch-1:permission:report.view';
    const namespace = {
      to,
      adapter: { rooms: new Map([[reportRoom, new Set(['socket-1'])]]) },
      server: { engine: { clientsCount: 1 } },
    };
    const service = new RealtimeService();
    service.bindNamespace(namespace as never);

    service.emitToBranch('tenant-1', 'branch-1', 'ai.forecast.updated', {
      generatedAt: '2026-09-06T12:00:00.000Z',
    });

    expect(to).toHaveBeenCalledWith([reportRoom]);
    expect(to).not.toHaveBeenCalledWith(['tenant:tenant-1:branch:branch-1']);
    expect(emit).toHaveBeenCalledWith(
      'ai.forecast.updated',
      expect.objectContaining({ event: 'ai.forecast.updated' }),
    );
  });

  it('routes the run receipt revision (cash_register.delivery_run.updated) only to the cash_register.view room, with ids only', () => {
    const emit = jest.fn();
    const to = jest.fn().mockReturnValue({ emit });
    const cashRoom =
      'tenant:tenant-1:branch:branch-1:permission:cash_register.view';
    const namespace = {
      to,
      adapter: { rooms: new Map([[cashRoom, new Set(['socket-1'])]]) },
      server: { engine: { clientsCount: 1 } },
    };
    const service = new RealtimeService();
    service.bindNamespace(namespace as never);

    service.emitToBranch(
      'tenant-1',
      'branch-1',
      'cash_register.delivery_run.updated',
      { runId: 'run-1', receiptId: 'rcpt-2', seq: 2 },
    );

    expect(to).toHaveBeenCalledTimes(1);
    expect(to).toHaveBeenCalledWith([cashRoom]);
    expect(to).not.toHaveBeenCalledWith(['tenant:tenant-1:branch:branch-1']);
    expect(to).not.toHaveBeenCalledWith([
      'tenant:tenant-1:branch:branch-1:permission:delivery.view',
    ]);
    expect(emit).toHaveBeenCalledWith(
      'cash_register.delivery_run.updated',
      expect.objectContaining({
        event: 'cash_register.delivery_run.updated',
        data: { runId: 'run-1', receiptId: 'rcpt-2', seq: 2 },
      }),
    );
  });

  it('defers an emission owned by an idempotent transaction until commit', () => {
    const emit = jest.fn();
    const to = jest.fn().mockReturnValue({ emit });
    let afterCommit: (() => void | Promise<void>) | undefined;
    const prisma = {
      deferAfterCommitIfActive: jest.fn(
        (operation: () => void | Promise<void>) => {
          afterCommit = operation;
          return true;
        },
      ),
    };
    const service = new RealtimeService(prisma as never);
    service.bindNamespace({
      to,
      adapter: { rooms: new Map() },
      server: { engine: { clientsCount: 0 } },
    } as never);

    service.emitToBranch('tenant-1', 'branch-1', 'order.sent', {
      orderId: 'order-1',
    });
    expect(emit).not.toHaveBeenCalled();

    if (!afterCommit) throw new Error('missing deferred emission');
    void afterCommit();
    expect(emit).toHaveBeenCalledTimes(1);
  });
});
