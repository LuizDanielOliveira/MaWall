import { CouponType } from '@prisma/client';
import {
  amendedCouponDiscount,
  type AmendCouponRule,
} from './order-amend-coupon';

/**
 * O cupom do link depois de editar o pedido: a mesma conta da criacao
 * (`coupon-rules.ts#discountFor`) sobre o subtotal novo, desde que a regra de
 * hoje reproduza o desconto gravado. Senao, o desconto fica congelado.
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
        deliveryFeeCents: 500,
        before: { subtotalCents: 9_500, discountCents: 950 },
        after: { subtotalCents: 4_559 },
      }),
    ).toEqual({ ok: true, frozen: false, discountCents: 455 });
    expect(
      amendedCouponDiscount({
        coupon: cupom({}),
        deliveryFeeCents: 500,
        before: { subtotalCents: 9_500, discountCents: 950 },
        after: { subtotalCents: 10_400 },
      }),
    ).toEqual({ ok: true, frozen: false, discountCents: 1_040 });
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
        deliveryFeeCents: 0,
        before: { subtotalCents: 6_000, discountCents: 1_500 },
        after: { subtotalCents: 8_000 },
      }),
    ).toEqual({ ok: true, frozen: false, discountCents: 1_500 });
    expect(
      amendedCouponDiscount({
        coupon: fixo,
        deliveryFeeCents: 0,
        before: { subtotalCents: 6_000, discountCents: 1_500 },
        after: { subtotalCents: 1_000 },
      }),
    ).toEqual({ ok: true, frozen: false, discountCents: 1_000 });
  });

  it('frete gratis continua sendo a taxa', () => {
    expect(
      amendedCouponDiscount({
        coupon: cupom({ type: CouponType.FREE_SHIPPING, percentOff: null }),
        deliveryFeeCents: 700,
        before: { subtotalCents: 4_000, discountCents: 700 },
        after: { subtotalCents: 3_000 },
      }),
    ).toEqual({ ok: true, frozen: false, discountCents: 700 });
  });

  it('abaixo do piso recusa, com o piso para a frase', () => {
    expect(
      amendedCouponDiscount({
        coupon: cupom({ minSubtotalCents: 5_000 }),
        deliveryFeeCents: 0,
        before: { subtotalCents: 9_500, discountCents: 950 },
        after: { subtotalCents: 4_500 },
      }),
    ).toEqual({ ok: false, reason: 'BELOW_MINIMUM', minSubtotalCents: 5_000 });
  });

  it('brinde: nunca passa do preco do produto e recusa se ele saiu', () => {
    const brinde = cupom({ percentOff: 100 });
    expect(
      amendedCouponDiscount({
        coupon: brinde,
        deliveryFeeCents: 0,
        before: {
          subtotalCents: 5_000,
          discountCents: 1_000,
          rewardCeilingCents: 1_000,
        },
        after: { subtotalCents: 6_000, rewardCeilingCents: 1_000 },
      }),
    ).toEqual({ ok: true, frozen: false, discountCents: 1_000 });
    expect(
      amendedCouponDiscount({
        coupon: brinde,
        deliveryFeeCents: 0,
        before: {
          subtotalCents: 5_000,
          discountCents: 1_000,
          rewardCeilingCents: 1_000,
        },
        after: { subtotalCents: 6_000, rewardCeilingCents: null },
      }),
    ).toEqual({ ok: false, reason: 'REWARD_LEFT' });
  });

  describe('regra mudou depois do pedido: desconto congelado', () => {
    it('percentual que virou 20% nao da desconto novo a ninguem', () => {
      expect(
        amendedCouponDiscount({
          coupon: cupom({ percentOff: 20 }),
          deliveryFeeCents: 0,
          before: { subtotalCents: 10_000, discountCents: 1_000 },
          after: { subtotalCents: 10_600 },
        }),
      ).toEqual({ ok: true, frozen: true, discountCents: 1_000 });
    });

    it('cupom que virou valor fixo nao cobra a mais do cliente', () => {
      expect(
        amendedCouponDiscount({
          coupon: cupom({
            type: CouponType.FIXED,
            percentOff: null,
            amountOffCents: 500,
          }),
          deliveryFeeCents: 0,
          before: { subtotalCents: 10_000, discountCents: 1_000 },
          after: { subtotalCents: 10_600 },
        }),
      ).toEqual({ ok: true, frozen: true, discountCents: 1_000 });
    });

    it('piso que subiu depois nao recusa a edicao', () => {
      expect(
        amendedCouponDiscount({
          coupon: cupom({ minSubtotalCents: 15_000 }),
          deliveryFeeCents: 0,
          before: { subtotalCents: 10_000, discountCents: 1_000 },
          after: { subtotalCents: 4_000 },
        }),
      ).toEqual({ ok: true, frozen: true, discountCents: 1_000 });
    });

    it('congelado nunca passa do subtotal novo (no frete gratis, da taxa)', () => {
      expect(
        amendedCouponDiscount({
          coupon: cupom({ percentOff: 20 }),
          deliveryFeeCents: 0,
          before: { subtotalCents: 10_000, discountCents: 1_000 },
          after: { subtotalCents: 600 },
        }),
      ).toEqual({ ok: true, frozen: true, discountCents: 600 });
      expect(
        amendedCouponDiscount({
          coupon: cupom({
            type: CouponType.FREE_SHIPPING,
            percentOff: null,
          }),
          deliveryFeeCents: 400,
          before: { subtotalCents: 4_000, discountCents: 700 },
          after: { subtotalCents: 3_000 },
        }),
      ).toEqual({ ok: true, frozen: true, discountCents: 400 });
    });

    it('brinde com preco novo do produto: o teto gravado fica', () => {
      expect(
        amendedCouponDiscount({
          coupon: cupom({ percentOff: 100 }),
          deliveryFeeCents: 0,
          before: {
            subtotalCents: 5_000,
            discountCents: 3_500,
            rewardCeilingCents: 3_000,
          },
          after: { subtotalCents: 6_000, rewardCeilingCents: 3_000 },
        }),
      ).toEqual({ ok: true, frozen: true, discountCents: 3_500 });
    });
  });
});
