import {
  COUPON_SUBMIT_REASON,
  normalizeCouponCode,
} from '../coupons/coupon-rules';
import { CouponUnavailableException } from '../coupons/coupons.service';
import { couponNotForTable } from './public-store-error-copy';

/**
 * =====================================================================
 * O CUPOM QUE A PESSOA VIU E O CUPOM QUE O TOKEN CARREGA (02/10/2026)
 * =====================================================================
 *
 * O DEFEITO, MEDIDO EM PRODUCAO (loja `design`, 01/10). Um iPhone novo, sem
 * conta: quatro cotacoes anonimas com o `BEMVINDO10` aplicado na sacola; a
 * loja exige conta, a pessoa se cadastra no checkout; o login zera a cotacao
 * da tela e duas cotacoes novas saem COM a sessao e SEM o codigo; o pedido e
 * enviado com o token de uma delas e nasce pelo preco cheio. Nenhum erro,
 * nenhum log de recusa — o envio obedece so ao cupom que esta dentro do token
 * assinado, e aquele token simplesmente nao tinha cupom. O mesmo desenho num
 * Android as 23:25. Todo cliente novo de uma loja que exige conta perdia o
 * boas-vindas, e descobria (se descobria) olhando o total no acompanhamento.
 *
 * A LOJA CORRIGE A CAUSA (o cupom escolhido sobrevive ao login e a toda
 * recotacao). ISTO E A DEFESA EM PROFUNDIDADE do lado que cobra: se a tela
 * declara em `confirmedCouponCode` o cupom que mostrou aplicado, o token que
 * vem junto PRECISA carrega-lo. Sem token, token sem cupom ou token com outro
 * cupom: 422 `QUOTE_STALE` ANTES do cardapio, de qualquer escrita e de
 * qualquer cobranca. A pessoa nunca paga um total diferente do que confirmou.
 *
 * O QUE ISTO NAO FAZ, e de proposito:
 *
 *   - nao APLICA cupom nenhum: o desconto continua saindo so do token, e o
 *     valor continua recalculado contra o subtotal de verdade pelo
 *     `CouponsService.resolveForOrder` (que segue recusando um cupom que
 *     morreu entre a cotacao e o envio, com o motivo dele);
 *   - nao toca o caminho de quem nao manda o campo: bundle anterior, pedido
 *     sem cupom e o token que traz o frete gratis automatico SEM a tela ter
 *     declarado nada seguem exatamente como antes;
 *   - nao e oraculo: compara duas coisas que o proprio cliente mandou.
 *
 * MESA: nao ha cupom na mesa (`couponNotForTable`, revisao 1c/M4). Um corpo de
 * mesa que declara cupom confirmado leva a recusa da MESA — a frase certa para
 * aquela tela — e nao `QUOTE_STALE`, que mandaria recotar o que nunca vale.
 */
export function assertTokenCarriesConfirmedCoupon(
  dto: { confirmedCouponCode?: string | null },
  token: { couponId?: string | null; couponCode?: string | null } | null,
  wantsTable: boolean,
): void {
  const confirmed = normalizeCouponCode(dto.confirmedCouponCode);
  // Ausente, vazio ou so espaco: a tela nao declarou cupom — caminho de antes.
  if (!confirmed) return;
  if (wantsTable) throw couponNotForTable();
  const carried = token?.couponId ? normalizeCouponCode(token.couponCode) : '';
  if (carried !== confirmed) {
    throw new CouponUnavailableException(COUPON_SUBMIT_REASON.QUOTE_STALE);
  }
}
