import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ROUTE_ARGS_METADATA } from '@nestjs/common/constants';
import type { ConfigService } from '@nestjs/config';
import {
  DeliveryStatus,
  OrderChannel,
  OrderStatus,
  PublicOrderPaymentIntent,
  PublicOrderTicketStatus,
} from '@prisma/client';
import { PublicStoreController } from './public-store.controller';
import type { ResolvedStore } from './public-store-resolver.service';
import { hashTrackingToken } from './public-order.service';
import { TrackingV5EnrichmentService } from './tracking-v5-enrichment.service';

const NOW = new Date('2026-09-30T12:00:00Z');
const STORE: ResolvedStore = {
  tenantId: 'tenant-view',
  branchId: 'branch-view',
  slug: 'loja-view',
  name: 'Loja',
  logoUrl: null,
  addressLabel: null,
  contactPhone: null,
  coverUrl: null,
  description: null,
  timezone: 'America/Sao_Paulo',
  currency: 'BRL',
  locale: 'pt-BR',
};

function harness(
  options: {
    emittedAfter?: string;
    channel?: OrderChannel;
    ticketExists?: boolean;
    showsItems?: boolean;
    courierConsent?: boolean;
  } = {},
) {
  const delivery = options.channel === OrderChannel.DELIVERY;
  const ticket = {
    id: 'ticket-view',
    status: delivery
      ? PublicOrderTicketStatus.ACCEPTED
      : PublicOrderTicketStatus.PENDING_REVIEW,
    channel: options.channel ?? OrderChannel.DINE_IN,
    totalCents: 3_200,
    createdAt: NOW,
    reviewedAt: delivery ? NOW : null,
    rejectReason: null,
    orderId: delivery ? 'order-view' : null,
    paymentIntent: PublicOrderPaymentIntent.CARD_ON_DELIVERY,
    releasedToStoreAt: NOW,
    scheduledFor: null,
    itemsSnapshot: [{ name: 'Prato', quantity: 1, unitCents: 3_200 }],
    tableId: delivery ? null : 'table-view',
  };
  const prisma = {
    publicOrderTicket: {
      findFirst: jest
        .fn()
        .mockResolvedValue(options.ticketExists === false ? null : ticket),
    },
    branchSettings: {
      findFirst: jest.fn().mockResolvedValue({
        publicTrackingShowsItems: options.showsItems ?? true,
        publicTrackingShowsCourier: true,
        publicTrackingShowsMap: true,
        publicTrackingMapMonthlyCap: 10,
      }),
    },
    storeOrderReview: { findFirst: jest.fn().mockResolvedValue(null) },
    restaurantTable: {
      findFirst: jest.fn().mockResolvedValue({ code: 12, name: 'Mesa 12' }),
    },
    order: {
      findFirst: jest.fn().mockResolvedValue({
        status: OrderStatus.READY,
        promisedDeadlineAt: null,
        code: '0012',
      }),
    },
    orderItem: {
      aggregate: jest.fn().mockResolvedValue({
        _max: { readyAt: null, deliveredAt: null },
      }),
    },
    deliveryOrder: {
      findFirst: jest.fn().mockResolvedValue({
        id: 'delivery-view',
        status: DeliveryStatus.DISPATCHED,
        promisedAt: null,
        promisedDeadlineAt: null,
        deliveryCode: null,
        deliveryCodeVerifiedAt: null,
        deliveryCodeWaivedAt: null,
        courierId: 'courier-view',
        runId: null,
        routeSeq: 1,
        dispatchedAt: NOW,
        deliveredAt: null,
      }),
    },
    courier: {
      findFirst: jest.fn().mockResolvedValue({
        name: 'Carlos Silva',
        vehicle: 'MOTORCYCLE',
        shareWithCustomersConsentVersion: options.courierConsent ? 'v1' : null,
        shareWithCustomersConsentAt: options.courierConsent ? NOW : null,
      }),
    },
    courierRunToken: { findFirst: jest.fn().mockResolvedValue(null) },
    paymentCharge: { findFirst: jest.fn() },
    refundIntent: { findUnique: jest.fn() },
  };
  const config = {
    get: () => options.emittedAfter ?? '2099-01-01T00:00:00Z',
  } as unknown as ConfigService;
  const trackingV5 = new TrackingV5EnrichmentService(prisma as never, config);
  const enrich = jest.spyOn(trackingV5, 'enrich');
  const controller = new PublicStoreController(
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
    config,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    trackingV5,
  );
  return { controller, prisma, enrich };
}

