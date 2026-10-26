import { BadRequestException } from '@nestjs/common';
import type { Coupon } from '@prisma/client';
import { MAX_PUBLIC_ORDER_CENTS } from '@restaurant-os/money-core';
import {
  buildMarketingKit,
  compatibleCouponWindow,
  couponForMarketing,
  eligibleMarketingCoupon,
  marketingFactsHash,
  marketingMoney,
  marketingPlan,
} from './marketing.rules';
import type { MarketingProduct, MarketingStore } from './marketing.types';

const now = new Date('2026-10-26T12:00:00Z');
const store: MarketingStore = {
  name: 'Loja',
  slug: 'loja',
  publicUrl: 'https://example.com/pedir/loja',
  logoUrl: null,
  orderingEnabled: true,
  currency: 'BRL',
  locale: 'pt-BR',
  timeZone: 'America/Sao_Paulo',
};
const dto = {
  objective: 'product' as const,
  productId: 'product-a',
  channel: 'instagram_feed' as const,
};
const product: MarketingProduct = {
  id: 'product-a',
  categoryId: null,
  type: 'SIMPLE',
  name: 'Pizza',
  description: null,
  imageUrl: null,
  priceCents: 1000,
  priceFromCents: 1500,
  priceLabel: 'A partir de R$ 15,00',
  available: true,
  hasModifiers: true,
};
const coupon = (patch: Partial<Coupon> = {}): Coupon => ({
  id: 'coupon-a',
  tenantId: 'tenant-a',
  branchId: 'branch-a',
  code: 'VOLTE',
  type: 'PERCENT',
  active: true,
  percentOff: 10,
  amountOffCents: null,
  minSubtotalCents: 3000,
  startsAt: null,
  endsAt: null,
  maxRedemptions: 20,
  maxRedemptionsPerPhone: 1,
  redeemedCount: 2,
  appliesToPickup: true,
  appliesToDelivery: true,
  firstOrderOnly: false,
  storeCustomerAccountId: null,
  rewardProductId: null,
  isPublic: false,
  isWelcome: false,
  headline: null,
  description: null,
  createdAt: now,
  updatedAt: now,
  ...patch,
});

describe('marketing commercial facts', () => {
  it.each([NaN, Infinity, -1, 1.5, MAX_PUBLIC_ORDER_CENTS + 1])(
    'rejects unsafe catalog money %s',
    (cents) => {
      expect(() => marketingMoney(cents, store)).toThrow(BadRequestException);
    },
  );
  it('uses public minimum price and real coupon conditions without inventing a discounted product price or quantity cap', () => {
    const plan = marketingPlan(
      { ...dto, objective: 'promotion', quantityLimit: 9876 },
      null,
      now,
    );
    const kit = buildMarketingKit(
      plan,
      product,
      couponForMarketing(coupon(), store),
      store,
      'https://example.com/pedir/loja?mc=abc',
      null,
    );
    expect(kit.caption).toContain('A partir de R$ 15,00');
    expect(kit.caption).toContain('Cupom VOLTE: 10% de desconto no pedido');
    expect(kit.caption).toContain('Subtotal mínimo de itens:');
    expect(kit.caption).toContain('Limite total de usos: 20');
    expect(kit.caption).toContain('Usos por telefone confirmado: 1');
    expect(kit.caption).not.toMatch(/13,50|9876/);
    expect(kit.source).toBe('deterministic');
  });
  it('shows dates using the store time zone and preserves facts when an editorial suggestion is present', () => {
    const plan = marketingPlan(
      {
        ...dto,
        startsAt: '2026-10-26T15:00:00Z',
        endsAt: '2026-10-26T17:00:00Z',
      },
      null,
      now,
    );
    const kit = buildMarketingKit(plan, product, null, store, null, {
      headline: 'Conheça nosso cardápio',
      opening: 'Venha escolher seu favorito.',
    });
    expect(kit.caption).toContain('12:00');
    expect(kit.caption).toContain('14:00');
    expect(kit.caption).toContain(product.priceLabel);
    expect(kit.headline).toBe('Conheça nosso cardápio');
    expect(kit.source).toBe('ai');
  });
  it.each([
    '2026-10-26T15:00',
    '2026-02-30T15:00:00Z',
    '2026-10-26',
    '2026-13-26T12:00:00Z',
    'javascript:alert(1)',
  ])('rejects invalid or timezone-free dates %s', (startsAt) => {
    expect(() => marketingPlan({ ...dto, startsAt }, null, now)).toThrow(
      BadRequestException,
    );
  });
  it.each([
    { startsAt: '2026-10-27T12:00:00Z', endsAt: '2026-10-27T12:00:00Z' },
    { endsAt: now.toISOString() },
    { endsAt: '2028-01-01T00:00:00Z' },
    { quantityLimit: 0 },
    { quantityLimit: 1.5 },
    { quantityLimit: 10001 },
  ])('rejects an invalid plan %j', (patch) => {
    expect(() => marketingPlan({ ...dto, ...patch }, null, now)).toThrow(
      BadRequestException,
    );
  });
  it('normalizes control and bidi characters but does not accept client price fields', () => {
    const plan = marketingPlan(
      { ...dto, title: '  Piz\u202eza\u0000  ', priceCents: 1 } as typeof dto,
      null,
      now,
    );
    expect(plan.title).toBe('Piz za');
    expect(plan).not.toHaveProperty('priceCents');
  });
  it.each([
    { active: false },
    { storeCustomerAccountId: 'personal' },
    { rewardProductId: 'reward' },
    { endsAt: now },
    { redeemedCount: 20 },
    { appliesToPickup: false, appliesToDelivery: false },
    { percentOff: 101 },
    { type: 'FIXED' as const, amountOffCents: -1 },
  ])('rejects coupons which cannot be advertised %j', (patch) => {
    expect(eligibleMarketingCoupon(coupon(patch), now)).toBe(false);
  });
  it('requires the complete advertised interval to fit the coupon validity', () => {
    const bounded = coupon({
      startsAt: new Date('2026-10-27T12:00:00Z'),
      endsAt: new Date('2026-10-28T12:00:00Z'),
    });
    const plan = marketingPlan(dto, null, now);
    expect(compatibleCouponWindow(plan, bounded, now)).toBe(false);
    plan.startsAt = bounded.startsAt;
    plan.endsAt = bounded.endsAt;
    expect(compatibleCouponWindow(plan, bounded, now)).toBe(true);
    plan.endsAt = new Date('2026-10-28T12:00:01Z');
    expect(compatibleCouponWindow(plan, bounded, now)).toBe(false);
  });
  it('invalidates price or coupon condition drift but not a still-valid usage counter', () => {
    const current = couponForMarketing(coupon(), store);
    const hash = marketingFactsHash(product, current, store);
    expect(
      marketingFactsHash({ ...product, priceFromCents: 1700 }, current, store),
    ).not.toBe(hash);
    expect(
      marketingFactsHash(
        product,
        { ...current, terms: 'Changed conditions' },
        store,
      ),
    ).not.toBe(hash);
    expect(
      marketingFactsHash(product, { ...current, remainingUses: 2 }, store),
    ).toBe(hash);
    expect(
      marketingFactsHash(product, current, { ...store, timeZone: 'UTC' }),
    ).not.toBe(hash);
    expect(
      marketingFactsHash(product, current, {
        ...store,
        publicUrl: 'https://new.example.com/pedir/loja',
      }),
    ).not.toBe(hash);
  });
});
