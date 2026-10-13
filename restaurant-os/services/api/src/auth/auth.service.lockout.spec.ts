import { UnauthorizedException } from '@nestjs/common';
import * as argon2 from 'argon2';
import { AuthService } from './auth.service';

jest.mock('argon2', () => ({
  verify: jest.fn(),
}));

const argon2Verify = argon2.verify as jest.Mock;

type AuditCall = [{ action: string; metadata: { reason?: string } }];

function auditReasons(auditLogService: { create: jest.Mock }) {
  const calls = auditLogService.create.mock.calls as unknown as AuditCall[];
  return calls.map(([entry]) => entry.metadata?.reason);
}

describe('AuthService account lockout', () => {
  const baseUser = {
    id: 'user-1',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    email: 'user@example.com',
    name: 'User',
    passwordHash: 'argon2-hash',
    status: 'ACTIVE',
    authVersion: 1,
    failedLoginAttempts: 0,
    loginLockedUntil: null as Date | null,
    roles: [],
  };

  function setup(user: Partial<typeof baseUser> = {}) {
    const resolvedUser = { ...baseUser, ...user };
    const usersService = {
      findByEmail: jest.fn().mockResolvedValue(resolvedUser),
      findAuthUserById: jest.fn().mockResolvedValue({
        id: resolvedUser.id,
        email: resolvedUser.email,
        name: resolvedUser.name,
        tenantId: resolvedUser.tenantId,
        branchId: resolvedUser.branchId,
      }),
    };
    const configService = {
      get: jest.fn((_key: string, fallback?: string | number) => fallback),
      getOrThrow: jest.fn().mockReturnValue('secret'),
    };
    const auditLogService = {
      create: jest.fn().mockResolvedValue(undefined),
    };
    const prisma = {
      $queryRaw: jest.fn().mockResolvedValue([
        {
          authVersion: resolvedUser.authVersion,
          status: resolvedUser.status,
        },
      ]),
      $transaction: jest.fn(
        (operation: (tx: unknown) => Promise<unknown>): Promise<unknown> =>
          operation(prisma),
      ),
      refreshToken: {
        create: jest.fn().mockResolvedValue(undefined),
      },
      user: {
        update: jest.fn().mockResolvedValue({ failedLoginAttempts: 1 }),
      },
    };
    const service = new AuthService(
      usersService as never,
      { signAsync: jest.fn().mockResolvedValue('access-token') } as never,
      configService as never,
      auditLogService as never,
      prisma as never,
      { createLoginChallenge: jest.fn().mockResolvedValue(null) } as never,
    );
    return { service, prisma, auditLogService };
  }

  beforeEach(() => {
    argon2Verify.mockReset();
  });

  it('rejects a locked account before verifying the password', async () => {
    const { service, prisma, auditLogService } = setup({
      loginLockedUntil: new Date(Date.now() + 60_000),
    });

    await expect(
      service.login('user@example.com', 'whatever', false, '1.2.3.4'),
    ).rejects.toThrow('Conta temporariamente bloqueada');

    expect(argon2Verify).not.toHaveBeenCalled();
    expect(prisma.user.update).not.toHaveBeenCalled();
    expect(auditReasons(auditLogService)).toContain('account_locked');
  });

  it('increments the failure counter on wrong password without locking below the threshold', async () => {
    const { service, prisma, auditLogService } = setup();
    argon2Verify.mockResolvedValue(false);
    prisma.user.update.mockResolvedValueOnce({ failedLoginAttempts: 3 });

    await expect(
      service.login('user@example.com', 'wrong', false, '1.2.3.4'),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(prisma.user.update).toHaveBeenCalledTimes(1);
    expect(prisma.user.update).toHaveBeenCalledWith({
      // Chave COMPOSTA: `User` e tenant-scoped, e o contador passou a viver em
      // `account-lockout.ts`, compartilhado com o segundo fator (02/09/2026).
      where: { tenantId_id: { tenantId: baseUser.tenantId, id: baseUser.id } },
      data: { failedLoginAttempts: { increment: 1 } },
      select: { failedLoginAttempts: true },
    });
    expect(auditReasons(auditLogService)).toContain('invalid_password');
  });

  it('locks the account when the failure threshold is reached', async () => {
    const { service, prisma, auditLogService } = setup();
    argon2Verify.mockResolvedValue(false);
    prisma.user.update
      .mockResolvedValueOnce({ failedLoginAttempts: 10 })
      .mockResolvedValueOnce(undefined);

    await expect(
      service.login('user@example.com', 'wrong', false, '1.2.3.4'),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(prisma.user.update).toHaveBeenCalledTimes(2);
    const lockCall = prisma.user.update.mock.calls[1] as unknown as [
      {
        where: { tenantId_id: { tenantId: string; id: string } };
        data: { failedLoginAttempts: number; loginLockedUntil: Date };
      },
    ];
    expect(lockCall[0].where).toEqual({
      tenantId_id: { tenantId: baseUser.tenantId, id: baseUser.id },
    });
    expect(lockCall[0].data.failedLoginAttempts).toBe(0);
    expect(lockCall[0].data.loginLockedUntil).toBeInstanceOf(Date);
    expect(lockCall[0].data.loginLockedUntil.getTime()).toBeGreaterThan(
      Date.now(),
    );
    expect(auditReasons(auditLogService)).toContain('invalid_password_lockout');
  });

  it('resets the counter after a successful login and lets an expired lock through', async () => {
    const { service, prisma } = setup({
      failedLoginAttempts: 4,
      loginLockedUntil: new Date(Date.now() - 60_000),
    });
    argon2Verify.mockResolvedValue(true);

    const result = await service.login(
      'user@example.com',
      'correct',
      false,
      '1.2.3.4',
    );

    expect(result.mfaRequired).toBe(false);
    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: baseUser.id },
      data: { failedLoginAttempts: 0, loginLockedUntil: null },
    });
  });

  it('never turns a counter write failure into a 500', async () => {
    const { service, prisma } = setup();
    argon2Verify.mockResolvedValue(false);
    prisma.user.update.mockRejectedValue(new Error('db down'));

    await expect(
      service.login('user@example.com', 'wrong', false, '1.2.3.4'),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });
});
