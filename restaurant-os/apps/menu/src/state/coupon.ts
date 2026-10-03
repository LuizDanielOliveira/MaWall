import {
  MAX_MONEY_INPUT_CENTS,
  checkedAddCents,
  checkedMultiplyCents,
} from '@restaurant-os/money-core';
import type { CouponRule, Quote } from '../api';
import { couponReasonOf, type CouponRefusalReason } from './coupon-reason.ts';
import { ta } from '../strings-app.ts';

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

/** A mesma normalizacao do servidor (`normalizeCouponCode`): sem acento, sem espaco, maiuscula, 32. */
export function normalizeCouponCode(value: string | null | undefined): string {
  return typeof value === 'string'
    ? value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, '').toUpperCase().slice(0, 32)
    : '';
}

/** Same normalization as the server; an automatic fallback is not this code. */
export function requestedCouponApplied(code: string, quote: Quote): boolean {
  return Boolean(code.trim() && quote.coupon?.applied && quote.coupon.code &&
    normalizeCouponCode(code) === normalizeCouponCode(quote.coupon.code));
}

/*
 * ===========================================================================
 * O CUPOM ESCOLHIDO SOBREVIVE A TODA RECOTACAO (02/10/2026)
 * ===========================================================================
 *
 * O DEFEITO, reproduzido em `scripts/check-menu-coupon-journey.mjs`: o cliente
 * novo escolhia o cupom de boas-vindas, via o desconto na sacola, trocava para
 * entrega no checkout, se cadastrava — e o pedido nascia pelo preco cheio. A
 * troca de modalidade APAGAVA o codigo escolhido (`setCouponCode("")`), as
 * cotacoes seguintes (endereco, e as duas concorrentes do login, ja com o
 * Bearer) sairam sem ele, e o envio obedeceu ao token sem cupom. Nenhuma
 * frase: o desconto so sumiu. A cotacao da retirada, por sua vez, nunca dizia
 * se o codigo tinha pegado — uma recusa la tambem virava preco cheio calado.
 *
 * A REGRA NOVA tem duas metades:
 *
 *   1. O CODIGO ESCOLHIDO e da PESSOA, e nao da cotacao. Ele so sai por ato
 *      dela ("Remover"), pelo pedido concluido ou por uma parede declarada (a
 *      mesa nao aceita cupom — e isso e dito). Login, cadastro, troca de conta,
 *      troca de modalidade, endereco e sacola nova so REPERGUNTAM, sempre com
 *      o codigo junto.
 *
 *   2. A TELA SO ACREDITA NA COTACAO QUE PERGUNTOU PELO CODIGO DE AGORA. Cada
 *      resposta guarda o codigo que foi pedido nela (`rememberAskedCoupon`,
 *      chamado pela memoria de cotacao, a porta unica de quem cota); uma
 *      cotacao pedida com outro codigo — ou sem nenhum — nao decide nada: o
 *      cupom fica "conferindo" e o envio espera. E assim que a tela nunca
 *      mostra um desconto que o token enviado nao carrega, e nunca envia um
 *      token que ignorou o cupom que a pessoa escolheu.
 */
const askedCoupons = new WeakMap<object, string>();

/** Registra com que codigo (normalizado; vazio = nenhum) esta cotacao foi pedida. */
export function rememberAskedCoupon(quote: Quote, code: string | null | undefined): void {
  askedCoupons.set(quote, normalizeCouponCode(code));
}

/** O codigo com que esta cotacao foi pedida; `undefined` = origem desconhecida. */
export function askedCouponOf(quote: Quote | null | undefined): string | undefined {
  return quote ? askedCoupons.get(quote) : undefined;
}

/**
 * O CUPOM ESCOLHIDO, perante a cotacao da tela.
 *
 *   - `none`: ninguem escolheu cupom (a promocao automatica, se houver, e da
 *     cotacao e continua aparecendo como sempre);
 *   - `pending`: escolhido, mas a cotacao da tela nao perguntou por ELE (ainda
 *     nao chegou, foi pedida antes do login, com outra modalidade...). O envio
 *     espera; a tela diz "conferindo";
 *   - `applied`: o token da cotacao carrega exatamente este codigo;
 *   - `refused`: a cotacao perguntou por ele e o servidor nao aplicou. O motivo
 *     so existe para a conta dona do pedido (`QuotedCoupon.reason`); sem ele, a
 *     frase generica de sempre — o anonimo continua sem oraculo.
 */
export type CouponSelection =
  | { kind: 'none' }
  | { kind: 'pending'; code: string }
  | { kind: 'applied'; code: string }
  | { kind: 'refused'; code: string; reason: CouponRefusalReason | null; missingCents?: number };

