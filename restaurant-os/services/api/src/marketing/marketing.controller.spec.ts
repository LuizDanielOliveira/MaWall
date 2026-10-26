import {
  BadRequestException,
  ForbiddenException,
  ValidationPipe,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import type { UsersService } from '../users/users.service';
import { REQUIRE_IDEMPOTENCY } from '../domain-events/require-idempotency.decorator';
import { MarketingController } from './marketing.controller';
import {
  CreateMarketingCampaignDto,
  UpdateMarketingCampaignDto,
} from './marketing.dto';

const payload = {
  objective: 'product',
  productId: '00000000-0000-4000-8000-000000000001',
  channel: 'instagram_feed',
};
const handlerOf = (method: string) =>
  Reflect.get(MarketingController.prototype, method) as (
    ...args: unknown[]
  ) => unknown;
describe('marketing HTTP authorization and DTO boundary', () => {
  const pipe = new ValidationPipe({
    transform: true,
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  it('installs both authentication and authoritative permission guards', () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, MarketingController)).toEqual([
      JwtAuthGuard,
      PermissionGuard,
    ]);
  });
  it.each(['create', 'update', 'ready', 'archive', 'refine'] as const)(
    'requires transactional HTTP idempotency for %s',
    (method) => {
      expect(
        Reflect.getMetadata(REQUIRE_IDEMPOTENCY, handlerOf(method)),
      ).toMatchObject({
        execution: 'http',
        scope: `marketing-campaign.${method}`,
      });
    },
  );
  it.each([
    { priceCents: 1 },
    { status: 'READY' },
    { tenantId: 'other' },
    { branchId: 'other' },
    { publicToken: 'a'.repeat(48) },
    { couponId: 'not-uuid' },
    { quantityLimit: 1.5 },
    { startsAt: '2026-02-30T12:00:00Z' },
    { title: null },
  ])('rejects unsafe or mass-assigned input %j', async (patch) => {
    await expect(
      pipe.transform(
        { ...payload, ...patch },
        { type: 'body', metatype: CreateMarketingCampaignDto },
      ),
    ).rejects.toThrow(BadRequestException);
  });
  it('requires a numeric version and rejects numeric strings on mutations', async () => {
    for (const body of [{ title: 'x' }, { version: '1' }, { version: 0 }]) {
      await expect(
        pipe.transform(body, {
          type: 'body',
          metatype: UpdateMarketingCampaignDto,
        }),
      ).rejects.toThrow(BadRequestException);
    }
  });
  it('permits explicitly nullable optional offer fields', async () => {
    const result = (await pipe.transform(
      {
        ...payload,
        couponId: null,
        quantityLimit: null,
        startsAt: null,
        endsAt: null,
      },
      { type: 'body', metatype: CreateMarketingCampaignDto },
    )) as CreateMarketingCampaignDto;
    expect(result.couponId).toBeNull();
  });
  it.each(['context', 'results'] as const)(
    'enforces every permission for %s',
    async (method) => {
      const guard = new PermissionGuard(new Reflector(), {} as UsersService);
      const identity = {
        sub: 'actor',
        tenantId: 'tenant',
        branchId: 'branch',
        email: 'synthetic@example.com',
        authVersion: 1,
      };
      const request = {
        user: identity,
        authUser: {
          ...identity,
          permissions: ['branch.manage', 'product.view'],
        },
      };
      const context = {
        getHandler: () => handlerOf(method),
        getClass: () => MarketingController,
        switchToHttp: () => ({ getRequest: () => request }),
      } as unknown as ExecutionContext;
      if (method === 'results') {
        await expect(guard.canActivate(context)).rejects.toThrow(
          ForbiddenException,
        );
        request.authUser.permissions.push('report.view');
      }
      await expect(guard.canActivate(context)).resolves.toBe(true);
      request.authUser.permissions = request.authUser.permissions.filter(
        (permission) => permission !== 'product.view',
      );
      await expect(guard.canActivate(context)).rejects.toThrow(
        ForbiddenException,
      );
    },
  );
});
