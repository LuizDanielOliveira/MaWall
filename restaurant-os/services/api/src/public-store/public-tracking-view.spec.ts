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

/*
 * O VOCABULARIO DO `paymentStatus` (onda R4, 03/10/2026; N4 da revisao de
 * pagamento da R3). Quem perdeu a resposta 402 do cartao recusado abria o
 * acompanhamento e lia "o prazo de pagamento terminou", porque FAILED virava
 * `EXPIRED`. Agora o FAILED de RECUSA DE CARTAO vira `CARD_REFUSED` — mas SO
 * para o parser que pediu (`paymentView=v2`): o enum da loja e fechado, e a
 * aba aberta antes do deploy derrubaria a resposta inteira com a palavra nova.
 */
describe('paymentView=v2: CARD_REFUSED so para quem pede', () => {
  beforeEach(() => jest.useFakeTimers().setSystemTime(NOW));
  afterEach(() => jest.useRealTimers());

  function recusado(
    charge: {
      rail?: string;
      status?: string;
      settleError?: string | null;
      paidAt?: Date | null;
    } = {},
  ) {
    const h = harness();
    h.prisma.publicOrderTicket.findFirst.mockResolvedValue({
      id: 'ticket-card',
      status: PublicOrderTicketStatus.REJECTED,
      channel: OrderChannel.TAKEAWAY,
      totalCents: 10,
      createdAt: NOW,
      reviewedAt: NOW,
      rejectReason: 'Pagamento com cartão recusado. Nada foi cobrado.',
      orderId: null,
      paymentIntent: PublicOrderPaymentIntent.CARD_ONLINE,
      releasedToStoreAt: null,
      scheduledFor: null,
      itemsSnapshot: [],
      tableId: null,
    });
    h.prisma.paymentCharge.findFirst.mockResolvedValue({
      id: 'charge-card',
      status: charge.status ?? 'FAILED',
      paidAt: charge.paidAt ?? null,
      qrText: null,
      qrImageUrl: null,
      expiresAt: null,
      rail: charge.rail ?? 'CARD',
      settleError:
        charge.settleError === undefined
          ? 'CARD_DECLINED:CREATION_AMOUNT:mp_cause_4037'
          : charge.settleError,
    });
    h.prisma.refundIntent.findUnique.mockResolvedValue(null);
    return h;
  }

  it('binds `paymentView` on the actual controller handler, after `view`', () => {
    const args = Reflect.getMetadata(
      ROUTE_ARGS_METADATA,
      PublicStoreController,
      'track',
    ) as Record<string, { index: number; data?: string }>;
    expect(Object.values(args)).toContainEqual(
      expect.objectContaining({ index: 3, data: 'paymentView' }),
    );
  });

  it('a recusa do cartao vira CARD_REFUSED, e o marcador nao atravessa', async () => {
    const { controller, prisma } = recusado();
    const corpo = await controller.track(STORE, 'tok', undefined, 'v2');
    expect(corpo.journeyStep).toBe('RECUSADO');
    expect(corpo.paymentStatus).toBe('CARD_REFUSED');
    // Nada do que a pergunta precisou ler sai na resposta.
    const texto = JSON.stringify(corpo);
    for (const proibido of [
      'settleError',
      'refusedByCard',
      'rail',
      'CARD_DECLINED',
      'mp_cause',
      'charge-card',
    ]) {
      expect(texto).not.toContain(proibido);
    }
    // A consulta continua escopada pela loja, e o marcador so e lido.
    expect(prisma.paymentCharge.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenantId: STORE.tenantId,
          branchId: STORE.branchId,
          publicOrderTicketId: 'ticket-card',
        },
        select: expect.objectContaining({
          rail: true,
          settleError: true,
        }) as unknown,
      }),
    );
  });

  it('a recusa do EMISSOR tambem, e combina com view=v5', async () => {
    const { controller } = recusado({
      settleError: 'CARD_DECLINED:ANTIFRAUD:cc_rejected_high_risk',
    });
    const corpo = await controller.track(STORE, 'tok', 'v5', 'v2');
    expect(corpo.paymentStatus).toBe('CARD_REFUSED');
    expect(JSON.stringify(corpo)).not.toContain('ANTIFRAUD');
  });

  it('sem o pedido, a mesma recusa continua EXPIRED (o corpo de sempre)', async () => {
    const { controller } = recusado();
    expect((await controller.track(STORE, 'tok')).paymentStatus).toBe(
      'EXPIRED',
    );
    expect((await controller.track(STORE, 'tok', 'v5')).paymentStatus).toBe(
      'EXPIRED',
    );
  });

  it.each(['v3', 'V2', '', ['v2', 'v2'], null, {}, 2])(
    'valor desconhecido %p nao e opt-in e NAO derruba o acompanhamento',
    async (paymentView) => {
      const { controller } = recusado();
      const corpo = await controller.track(
        STORE,
        'tok',
        undefined,
        paymentView,
      );
      expect(corpo.paymentStatus).toBe('EXPIRED');
    },
  );

  it.each([
    ['Pix que falhou', { rail: 'PIX' }],
    ['conta incompativel', { settleError: 'MP_ACCOUNT_MISMATCH_2034' }],
    ['meio nao inferido', { settleError: 'MP_PAYMENT_METHOD_UNRESOLVED_2131' }],
    ['FAILED sem marcador', { settleError: null }],
  ])('%s nao e recusa de cartao: EXPIRED mesmo com o pedido', async (_l, c) => {
    const { controller } = recusado(c);
    expect(
      (await controller.track(STORE, 'tok', undefined, 'v2')).paymentStatus,
    ).toBe('EXPIRED');
  });

  it('cobranca viva com marcador antigo nao vira recusa: quem decide e o status', async () => {
    const { controller } = recusado({ status: 'PENDING' });
    expect(
      (await controller.track(STORE, 'tok', undefined, 'v2')).paymentStatus,
    ).toBe('PENDING');
  });
});
