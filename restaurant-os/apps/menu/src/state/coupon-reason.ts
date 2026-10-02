/**
 * OS MOTIVOS DE RECUSA QUE A LOJA SABE EXPLICAR (contrato de 02/10/2026).
 *
 * Modulo sem dependencia de proposito: e lido pelo transporte (`api.ts`, o
 * 422 do envio), pela cotacao (`state/coupon.ts`) e pelas telas, e nenhum dos
 * tres pode puxar o outro junto. O servidor so declara motivo para a CONTA
 * dona do pedido; qualquer valor fora desta lista — inclusive um motivo novo
 * de uma API futura — e tratado como "sem motivo", e a tela mostra a frase
 * generica de sempre em vez de quebrar.
 */
export type CouponRefusalReason = 'FIRST_ORDER_ONLY' | 'PER_CUSTOMER_LIMIT' | 'MIN_SUBTOTAL';

/**
 * O MOTIVO DO 422 DO ENVIO: os tres da conta e mais `QUOTE_STALE`, que vale
 * para qualquer cliente — o token enviado nao carregava o cupom que a tela
 * mostrou aplicado (`confirmedCouponCode`). Nao e recusa do cupom: e a
 * cotacao que envelheceu, e a saida e conferir de novo, nao tirar o cupom.
 */
export type CouponSubmitReason = CouponRefusalReason | 'QUOTE_STALE';

const REASONS: readonly string[] = ['FIRST_ORDER_ONLY', 'PER_CUSTOMER_LIMIT', 'MIN_SUBTOTAL'];

/** O motivo, se for um dos tres conhecidos; qualquer outra coisa e `null`. */
export function couponReasonOf(value: unknown): CouponRefusalReason | null {
  return typeof value === 'string' && REASONS.includes(value) ? value as CouponRefusalReason : null;
}

/** O motivo do 422 do envio: os tres da conta ou `QUOTE_STALE`; o resto e `null`. */
export function couponSubmitReasonOf(value: unknown): CouponSubmitReason | null {
  return value === 'QUOTE_STALE' ? 'QUOTE_STALE' : couponReasonOf(value);
}
