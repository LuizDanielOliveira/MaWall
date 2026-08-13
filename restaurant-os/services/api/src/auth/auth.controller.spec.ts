import { ForbiddenException, NotFoundException } from '@nestjs/common';
import type { CookieOptions } from 'express';
import { AuthController } from './auth.controller';

describe('AuthController', () => {
  const user = {
    id: 'user-1',
    tenantId: 'tenant-1',
    branchId: null,
    email: 'admin@demo.com',
    name: 'Admin',
    roles: ['ADMIN'],
    permissions: [],
  };

  function setup(config: Record<string, string | undefined> = {}) {
    const cookieCalls: Array<
      [name: string, value: string, options: CookieOptions | undefined]
    > = [];
    const authService = {
      login: jest.fn().mockResolvedValue({
        accessToken: 'access-token',
        refreshToken: 'refresh-token',
        user,
      }),
      impersonate: jest.fn().mockResolvedValue({
        accessToken: 'impersonated-access-token',
        expiresInSeconds: 300,
        user,
      }),
      refresh: jest.fn().mockResolvedValue({
        accessToken: 'new-access-token',
        refreshToken: 'new-refresh-token',
        user,
      }),
      logout: jest.fn().mockResolvedValue(undefined),
      stopSupportSessionFromAccessToken: jest.fn().mockResolvedValue(false),
      getMe: jest.fn().mockResolvedValue(user),
      stepUp: jest.fn(),
    };
    const configService = {
      get: jest.fn((key: string, fallback?: string) =>
        Object.prototype.hasOwnProperty.call(config, key)
          ? config[key]
          : fallback,
      ),
    };
    const identityActions = {
      requestPasswordReset: jest
        .fn()
        .mockResolvedValue({ accepted: true, message: 'generic' }),
      complete: jest.fn().mockResolvedValue({ success: true }),
    };
    const mfaService = {
      status: jest.fn(),
      startEnrollment: jest.fn(),
      confirmEnrollment: jest.fn(),
      regenerateRecoveryCodes: jest.fn(),
      disable: jest.fn(),
    };
    const res = {
      cookie: jest.fn(
        (name: string, value: string, options?: CookieOptions) => {
          cookieCalls.push([name, value, options]);
        },
      ),
      clearCookie: jest.fn<(name: string, options?: CookieOptions) => void>(),
    };

    return {
      authService,
      configService,
      controller: new AuthController(
        authService as never,
        configService as never,
        mfaService as never,
        identityActions as never,
      ),
      identityActions,
      mfaService,
      cookieCalls,
      res,
    };
  }

  it('delegates public recovery without returning account data', async () => {
    const { controller, identityActions } = setup();

    await expect(
      controller.requestPasswordReset(
        { email: 'owner@example.com' },
        '127.0.0.1',
      ),
    ).resolves.toEqual({ accepted: true, message: 'generic' });
    expect(identityActions.requestPasswordReset).toHaveBeenCalledWith(
      'owner@example.com',
      '127.0.0.1',
    );
  });

  it('blocks every authenticated MFA/account-security surface while impersonating', async () => {
    const { authService, controller, mfaService, res } = setup();
    const impersonated = {
      sub: 'target-1',
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      email: 'target@example.com',
      act: { sub: 'support-1' },
      sessionKind: 'SUPPORT',
      supportSessionId: 'support-session-1',
      supportTicketId: 'SUP-1',
      supportScope: 'READ_ONLY',
      exp: Math.floor(Date.now() / 1000) + 300,
    } as never;

    expect(() => controller.mfaStatus(impersonated)).toThrow(
      ForbiddenException,
    );
    expect(() =>
      controller.startMfaEnrollment(impersonated, {
        currentPassword: 'not-used',
      }),
    ).toThrow(ForbiddenException);
    await expect(
      controller.confirmMfaEnrollment(
        impersonated,
        { code: '123456' },
        res as never,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(() => controller.regenerateRecoveryCodes(impersonated)).toThrow(
      ForbiddenException,
    );
    await expect(
      controller.disableMfa(impersonated, res as never),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      controller.stepUp(
        impersonated,
        { type: 'totp', code: '123456' } as never,
        { cookies: {} } as never,
        res as never,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(
      Object.values(mfaService).every((method) => !method.mock.calls.length),
    ).toBe(true);
    expect(authService.stepUp).not.toHaveBeenCalled();
  });

  it('returns the csrf token that was issued as the readable csrf cookie', async () => {
    const { controller, cookieCalls, res } = setup();

    const result = await controller.login(
      {
        email: 'admin@demo.com',
        password: '123456',
        remember: true,
      },
      '127.0.0.1',
      res as never,
    );

    const csrfCookieCall = cookieCalls.find(([name]) => name === 'csrf_token');

    expect(result.csrfToken).toEqual(expect.any(String));
    expect(result.csrfToken).toHaveLength(43);
    expect(csrfCookieCall?.[1]).toBe(result.csrfToken);
    expect(csrfCookieCall?.[2]).toEqual(
      expect.objectContaining({
        httpOnly: false,
        path: '/',
        maxAge: 7 * 24 * 60 * 60 * 1000,
      }),
    );
  });

  it('keeps persistent cookies alive for the configured refresh window', async () => {
    const { controller, cookieCalls, res } = setup({
      JWT_REFRESH_EXPIRES_IN: '30d',
    });

    await controller.login(
      {
        email: 'admin@demo.com',
        password: '123456',
        remember: true,
      },
      '127.0.0.1',
      res as never,
    );

    for (const name of ['access_token', 'refresh_token', 'csrf_token']) {
      const call = cookieCalls.find(([cookieName]) => cookieName === name);
      expect(call?.[2]).toEqual(
        expect.objectContaining({ maxAge: 30 * 24 * 60 * 60 * 1000 }),
      );
    }
  });

  it('issues session cookies when remember is off', async () => {
    const { controller, cookieCalls, res } = setup();

    await controller.login(
      {
        email: 'admin@demo.com',
        password: '123456',
        remember: false,
      },
      '127.0.0.1',
      res as never,
    );

    for (const [, , options] of cookieCalls) {
      expect(options).not.toHaveProperty('maxAge');
    }
  });

  it('does not use partitioned cookies in production unless explicitly enabled', async () => {
    const { controller, cookieCalls, res } = setup({
      NODE_ENV: 'production',
    });

    await controller.login(
      {
        email: 'admin@demo.com',
        password: '123456',
      },
      '127.0.0.1',
      res as never,
    );

    for (const [, , options] of cookieCalls) {
      expect(options).toEqual(
        expect.not.objectContaining({ partitioned: true }),
      );
    }

    const accessCookieCall = cookieCalls.find(
      ([name]) => name === 'access_token',
    );

    expect(accessCookieCall?.[2]).toEqual(
      expect.objectContaining({
        sameSite: 'lax',
        secure: true,
      }),
    );
  });

  it('allows explicit partitioned cookies for embedded deployments', async () => {
    const { controller, cookieCalls, res } = setup({
      NODE_ENV: 'production',
      AUTH_COOKIE_PARTITIONED: 'true',
    });

    await controller.login(
      {
        email: 'admin@demo.com',
        password: '123456',
      },
      '127.0.0.1',
      res as never,
    );

    for (const [, , options] of cookieCalls) {
      expect(options).toEqual(expect.objectContaining({ partitioned: true }));
    }
  });

  it('makes impersonation unavailable while the release capability is off', async () => {
    const { authService, controller, res } = setup();

    await expect(
      controller.impersonate(
        {
          userId: 'user-1',
          reason: 'Diagnóstico autorizado pelo cliente.',
          ticketId: 'SUP-1',
          consentGranted: true,
          consentReference: 'consent-1',
        },
        { sub: 'platform-1', email: 'platform@example.com' } as never,
        { cookies: { csrf_token: 'actor-csrf' } } as never,
        res as never,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(authService.impersonate).not.toHaveBeenCalled();
  });

  it('delegates impersonation only when the canonical capability is enabled', async () => {
    const { authService, controller, res } = setup({
      IMPERSONATION_ENABLED: 'true',
    });
    const actor = {
      sub: 'platform-1',
      email: 'platform@example.com',
    } as never;

    await expect(
      controller.impersonate(
        {
          userId: 'user-1',
          reason: 'Diagnóstico autorizado pelo cliente.',
          ticketId: 'SUP-1',
          consentGranted: true,
          consentReference: 'consent-1',
        },
        actor,
        { cookies: { csrf_token: 'actor-csrf' } } as never,
        res as never,
      ),
    ).resolves.toEqual(
      expect.objectContaining({
        user,
        impersonating: true,
        csrfToken: 'actor-csrf',
      }),
    );
    expect(authService.impersonate).toHaveBeenCalledWith('user-1', actor, {
      reason: 'Diagnóstico autorizado pelo cliente.',
      ticketId: 'SUP-1',
      consentGranted: true,
      consentReference: 'consent-1',
    });
    expect(res.cookie).toHaveBeenCalledWith(
      'access_token',
      'impersonated-access-token',
      expect.objectContaining({ maxAge: 300_000 }),
    );
    expect(res.cookie).not.toHaveBeenCalledWith(
      'refresh_token',
      expect.anything(),
      expect.anything(),
    );
    expect(res.cookie).not.toHaveBeenCalledWith(
      'csrf_token',
      expect.anything(),
      expect.anything(),
    );
  });

  it('stops a support session idempotently without clearing the actor refresh', async () => {
    const { authService, controller, res } = setup();
    authService.stopSupportSessionFromAccessToken.mockResolvedValue(true);
    const req = {
      cookies: {
        access_token: 'support-access',
        refresh_token: 'actor-refresh',
      },
    } as never;

    await expect(
      controller.stopSupportSession(req, res as never),
    ).resolves.toEqual({ success: true, supportSessionStopped: true });
    await expect(
      controller.stopSupportSession(req, res as never),
    ).resolves.toEqual({ success: true, supportSessionStopped: true });

    expect(authService.stopSupportSessionFromAccessToken).toHaveBeenCalledWith(
      'support-access',
      'explicit_stop',
    );
    expect(res.clearCookie).toHaveBeenCalledWith(
      'access_token',
      expect.objectContaining({ path: '/' }),
    );
    expect(res.clearCookie).not.toHaveBeenCalledWith(
      'refresh_token',
      expect.anything(),
    );
    expect(res.clearCookie).not.toHaveBeenCalledWith(
      'session_persistent',
      expect.anything(),
    );
    expect(res.clearCookie).not.toHaveBeenCalledWith(
      'csrf_token',
      expect.anything(),
    );
  });

  it('treats logout inside support as stop-only and keeps the customer session untouched', async () => {
    const { authService, controller, res } = setup();
    authService.stopSupportSessionFromAccessToken.mockResolvedValueOnce(true);

    await expect(
      controller.logout(
        {
          cookies: {
            access_token: 'support-access',
            refresh_token: 'actor-refresh',
          },
        } as never,
        res as never,
      ),
    ).resolves.toEqual({ success: true, supportSessionStopped: true });

    expect(authService.logout).not.toHaveBeenCalled();
    expect(res.clearCookie).not.toHaveBeenCalledWith(
      'refresh_token',
      expect.anything(),
    );
  });

  it('stops even expired support before rotating the still-valid actor refresh', async () => {
    const { authService, controller, res } = setup();
    authService.stopSupportSessionFromAccessToken.mockResolvedValueOnce(true);

    await controller.refresh(
      {
        cookies: {
          access_token: 'support-access',
          refresh_token: 'actor-refresh',
          session_persistent: '1',
        },
      } as never,
      res as never,
    );

    expect(authService.stopSupportSessionFromAccessToken).toHaveBeenCalledWith(
      'support-access',
      'refresh',
    );
    expect(authService.refresh).toHaveBeenCalledWith('actor-refresh');
  });

  it('preserves the full support actor and subject claims in /me', async () => {
    const { authService, controller } = setup();
    const supportPayload = {
      sub: 'subject-1',
      tenantId: 'tenant-1',
      branchId: null,
      email: 'subject@example.com',
      authVersion: 1,
      act: { sub: 'actor-1' },
      sessionKind: 'SUPPORT',
      supportSessionId: 'session-1',
      supportTicketId: 'SUP-1',
      supportScope: 'READ_ONLY',
      exp: Math.floor(Date.now() / 1000) + 300,
    } as const;

    await controller.me(supportPayload);

    expect(authService.getMe).toHaveBeenCalledWith(supportPayload);
  });
});
