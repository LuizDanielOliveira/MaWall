import { GUARDS_METADATA } from '@nestjs/common/constants';
import { BackgroundJobsAdminController } from '../background-jobs/background-jobs-admin.controller';
import { IdempotencyCommandsController } from '../domain-events/idempotency-commands.controller';
import { RolesController } from '../roles/roles.controller';
import { PlatformController } from '../tenants/platform.controller';
import { UsersController } from '../users/users.controller';
import { AuthController } from './auth.controller';
import { StepUpGuard } from './guards/step-up.guard';

describe('privileged mutation step-up coverage', () => {
  function guards(target: object, method: string) {
    const handler = (target as Record<string, unknown>)[method];
    return (Reflect.getMetadata(GUARDS_METADATA, handler as object) ??
      []) as unknown[];
  }

  it.each([
    'create',
    'update',
    'activate',
    'deactivate',
    'resetPassword',
    'setRoles',
  ])('protects UsersController.%s, including create-with-roleIds', (method) => {
    expect(guards(UsersController.prototype, method)).toContain(StepUpGuard);
  });

  it.each(['create', 'update', 'setPermissions'])(
    'protects RolesController.%s',
    (method) => {
      expect(guards(RolesController.prototype, method)).toContain(StepUpGuard);
    },
  );

  it.each(['provision', 'resetPasswordLink', 'updateEmail'])(
    'protects privileged PlatformController.%s',
    (method) => {
      expect(guards(PlatformController.prototype, method)).toContain(
        StepUpGuard,
      );
    },
  );

  it('protects superadmin impersonation', () => {
    expect(guards(AuthController.prototype, 'impersonate')).toContain(
      StepUpGuard,
    );
  });

  it.each(['redrive', 'discard'])(
    'protects BackgroundJobsAdminController.%s',
    (method) => {
      expect(guards(BackgroundJobsAdminController.prototype, method)).toContain(
        StepUpGuard,
      );
    },
  );

  it('protects ambiguous idempotency reconciliation', () => {
    expect(
      guards(IdempotencyCommandsController.prototype, 'reconcile'),
    ).toContain(StepUpGuard);
  });
});
