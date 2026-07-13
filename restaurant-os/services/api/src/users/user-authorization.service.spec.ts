import { ForbiddenException } from '@nestjs/common';
import type { JwtPayload } from '../auth/auth.types';
import { UserAuthorizationService } from './user-authorization.service';

describe('UserAuthorizationService', () => {
  const actor: JwtPayload = {
    sub: 'manager-1',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    email: 'manager@example.com',
    authVersion: 1,
  };

  const permissionLinks = (...keys: string[]) =>
    keys.map((key) => ({ permission: { key } }));

  const actorRecord = {
    id: actor.sub,
    tenantId: actor.tenantId,
    branchId: actor.branchId,
    email: actor.email,
    roles: [
      {
        role: {
          permissions: permissionLinks(
            'system.access',
            'user.manage',
            'user.view',
          ),
        },
      },
    ],
  };

  function setup() {
    const prisma = {
      user: {
        findFirst: jest.fn().mockResolvedValue(actorRecord),
      },
      role: {
        findMany: jest.fn(),
        findFirst: jest.fn(),
      },
      permission: {
        findMany: jest.fn(),
      },
    };
    const configService = {
      get: jest.fn().mockReturnValue('platform@example.com'),
    };
    return {
      policy: new UserAuthorizationService(
        prisma as never,
        configService as never,
      ),
      prisma,
    };
  }

  it('blocks assigning a role that contains permissions above the actor ceiling', async () => {
    const { policy, prisma } = setup();
    prisma.role.findMany.mockResolvedValue([
      {
        id: 'owner-role',
        permissions: permissionLinks(
          'system.access',
          'user.manage',
          'role.manage',
          'tenant.manage',
        ),
      },
    ]);

    await expect(
      policy.assertCanAssignRoles(actor, ['owner-role'], 'user-2'),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('blocks changing the actor own roles even when the requested role is lower', async () => {
    const { policy, prisma } = setup();

    await expect(
      policy.assertCanAssignRoles(actor, ['waiter-role'], actor.sub),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.role.findMany).not.toHaveBeenCalled();
  });

  it('allows assigning a role whose permissions are a subset of the actor permissions', async () => {
    const { policy, prisma } = setup();
    prisma.role.findMany.mockResolvedValue([
      {
        id: 'viewer-role',
        permissions: permissionLinks('system.access', 'user.view'),
      },
    ]);

    await expect(
      policy.assertCanAssignRoles(actor, ['viewer-role'], 'user-2'),
    ).resolves.toBeUndefined();
  });

  it('blocks takeover of a user with permissions above the actor ceiling', async () => {
    const { policy, prisma } = setup();
    prisma.user.findFirst.mockImplementation(
      ({ where }: { where: { id: string } }) =>
        Promise.resolve(
          where.id === actor.sub
            ? actorRecord
            : {
                id: 'owner-1',
                email: 'owner@example.com',
                roles: [
                  {
                    role: {
                      permissions: permissionLinks(
                        'system.access',
                        'user.manage',
                        'role.manage',
                      ),
                    },
                  },
                ],
              },
        ),
    );

    await expect(
      policy.assertCanManageUser(actor, 'owner-1'),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('blocks a tenant manager from assigning a reserved superadmin email', async () => {
    const { policy } = setup();

    await expect(
      policy.assertCanUseEmail(actor, 'PLATFORM@example.com'),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('blocks a delegated role manager from granting permissions it lacks', async () => {
    const { policy, prisma } = setup();
    prisma.permission.findMany.mockResolvedValue([
      { id: 'tenant-manage', key: 'tenant.manage' },
    ]);

    await expect(
      policy.assertCanGrantPermissions(actor, ['tenant-manage']),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('blocks editing an existing custom role above the actor ceiling', async () => {
    const { policy, prisma } = setup();
    prisma.role.findFirst.mockResolvedValue({
      permissions: permissionLinks('system.access', 'tenant.manage'),
    });

    await expect(
      policy.assertCanManageRole(actor, 'privileged-custom-role'),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
