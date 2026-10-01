import {
  MAX_MONEY_INPUT_CENTS,
  checkedAddCents,
  checkedMultiplyCents,
} from '@restaurant-os/money-core';
import type { CouponRule, Quote } from '../api';

/**
 * ===========================================================================
 * D1 — O CUPOM NA TELA. Duas regras, e as duas existem para nao mentir.
 * ===========================================================================
 *
 * 1. O DESCONTO MOSTRADO ACOMPANHA A SACOLA, sem pedir outra cotacao.
 *
 *    Cotar custa geocoder e roteador PAGOS por chamada, e a loja tem teto por
 *    hora. Se cada toque no "+" da sacola disparasse uma cotacao para atualizar
 *    o desconto, o cliente que mexe cinco vezes no pedido queimaria cinco
 *    consultas da filial — e, no fim da hora, a loja pararia de conseguir cotar
 *    entrega para quem chegasse depois. Por isso o servidor devolve a REGRA
 *    junto com o valor, e a conta e refeita aqui.
 *
 *    A regra nao e segredo: quem esta lendo ja provou conhecer o codigo. O que
 *    ela NAO e e autoridade — o valor que vale e o que o servidor recalcula no
 *    envio, contra o cardapio. Esta funcao existe para a tela nao mostrar um
 *    numero velho enquanto o cliente monta o pedido, e nada alem disso.
 *
 * 2. O CAMPO DO CUPOM SO APARECE ONDE ELE FUNCIONA. Ver
 *    `serverUnderstandsCoupons`.
 */

export type CouponTotals = {
  subtotalCents: number;
  feeCents: number;
  discountCents: number;
  totalCents: number;
};

/**
 * Quanto o cupom tira DESTA sacola, agora.
 *
 * As tres contas sao as MESMAS do servidor (`coupons/coupon-rules.ts`), e as
 * duas copias precisam continuar iguais — divergir aqui e como o botao de
 * enviar mostra um total e a confirmacao mostra outro, com o cliente
 * descobrindo depois de ter se comprometido. As duas escolhas que o servidor
 * fez e que esta copia repete:
 *
 *   - percentual arredonda PARA BAIXO;
 *   - o desconto nunca passa do subtotal, entao a taxa de entrega continua
 *     sendo paga por quem pediu (um cupom de 100% da a comida, nao o motoboy).
 */
export function discountFor(
  rule: CouponRule | null | undefined,
  totals: { subtotalCents: number; feeCents: number; items?: Array<{ productId: string; quantity: number }> },
): number {
  if (!rule) return 0;
  if (rule.rewardProductId && !totals.items?.some(item => item.productId === rule.rewardProductId && item.quantity > 0)) return 0;
  if (totals.subtotalCents < rule.minSubtotalCents) return 0;

  if (rule.type === 'FREE_SHIPPING') return Math.max(0, totals.feeCents);

  const bruto =
    rule.type === 'PERCENT'
      ? Math.floor(
          checkedMultiplyCents(
            totals.subtotalCents,
            Math.min(rule.percentOff ?? 0, 100),
          ) / 100,
        )
      : (rule.amountOffCents ?? 0);

  return Math.max(0, Math.min(bruto, Math.max(0, totals.subtotalCents)));
}

/** O total que o cliente paga. Taxa somada ANTES do desconto, piso em zero. */
export function totalWithCoupon(totals: {
  subtotalCents: number;
  feeCents: number;
  discountCents: number;
}): number {
  return checkedAddCents(
    [totals.subtotalCents, totals.feeCents, -totals.discountCents],
    { minCents: 0, maxCents: MAX_MONEY_INPUT_CENTS },
  );
}

/**
 * A conta inteira da tela, com o desconto recalculado para a sacola de agora.
 *
 * Uma funcao so porque os quatro numeros precisam sair juntos: o resumo do
 * checkout, a barra do rodape e o campo de troco leem o MESMO total, e tres
 * somas soltas divergem no dia em que alguem acrescentar uma linha em duas
 * delas.
 */
export function checkoutTotals(input: {
  subtotalCents: number;
  feeCents: number;
  quote: Quote | null;
  items?: Array<{ productId: string; quantity: number }>;
}): CouponTotals {
  const rule = input.quote?.coupon?.applied
    ? (input.quote.coupon.rule ?? null)
    : null;

  /*
   * SEM REGRA, VALE O NUMERO CONGELADO — e nao zero.
   *
   * O caminho degradado da cotacao (a loja estourou o teto de consultas pagas
   * da hora e o servidor devolveu a cotacao que ela ja pagou) reaproveita o
   * desconto sem reenviar a regra. Zerar aqui faria o desconto SUMIR da tela
   * exatamente no momento em que nada do que o cliente fez mudou — e o pedido
   * seria enviado com o desconto que o servidor ainda vai aplicar, mostrando um
   * total maior do que o cobrado.
   */
  const discountCents = input.quote?.coupon?.applied
    ? rule
      ? discountFor(rule, input)
      : Math.min(input.quote.coupon.discountCents, input.subtotalCents + input.feeCents)
    : 0;

  return {
    subtotalCents: input.subtotalCents,
    feeCents: input.feeCents,
    discountCents,
    totalCents: totalWithCoupon({ ...input, discountCents }),
  };
}

/** A retained token without its rule cannot price a changed basket accurately. */
export function couponNeedsRefresh(quote: Quote | null, subtotalCents: number): boolean {
  return Boolean(quote?.coupon?.applied && !quote.coupon.rule &&
    quote.totals?.subtotalCents !== subtotalCents);
}

/** Same normalization as the server; an automatic fallback is not this code. */
export function requestedCouponApplied(code: string, quote: Quote): boolean {
  const normalize = (value: string) => value.normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, '').toUpperCase().slice(0, 32);
  return Boolean(code.trim() && quote.coupon?.applied && quote.coupon.code &&
    normalize(code) === normalize(quote.coupon.code));
}

/** Preserve a known rule only when the degraded response echoes the same quote. */
export function restoreCouponRule(previous: Quote | undefined, next: Quote): Quote {
  if (!previous?.coupon?.applied || !previous.coupon.rule ||
    !next.coupon?.applied || next.coupon.rule ||
    previous.coupon.code !== next.coupon.code ||
    previous.coupon.discountCents !== next.coupon.discountCents ||
    previous.totals?.subtotalCents !== next.totals?.subtotalCents ||
    previous.delivery.feeCents !== next.delivery.feeCents) return next;
  return { ...next, coupon: { ...next.coupon, rule: previous.coupon.rule } };
}

/**
 * ESTA API ENTENDE CUPOM?
 *
 * A pergunta parece burocratica e a consequencia de erra-la nao e: um campo de
 * cupom oferecido contra uma rota que ainda nao repassa o codigo aceita o que o
 * cliente digitar e responde "nao foi possivel aplicar" para TODO codigo,
 * inclusive os validos. O cliente conclui que a promocao que ele viu no
 * Instagram e mentira da loja.
 *
 * A deteccao nao usa campo de versao: usa o ECO. A tela manda `subtotalCents` e
 * o servidor devolve `totals.subtotalCents`. Uma rota que ignora o campo devolve
 * zero, e zero e impossivel numa sacola que existe — nao ha checkout de R$ 0,00.
 * No dia em que a rota passar a repassar o campo, o cupom acende sozinho, sem
 * novo deploy da loja e sem ninguem lembrar de virar uma chave.
 */
export function serverUnderstandsCoupons(quote: Quote | null): boolean {
  return (quote?.totals?.subtotalCents ?? 0) > 0;
}
