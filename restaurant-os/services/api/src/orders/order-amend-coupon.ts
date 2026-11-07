import { CouponType } from '@prisma/client';
import { discountFor } from '../coupons/coupon-rules';

/**
 * O CUPOM DO LINK DEPOIS DE EDITAR O PEDIDO — puro (06-07/11/2026).
 *
 * O cupom ja foi conferido e debitado quando o pedido nasceu: janela, cota,
 * modalidade e "so no 1o pedido" nao voltam a ser perguntados (o cliente nao
 * perde o desconto porque a promocao venceu depois). O que muda com a sacola e
 * o VALOR, e ele segue a regra do proprio cupom, com a mesma conta da criacao
 * (`coupon-rules.ts#discountFor`):
 *
 * - PERCENTUAL: refeito sobre o subtotal novo, arredondado para baixo;
 * - VALOR FIXO: fica, limitado ao subtotal (como na criacao);
 * - FRETE GRATIS: e a taxa, que a edicao nao muda;
 * - BRINDE (`rewardProductId`): nunca passa do preco do produto do brinde, e o
 *   brinde precisa continuar no pedido;
 * - PISO (`minSubtotalCents`): o subtotal novo abaixo do piso recusa a edicao.
 *   Tirar o desconto calado cobraria do cliente um total que ele nunca viu.
 *
 * A REGRA DE HOJE PODE NAO SER A DO PEDIDO (revisao do #506, 07/11). O ticket
 * guarda so o valor do desconto, e o dono pode mudar percentual, valor, piso ou
 * o preco do brinde depois do uso. Refazer a conta com a regra nova daria um
 * desconto que ninguem ofereceu ao cliente. Por isso a regra de hoje so vale
 * se ela REPRODUZ o desconto gravado sobre o subtotal gravado. Se nao
 * reproduz, o desconto fica CONGELADO (o valor de antes), limitado ao
 * subtotal novo (ou a taxa, no frete gratis), e a edicao nao e recusada.
 */

export type AmendCouponRule = {
  code: string;
  type: CouponType;
  percentOff: number | null;
  amountOffCents: number | null;
  minSubtotalCents: number;
};

export type AmendCouponOutcome =
  | { ok: true; discountCents: number; frozen: boolean }
  | { ok: false; reason: 'BELOW_MINIMUM'; minSubtotalCents: number }
  | { ok: false; reason: 'REWARD_LEFT' };

type CartMoney = {
  subtotalCents: number;
  /**
   * Preco do produto do brinde no pedido. `undefined`: o cupom nao e brinde.
   * `null`: o brinde nao esta no pedido.
   */
  rewardCeilingCents?: number | null;
};

export function amendedCouponDiscount(input: {
  coupon: AmendCouponRule;
  deliveryFeeCents: number;
  /** O pedido como esta gravado, com o desconto que o cliente viu. */
  before: CartMoney & { discountCents: number };
  /** A sacola nova. */
  after: CartMoney;
}): AmendCouponOutcome {
  const { coupon, deliveryFeeCents, before, after } = input;

  if (ruleNow(coupon, deliveryFeeCents, before) !== before.discountCents) {
    const limit =
      coupon.type === CouponType.FREE_SHIPPING
        ? deliveryFeeCents
        : after.subtotalCents;
    return {
      ok: true,
      frozen: true,
      discountCents: Math.max(0, Math.min(before.discountCents, limit)),
    };
  }

  if (after.subtotalCents < coupon.minSubtotalCents) {
    return {
      ok: false,
      reason: 'BELOW_MINIMUM',
      minSubtotalCents: coupon.minSubtotalCents,
    };
  }
  if (after.rewardCeilingCents === null) {
    return { ok: false, reason: 'REWARD_LEFT' };
  }
  return {
    ok: true,
    frozen: false,
    discountCents: ruleNow(coupon, deliveryFeeCents, after) ?? 0,
  };
}

/** O desconto que a regra de HOJE daria a esta sacola; `null` = nao vale. */
function ruleNow(
  coupon: AmendCouponRule,
  deliveryFeeCents: number,
  cart: CartMoney,
): number | null {
  if (cart.subtotalCents < coupon.minSubtotalCents) return null;
  if (cart.rewardCeilingCents === null) return null;
  const off = discountFor(coupon, {
    subtotalCents: cart.subtotalCents,
    deliveryFeeCents,
  });
  if (off === null) return null;
  const capped =
    cart.rewardCeilingCents === undefined
      ? off
      : Math.min(off, Math.max(0, cart.rewardCeilingCents));
  return Math.max(0, capped);
}
