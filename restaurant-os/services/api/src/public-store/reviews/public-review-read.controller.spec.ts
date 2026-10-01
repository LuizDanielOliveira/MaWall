import 'reflect-metadata';
import type { Server } from 'node:http';
import {
  HEADERS_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import {
  NotFoundException,
  RequestMethod,
  type INestApplication,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import request from 'supertest';
import { PublicReviewController } from './public-review.controller';
import { hashTrackingToken } from '../public-order.service';
import { StoreOrderReviewService } from './store-order-review.service';
import { PublicStoreGuard } from '../public-store.guard';
import { PublicStoreResolverService } from '../public-store-resolver.service';
import { TenantContextService } from '../../database/tenant-context.service';

describe('PublicReviewController read contract', () => {
  it('declares an independent no-store GET at the existing review path', () => {
    const method = Object.getOwnPropertyDescriptor(
      PublicReviewController.prototype,
      'eligibility',
    )?.value as object;
    expect(Reflect.getMetadata(METHOD_METADATA, method)).toBe(
      RequestMethod.GET,
    );
    expect(Reflect.getMetadata(PATH_METADATA, method)).toBe(
      's/:storeSlug/t/:trackingToken/review',
    );
    const headers = Reflect.getMetadata(HEADERS_METADATA, method) as Array<{
      name: string;
      value: string;
    }>;
    expect(headers).toEqual(
      expect.arrayContaining([
        { name: 'Cache-Control', value: 'no-store' },
        { name: 'Referrer-Policy', value: 'no-referrer' },
        { name: 'X-Robots-Tag', value: 'noindex, nofollow, noarchive' },
      ]),
    );
  });
  it('hashes the possessed token and delegates only to the scoped read, without the command kernel', async () => {
    const result = { canReview: true, review: null };
    const reviews = {
      eligibility: jest.fn().mockResolvedValue(result),
      submit: jest.fn(),
    };
    const kernel = { runTransactional: jest.fn() };
    const controller = new PublicReviewController(
      reviews as never,
      kernel as never,
    );
    const store = { tenantId: 'tenant-a', branchId: 'branch-a' };
    await expect(
      controller.eligibility(store as never, 'opaque-tracking-token'),
    ).resolves.toBe(result);
    expect(reviews.eligibility).toHaveBeenCalledWith(
      store,
      hashTrackingToken('opaque-tracking-token'),
    );
    expect(reviews.submit).not.toHaveBeenCalled();
    expect(kernel.runTransactional).not.toHaveBeenCalled();
    await controller.eligibility(
      store as never,
      'opaque-tracking-token',
      'points',
    );
    expect(reviews.eligibility).toHaveBeenLastCalledWith(
      store,
      hashTrackingToken('opaque-tracking-token'),
      undefined,
      true,
    );
    await controller.eligibility(
      store as never,
      'opaque-tracking-token',
      'unknown',
    );
    expect(reviews.eligibility).toHaveBeenLastCalledWith(
      store,
      hashTrackingToken('opaque-tracking-token'),
    );
  });
});

describe('PublicReviewController HTTP read admission', () => {
  let app: INestApplication;
  const tenant = { bindPublicStoreTenant: jest.fn() };
  const read = jest.fn(
    (scope: { tenantId: string; branchId: string }, hash: string) => {
      if (
        scope.tenantId !== 'tenant-a' ||
        scope.branchId !== 'branch-a' ||
        hash !== hashTrackingToken('owned-token')
      )
        throw new NotFoundException('Pedido não encontrado');
      return Promise.resolve({ canReview: true, review: null });
    },
  );
  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [PublicReviewController],
      providers: [
        PublicStoreGuard,
        { provide: StoreOrderReviewService, useValue: { eligibility: read } },
        {
          provide: ConfigService,
          useValue: {
            get: (key: string) =>
              ['PUBLIC_STOREFRONT', 'PUBLIC_STORE_ENABLED'].includes(key)
                ? 'true'
                : undefined,
          },
        },
        { provide: TenantContextService, useValue: tenant },
        {
          provide: PublicStoreResolverService,
          useValue: {
            resolve: (slug: string) =>
              Promise.resolve({
                kind: 'resolved',
                store: {
                  tenantId: slug === 'branch-a' ? 'tenant-a' : 'tenant-b',
                  branchId: slug,
                },
              }),
          },
        },
      ],
    }).compile();
    app = module.createNestApplication();
    await app.init();
  });
  afterAll(async () => {
    await app?.close();
  });
  it('works anonymously through the real store guard and sends only the closed response', async () => {
    const response = await request(app.getHttpServer() as Server)
      .get('/public/v1/s/branch-a/t/owned-token/review')
      .expect(200);
    expect(response.body).toEqual({ canReview: true, review: null });
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['referrer-policy']).toBe('no-referrer');
    expect(tenant.bindPublicStoreTenant).toHaveBeenCalledWith(
      'tenant-a',
      'branch-a',
    );
  });
  it('a token for another branch and a rotated/unknown token have identical 404', async () => {
    const wrongBranch = await request(app.getHttpServer() as Server)
      .get('/public/v1/s/branch-b/t/owned-token/review')
      .expect(404);
    const rotated = await request(app.getHttpServer() as Server)
      .get('/public/v1/s/branch-a/t/old-token/review')
      .expect(404);
    expect(wrongBranch.body).toEqual(rotated.body);
  });
});
