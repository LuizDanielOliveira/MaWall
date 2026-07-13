import { ForbiddenException } from '@nestjs/common';
import type { JwtPayload } from './auth.types';
import { AuthService } from './auth.service';

describe('AuthService privileged access', () => {
  const actor: JwtPayload = {
    sub: 'platform-user',
    tenantId: 'platform-tenant',
    branchId: null,
    email: 'platform@example.com',
    authVersion: 1,
  };
  const target = {
    id: 'target-user',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    email: 'customer@example.com',
    name: 'Customer',
    status: 'ACTIVE',
    authVersion: 1,
  };

  function setup(targetUser = target) {
    const jwtService = {
      signAsync: jest.fn().mockResolvedValue('access-token'),
    };
    const configService = {
      get: jest.fn((key: string, fallback?: string) => {
        if (key === 'SUPER_ADMIN_EMAILS') return 'platform@example.com';
        if (key === 'JWT_ACCESS_EXPIRES_IN') return '15m';
        if (key === 'JWT_REFRESH_EXPIRES_IN') return '7d';
        return fallback;
      }),
      getOrThrow: jest.fn().mockReturnValue('secret'),
    };
    const auditLogService = {
      create: jest.fn().mockResolvedValue(undefined),
    };
    const prisma = {
      refreshToken: {
        create: jest.fn().mockResolvedValue(undefined),
        findFirst: jest.fn(),
        deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      user: {
        findUnique: jest.fn().mockResolvedValue(targetUser),
        update: jest.fn().mockResolvedValue(undefined),
      },
      $transaction: jest.fn((operations: Array<Promise<unknown>>) =>
        Promise.all(operations),
      ),
    };
    const service = new AuthService(
      {} as never,
      jwtService as never,
      configService as never,
      auditLogService as never,
      prisma as never,
      {
        createLoginChallenge: jest.fn().mockResolvedValue(null),
      } as never,
    );
    return { service, jwtService, auditLogService, prisma };
  }

  it('does not allow impersonating another platform superadmin', async () => {
    const { service, jwtService, prisma } = setup({
      ...target,
      email: 'platform@example.com',
    });

    await expect(
      service.impersonate(target.id, actor, 'support case'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(jwtService.signAsync).not.toHaveBeenCalled();
    expect(prisma.refreshToken.create).not.toHaveBeenCalled();
  });

  it('fails closed when mandatory impersonation audit cannot be persisted', async () => {
    const { service, auditLogService } = setup();
    auditLogService.create.mockRejectedValueOnce(
      new Error('audit unavailable'),
    );

    await expect(
      service.impersonate(target.id, actor, 'incident INC-42'),
    ).rejects.toThrow('audit unavailable');
    const auditCalls = auditLogService.create.mock.calls as unknown as Array<
      [
        {
          action: string;
          metadata: Record<string, unknown>;
        },
      ]
    >;
    expect(auditCalls[0]?.[0]).toMatchObject({
      action: 'platform.impersonation_started',
      metadata: {
        impersonatedByUserId: actor.sub,
        impersonatedByEmail: actor.email,
        reason: 'incident INC-42',
      },
    });
  });

  it('increments authVersion and revokes every refresh token on logout', async () => {
    const { service, prisma } = setup();
    prisma.refreshToken.findFirst.mockResolvedValueOnce({
      userId: target.id,
    });

    await expect(service.logout('raw-refresh-token')).resolves.toEqual({
      success: true,
    });

    expect(prisma.refreshToken.deleteMany).toHaveBeenCalledWith({
      where: { userId: target.id },
    });
    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: target.id },
      data: { authVersion: { increment: 1 } },
    });
  });
});
