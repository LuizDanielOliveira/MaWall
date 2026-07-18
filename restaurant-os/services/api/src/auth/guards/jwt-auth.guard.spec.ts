import { UnauthorizedException } from '@nestjs/common';
import { TenantContextService } from '../../database/tenant-context.service';
import type { AuthUser, JwtPayload } from '../auth.types';
import { JwtAuthGuard } from './jwt-auth.guard';

describe('JwtAuthGuard', () => {
  const payload: JwtPayload = {
    sub: 'user-1',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    email: 'manager@example.com',
    authVersion: 3,
  };
  const authUser: AuthUser = {
    id: payload.sub,
    tenantId: payload.tenantId,
    branchId: payload.branchId,
    email: payload.email,
    name: 'Manager',
    authVersion: payload.authVersion,
    roles: ['manager'],
    permissions: ['system.access'],
  };

  function setup(currentUser: AuthUser | null = authUser) {
    const request = {
      headers: { authorization: 'Bearer signed-token' },
    } as Record<string, unknown>;
    const jwtService = {
      verifyAsync: jest.fn().mockResolvedValue(payload),
    };
    const configService = {
      getOrThrow: jest.fn().mockReturnValue('secret'),
    };
    const usersService = {
      findAuthUserById: jest.fn().mockResolvedValue(currentUser),
    };
    const context = {
      switchToHttp: () => ({ getRequest: () => request }),
    };

    return {
      guard: new JwtAuthGuard(
        jwtService as never,
        configService as never,
        usersService as never,
        new TenantContextService(),
      ),
      request,
      jwtService,
      usersService,
      context,
    };
  }

  it('attaches only the current active user resolved from the database', async () => {
    const { guard, request, usersService, context } = setup();

    await expect(guard.canActivate(context as never)).resolves.toBe(true);

    expect(usersService.findAuthUserById).toHaveBeenCalledWith('user-1');
    expect(request).toMatchObject({ user: payload, authUser });
  });

  it('revokes a valid JWT when the user was deactivated', async () => {
    const { guard, context } = setup(null);

    await expect(guard.canActivate(context as never)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it.each([
    [{ tenantId: 'tenant-2' }, 'tenant changed'],
    [{ branchId: 'branch-2' }, 'branch changed'],
    [{ email: 'renamed@example.com' }, 'email changed'],
    [{ authVersion: 4 }, 'session version changed'],
  ])('revokes a JWT whose security context is stale: %s', async (change) => {
    const { guard, context } = setup({ ...authUser, ...change });

    await expect(guard.canActivate(context as never)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('rejects a signed token without mandatory tenant claims', async () => {
    const { guard, context, jwtService } = setup();
    jwtService.verifyAsync.mockResolvedValueOnce({ sub: 'user-1' });

    await expect(guard.canActivate(context as never)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });
});
