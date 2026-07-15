import { UserStatus } from '@prisma/client';
import { ResourceCapacityService } from './resource-capacity.service';

describe('ResourceCapacityService', () => {
  function fixture(input: {
    capabilityLimit: number | null;
    enabled?: boolean;
    branches?: number;
    users?: number;
  }) {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ locked: false }]),
      branch: { count: jest.fn().mockResolvedValue(input.branches ?? 0) },
      user: { count: jest.fn().mockResolvedValue(input.users ?? 0) },
    };
    const entitlements = {
      resolveWithin: jest.fn().mockResolvedValue({
        enabled: input.enabled ?? true,
        limit: input.capabilityLimit,
      }),
    };
    return {
      service: new ResourceCapacityService(entitlements as never),
      tx,
      entitlements,
    };
  }

  it('serializes and rejects another active user at the contracted limit', async () => {
    const { service, tx, entitlements } = fixture({
      capabilityLimit: 10,
      users: 10,
    });

    await expect(
      service.assertUserActivationAllowedWithin(tx as never, 'tenant-1'),
    ).rejects.toMatchObject({
      response: {
        code: 'COMMERCIAL_QUOTA_EXCEEDED',
        limit: 10,
        consumed: 10,
        requested: 1,
      },
    });

    expect(tx.user.count).toHaveBeenCalledWith({
      where: { tenantId: 'tenant-1', status: UserStatus.ACTIVE },
    });
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      entitlements.resolveWithin.mock.invocationCallOrder[0],
    );
    expect(entitlements.resolveWithin).toHaveBeenCalledWith(
      tx,
      'tenant-1',
      'users.max',
    );
  });

  it('does not count the target user twice when reactivating it', async () => {
    const { service, tx } = fixture({ capabilityLimit: 2, users: 1 });

    await expect(
      service.assertUserActivationAllowedWithin(
        tx as never,
        'tenant-1',
        'user-1',
      ),
    ).resolves.toMatchObject({ current: 1 });
    expect(tx.user.count).toHaveBeenCalledWith({
      where: {
        tenantId: 'tenant-1',
        status: UserStatus.ACTIVE,
        id: { not: 'user-1' },
      },
    });
  });

  it('keeps LEGACY_FULL-style null limits unlimited', async () => {
    const { service, tx } = fixture({
      capabilityLimit: null,
      branches: 500,
    });

    await expect(
      service.assertBranchCreationAllowedWithin(tx as never, 'tenant-1'),
    ).resolves.toMatchObject({
      capability: 'branches.max',
      current: 500,
      decision: { allowed: true, limit: null, remaining: null },
    });
  });

  it('treats a disabled resource capability as zero capacity', async () => {
    const { service, tx } = fixture({
      capabilityLimit: null,
      enabled: false,
    });

    await expect(
      service.assertBranchCreationAllowedWithin(tx as never, 'tenant-1'),
    ).rejects.toMatchObject({
      response: { code: 'COMMERCIAL_QUOTA_EXCEEDED', limit: 0 },
    });
  });
});
