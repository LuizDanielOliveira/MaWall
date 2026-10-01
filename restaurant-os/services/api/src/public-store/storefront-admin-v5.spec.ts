import { BadRequestException, ForbiddenException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { UpdateStorefrontDto } from './dto/update-storefront.dto';
import {
  FREE_DELIVERY_COUPON_CODE,
  StorefrontAdminService,
} from './storefront-admin.service';
import { STOREFRONT_IMAGE_ORIGIN_REJECTED } from './storefront-image-url';
import { Prisma } from '@prisma/client';
import { DEFAULT_LOYALTY_TEASER } from './storefront-loyalty-teaser';

/**
 * A ABA "LOJA PUBLICA" v5 — o lado do dono, sem banco.
 *
 * Tres coisas medidas: o DTO aceita as chaves novas e recusa `null` nos
 * booleanos (o 500 que a familia inteira ja pagou uma vez); as regras
 * CRUZADAS do §3.3 (mesa exige QR, distancia exige coordenada, destaque exige
 * categoria ativa da filial, sugestao exige produto ativo da filial, imagem
 * exige a origem da plataforma); e a deriva de default D20 corrigida na leitura.
 */

const DONO: JwtPayload = {
  sub: 'user-1',
  tenantId: 'tenant-1',
  branchId: 'branch-1',
} as unknown as JwtPayload;

const read = (relative: string) =>
  readFileSync(join(__dirname, relative), 'utf8');

async function validar(payload: Record<string, unknown>) {
  const instance = plainToInstance(UpdateStorefrontDto, payload);
  const errors = await validate(instance, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return errors.map((error) => error.property);
}

function montar(
  input: {
    coordinates?: boolean;
    qrs?: number;
    category?: boolean;
    ownedProducts?: number;
    mediaBase?: string;
    settings?: Record<string, unknown> | null;
    freeCoupon?: {
      id: string;
      active: boolean;
      minSubtotalCents: number;
    } | null;
  } = {},
) {
  const trilhas: Array<Record<string, unknown>> = [];
  const prisma = {
    branch: {
      findFirst: jest.fn().mockResolvedValue({
        publicOrderingEnabled: true,
        publicStoreLogoUrl: null,
        publicStoreCoverUrl: null,
        publicStoreDescription: null,
        publicStoreContactPhone: null,
        publicStoreLabel: null,
        publicStoreTagline: null,
        latitude: input.coordinates ? -23.5 : null,
        longitude: input.coordinates ? -46.6 : null,
      }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    tenant: {
      findUnique: jest.fn().mockResolvedValue({ publicNetworkName: null }),
      update: jest.fn().mockResolvedValue({}),
    },
    branchStorefrontSlug: {
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(1),
    },
    branchSettings: {
      findFirst: jest.fn().mockResolvedValue(input.settings ?? null),
      upsert: jest.fn().mockResolvedValue({}),
    },
    tableQrToken: { count: jest.fn().mockResolvedValue(input.qrs ?? 0) },
    category: {
      findFirst: jest
        .fn()
        .mockResolvedValue(input.category ? { id: 'cat-1' } : null),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    product: { count: jest.fn().mockResolvedValue(input.ownedProducts ?? 0) },
    coupon: {
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn().mockResolvedValue(input.freeCoupon ?? null),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      create: jest.fn().mockResolvedValue({ id: 'novo' }),
    },
    $transaction: jest
      .fn()
      .mockImplementation((cb: (tx: unknown) => unknown) => cb(prisma)),
  };
  const audit = {
    create: jest.fn((row: Record<string, unknown>) => {
      trilhas.push(row);
      return Promise.resolve(undefined);
    }),
  } as unknown as AuditLogService;
  const config = {
    get: (key: string) =>
      key === 'MEDIA_PUBLIC_BASE_URL' ? input.mediaBase : undefined,
  } as unknown as ConfigService;
  const service = new StorefrontAdminService(
    prisma as never,
    audit,
    {} as never,
    {
      snapshot: jest.fn().mockResolvedValue({
        limit: 0,
        used: 0,
        remaining: null,
        resetInSeconds: 0,
      }),
    } as never,
    {
      summary: jest.fn().mockResolvedValue({
        windowHours: 24,
        visits: 0,
        orders: 0,
        conversionPercent: null,
      }),
    } as never,
    config,
  );
  return { prisma, trilhas, service };
}

async function mensagemDaRecusa(acao: () => Promise<unknown>) {
  try {
    await acao();
  } catch (error) {
    expect(error).toBeInstanceOf(BadRequestException);
    const body = (error as BadRequestException).getResponse();
    return typeof body === 'string'
      ? body
      : String(
          (body as { code?: string; message?: string }).code ??
            (body as { message?: string }).message,
        );
  }
  throw new Error('esperava recusa');
}

describe('UpdateStorefrontDto v5', () => {
  it('aceita as chaves novas nas faixas do plano', async () => {
    expect(
      await validar({
        networkName: 'Rede do Ze',
        branchLabel: 'Centro',
        tagline: null,
        contactWhatsApp: true,
        homeVariant: 'PROMO',
        productVariant: 'SHEET',
        checkoutVariant: 'STEPS',
        featuredCategoryId: '2f1b9d4e-7c3a-4a1e-9f6b-1c2d3e4f5a6b',
        showRating: true,
        ratingMinReviews: 10,
        showDistance: false,
        showBranchSwitcher: true,
        newBadgeDays: 0,
        upsellProductIds: ['2f1b9d4e-7c3a-4a1e-9f6b-1c2d3e4f5a6b'],
        acceptsTable: false,
        deliveryExtraMinutes: 15,
        scheduleEnabled: true,
        scheduleMinLeadMinutes: 10,
        scheduleMaxDays: 14,
        scheduleSlotMinutes: 60,
        scheduleSlotCapacity: 0,
        reviewsEnabled: true,
        reviewWindowDays: 7,
        customerLoginEnabled: false,
        otpHourlyCap: 30,
        trackingShowsItems: true,
        trackingShowsCourier: false,
        trackingShowsMap: false,
        trackingMapMonthlyCap: 2000,
        acceptsDebitOnDelivery: true,
      }),
    ).toEqual([]);
  });

  it('recusa `null` em todo booleano novo e valor fora do vocabulario', async () => {
    for (const campo of [
      'contactWhatsApp',
      'showRating',
      'showDistance',
      'showBranchSwitcher',
      'acceptsTable',
      'scheduleEnabled',
      'reviewsEnabled',
      'customerLoginEnabled',
      'trackingShowsItems',
      'trackingShowsCourier',
      'trackingShowsMap',
      'acceptsDebitOnDelivery',
    ]) {
      expect(await validar({ [campo]: null })).toEqual([campo]);
      expect(await validar({ [campo]: true })).toEqual([]);
    }
    expect(await validar({ homeVariant: 'capa' })).toEqual(['homeVariant']);
    expect(await validar({ scheduleSlotMinutes: 45 })).toEqual([
      'scheduleSlotMinutes',
    ]);
    expect(await validar({ scheduleMinLeadMinutes: 5 })).toEqual([
      'scheduleMinLeadMinutes',
    ]);
    expect(await validar({ newBadgeDays: 91 })).toEqual(['newBadgeDays']);
    expect(
      await validar({
        upsellProductIds: new Array(7).fill(
          '2f1b9d4e-7c3a-4a1e-9f6b-1c2d3e4f5a6b',
        ),
      }),
    ).toEqual(['upsellProductIds']);
    expect(await validar({ iconUrl: 'https://x' })).toEqual(['iconUrl']);
  });
});

describe('StorefrontAdminService — branch Club presentation', () => {
  it('reads defaults without changing earning rules and reads only the caller branch', async () => {
    const h = montar();
    const current = await h.service.get(DONO);
    expect(current.loyaltyTeaser).toEqual(DEFAULT_LOYALTY_TEASER);
    expect(h.prisma.branchSettings.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenantId: DONO.tenantId, branchId: DONO.branchId },
        select: expect.objectContaining({
          publicLoyaltyTeaser: true,
        }) as unknown,
      }),
    );
    expect(h.prisma.branchSettings.upsert).not.toHaveBeenCalled();
  });

  it('writes presentation in the composite tenant/branch scope and audits the same branch', async () => {
    const h = montar({ mediaBase: 'https://media.example.test' });
    const otherBranch = { ...DONO, branchId: 'branch-2' };
    const teaser = {
      ...DEFAULT_LOYALTY_TEASER,
      title: 'Clube da filial 2',
      destination: 'COUPONS' as const,
    };
    await h.service.update(otherBranch, { loyaltyTeaser: teaser });
    expect(h.prisma.branchSettings.upsert).toHaveBeenCalledWith({
      where: {
        tenantId_branchId: { tenantId: DONO.tenantId, branchId: 'branch-2' },
      },
      create: {
        tenantId: DONO.tenantId,
        branchId: 'branch-2',
        publicLoyaltyTeaser: teaser,
      },
      update: { publicLoyaltyTeaser: teaser },
    });
    expect(h.trilhas).toEqual([
      expect.objectContaining({
        tenantId: DONO.tenantId,
        branchId: 'branch-2',
        action: 'storefront.updated',
      }),
    ]);
    expect(h.prisma.branch.updateMany).not.toHaveBeenCalled();
  });

  it('null resets the optional JSON column and an absent field preserves it', async () => {
    const h = montar();
    await h.service.update(DONO, { loyaltyTeaser: null });
    expect(h.prisma.branchSettings.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: { publicLoyaltyTeaser: Prisma.DbNull },
      }),
    );
    h.prisma.branchSettings.upsert.mockClear();
    await h.service.update(DONO, { scheduleEnabled: false });
    expect(h.prisma.branchSettings.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ update: { publicScheduleEnabled: false } }),
    );
  });

  it('rejects unreadable presentation before any mixed payload is written or audited', async () => {
    const h = montar();
    await expect(
      h.service.update(DONO, {
        enabled: true,
        loyaltyTeaser: { ...DEFAULT_LOYALTY_TEASER, textColor: '#173F36' },
      }),
    ).rejects.toThrow(/contraste/);
    expect(h.prisma.branch.updateMany).not.toHaveBeenCalled();
    expect(h.prisma.branchSettings.upsert).not.toHaveBeenCalled();
    expect(h.trilhas).toEqual([]);
  });
});

