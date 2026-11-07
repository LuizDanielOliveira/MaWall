import { CouponType } from '@prisma/client';

/**
 * =====================================================================
 * A REGRA DO CUPOM — pura, sem Prisma, sem Nest, sem relogio implicito.
 * =====================================================================
 *
 * POR QUE ESTE ARQUIVO EXISTE SEPARADO DO SERVICO. A mesma decisao e tomada em
 * TRES momentos diferentes do fluxo, e nenhum deles pode discordar dos outros:
 *
 *   1. na COTACAO, para o cliente ver o desconto antes de se comprometer;
 *   2. no ENVIO do pedido, contra o subtotal de verdade (o da cotacao veio da
 *      tela e e so previsao — ver `CouponContext.subtotalCents`);
 *   3. no ACEITE, quando o cupom e efetivamente debitado.
 *
 * Se a regra morasse dentro do servico, os tres caminhos seriam tres copias, e a
 * divergencia apareceria do pior jeito possivel: o cliente vendo R$ 10 de
 * desconto na tela e a conta fechando com R$ 8. Aqui e uma funcao so, com
 * relogio e contadores injetados, e por isso ela e testavel sem Postgres.
 *
 * O BANCO E A ULTIMA LINHA, NAO A PRIMEIRA. A migracao do cupom carrega CHECKs
 * que recusam sozinha PERCENT sem `percentOff`, FIXED sem valor, janela
 * invertida e cupom que nao vale em modalidade nenhuma. Este arquivo continua
 * validando as mesmas coisas porque a MENSAGEM para o humano e daqui — um erro
 * de constraint chega ilegivel na tela do dono.
 */

export type CouponFulfillment = 'PICKUP' | 'DELIVERY';

/** O cupom como o banco o guarda. So o que decide dinheiro entra aqui. */
export type CouponSnapshot = {
  id: string;
  code: string;
  type: CouponType;
  active: boolean;
  percentOff: number | null;
  amountOffCents: number | null;
  minSubtotalCents: number;
  startsAt: Date | null;
  endsAt: Date | null;
  maxRedemptions: number;
  maxRedemptionsPerPhone: number;
  redeemedCount: number;
  appliesToPickup: boolean;
  appliesToDelivery: boolean;
};

/**
 * O pedido concreto contra o qual o cupom e medido.
 *
 * `phoneRedemptions` e `null` quando o telefone AINDA NAO EXISTE — que e o caso
 * da cotacao anonima. Nao e "zero": zero afirmaria que aquela pessoa nunca usou
 * o cupom, e a cotacao nao tem como saber quem esta do outro lado. A diferenca
 * importa porque e ela que impede a cotacao de prometer um desconto que o envio
 * vai recusar por cota pessoal — ver `COUPON_REFUSAL.PER_PHONE_CAP`.
 */
export type CouponContext = {
  subtotalCents: number;
  deliveryFeeCents: number;
  fulfillment: CouponFulfillment;
  now: Date;
  /** Quantas vezes ESTE telefone ja usou. `null` = ainda nao ha telefone. */
  phoneRedemptions: number | null;
};

/**
 * POR QUE OS MOTIVOS EXISTEM SE NENHUM DELES VAI PARA A TELA.
 *
 * A resposta ao cliente e UMA frase generica para todos eles, e isso e a regra
 * de seguranca mais importante desta frente: um cupom que responde "expirado"
 * para `NATAL2024` e "nao existe" para `XKCD1` e um oraculo de enumeracao —
 * qualquer robo descobre o catalogo inteiro de promocoes da loja com um
 * dicionario e um laco, e a promocao de fim de semana vaza na quinta.
 *
 * Os motivos existem para o LOG, para o teste e para o dia em que o dono
 * perguntar por que o cupom dele nao pega. Nenhum deles atravessa a fronteira
 * HTTP anonima.
 */
export const COUPON_REFUSAL = {
  UNKNOWN: 'UNKNOWN',
  INACTIVE: 'INACTIVE',
  NOT_STARTED: 'NOT_STARTED',
  EXPIRED: 'EXPIRED',
  WRONG_FULFILLMENT: 'WRONG_FULFILLMENT',
  BELOW_MINIMUM: 'BELOW_MINIMUM',
  GLOBAL_CAP: 'GLOBAL_CAP',
  PER_PHONE_CAP: 'PER_PHONE_CAP',
  /** Regra mal cadastrada (PERCENT sem percentual, FIXED sem valor). */
  MALFORMED: 'MALFORMED',
  /** A conta deu zero: cupom de frete gratis numa retirada, por exemplo. */
  NOTHING_TO_DISCOUNT: 'NOTHING_TO_DISCOUNT',
  /**
   * Cupom PRESO A UMA CONTA (recompensa do clube, Loja App v5 / S-13) usado
   * sem a sessao daquela conta — ou com a de outra. A resposta e a mesma de
   * "nao existe": confirmar que o codigo e de alguem ja e informacao.
   */
  ACCOUNT_MISMATCH: 'ACCOUNT_MISMATCH',
  /**
   * `firstOrderOnly` e quem pede ja pediu antes (por conta, por telefone ou
   * pelo mesmo IP nas ultimas 24 h — S-05). Recusado ANTES de o ticket
   * existir; o aceite continua sendo so a rede contra a corrida.
   */
  NOT_FIRST_ORDER: 'NOT_FIRST_ORDER',
} as const;

