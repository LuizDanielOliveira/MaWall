import { BadRequestException } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import type { JwtPayload } from '../auth/auth.types';
import { REQUIRED_PERMISSIONS_KEY } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { StepUpGuard } from '../auth/guards/step-up.guard';
import { REQUIRE_IDEMPOTENCY } from '../domain-events/require-idempotency.decorator';
import { handlerMetadata } from '../testing/controller-metadata';
import { IntegrationsController } from './integrations.controller';

describe('iFood managed onboarding HTTP authority', () => {
  const user: JwtPayload = {
    sub: 'actor',
    tenantId: 'tenant-own',
    branchId: 'branch-own',
    email: 'synthetic@example.invalid',
  };

  it('requires authenticated settings management and fresh MFA for creation', () => {
    expect(
      Reflect.getMetadata(GUARDS_METADATA, IntegrationsController),
    ).toEqual(expect.arrayContaining([JwtAuthGuard, PermissionGuard]));
    expect(
      Reflect.getMetadata(REQUIRED_PERMISSIONS_KEY, IntegrationsController),
    ).toEqual(['settings.manage']);
    expect(
      handlerMetadata(
        GUARDS_METADATA,
        IntegrationsController.prototype,
        'createManagedIfoodConnection',
      ),
    ).toContain(StepUpGuard);
    expect(
      handlerMetadata(
        REQUIRE_IDEMPOTENCY,
        IntegrationsController.prototype,
        'createManagedIfoodConnection',
      ),
    ).toMatchObject({
      scope: 'integration.create-managed-ifood-connection',
      receiptVersion: 1,
      execution: 'http',
    });
    expect(
      handlerMetadata(
        REQUIRE_IDEMPOTENCY,
        IntegrationsController.prototype,
        'ifoodOnboarding',
      ),
    ).toBeUndefined();
  });

  it('takes scope and actor from the session and ignores injected credentials or grants', async () => {
    const connections = {
      createManagedIfoodConnection: jest.fn().mockResolvedValue({
        publicId: 'draft-id',
        status: 'DRAFT',
      }),
    };
    const controller = new IntegrationsController(
      connections as never,
      {} as never,
      {} as never,
    );
    const forgedBody = {
      displayName: 'Minha loja',
      merchantId: '12345678-1234-1234-1234-123456789012',
      tenantId: 'tenant-victim',
      branchId: 'branch-victim',
      actorId: 'admin',
      secretRef: 'env:ROS_INTEGRATION_FOREIGN',
      clientSecret: 'forged',
      productionGrantId: 'forged',
      status: 'ACTIVE',
      mode: 'WRITE',
    };
    await expect(
      controller.createManagedIfoodConnection(user, forgedBody),
    ).resolves.toEqual({ publicId: 'draft-id', status: 'DRAFT' });
    expect(connections.createManagedIfoodConnection).toHaveBeenCalledWith({
      tenantId: 'tenant-own',
      branchId: 'branch-own',
      actorId: 'actor',
      merchantId: forgedBody.merchantId,
      displayName: 'Minha loja',
    });
  });

  it('rejects a session without an active branch before reaching the service', () => {
    const connections = { createManagedIfoodConnection: jest.fn() };
    const controller = new IntegrationsController(
      connections as never,
      {} as never,
      {} as never,
    );
    expect(() =>
      controller.createManagedIfoodConnection(
        { ...user, branchId: null },
        { displayName: 'Loja', merchantId: 'merchant' },
      ),
    ).toThrow(BadRequestException);
    expect(connections.createManagedIfoodConnection).not.toHaveBeenCalled();
  });
});
