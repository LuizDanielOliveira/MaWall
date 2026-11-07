import { CouponType } from '@prisma/client';
import {
  amendedCouponDiscount,
  type AmendCouponRule,
} from './order-amend-coupon';

/**
 * O cupom do link depois de editar o pedido: a mesma conta da criacao
 * (`coupon-rules.ts#discountFor`) sobre o subtotal novo.
 */
describe('amendedCouponDiscount', () => {
  const cupom = (extra: Partial<AmendCouponRule>): AmendCouponRule => ({
    code: 'BEMVINDO10',
    type: CouponType.PERCENT,
    percentOff: 10,
    amountOffCents: null,
    minSubtotalCents: 0,
    ...extra,
  });

  it('percentual refaz a conta sobre o subtotal novo, para baixo', () => {
    expect(
      amendedCouponDiscount({
        coupon: cupom({}),
        previousDiscountCents: 950,
        subtotalCents: 4_559,
        deliveryFeeCents: 500,
      }),
    ).toEqual({ ok: true, discountCents: 455 });
    expect(
      amendedCouponDiscount({
        coupon: cupom({}),
        previousDiscountCents: 950,
        subtotalCents: 10_400,
        deliveryFeeCents: 500,
      }),
    ).toEqual({ ok: true, discountCents: 1_040 });
  });

  it('valor fixo fica, limitado ao subtotal', () => {
    const fixo = cupom({
      type: CouponType.FIXED,
      percentOff: null,
      amountOffCents: 1_500,
    });
    expect(
      amendedCouponDiscount({
        coupon: fixo,
        previousDiscountCents: 1_500,
        subtotalCents: 8_000,
        deliveryFeeCents: 0,
      }),
    ).toEqual({ ok: true, discountCents: 1_500 });
    expect(
      amendedCouponDiscount({
        coupon: fixo,
        previousDiscountCents: 1_500,
        subtotalCents: 1_000,
        deliveryFeeCents: 0,
      }),
    ).toEqual({ ok: true, discountCents: 1_000 });
  });

  it('frete gratis continua sendo a taxa', () => {
    expect(
      amendedCouponDiscount({
        coupon: cupom({ type: CouponType.FREE_SHIPPING, percentOff: null }),
        previousDiscountCents: 700,
        subtotalCents: 3_000,
        deliveryFeeCents: 700,
      }),
    ).toEqual({ ok: true, discountCents: 700 });
  });

  it('abaixo do piso recusa, com o piso para a frase', () => {
    expect(
      amendedCouponDiscount({
        coupon: cupom({ minSubtotalCents: 5_000 }),
        previousDiscountCents: 950,
        subtotalCents: 4_500,
        deliveryFeeCents: 0,
      }),
    ).toEqual({ ok: false, reason: 'BELOW_MINIMUM', minSubtotalCents: 5_000 });
  });

  it('brinde: nunca passa do preco do produto e recusa se ele saiu', () => {
    const brinde = cupom({ percentOff: 100 });
    expect(
      amendedCouponDiscount({
        coupon: brinde,
        previousDiscountCents: 1_000,
        subtotalCents: 6_000,
        deliveryFeeCents: 0,
        rewardCeilingCents: 1_000,
      }),
    ).toEqual({ ok: true, discountCents: 1_000 });
    expect(
      amendedCouponDiscount({
        coupon: brinde,
        previousDiscountCents: 1_000,
        subtotalCents: 6_000,
        deliveryFeeCents: 0,
        rewardCeilingCents: null,
      }),
    ).toEqual({ ok: false, reason: 'REWARD_LEFT' });
  });
});
