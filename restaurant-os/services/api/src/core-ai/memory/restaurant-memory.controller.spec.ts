import { BadRequestException } from '@nestjs/common';
import { GUARDS_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import type { AuthenticatedRequest, JwtPayload } from '../../auth/auth.types';
import { REQUIRED_PERMISSIONS_KEY } from '../../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../../auth/guards/permission.guard';
import { REQUIRE_IDEMPOTENCY } from '../../domain-events/require-idempotency.decorator';
import { RestaurantMemoryController } from './restaurant-memory.controller';

describe('RestaurantMemoryController authority', () => {
  const user: JwtPayload = {
    sub: 'user-1',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    email: 'owner@example.com',
    permissions: ['untrusted'],
  };
  const request = {
    authUser: { permissions: ['settings.manage', 'report.view'] },
    header: jest.fn().mockReturnValue('11111111-1111-4111-8111-111111111111'),
  } as unknown as AuthenticatedRequest;

  it('requires authenticated read and explicit management permission for mutations', () => {
    expect(Reflect.getMetadata(PATH_METADATA, RestaurantMemoryController)).toBe(
      'assistant/memory',
    );
    expect(
      Reflect.getMetadata(GUARDS_METADATA, RestaurantMemoryController),
    ).toEqual(expect.arrayContaining([JwtAuthGuard, PermissionGuard]));
    expect(
      Reflect.getMetadata(
        REQUIRED_PERMISSIONS_KEY,
        Object.getOwnPropertyDescriptor(
          RestaurantMemoryController.prototype,
          'list',
        )!.value as object,
      ),
    ).toEqual(['report.view']);
    for (const method of ['create', 'remove'] as const) {
      expect(
        Reflect.getMetadata(
          REQUIRED_PERMISSIONS_KEY,
          Object.getOwnPropertyDescriptor(
            RestaurantMemoryController.prototype,
            method,
          )!.value as object,
        ),
      ).toEqual(['settings.manage']);
      expect(
        Reflect.getMetadata(
          REQUIRE_IDEMPOTENCY,
          Object.getOwnPropertyDescriptor(
            RestaurantMemoryController.prototype,
            method,
          )!.value as object,
        ),
      ).toEqual(
        expect.objectContaining({
          scope: `assistant.memory.${method === 'remove' ? 'delete' : 'create'}`,
          execution: 'domain',
          receiptVersion: 1,
        }),
      );
    }
  });

  it('uses database-authoritative permissions and a required idempotency key', () => {
    const memory = { create: jest.fn() };
    const controller = new RestaurantMemoryController(memory as never);
    void controller.create(user, request, { texto: 'CMV alvo 30%' });
    expect(memory.create).toHaveBeenCalledWith(
      {
        tenantId: user.tenantId,
        branchId: user.branchId,
        subjectId: user.sub,
        permissions: request.authUser!.permissions,
        idempotencyKey: '11111111-1111-4111-8111-111111111111',
      },
      { texto: 'CMV alvo 30%' },
    );
  });

  it('rejects a session without a selected branch', () => {
    const controller = new RestaurantMemoryController({} as never);
    expect(() => controller.list({ ...user, branchId: null }, request)).toThrow(
      BadRequestException,
    );
  });
});
