import { UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { AuthUser, JwtPayload } from '../auth.types';
import { REQUIRED_PERMISSIONS_KEY } from '../decorators/require-permissions.decorator';
import { PermissionGuard } from './permission.guard';

describe('PermissionGuard', () => {
  const user: JwtPayload = {
    sub: 'user-1',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    email: 'user@example.com',
    authVersion: 2,
  };
  const authUser: AuthUser = {
    id: user.sub,
    tenantId: user.tenantId,
    branchId: user.branchId,
    email: user.email,
    name: 'User',
    authVersion: user.authVersion,
    roles: ['manager'],
    permissions: ['delivery.assign'],
  };

  function setup(current: AuthUser = authUser) {
    const handler = () => undefined;
    Reflect.defineMetadata(
      REQUIRED_PERMISSIONS_KEY,
      ['delivery.assign'],
      handler,
    );
    const request = { user, authUser: current };
    const usersService = { findAuthUserById: jest.fn() };
    const context = {
      getHandler: () => handler,
      getClass: () => class TestController {},
      switchToHttp: () => ({ getRequest: () => request }),
    };
    return {
      guard: new PermissionGuard(new Reflector(), usersService as never),
      usersService,
      context,
    };
  }

  it('uses the authoritative user already loaded by JwtAuthGuard', async () => {
    const { guard, usersService, context } = setup();

    await expect(guard.canActivate(context as never)).resolves.toBe(true);
    expect(usersService.findAuthUserById).not.toHaveBeenCalled();
  });

  it('rejects permissions from a current user when the JWT tenant is stale', async () => {
    const { guard, context } = setup({ ...authUser, tenantId: 'tenant-2' });

    await expect(guard.canActivate(context as never)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });
});
