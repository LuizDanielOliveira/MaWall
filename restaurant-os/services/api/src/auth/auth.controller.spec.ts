import { NotFoundException } from '@nestjs/common';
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
        refreshToken: 'impersonated-refresh-token',
        user,
      }),
      refresh: jest.fn().mockResolvedValue({
        accessToken: 'new-access-token',
        refreshToken: 'new-refresh-token',
        user,
      }),
      logout: jest.fn().mockResolvedValue(undefined),
      getMe: jest.fn().mockResolvedValue(user),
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
        {} as never,
        identityActions as never,
      ),
      identityActions,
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
      expect(options).toEqual(
        expect.not.objectContaining({ maxAge: expect.anything() }),
      );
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
        sameSite: 'none',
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
        { userId: 'user-1', reason: 'ticket SUP-1' },
        { sub: 'platform-1', email: 'platform@example.com' } as never,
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
        { userId: 'user-1', reason: 'ticket SUP-1' },
        actor,
        res as never,
      ),
    ).resolves.toEqual(expect.objectContaining({ user, impersonating: true }));
    expect(authService.impersonate).toHaveBeenCalledWith(
      'user-1',
      actor,
      'ticket SUP-1',
    );
  });
});
