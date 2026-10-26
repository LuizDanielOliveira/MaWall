import { BadRequestException } from '@nestjs/common';
import { PushSubscriptionController } from './push-subscription.controller';
import type { JwtPayload } from '../auth/auth.types';

describe('push subscription destination', () => {
  const user: JwtPayload = {
    sub: 'user',
    tenantId: 'tenant',
    branchId: 'branch',
    email: 'test@example.com',
    authVersion: 1,
  };

  it.each([
    'https://127.0.0.1/subscription',
    'https://169.254.169.254/subscription',
    'https://[::1]/subscription',
    'http://push.example/subscription',
    'https://user:password@example.com/subscription',
    'https://push.example:8443/subscription',
  ])('rejects %s before persistence', async (endpoint) => {
    const prisma = { pushSubscription: { upsert: jest.fn() } };
    const controller = new PushSubscriptionController(
      prisma as never,
      {} as never,
    );
    await expect(
      controller.subscribe(user, {
        endpoint,
        p256dh: 'synthetic',
        auth: 'synthetic',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.pushSubscription.upsert).not.toHaveBeenCalled();
  });

  it('preserves a public HTTPS subscription and its authenticated scope', async () => {
    const prisma = {
      pushSubscription: { upsert: jest.fn().mockResolvedValue({}) },
    };
    const controller = new PushSubscriptionController(
      prisma as never,
      {} as never,
    );
    const dto = {
      endpoint: 'https://push.example/subscription?token=synthetic',
      p256dh: 'synthetic',
      auth: 'synthetic',
    };
    expect(await controller.subscribe(user, dto)).toEqual({ subscribed: true });
    const calls = prisma.pushSubscription.upsert.mock.calls as unknown as Array<
      [{ create: Record<string, unknown> }]
    >;
    expect(calls[0][0].create).toMatchObject({
      ...dto,
      userId: user.sub,
      tenantId: user.tenantId,
      branchId: user.branchId,
    });
  });
});
