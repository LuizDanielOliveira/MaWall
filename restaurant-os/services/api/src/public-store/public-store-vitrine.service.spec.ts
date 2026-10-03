import type { ConfigService } from '@nestjs/config';
import { CouponType } from '@prisma/client';
import {
  PublicStoreVitrineService,
  VITRINE_OFF,
} from './public-store-vitrine.service';
import type { ResolvedStore } from './public-store-resolver.service';
import { tenantRefOf } from './storefront-vitrine';
import { DEFAULT_LOYALTY_TEASER } from './storefront-loyalty-teaser';

/**
 * O QUE O CABECALHO DA LOJA v5 PUBLICA — e o que ele nunca publica.
 *
 * Sem banco: cada delegate e um `jest.fn`. O que se mede aqui e a TRADUCAO
 * settings × release × linhas → payload (plano §3.2), e as duas negativas que
 * importam: `tenantRef` nunca e o id (S-07) e a coordenada so sai com a
 * distancia ligada (D12).
 */

const STORE: ResolvedStore = {
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  slug: 'loja',
  name: 'Loja do Ze',
  logoUrl: null,
  addressLabel: null,
  contactPhone: null,
  coverUrl: null,
  description: null,
  timezone: 'America/Sao_Paulo',
  currency: 'BRL',
  locale: 'pt-BR',
};

const RELEASE_ON = {
  PUBLIC_CUSTOMER_LOGIN: true,
  PUBLIC_TABLE: true,
  PUBLIC_COUPON: true,
};
const RELEASE_OFF = {
  PUBLIC_CUSTOMER_LOGIN: false,
  PUBLIC_TABLE: false,
  PUBLIC_COUPON: false,
};

const AGORA = new Date('2026-09-29T12:00:00.000Z');

function montar(
  overrides: Record<string, unknown> = {},
  publishedBranches = 2,
) {
  const prisma = {
    tenant: {
      findUnique: jest
        .fn()
        .mockResolvedValue({ name: 'Rede', publicNetworkName: 'Rede do Ze' }),
    },
    branch: {
      findFirst: jest.fn().mockResolvedValue({
        publicStoreLabel: 'Centro',
        publicStoreTagline: 'Desde 1998',
        latitude: -23.5,
        longitude: -46.6,
      }),
    },
    storefrontBanner: {
      findMany: jest.fn().mockResolvedValue([
        {
          id: 'b-vivo',
          eyebrow: null,
          title: 'Combo',
          subtitle: null,
          imageUrl: null,
          focalX: null,
          focalY: null,
          gradientKey: 'ember',
          emoji: '🍕',
          targetKind: 'NONE',
          targetRef: null,
          startsAt: null,
          endsAt: null,
        },
        {
          id: 'b-vencido',
          eyebrow: null,
          title: 'Passou',
          subtitle: null,
          imageUrl: null,
          focalX: null,
          focalY: null,
          gradientKey: 'sea',
          emoji: '🍤',
          targetKind: 'NONE',
          targetRef: null,
          startsAt: null,
          endsAt: new Date(AGORA.getTime() - 1),
        },
      ]),
    },
    storefrontStory: { findMany: jest.fn().mockResolvedValue([]) },
    branchOpeningHours: {
      findMany: jest
        .fn()
        .mockResolvedValue([
          { weekday: 1, opensAt: '18:00', closesAt: '23:00' },
        ]),
    },
    loyaltyProgram: {
      findFirst: jest.fn().mockResolvedValue({
        name: 'Clube',
        pointsPerReal: 2,
        levels: [{ name: 'Ouro', minPoints: 100 }],
      }),
    },
    coupon: {
      findFirst: jest.fn().mockResolvedValue({
        code: 'BEMVINDO',
        type: CouponType.PERCENT,
        active: true,
        isPublic: true,
        isWelcome: true,
        firstOrderOnly: true,
        headline: '10% na primeira',
        description: null,
        percentOff: 10,
        amountOffCents: null,
        minSubtotalCents: 0,
        appliesToPickup: true,
        appliesToDelivery: true,
        startsAt: null,
        endsAt: null,
        maxRedemptions: 100,
        redeemedCount: 0,
        maxRedemptionsPerPhone: 1,
        storeCustomerAccountId: null,
      }),
      findMany: jest.fn().mockResolvedValue([
        {
          type: CouponType.FREE_SHIPPING,
          active: true,
          appliesToDelivery: true,
          minSubtotalCents: 8_000,
          startsAt: null,
          endsAt: null,
          maxRedemptions: 0,
          redeemedCount: 0,
          maxRedemptionsPerPhone: 0,
          storeCustomerAccountId: null,
        },
      ]),
    },
    ...overrides,
  };
  const config = {
    get: (key: string) =>
      key === 'PUBLIC_STORE_TOKEN_SECRET'
        ? 'segredo-da-loja-com-32-bytes-ok!'
        : undefined,
  } as unknown as ConfigService;
  const branches = {
    publishedBranchCount: jest.fn().mockResolvedValue(publishedBranches),
  };
  const service = new PublicStoreVitrineService(
    prisma as never,
    config,
    branches as never,
  );
  return { prisma, service, branches };
}

