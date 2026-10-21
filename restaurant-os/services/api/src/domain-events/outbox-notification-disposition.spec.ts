import { GUARDS_METADATA } from '@nestjs/common/constants';
import { validate } from 'class-validator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { StepUpGuard } from '../auth/guards/step-up.guard';
import { SuperAdminGuard } from '../auth/guards/super-admin.guard';
import { DisposeOutboxNotificationsDto } from './dto/dispose-outbox-notifications.dto';
import { OutboxAdminController } from './outbox-admin.controller';
import { REQUIRE_IDEMPOTENCY } from './require-idempotency.decorator';
import { SKIP_HTTP_IDEMPOTENCY } from './skip-http-idempotency.decorator';

describe('Outbox disposition administrative boundary', () => {
  it('requires live JWT, platform admin, recent second factor and canonical transactional idempotency', () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, OutboxAdminController)).toEqual(
      [JwtAuthGuard, SuperAdminGuard],
    );
    const apply = Object.getOwnPropertyDescriptor(
      OutboxAdminController.prototype,
      'disposeNotifications',
    )!.value as (...args: unknown[]) => unknown;
    const preview = Object.getOwnPropertyDescriptor(
      OutboxAdminController.prototype,
      'previewNotifications',
    )!.value as (...args: unknown[]) => unknown;
    expect(Reflect.getMetadata(GUARDS_METADATA, apply)).toEqual([StepUpGuard]);
    expect(Reflect.getMetadata(REQUIRE_IDEMPOTENCY, apply)).toMatchObject({
      scope: 'outbox.notification-disposition',
      execution: 'domain',
    });
    expect(Reflect.getMetadata(SKIP_HTTP_IDEMPOTENCY, apply)).toBeUndefined();
    expect(Reflect.getMetadata(SKIP_HTTP_IDEMPOTENCY, preview)).toMatchObject({
      reason: 'READ_ONLY_POST',
    });
  });

  it('DTO refuses a generic confirmation, missing change record and duplicate event ids', async () => {
    const dto = Object.assign(new DisposeOutboxNotificationsDto(), {
      tenantId: '11111111-1111-4111-8111-111111111111',
      branchId: '22222222-2222-4222-8222-222222222222',
      eventIds: [
        '33333333-3333-4333-8333-333333333333',
        '33333333-3333-4333-8333-333333333333',
      ],
      batchDigest: 'a'.repeat(64),
      confirmation: 'yes',
      changeRecordId: '',
      changeRecordSha256: '',
      reason: 'ok',
    });
    const invalid = (await validate(dto)).map((error) => error.property);
    expect(invalid).toEqual(
      expect.arrayContaining([
        'eventIds',
        'confirmation',
        'changeRecordId',
        'changeRecordSha256',
        'reason',
      ]),
    );
  });
});
