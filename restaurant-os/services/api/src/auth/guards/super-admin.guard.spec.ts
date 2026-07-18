import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { TenantContextService } from '../../database/tenant-context.service';
import { SuperAdminGuard } from './super-admin.guard';

describe('SuperAdminGuard', () => {
  const configService = {
    get: jest.fn().mockReturnValue('platform@example.com'),
  };

  function context(request: Record<string, unknown>) {
    return {
      switchToHttp: () => ({ getRequest: () => request }),
    };
  }

  it('authorizes the current database identity, not a stale JWT email', () => {
    const guard = new SuperAdminGuard(
      configService as never,
      new TenantContextService(),
    );
    const request = {
      user: { email: 'old@example.com' },
      authUser: { email: 'platform@example.com' },
    };

    expect(guard.canActivate(context(request) as never)).toBe(true);
  });

  it('blocks a stale allowlisted email when the current account is not allowlisted', () => {
    const guard = new SuperAdminGuard(
      configService as never,
      new TenantContextService(),
    );
    const request = {
      user: { email: 'platform@example.com' },
      authUser: { email: 'ordinary@example.com' },
    };

    expect(() => guard.canActivate(context(request) as never)).toThrow(
      ForbiddenException,
    );
  });

  it('fails closed when the authoritative user was not attached', () => {
    const guard = new SuperAdminGuard(
      configService as never,
      new TenantContextService(),
    );

    expect(() =>
      guard.canActivate(
        context({ user: { email: 'platform@example.com' } }) as never,
      ),
    ).toThrow(UnauthorizedException);
  });
});