const SETTINGS_ON = {
  publicHomeVariant: 'PROMO',
  publicProductVariant: 'SHEET',
  publicCheckoutVariant: 'STEPS',
  publicShowRating: true,
  publicRatingMinReviews: 10,
  publicRatingSum: 46,
  publicRatingCount: 10,
  publicShowDistance: true,
  publicShowBranchSwitcher: true,
  publicNewBadgeDays: 7,
  publicUpsellProductIds: ['p1'],
  publicOrderAcceptsTable: true,
  publicDeliveryExtraMinutes: 20,
  publicScheduleEnabled: true,
  publicScheduleMinLeadMinutes: 45,
  publicScheduleMaxDays: 3,
  publicScheduleSlotMinutes: 15,
  publicTrackingShowsItems: true,
  publicTrackingShowsCourier: true,
  publicTrackingShowsMap: false,
  publicReviewsEnabled: true,
  publicCustomerLoginEnabled: true,
  publicContactViaWhatsApp: true,
};

describe('PublicStoreVitrineService.build', () => {
  it('publica o cabecalho v5 inteiro com tudo ligado', async () => {
    const { service } = montar();
    const vitrine = await service.build(STORE, SETTINGS_ON, RELEASE_ON, AGORA);

    expect(vitrine.tenantRef).toBe(
      tenantRefOf('tenant-1', 'segredo-da-loja-com-32-bytes-ok!'),
    );
    expect(vitrine.tenantRef).not.toContain('tenant-1');
    expect(vitrine.network).toEqual({ name: 'Rede do Ze' });
    expect(vitrine.branchLabel).toBe('Centro');
    expect(vitrine.tagline).toBe('Desde 1998');
    expect(vitrine.variants).toEqual({
      home: 'PROMO',
      product: 'SHEET',
      checkout: 'STEPS',
    });
    // O banner vencido ficou de fora; o vivo saiu sem `startsAt/endsAt`.
    expect(vitrine.banners.map((b) => b.id)).toEqual(['b-vivo']);
    expect(vitrine.banners[0]).not.toHaveProperty('endsAt');
    expect(vitrine.openingHours).toEqual([
      { weekday: 1, opensAt: '18:00', closesAt: '23:00' },
    ]);
    expect(vitrine.location).toEqual({ latitude: -23.5, longitude: -46.6 });
    expect(vitrine.rating).toEqual({ average: 4.6, count: 10 });
    expect(vitrine.loyalty).toEqual({
      name: 'Clube',
      pointsPerReal: 2,
      levels: [{ name: 'Ouro', minPoints: 100 }],
    });
    expect(vitrine.schedule).toEqual({
      enabled: true,
      minLeadMinutes: 45,
      maxDays: 3,
      slotMinutes: 15,
    });
    expect(vitrine.delivery).toEqual({
      extraMinutes: 20,
      freeAboveCents: 8_000,
    });
    expect(vitrine.upsellProductIds).toEqual(['p1']);
    expect(vitrine.newBadgeDays).toBe(7);
    expect(vitrine.tracking).toEqual({
      showsItems: true,
      showsCourier: true,
      showsMap: false,
    });
    expect(vitrine.welcomeCoupon).toMatchObject({
      code: 'BEMVINDO',
      firstOrderOnly: true,
    });
    expect(vitrine.capabilities).toEqual({
      customerLogin: true,
      customerOtpLogin: true,
      customerPasswordLogin: false,
      reviews: true,
      loyalty: true,
      branches: true,
      couponsList: true,
      table: true,
    });
    expect(vitrine.fulfillmentTable).toBe(true);
    expect(vitrine.contactViaWhatsApp).toBe(true);
  });

  it('a release fechada vence a configuracao da filial: login, mesa, clube e cupons somem', async () => {
    const { service } = montar();
    const vitrine = await service.build(STORE, SETTINGS_ON, RELEASE_OFF, AGORA);
    expect(vitrine.capabilities).toEqual({
      customerLogin: false,
      customerOtpLogin: false,
      customerPasswordLogin: false,
      reviews: true,
      loyalty: false,
      branches: true,
      couponsList: false,
      table: false,
    });
    expect(vitrine.loyalty).toBeNull();
    expect(vitrine.welcomeCoupon).toBeNull();
    expect(vitrine.delivery.freeAboveCents).toBeNull();
    expect(vitrine.fulfillmentTable).toBe(false);
  });

  it('sem distancia ligada a coordenada NAO sai, mesmo existindo (D12)', async () => {
    const { service } = montar();
    const vitrine = await service.build(
      STORE,
      { ...SETTINGS_ON, publicShowDistance: false },
      RELEASE_ON,
      AGORA,
    );
    expect(vitrine.location).toBeNull();
  });

  it('a nota so aparece a partir do minimo de avaliacoes (S-14)', async () => {
    const { service } = montar();
    const vitrine = await service.build(
      STORE,
      { ...SETTINGS_ON, publicRatingCount: 9, publicRatingSum: 40 },
      RELEASE_ON,
      AGORA,
    );
    expect(vitrine.rating).toBeNull();
  });

  it('com UMA filial publicando o seletor some, e a rede cai no nome da filial', async () => {
    const { service } = montar(
      {
        tenant: {
          findUnique: jest
            .fn()
            .mockResolvedValue({ name: 'Rede', publicNetworkName: null }),
        },
      },
      1,
    );
    const vitrine = await service.build(STORE, SETTINGS_ON, RELEASE_ON, AGORA);
    expect(vitrine.capabilities.branches).toBe(false);
    expect(vitrine.network).toEqual({ name: 'Loja do Ze' });
  });

  it('filial sem linha de settings cai nos defaults do schema', async () => {
    const { service } = montar();
    const vitrine = await service.build(STORE, null, RELEASE_ON, AGORA);
    expect(vitrine.variants).toEqual(VITRINE_OFF.variants);
    expect(vitrine.schedule).toEqual(VITRINE_OFF.schedule);
    // O padrao do schema desde 03/10/2026 (R4): agendamento desligado.
    expect(vitrine.schedule.enabled).toBe(false);
    expect(vitrine.tracking).toEqual(VITRINE_OFF.tracking);
    expect(vitrine.newBadgeDays).toBe(14);
    expect(vitrine.delivery.extraMinutes).toBe(15);
    expect(vitrine.capabilities.table).toBe(false);
    expect(vitrine.capabilities.customerLogin).toBe(false);
    expect(vitrine.loyaltyTeaser).toEqual(DEFAULT_LOYALTY_TEASER);
  });

  it('publishes only the branch presentation and keeps earning rules from the actual loyalty program', async () => {
    const { service } = montar();
    const teaser = {
      ...DEFAULT_LOYALTY_TEASER,
      title: 'Recompensas daqui',
      showPoints: false,
      showRate: false,
      destination: 'COUPONS' as const,
    };
    const vitrine = await service.build(
      STORE,
      { ...SETTINGS_ON, publicLoyaltyTeaser: teaser },
      RELEASE_ON,
      AGORA,
    );
    expect(vitrine.loyaltyTeaser).toEqual(teaser);
    expect(vitrine.loyalty?.pointsPerReal).toBe(2);
    expect(Object.keys(vitrine.loyaltyTeaser)).toHaveLength(13);
  });

  it('toda consulta leva tenant E filial, menos o clube (tenant + enabled) e o Tenant global', async () => {
    const { prisma, service } = montar();
    await service.build(STORE, SETTINGS_ON, RELEASE_ON, AGORA);
    const escopo = { tenantId: 'tenant-1', branchId: 'branch-1' };
    expect(prisma.storefrontBanner.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining(escopo) as unknown,
      }),
    );
    expect(prisma.storefrontStory.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining(escopo) as unknown,
      }),
    );
    expect(prisma.coupon.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining(escopo) as unknown,
      }),
    );
    expect(prisma.loyaltyProgram.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenantId: 'tenant-1', enabled: true },
      }),
    );
    expect(prisma.tenant.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'tenant-1' } }),
    );
  });
});
