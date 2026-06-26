import { RealtimeService } from './realtime.service';

describe('RealtimeService', () => {
  it('emits and logs through a Socket.IO namespace', () => {
    const emit = jest.fn();
    const to = jest.fn().mockReturnValue({ emit });
    const room =
      'tenant:tenant-1:branch:branch-1:permission:order.view';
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
});
