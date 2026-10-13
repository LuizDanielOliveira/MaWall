import 'reflect-metadata';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { ValidationPipe } from '@nestjs/common';
import { REQUIRED_PERMISSIONS_KEY } from '../../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../../auth/guards/permission.guard';
import { REQUIRE_IDEMPOTENCY } from '../../domain-events/require-idempotency.decorator';
import { HandoffController } from './handoff.controller';
import { CreateHandoffDto } from './handoff.dto';
import { HANDOFF_PERMISSIONS } from './handoff.types';

describe('Handoff HTTP boundary', () => {
  it('keeps all source permissions and authentication on every route including replays', () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, HandoffController)).toEqual([
      JwtAuthGuard,
      PermissionGuard,
    ]);
    expect(
      Reflect.getMetadata(REQUIRED_PERMISSIONS_KEY, HandoffController),
    ).toEqual([...HANDOFF_PERMISSIONS]);
    for (const name of ['create', 'acknowledge']) {
      const method: unknown = Object.getOwnPropertyDescriptor(
        HandoffController.prototype,
        name,
      )?.value;
      if (typeof method !== 'function')
        throw new Error('Missing handoff route');
      expect(Reflect.getMetadata(REQUIRE_IDEMPOTENCY, method)).toMatchObject({
        execution: 'domain',
        receiptVersion: 1,
      });
    }
  });
  it.each([
    { snapshotVersion: 'bad', notes: [] },
    {
      snapshotVersion: 'a'.repeat(64),
      notes: Array.from({ length: 7 }, () => ({
        domain: 'money',
        text: 'Conferir',
      })),
    },
    {
      snapshotVersion: 'a'.repeat(64),
      notes: [{ domain: 'other', text: 'Conferir' }],
    },
    {
      snapshotVersion: 'a'.repeat(64),
      notes: [{ domain: 'money', text: 'x'.repeat(501) }],
    },
    { snapshotVersion: 'a'.repeat(64), notes: [null] },
  ])('rejects malformed transport input %#', async (value) => {
    const pipe = new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    });
    await expect(
      pipe.transform(value, { type: 'body', metatype: CreateHandoffDto }),
    ).rejects.toThrow();
  });
  it('rejects a client-authored receiver or tenant', async () => {
    const pipe = new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    });
    await expect(
      pipe.transform(
        {
          snapshotVersion: 'a'.repeat(64),
          notes: [],
          receivedBy: 'someone',
          tenantId: 'other',
        },
        { type: 'body', metatype: CreateHandoffDto },
      ),
    ).rejects.toThrow();
  });
});