export type CouponRefusal =
  (typeof COUPON_REFUSAL)[keyof typeof COUPON_REFUSAL];

/**
 * O MOTIVO QUE A TELA PODE MOSTRAR — lista FECHADA de tres, e so para quem
 * provou ser o dono da conta (02/10/2026, cupom que o dono nao conseguia usar).
 *
 * O DEFEITO MEDIDO EM PRODUCAO (01/10): o cliente logado, que ja tinha pedido
 * na loja, via `BEMVINDO10` como "Valido · Aplicar", a sacola dizia
 * "aplicado · Desconto de R$ 12,60", e so o envio recusava — com a frase
 * generica e sem saida. A regra (`firstOrderOnly`) estava certa; o produto
 * mentia ate o ultimo clique.
 *
 * POR QUE ISTO NAO REABRE O ORACULO de `COUPON_REFUSAL`. Os tres motivos so
 * atravessam a fronteira quando TRES coisas sao verdade ao mesmo tempo: a
 * requisicao traz a sessao valida de uma conta; o cupom digitado existe e
 * pertence a quem pede; e o dono MARCOU o cupom como publico (`isPublic`) —
 * ou seja, ele ja esta listado, com piso e "so no 1o pedido", na aba Cupons
 * para qualquer visitante. Na COTACAO, o que a resposta acrescenta e so a
 * situacao DA PROPRIA CONTA diante de uma promocao publica (o telefone so
 * conta quando foi provado por codigo — `CouponIdentity.phoneProven`).
 *
 * NO ENVIO e diferente, e isto e escrito para ninguem ler o contrario (achado
 * m8 da revisao de seguranca da onda R0, 02/10/2026): para a conta por SENHA,
 * o "so no 1o pedido" e a cota por pessoa conferem tambem o telefone DIGITADO
 * no envio, que pode ser de qualquer pessoa — e o motivo sai igual. O ganho de
 * informacao sobre o 422 generico de antes e nenhum na pratica (com cupom
 * publico valido, sacola acima do piso e conta limpa, a recusa generica ja
 * queria dizer "este telefone tem historico"), e o envio ja passa por
 * captcha e teto de 5 pedidos a cada 10 min por IP. Por isso a frase da loja
 * diz "esta conta OU este telefone" — verdadeira nos dois casos — e nao
 * "sua conta". Anonimo e cupom nao publico continuam com a resposta
 * generica, byte a byte.
 */
export const COUPON_CUSTOMER_REASON = {
  /** `firstOrderOnly` e a conta (ou o telefone dela) ja tem pedido aqui. */
  FIRST_ORDER_ONLY: 'FIRST_ORDER_ONLY',
  /** O telefone da conta ja usou o cupom `maxRedemptionsPerPhone` vezes. */
  PER_CUSTOMER_LIMIT: 'PER_CUSTOMER_LIMIT',
  /** A sacola esta abaixo do piso publicado do cupom. */
  MIN_SUBTOTAL: 'MIN_SUBTOTAL',
} as const;

export type CouponCustomerReason =
  (typeof COUPON_CUSTOMER_REASON)[keyof typeof COUPON_CUSTOMER_REASON];

/**
 * O MOTIVO DO 422 DO ENVIO (`couponReason`): os tres da conta e mais UM que
 * vale para qualquer cliente, com ou sem conta — `QUOTE_STALE`.
 *
 * O DEFEITO QUE ELE FECHA (producao, 01/10/2026, loja `design`): o cliente
 * novo aplicava o `BEMVINDO10` na sacola, criava a conta no checkout, e o
 * pedido nascia PELO PRECO CHEIO — a cotacao refeita no login saiu sem o
 * codigo, e o envio so obedece ao cupom que esta DENTRO do token assinado.
 * Ninguem decidiu cobrar mais; o desconto sumiu entre duas requisicoes.
 *
 * Com `confirmedCouponCode` no corpo (o codigo que a tela MOSTROU aplicado),
 * o servidor confere o token antes de qualquer escrita: token sem esse cupom
 * (ou com outro) e recusa com `QUOTE_STALE`, e a tela recota em vez de cobrar
 * um total diferente do que a pessoa confirmou.
 *
 * POR QUE NAO E ORACULO: ele compara o que o PROPRIO cliente mandou (o codigo
 * confirmado) com o que o PROPRIO cliente carrega (o token que ele recebeu da
 * cotacao). Nao diz nada sobre o cupom existir, estar vivo ou ser de alguem —
 * a cotacao que gerou aquele token ja tinha dito "aplicado" ou "nao".
 */