export function couponSelectionState(selected: string | null | undefined, quote: Quote | null | undefined): CouponSelection {
  const code = normalizeCouponCode(selected);
  if (!code) return { kind: 'none' };
  if (!quote) return { kind: 'pending', code };
  // O token carrega exatamente este codigo: aplicado, venha a cotacao de onde vier.
  if (requestedCouponApplied(code, quote)) return { kind: 'applied', code };
  // Recusa so vale se a cotacao foi pedida COM este codigo. Uma cotacao sem
  // registro (outra porta) ou pedida com outro codigo nao fala por ele.
  if (askedCouponOf(quote) !== code) return { kind: 'pending', code };
  const reason = couponRefusalReason(quote);
  const missingCents = reason === 'MIN_SUBTOTAL' ? couponMissingCents(quote) : reason ? null : publicFloorMissing(code, quote);
  return missingCents ? { kind: 'refused', code, reason, missingCents } : { kind: 'refused', code, reason };
}

/**
 * QUANTO FALTA PARA O PISO DO CUPOM (contrato c7, 02/10/2026 — UX m7 adiado
 * pela onda R0). A recusa por `MIN_SUBTOTAL` dizia "Falta valor em itens" sem
 * dizer QUANTO: a pessoa adivinhava o que acrescentar. A API passou a mandar o
 * piso (`minSubtotalCents`) junto do motivo — so para a conta dona de um cupom
 * publico, a mesma regra do motivo — e a conta e feita com o subtotal que a
 * PROPRIA cotacao ecoou, nunca com a sacola da tela (que pode ter mudado).
 * Sem o piso, ou com um piso que o subtotal ja cobre (cotacao velha), `null`:
 * a frase volta a ser a de sempre.
 */
/*
 * O PISO PUBLICO, para o VISITANTE (revisao de UX da R1, M6). O c7 so manda
 * o piso para a conta dona — e o visitante, o publico principal do cupom de 1o
 * pedido, via "Confira o codigo com a loja: ele pode ter vencido" para um
 * cupom cuja lista publica acabou de dizer "Minimo R$ 50,00". O piso ja e
 * publico (a lista de cupons e o cupom de boas-vindas o mostram a qualquer
 * um), entao nao ha oraculo: guardamos os que a tela ja recebeu e, na recusa
 * sem motivo, dizemos quanto falta com o subtotal que a PROPRIA cotacao ecoou.
 */
export const couponFloors = new Map<string, number>();
function publicFloorMissing(code: string, quote: Quote): number | null {
  const floor = couponFloors.get(code), subtotal = quote.totals?.subtotalCents;
  return floor && typeof subtotal === 'number' && floor > subtotal ? floor - subtotal : null;
}

export function couponMissingCents(quote: Quote | null | undefined): number | null {
  const floor = quote?.coupon?.minSubtotalCents;
  const subtotal = quote?.totals?.subtotalCents;
  if (typeof floor !== 'number' || typeof subtotal !== 'number' || floor <= subtotal) return null;
  return floor - subtotal;
}

/**
 * O CUPOM PEDIDO QUE O SERVIDOR NAO APLICOU (01-02/10/2026) — a forma que as
 * telas recebem para o cartao "Nao aplicado". Deriva de `couponSelectionState`
 * (nunca e estado guardado a parte): o codigo que a pessoa escolheu e, para a
 * conta dona do pedido, o motivo. `reason: null` e a frase generica de sempre.
 */
export type CouponRefusal = { code: string; reason: CouponRefusalReason | null; missingCents?: number };

/** A recusa do cupom escolhido, ou `null` quando ele nao esta recusado. */
export function couponRefusalOf(selection: CouponSelection): CouponRefusal | null {
  if (selection.kind !== 'refused') return null;
  return selection.missingCents ? { code: selection.code, reason: selection.reason, missingCents: selection.missingCents } : { code: selection.code, reason: selection.reason };
}

/**
 * A frase do motivo; sem motivo, a generica de sempre (nenhum oraculo novo).
 * `missing` e o quanto falta para o piso, ja formatado em dinheiro da loja.
 */
export function couponRefusalText(reason: CouponRefusalReason | null, missing?: string | null): string {
  return reason === 'FIRST_ORDER_ONLY' ? ta.coupon.first
    : reason === 'PER_CUSTOMER_LIMIT' ? ta.coupon.limit
      : missing ? ta.coupon.minimumAmount(missing) : reason === 'MIN_SUBTOTAL' ? ta.coupon.minimum : ta.coupon.generic;
}

/** O motivo declarado nesta cotacao, so quando ela de fato NAO aplicou cupom. */
export function couponRefusalReason(quote: Quote | null | undefined): CouponRefusalReason | null {
  return quote?.coupon && quote.coupon.applied === false ? couponReasonOf(quote.coupon.reason) : null;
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