describe('StorefrontAdminService — regras cruzadas (§3.3)', () => {
  it('mesa exige um QR ativo', async () => {
    const h = montar({ qrs: 0 });
    expect(
      await mensagemDaRecusa(() =>
        h.service.update(DONO, { acceptsTable: true }),
      ),
    ).toMatch(/QR/);
    const ok = montar({ qrs: 1 });
    await ok.service.update(DONO, { acceptsTable: true });
    expect(ok.prisma.branchSettings.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ update: { publicOrderAcceptsTable: true } }),
    );
  });

  it('distancia exige coordenada', async () => {
    const h = montar({ coordinates: false });
    expect(
      await mensagemDaRecusa(() =>
        h.service.update(DONO, { showDistance: true }),
      ),
    ).toMatch(/mapa/);
  });

  it('a categoria em destaque precisa ser ativa da filial, e a anterior e limpa', async () => {
    const h = montar({ category: false });
    expect(
      await mensagemDaRecusa(() =>
        h.service.update(DONO, { featuredCategoryId: 'cat-x' }),
      ),
    ).toMatch(/categoria ativa/);

    const ok = montar({ category: true });
    await ok.service.update(DONO, { featuredCategoryId: 'cat-1' });
    expect(ok.prisma.category.updateMany).toHaveBeenNthCalledWith(1, {
      where: {
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        isFeatured: true,
        NOT: { id: 'cat-1' },
      },
      data: { isFeatured: false },
    });
    expect(ok.prisma.category.updateMany).toHaveBeenNthCalledWith(2, {
      where: { tenantId: 'tenant-1', branchId: 'branch-1', id: 'cat-1' },
      data: { isFeatured: true },
    });
    // `null` tira todas.
    await ok.service.update(DONO, { featuredCategoryId: null });
    expect(ok.prisma.category.updateMany).toHaveBeenLastCalledWith({
      where: { tenantId: 'tenant-1', branchId: 'branch-1', isFeatured: true },
      data: { isFeatured: false },
    });
  });

  it('as sugestoes da sacola precisam ser produtos ativos desta filial', async () => {
    const h = montar({ ownedProducts: 1 });
    expect(
      await mensagemDaRecusa(() =>
        h.service.update(DONO, { upsellProductIds: ['p1', 'p2'] }),
      ),
    ).toMatch(/produtos ativos/);
    // Repetido conta uma vez.
    const ok = montar({ ownedProducts: 1 });
    await ok.service.update(DONO, { upsellProductIds: ['p1', 'p1'] });
    expect(ok.prisma.branchSettings.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ update: { publicUpsellProductIds: ['p1'] } }),
    );
  });

  it('logo e capa legadas passam a exigir a origem da plataforma (S-12); limpar continua livre', async () => {
    const h = montar({ mediaBase: 'https://media.mawall.app' });
    expect(
      await mensagemDaRecusa(() =>
        h.service.update(DONO, { logoUrl: 'https://outro.host/logo.png' }),
      ),
    ).toBe(STOREFRONT_IMAGE_ORIGIN_REJECTED);
    await h.service.update(DONO, {
      logoUrl: null,
      coverUrl: 'https://media.mawall.app/c.png',
    });
    expect(h.prisma.branch.updateMany).toHaveBeenCalledWith({
      where: { tenantId: 'tenant-1', id: 'branch-1' },
      data: {
        publicStoreLogoUrl: null,
        publicStoreCoverUrl: 'https://media.mawall.app/c.png',
      },
    });
  });

  it('o nome da rede vai para o Tenant; rotulo e frase vao para a filial', async () => {
    const h = montar();
    await h.service.update(
      DONO,
      {
        networkName: ' Rede do Ze ',
        branchLabel: 'Centro',
        tagline: '',
      },
      ['branch.manage', 'tenant.manage'],
    );
    expect(h.prisma.tenant.update).toHaveBeenCalledWith({
      where: { id: 'tenant-1' },
      data: { publicNetworkName: 'Rede do Ze' },
    });
    expect(h.prisma.branch.updateMany).toHaveBeenCalledWith({
      where: { tenantId: 'tenant-1', id: 'branch-1' },
      data: { publicStoreLabel: 'Centro', publicStoreTagline: null },
    });
  });

  it.each(['Outra rede', '', null])(
    'networkName=%s exige tenant.manage e recusa TODO payload misto antes de escrever',
    async (networkName) => {
      const h = montar();
      await expect(
        h.service.update(
          DONO,
          {
            networkName,
            branchLabel: 'Novo rotulo',
            notice: 'Novo aviso',
          },
          ['branch.manage'],
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(h.prisma.tenant.update).not.toHaveBeenCalled();
      expect(h.prisma.branch.updateMany).not.toHaveBeenCalled();
      expect(h.prisma.branchSettings.upsert).not.toHaveBeenCalled();
      expect(h.trilhas).toHaveLength(0);
    },
  );

  it('chamada direta sem autoridade recusa nome da rede, mas preserva campos da filial', async () => {
    const h = montar();
    await expect(
      h.service.update(DONO, { networkName: 'Rede' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await h.service.update(DONO, { branchLabel: 'Centro' }, ['branch.manage']);
    expect(h.prisma.tenant.update).not.toHaveBeenCalled();
    expect(h.prisma.branch.updateMany).toHaveBeenCalledWith({
      where: { tenantId: DONO.tenantId, id: DONO.branchId },
      data: { publicStoreLabel: 'Centro' },
    });
  });
});

describe('StorefrontAdminService.get — D20 e os defaults v5', () => {
  it('filial sem linha de settings le os defaults DO SCHEMA (deriva D20 corrigida)', async () => {
    const h = montar({ settings: null });
    const config = await h.service.get(DONO);
    expect(config).toMatchObject({
      onlinePixMode: 'OFFERED',
      acceptsOnlineCard: true,
      paymentFirst: true,
      homeVariant: 'CAPA',
      productVariant: 'PAGE',
      checkoutVariant: 'SINGLE',
      scheduleEnabled: true,
      scheduleMinLeadMinutes: 30,
      scheduleMaxDays: 7,
      scheduleSlotMinutes: 30,
      scheduleSlotCapacity: 0,
      newBadgeDays: 14,
      deliveryExtraMinutes: 15,
      trackingShowsItems: true,
      trackingMapMonthlyCap: 2000,
      reviewWindowDays: 7,
      otpHourlyCap: 30,
      acceptsDebitOnDelivery: true,
      showBranchSwitcher: true,
      featuredCategoryId: null,
      freeDeliveryAboveCents: null,
      imageStorageActive: false,
      activeTableQrCount: 0,
    });
    expect(config).not.toHaveProperty('iconUrl');
  });

  it('os tres defaults do D20 batem com o schema', () => {
    const schema = read('../../prisma/schema.prisma');
    expect(schema).toMatch(
      /publicOrderOnlinePixMode\s+PublicOrderOnlinePixMode\s+@default\(OFFERED\)/,
    );
    expect(schema).toMatch(
      /publicOrderAcceptsOnlineCard\s+Boolean\s+@default\(true\)/,
    );
    expect(schema).toMatch(
      /publicOrderPaymentFirst\s+Boolean\s+@default\(true\)/,
    );
    const service = read('./storefront-admin.service.ts');
    expect(service).toMatch(/publicOrderOnlinePixMode \?\? 'OFFERED'/);
    expect(service).toMatch(/publicOrderAcceptsOnlineCard \?\? true/);
    expect(service).toMatch(/publicOrderPaymentFirst \?\? true/);
  });
});

describe('PUT config/free-delivery (D11)', () => {
  it('cria o cupom automatico com a forma da promocao da casa', async () => {
    const h = montar({ freeCoupon: null });
    await expect(h.service.setFreeDelivery(DONO, 8_000)).resolves.toEqual({
      freeDeliveryAboveCents: 8_000,
    });
    expect(h.prisma.coupon.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          tenantId: 'tenant-1',
          branchId: 'branch-1',
          code: FREE_DELIVERY_COUPON_CODE,
          type: 'FREE_SHIPPING',
          minSubtotalCents: 8_000,
          maxRedemptionsPerPhone: 0,
          maxRedemptions: 0,
          appliesToPickup: false,
          appliesToDelivery: true,
          isPublic: false,
        }) as unknown,
      }),
    );
    expect(h.trilhas.at(-1)).toMatchObject({
      action: 'storefront.free_delivery_set',
    });
  });

  it('ajusta o existente e `null` pausa em vez de apagar', async () => {
    const h = montar({
      freeCoupon: { id: 'c1', active: true, minSubtotalCents: 5_000 },
    });
    await h.service.setFreeDelivery(DONO, 9_000);
    expect(h.prisma.coupon.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenantId: 'tenant-1', branchId: 'branch-1', id: 'c1' },
        data: expect.objectContaining({
          active: true,
          minSubtotalCents: 9_000,
        }) as unknown,
      }),
    );
    await h.service.setFreeDelivery(DONO, null);
    expect(h.prisma.coupon.updateMany).toHaveBeenLastCalledWith({
      where: { tenantId: 'tenant-1', branchId: 'branch-1', id: 'c1' },
      data: { active: false },
    });
    expect(h.prisma.coupon.create).not.toHaveBeenCalled();
    expect(h.trilhas.at(-1)).toMatchObject({
      action: 'storefront.free_delivery_disabled',
    });
  });
});