describe('explicit read-only tracking view', () => {
  beforeEach(() => jest.useFakeTimers().setSystemTime(NOW));
  afterEach(() => jest.useRealTimers());

  it('binds the one query value on the actual controller handler', () => {
    const args = Reflect.getMetadata(
      ROUTE_ARGS_METADATA,
      PublicStoreController,
      'track',
    ) as Record<string, { index: number; data?: string }>;
    expect(Object.values(args)).toContainEqual(
      expect.objectContaining({ index: 2, data: 'view' }),
    );
  });

  it('keeps the legacy body before D30 while the explicit view shows the same authorized TABLE', async () => {
    const { controller, prisma } = harness();
    const legacy = await controller.track(STORE, 'opaque-token');
    expect(legacy).not.toHaveProperty('serviceMode');
    expect(legacy).not.toHaveProperty('items');
    expect(prisma.restaurantTable.findFirst).not.toHaveBeenCalled();
    expect(prisma.storeOrderReview.findFirst).not.toHaveBeenCalled();

    const v5 = await controller.track(STORE, 'opaque-token', 'v5');
    const v5Record = v5 as unknown as Record<string, unknown>;
    expect(v5).toMatchObject({ serviceMode: 'TABLE', tableLabel: 'Mesa 12' });
    expect(
      Object.fromEntries(
        Object.keys(legacy).map((key) => [key, v5Record[key]]),
      ),
    ).toEqual(legacy);
    expect(prisma.publicOrderTicket.findFirst).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        where: {
          tenantId: STORE.tenantId,
          branchId: STORE.branchId,
          trackingTokenHash: hashTrackingToken('opaque-token'),
        },
      }),
    );
    expect(prisma.restaurantTable.findFirst).toHaveBeenCalledWith({
      where: {
        tenantId: STORE.tenantId,
        branchId: STORE.branchId,
        id: 'table-view',
      },
      select: { code: true, name: true },
    });
    expect(prisma.paymentCharge.findFirst).not.toHaveBeenCalled();
    expect(prisma.refundIntent.findUnique).not.toHaveBeenCalled();
  });

  it('continues global D30 emission for a legacy request after the date', async () => {
    const { controller } = harness({ emittedAfter: '2026-09-29T00:00:00Z' });
    expect(await controller.track(STORE, 'opaque-token')).toMatchObject({
      serviceMode: 'TABLE',
      tableLabel: 'Mesa 12',
    });
  });

  it.each(['', 'V5', 'v6', ['v5', 'v5'], ['v5', 'legacy'], null, {}, 1])(
    'rejects unknown or multiple view %p before any read',
    async (view) => {
      const { controller, prisma, enrich } = harness();
      await expect(
        controller.track(STORE, 'opaque-token', view),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.publicOrderTicket.findFirst).not.toHaveBeenCalled();
      expect(enrich).not.toHaveBeenCalled();
    },
  );

  it('does not make a token exist or remove tenant/branch authority', async () => {
    const { controller, prisma, enrich } = harness({ ticketExists: false });
    await expect(
      controller.track(STORE, 'missing-or-other-tenant', 'v5'),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.publicOrderTicket.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenantId: STORE.tenantId,
          branchId: STORE.branchId,
          trackingTokenHash: hashTrackingToken('missing-or-other-tenant'),
        },
      }),
    );
    expect(enrich).not.toHaveBeenCalled();
  });

  it('preserves branch visibility and worker consent gates with opt-in', async () => {
    const { controller, prisma } = harness({
      channel: OrderChannel.DELIVERY,
      showsItems: false,
      courierConsent: false,
    });
    expect(await controller.track(STORE, 'opaque-token', 'v5')).toMatchObject({
      items: null,
      courier: null,
      courierPosition: null,
      mapImageUrl: null,
    });
    expect(prisma.courier.findFirst).toHaveBeenCalled();
    expect(prisma.courierRunToken.findFirst).not.toHaveBeenCalled();
    expect(prisma.restaurantTable.findFirst).not.toHaveBeenCalled();
  });
});