export const COUPON_SUBMIT_REASON = {
  ...COUPON_CUSTOMER_REASON,
  QUOTE_STALE: 'QUOTE_STALE',
} as const;

export type CouponSubmitReason =
  (typeof COUPON_SUBMIT_REASON)[keyof typeof COUPON_SUBMIT_REASON];

/**
 * A traducao de recusa interna para motivo de tela. Tudo que nao e uma das
 * tres situacoes da conta (inativo, fora da janela, esgotado, modalidade,
 * regra malformada, recompensa de outra conta) devolve `null`: para essas a
 * tela continua sem motivo, porque um cupom nesse estado nem aparece na aba
 * Cupons — explicar seria publicar o que o dono escondeu.
 */
export function customerReasonOf(
  refusal: CouponRefusal,
): CouponCustomerReason | null {
  switch (refusal) {
    case COUPON_REFUSAL.NOT_FIRST_ORDER:
      return COUPON_CUSTOMER_REASON.FIRST_ORDER_ONLY;
    case COUPON_REFUSAL.PER_PHONE_CAP:
      return COUPON_CUSTOMER_REASON.PER_CUSTOMER_LIMIT;
    case COUPON_REFUSAL.BELOW_MINIMUM:
      return COUPON_CUSTOMER_REASON.MIN_SUBTOTAL;
    default:
      return null;
  }
}

/**
 * A ELEGIBILIDADE de um cupom da aba Cupons para a conta logada. Sem sessao
 * o campo nem existe (a resposta anonima e cacheavel e igual para todos).
 */
export const COUPON_ELIGIBILITY = {
  ELIGIBLE: 'ELIGIBLE',
  FIRST_ORDER_USED: 'FIRST_ORDER_USED',
  LIMIT_REACHED: 'LIMIT_REACHED',
} as const;

export type CouponEligibility =
  (typeof COUPON_ELIGIBILITY)[keyof typeof COUPON_ELIGIBILITY];

export type CouponDecision =
  | { applied: true; couponId: string; code: string; discountCents: number }
  | { applied: false; reason: CouponRefusal };

/**
 * MAIUSCULAS, sem espaco, sem acento.
 *
 * O cliente digita no celular, com corretor ligado: `bemvindo10`,
 * `BEMVINDO 10 ` e `BemVindo10` sao a mesma promocao para qualquer humano, e
 * tratar as tres como codigos diferentes transformaria um cupom que funciona
 * numa reclamacao que ninguem consegue reproduzir. A unicidade no banco e por
 * `(tenant, filial, code)`, entao normalizar na ESCRITA e na LEITURA e o que
 * mantem a chave unica significando uma promocao so.
 */
export function normalizeCouponCode(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, '')
    .toUpperCase()
    .slice(0, 32);
}

/**
 * Quanto este cupom tira DESTE pedido — ou por que ele nao tira nada.
 *
 * A ORDEM DAS RECUSAS NAO E ARBITRARIA: as condicoes do CUPOM (ativo, janela,
 * modalidade, cota) vem antes das condicoes do PEDIDO (piso de subtotal). E o
 * que faz o motivo registrado no log apontar para a causa real quando um cupom
 * vencido e usado num pedido pequeno — invertida, a investigacao comecaria pelo
 * valor do pedido e nao pela data.
 */
