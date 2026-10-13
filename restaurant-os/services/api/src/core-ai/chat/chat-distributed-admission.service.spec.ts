import { ChatDistributedAdmissionService } from './chat-distributed-admission.service';

function harness() {
  const tenantSlotUpdate = jest.fn<Promise<{ count: number }>, [unknown]>();
  const prisma = {
    aiChatUserRateLimit: {
      create: jest.fn(),
      findUnique: jest.fn(),
      updateMany: jest.fn(),
    },
    aiChatTenantSlot: {
      upsert: jest.fn().mockResolvedValue({}),
      updateMany: tenantSlotUpdate,
    },
  };
  return {
    prisma,
    service: new ChatDistributedAdmissionService(prisma as never),
  };
}

describe('ChatDistributedAdmissionService', () => {
  it('increments one shared user window and rejects the ninth request', async () => {
    const { prisma, service } = harness();
    const now = new Date('2026-08-13T12:00:00.000Z');
    prisma.aiChatUserRateLimit.findUnique
      .mockResolvedValueOnce({ windowStartedAt: now, count: 7 })
      .mockResolvedValueOnce({ windowStartedAt: now, count: 8 });
    prisma.aiChatUserRateLimit.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });

    await expect(
      service.consumeUserRate({
        tenantId: 'tenant-1',
        subjectId: 'user-1',
        now,
      }),
    ).resolves.toBeUndefined();
    await expect(
      service.consumeUserRate({
        tenantId: 'tenant-1',
        subjectId: 'user-1',
        now,
      }),
    ).rejects.toMatchObject({ status: 429 });
  });

  it('claims one of two tenant slots with CAS and releases only its token', async () => {
    const { prisma, service } = harness();
    prisma.aiChatTenantSlot.updateMany
      .mockResolvedValueOnce({ count: 0 })
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 1 });
    const signal = new AbortController().signal;

    const lease = await service.acquireTenant({
      tenantId: 'tenant-1',
      requestId: 'request-1',
      signal,
    });
    expect(lease).toMatchObject({
      tenantId: 'tenant-1',
      slot: 1,
    });
    expect(typeof lease.leaseToken).toBe('string');

    await service.releaseTenant(lease);
    expect(prisma.aiChatTenantSlot.updateMany).toHaveBeenLastCalledWith({
      where: {
        tenantId: 'tenant-1',
        slot: 1,
        leaseToken: lease.leaseToken,
      },
      data: { requestId: null, leaseToken: null, leaseExpiresAt: null },
    });
  });

  it('renews only the same distributed fencing token while orphan work settles', async () => {
    const { prisma, service } = harness();
    prisma.aiChatTenantSlot.updateMany.mockResolvedValueOnce({ count: 1 });
    const lease = {
      tenantId: 'tenant-1',
      slot: 0,
      leaseToken: 'lease-token-1',
      leaseExpiresAt: new Date(Date.now() + 30_000),
    };

    await expect(service.renewTenant(lease)).resolves.toBe(true);
    const renewalArgument = prisma.aiChatTenantSlot.updateMany.mock
      .calls[0]?.[0] as
      { where?: unknown; data?: { leaseExpiresAt?: unknown } } | undefined;
    expect(renewalArgument).toMatchObject({
      where: {
        tenantId: 'tenant-1',
        slot: 0,
        leaseToken: 'lease-token-1',
      },
      data: {},
    });
    expect(renewalArgument?.data?.leaseExpiresAt).toBeInstanceOf(Date);
  });
});
