import {
  BadRequestException,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import type { JwtPayload, SupportSessionPayload } from './auth.types';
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
  const authorization = {
    reason: 'Cliente solicitou diagnóstico somente leitura.',
    ticketId: 'SUP-42',
    consentGranted: true,
    consentReference: 'consent-record-42',
  } as const;

  function setup(targetUser = target) {
    const signAsync = jest
      .fn<Promise<string>, [JwtPayload, Record<string, unknown>]>()
      .mockResolvedValue('access-token');
    const verifyAsync = jest
      .fn<Promise<JwtPayload>, [string, Record<string, unknown>]>()
      .mockRejectedValue(new Error('verify result not arranged'));
    const jwtService = {
      signAsync,
      verifyAsync,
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
        findUnique: jest
          .fn()
          .mockImplementation(({ where }: { where: { id: string } }) =>
            where.id === actor.sub
              ? Promise.resolve({
                  id: actor.sub,
                  status: 'ACTIVE',
                  authVersion: actor.authVersion,
                  email: actor.email,
                })
              : Promise.resolve(targetUser),
          ),
        update: jest.fn().mockResolvedValue(undefined),
      },
      auditLog: {
        findMany: jest
          .fn<Promise<unknown[]>, [Record<string, unknown>]>()
          .mockResolvedValue([]),
      },
      $transaction: jest.fn(
        (operation: (tx: unknown) => Promise<unknown>): Promise<unknown> =>
          operation(prisma),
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
      service.impersonate(target.id, actor, authorization),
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
      service.impersonate(target.id, actor, {
        ...authorization,
        reason: 'Diagnosticar incidente INC-42 autorizado.',
      }),
    ).rejects.toThrow('audit unavailable');
    const auditCalls = auditLogService.create.mock.calls as unknown as Array<
      [
        {
          action: string;
          userId: string;
          metadata: Record<string, unknown>;
        },
      ]
    >;
    expect(auditCalls[0]?.[0]).toMatchObject({
      action: 'platform.support_session_started',
      userId: actor.sub,
      metadata: {
        actorUserId: actor.sub,
        actorTenantId: actor.tenantId,
        actorAuthVersion: actor.authVersion,
        subjectUserId: target.id,
        ticketId: authorization.ticketId,
        reason: 'Diagnosticar incidente INC-42 autorizado.',
        consentGranted: true,
        consentReference: authorization.consentReference,
        scope: 'READ_ONLY',
      },
    });
    expect(typeof auditCalls[0]?.[0].metadata.actorEmailRef).toBe('string');
    expect(typeof auditCalls[0]?.[0].metadata.subjectEmailRef).toBe('string');
    expect(JSON.stringify(auditCalls)).not.toContain(actor.email);
    expect(JSON.stringify(auditCalls)).not.toContain(target.email);
  });

  it('issues a short access-only impersonation primitive', async () => {
    const { service, jwtService, prisma } = setup();

    await expect(
      service.impersonate(target.id, actor, authorization),
    ).resolves.toMatchObject({
      accessToken: 'access-token',
      expiresInSeconds: 300,
    });
    expect(prisma.refreshToken.create).not.toHaveBeenCalled();
    const [signedPayload, signedOptions] = jwtService.signAsync.mock.calls[0];
    expect(signedPayload).toMatchObject({
      sub: target.id,
      act: { sub: actor.sub },
      sessionKind: 'SUPPORT',
      supportTicketId: authorization.ticketId,
      supportScope: 'READ_ONLY',
    });
    expect(typeof signedPayload.supportSessionId).toBe('string');
    expect(signedOptions).toMatchObject({ expiresIn: '300s' });
  });

  it('requires reason, ticket and recorded consent before resolving a target', async () => {
    const { service, jwtService, prisma } = setup();

    await expect(
      service.impersonate(target.id, actor, {
        reason: 'short',
        ticketId: '',
        consentGranted: false as never,
        consentReference: '',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
    expect(jwtService.signAsync).not.toHaveBeenCalled();
  });

  describe('support session journal', () => {
    const supportPayload: SupportSessionPayload = {
      sub: target.id,
      tenantId: target.tenantId,
      branchId: target.branchId,
      email: target.email,
      authVersion: target.authVersion,
      act: { sub: actor.sub },
      sessionKind: 'SUPPORT',
      supportSessionId: '11111111-1111-4111-8111-111111111111',
      supportTicketId: authorization.ticketId,
      supportScope: 'READ_ONLY',
      exp: Math.floor(Date.now() / 1000) + 300,
    };
    const start = {
      id: 'audit-start',
      action: 'platform.support_session_started',
      userId: actor.sub,
      metadata: {
        supportSessionId: supportPayload.supportSessionId,
        actorUserId: actor.sub,
        actorTenantId: actor.tenantId,
        actorAuthVersion: actor.authVersion,
        subjectUserId: target.id,
        ticketId: authorization.ticketId,
        expiresAt: new Date(Date.now() + 300_000).toISOString(),
        scope: 'READ_ONLY',
      },
    };

    it('requires a matching, unexpired START and no STOP on every request', async () => {
      const { service, prisma } = setup();
      prisma.auditLog.findMany.mockResolvedValueOnce([start]);

      await expect(
        service.assertSupportSessionActive(supportPayload),
      ).resolves.toBeUndefined();
      expect(prisma.auditLog.findMany.mock.calls[0]?.[0]).toMatchObject({
        where: {
          tenantId: target.tenantId,
          entityId: supportPayload.supportSessionId,
        },
      });
    });

    it.each([
      ['missing START', []],
      [
        'persisted STOP',
        [
          start,
          {
            id: supportPayload.supportSessionId,
            action: 'platform.support_session_stopped',
            userId: actor.sub,
            metadata: {},
          },
        ],
      ],
      [
        'expired journal',
        [
          {
            ...start,
            metadata: {
              ...start.metadata,
              expiresAt: new Date(Date.now() - 1_000).toISOString(),
            },
          },
        ],
      ],
    ])('rejects a %s', async (_label, journal) => {
      const { service, prisma } = setup();
      prisma.auditLog.findMany.mockResolvedValueOnce(journal);

      await expect(
        service.assertSupportSessionActive(supportPayload),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    });

    it('revokes the support session when its actor is no longer active', async () => {
      const { service, prisma } = setup();
      prisma.auditLog.findMany.mockResolvedValueOnce([start]);
      prisma.user.findUnique.mockResolvedValueOnce(null);

      await expect(
        service.assertSupportSessionActive(supportPayload),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    });

    it('stops only the support session and is idempotent', async () => {
      const { service, jwtService, auditLogService, prisma } = setup();
      jwtService.verifyAsync.mockResolvedValue(supportPayload);
      prisma.auditLog.findMany
        .mockResolvedValueOnce([start])
        .mockResolvedValueOnce([
          start,
          {
            id: supportPayload.supportSessionId,
            action: 'platform.support_session_stopped',
            userId: actor.sub,
            metadata: {},
          },
        ]);

      await expect(
        service.stopSupportSessionFromAccessToken(
          'support-access-token',
          'explicit_stop',
        ),
      ).resolves.toBe(true);
      await expect(
        service.stopSupportSessionFromAccessToken(
          'support-access-token',
          'explicit_stop',
        ),
      ).resolves.toBe(true);

      expect(auditLogService.create).toHaveBeenCalledTimes(1);
      expect(auditLogService.create).toHaveBeenCalledWith(
        expect.objectContaining({
          id: supportPayload.supportSessionId,
          action: 'platform.support_session_stopped',
          userId: actor.sub,
        }),
      );
      expect(prisma.refreshToken.deleteMany).not.toHaveBeenCalled();
      expect(prisma.user.update).not.toHaveBeenCalled();
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('can stop an expired support token so the actor refresh remains recoverable', async () => {
      const { service, jwtService, prisma } = setup();
      jwtService.verifyAsync.mockResolvedValue({
        ...supportPayload,
        exp: Math.floor(Date.now() / 1000) - 60,
      });
      prisma.auditLog.findMany.mockResolvedValueOnce([start]);

      await expect(
        service.stopSupportSessionFromAccessToken(
          'expired-support-access',
          'refresh',
        ),
      ).resolves.toBe(true);

      expect(jwtService.verifyAsync.mock.calls[0]?.[1]).toMatchObject({
        ignoreExpiration: true,
      });
    });
  });

  it('never turns an impersonated grant into a longer MFA-upgraded token', async () => {
    const { service, jwtService } = setup();
    const impersonated: JwtPayload = {
      sub: target.id,
      tenantId: target.tenantId,
      branchId: target.branchId,
      email: target.email,
      authVersion: target.authVersion,
      act: { sub: actor.sub },
      sessionKind: 'SUPPORT',
      supportSessionId: 'support-session-step-up',
      supportTicketId: authorization.ticketId,
      supportScope: 'READ_ONLY',
      exp: Math.floor(Date.now() / 1000) + 300,
    };

    await expect(
      service.stepUp(impersonated, { type: 'TOTP', code: '123456' } as never),
    ).rejects.toMatchObject({
      response: {
        code: 'IMPERSONATION_ACCOUNT_SECURITY_FORBIDDEN',
        message:
          'Acoes de seguranca da conta nao podem ser executadas durante impersonacao.',
      },
    });
    expect(jwtService.signAsync).not.toHaveBeenCalled();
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