export function decideCoupon(
  coupon: CouponSnapshot,
  context: CouponContext,
): CouponDecision {
  const refuse = (reason: CouponRefusal): CouponDecision => ({
    applied: false,
    reason,
  });

  if (!coupon.active) return refuse(COUPON_REFUSAL.INACTIVE);

  if (coupon.startsAt && context.now < coupon.startsAt) {
    return refuse(COUPON_REFUSAL.NOT_STARTED);
  }
  if (coupon.endsAt && context.now >= coupon.endsAt) {
    return refuse(COUPON_REFUSAL.EXPIRED);
  }

  const allowed =
    context.fulfillment === 'DELIVERY'
      ? coupon.appliesToDelivery
      : coupon.appliesToPickup;
  if (!allowed) return refuse(COUPON_REFUSAL.WRONG_FULFILLMENT);

  // `0` = sem teto. A comparacao e `>=` porque `redeemedCount` conta o que JA
  // foi debitado: com teto 10 e 10 debitados, o proximo seria o decimo
  // primeiro.
  if (
    coupon.maxRedemptions > 0 &&
    coupon.redeemedCount >= coupon.maxRedemptions
  ) {
    return refuse(COUPON_REFUSAL.GLOBAL_CAP);
  }

  if (
    coupon.maxRedemptionsPerPhone > 0 &&
    context.phoneRedemptions !== null &&
    context.phoneRedemptions >= coupon.maxRedemptionsPerPhone
  ) {
    return refuse(COUPON_REFUSAL.PER_PHONE_CAP);
  }

  if (context.subtotalCents < coupon.minSubtotalCents) {
    return refuse(COUPON_REFUSAL.BELOW_MINIMUM);
  }

  const discountCents = discountFor(coupon, context);
  if (discountCents === null) return refuse(COUPON_REFUSAL.MALFORMED);
  // Frete gratis numa retirada tira zero. Registrar o cupom no pedido nesse
  // caso gastaria uma redencao (o teto global e o por telefone sao debitados no
  // aceite) para nao dar desconto nenhum ao cliente — o pior dos dois mundos.
  if (discountCents <= 0) return refuse(COUPON_REFUSAL.NOTHING_TO_DISCOUNT);

  return {
    applied: true,
    couponId: coupon.id,
    code: coupon.code,
    discountCents,
  };
}

/**
 * A conta do desconto. `null` = cupom cadastrado sem o campo que o proprio tipo
 * exige (o banco tem CHECK para isso; aqui a recusa e legivel).
 *
 * DUAS DECISOES DE ARREDONDAMENTO E DE TETO, as duas em favor de quem paga a
 * promocao:
 *
 *   - percentual arredonda para BAIXO. Meio centavo por pedido nao muda o mes
 *     de ninguem; o que muda e a direcao ser uma DECISAO e nao um acidente de
 *     `Math.round` que ninguem escreveu de proposito;
 *   - o desconto nunca passa do SUBTOTAL (a comida), mesmo que o cupom seja
 *     maior. Deixar passar faria a taxa de entrega ser paga pela loja: o
 *     entregador continua cobrando o mesmo, e o total do pedido viraria zero
 *     com um motoboy na rua. Cupom e desconto na venda, nao subsidio de
 *     logistica — quem quiser dar a entrega usa `FREE_SHIPPING`, que e o tipo
 *     que existe exatamente para isso.
 */
export function discountFor(
  // So o que decide o VALOR: o editar pedido (`order-amend-coupon.ts`) refaz a
  // conta de um cupom ja debitado, sem janela, cota nem modalidade.
  coupon: Pick<CouponSnapshot, 'type' | 'percentOff' | 'amountOffCents'>,
  context: Pick<CouponContext, 'subtotalCents' | 'deliveryFeeCents'>,
): number | null {
  switch (coupon.type) {
    case CouponType.PERCENT: {
      if (coupon.percentOff === null || coupon.percentOff <= 0) return null;
      const off = Math.floor(
        (context.subtotalCents * Math.min(coupon.percentOff, 100)) / 100,
      );
      return clampToSubtotal(off, context.subtotalCents);
    }
    case CouponType.FIXED: {
      if (coupon.amountOffCents === null || coupon.amountOffCents <= 0) {
        return null;
      }
      return clampToSubtotal(coupon.amountOffCents, context.subtotalCents);
    }
    case CouponType.FREE_SHIPPING:
      // Exatamente a taxa, nem um centavo alem: um "frete gratis" que tirasse
      // mais que o frete estaria dando desconto na comida com o nome errado, e
      // o relatorio do dono contaria promocao de logistica como promocao de
      // cardapio.
      return Math.max(0, context.deliveryFeeCents);
    default:
      return null;
  }
}

function clampToSubtotal(off: number, subtotalCents: number): number {
  return Math.max(0, Math.min(off, Math.max(0, subtotalCents)));
}

/**
 * O total que o cliente paga. Piso em zero por construcao.
 *
 * Existe como funcao, e nao como uma soma solta em cada chamador, porque este e
 * o unico lugar do storefront onde tres numeros de origens diferentes viram um
 * — comida (cardapio), logistica (medidor de distancia) e promocao (cupom) — e
 * a ordem entre eles ja foi escrita errado uma vez em outro sistema: descontar
 * antes de somar a taxa faz um cupom de 100% entregar de graca.
 */
export function totalWithCoupon(input: {
  subtotalCents: number;
  deliveryFeeCents: number;
  discountCents: number;
}): number {
  return Math.max(
    0,
    input.subtotalCents + input.deliveryFeeCents - input.discountCents,
  );
}
