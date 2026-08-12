import {
  runCriticalBranchCommand,
  runCriticalPublicCommand,
} from './critical-command';

describe('critical command boundary', () => {
  const handler = jest.fn().mockResolvedValue({ ok: true });
  const runTransactional = jest.fn().mockResolvedValue({ ok: true });
  const idempotency = { runTransactional } as never;

  beforeEach(() => jest.clearAllMocks());

  it('partitions authenticated commands by tenant/branch and actor', async () => {
    await runCriticalBranchCommand(
      idempotency,
      { sub: 'user-1', tenantId: 'tenant-1', branchId: 'branch-1' } as never,
      {
        scope: 'order.create',
        key: 'critical-key-0001',
        request: { items: [] },
        handler,
      },
    );

    expect(runTransactional).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        actorId: 'user-1',
        scope: 'order.create',
        key: 'critical-key-0001',
      }),
    );
  });

  it('fails before journaling when an authenticated command has no branch', () => {
    expect(() =>
      runCriticalBranchCommand(
        idempotency,
        { sub: 'user-1', tenantId: 'tenant-1', branchId: null } as never,
        {
          scope: 'order.create',
          key: 'critical-key-0001',
          request: {},
          handler,
        },
      ),
    ).toThrow('Usuario sem filial ativa.');
    expect(runTransactional).not.toHaveBeenCalled();
  });

  it('supports an anonymous public resolver without weakening tenant scope', async () => {
    await runCriticalPublicCommand(
      idempotency,
      { tenantId: 'tenant-1', branchId: 'branch-1' },
      {
        scope: 'public-order.create',
        key: 'critical-key-0001',
        request: { clientRequestId: 'request-1' },
        handler,
      },
    );

    expect(runTransactional).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        actorId: null,
      }),
    );
  });
});
