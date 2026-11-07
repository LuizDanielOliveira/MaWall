import type { CouponType } from '@prisma/client';
import { discountFor } from '../coupons/coupon-rules';

/**
 * O CUPOM DO LINK DEPOIS DE EDITAR O PEDIDO — puro (06/11/2026).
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
 */

export type AmendCouponRule = {
  code: string;
  type: CouponType;
  percentOff: number | null;
  amountOffCents: number | null;
  minSubtotalCents: number;
};

export type AmendCouponOutcome =
  | { ok: true; discountCents: number }
  | { ok: false; reason: 'BELOW_MINIMUM'; minSubtotalCents: number }
  | { ok: false; reason: 'REWARD_LEFT' };

export function amendedCouponDiscount(input: {
  coupon: AmendCouponRule;
  previousDiscountCents: number;
  subtotalCents: number;
  deliveryFeeCents: number;
  /**
   * Preco do produto do brinde que segue no pedido. `undefined`: o cupom nao e
   * brinde. `null`: o brinde saiu do pedido.
   */
  rewardCeilingCents?: number | null;
}): AmendCouponOutcome {
  if (input.subtotalCents < input.coupon.minSubtotalCents) {
    return {
      ok: false,
      reason: 'BELOW_MINIMUM',
      minSubtotalCents: input.coupon.minSubtotalCents,
    };
  }
  if (input.rewardCeilingCents === null) {
    return { ok: false, reason: 'REWARD_LEFT' };
  }
  // `null` so com cupom mal cadastrado, que o CHECK do banco nao deixa
  // existir: o desconto gravado fica, sem passar do subtotal.
  const off =
    discountFor(input.coupon, {
      subtotalCents: input.subtotalCents,
      deliveryFeeCents: input.deliveryFeeCents,
    }) ??
    Math.min(input.previousDiscountCents, Math.max(0, input.subtotalCents));
  const discountCents =
    input.rewardCeilingCents === undefined
      ? off
      : Math.min(off, Math.max(0, input.rewardCeilingCents));
  return { ok: true, discountCents: Math.max(0, discountCents) };
}
