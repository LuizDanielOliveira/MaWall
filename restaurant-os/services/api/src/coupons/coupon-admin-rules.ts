import { CouponType } from '@prisma/client';
import { MAX_PUBLIC_ORDER_CENTS } from '@restaurant-os/money-core';
import { normalizeCouponCode } from './coupon-rules';

/**
 * =====================================================================
 * O CADASTRO DO CUPOM — pura, como a regra de aplicacao ao lado.
 * =====================================================================
 *
 * POR QUE ESTA VALIDACAO EXISTE SE O BANCO JA TEM CHECK. Pelo motivo que o
 * cabecalho de `coupon-rules.ts` ja registra para a outra metade da frente: o
 * banco e a ultima linha, nao a primeira. `Coupon_value_matches_type`,
 * `Coupon_window_ordered` e `Coupon_applies_somewhere` recusam sozinhos, mas
 * uma violacao de constraint chega na tela do dono como um texto de driver em
 * ingles com o nome fisico da restricao — e o dono nao esta depurando, ele esta
 * tentando criar a promocao de sexta.
 *
 * NENHUMA REGRA NOVA MORA AQUI. Cada recusa abaixo e o espelho legivel de uma
 * restricao que ja existe na migracao `20260811120000_costura_entregas_e_horario`
 * (mais o teto de dinheiro de `20260812044000_money01_money_constraints_expand`).
 * A unica excecao e o formato do codigo, e ela esta justificada onde aparece.
 *
 * PURA E SEM PRISMA de proposito: criar e editar precisam da MESMA resposta, e
 * editar valida o ESTADO FINAL (o que ja esta gravado, mais o que o corpo
 * muda). Duas copias divergiriam no dia em que alguem so lembrasse de uma.
 */

/** O cupom como o cadastro o descreve, antes de virar linha. */
export type CouponDraft = {
  code: string;
  type: CouponType;
  percentOff: number | null;
  amountOffCents: number | null;
  minSubtotalCents: number;
  startsAt: Date | null;
  endsAt: Date | null;
  maxRedemptions: number;
  maxRedemptionsPerPhone: number;
  appliesToPickup: boolean;
  appliesToDelivery: boolean;
  /*
   * OS CINCO DA LOJA APP v5 (§2.7). `isPublic` poe o cupom na lista anonima da
   * loja e por isso exige o que uma promocao ANUNCIADA precisa ter: titulo,
   * teto global, data de fim e cota por telefone. `isWelcome` e o cupom da
   * faixa de boas-vindas (um ativo por filial — indice parcial no banco) e so
   * faz sentido publico E de primeiro pedido.
   */
  isPublic: boolean;
  isWelcome: boolean;
  firstOrderOnly: boolean;
  headline: string | null;
  description: string | null;
};

export const COUPON_HEADLINE_MAX = 48;
export const COUPON_DESCRIPTION_MAX = 120;

/**
 * Motivos FECHADOS, e aqui — ao contrario de `COUPON_REFUSAL` — eles ATRAVESSAM
 * a fronteira HTTP junto da frase.
 *
 * A diferenca nao e descuido: `COUPON_REFUSAL` responde a um anonimo que
 * digitou um codigo, e distinguir "expirado" de "nao existe" ali entrega o
 * catalogo de promocoes a um dicionario. Aqui quem pergunta e o dono, ja
 * autenticado, sobre um cupom que ele mesmo esta escrevendo — esconder a causa
 * so faria a tela dizer "nao deu" para um formulario de onze campos.
 */
export const COUPON_DRAFT_REFUSAL = {
  CODE_TOO_SHORT: 'CODE_TOO_SHORT',
  CODE_CHARSET: 'CODE_CHARSET',
  PERCENT_REQUIRED: 'PERCENT_REQUIRED',
  PERCENT_OUT_OF_RANGE: 'PERCENT_OUT_OF_RANGE',
  AMOUNT_REQUIRED: 'AMOUNT_REQUIRED',
  AMOUNT_OUT_OF_RANGE: 'AMOUNT_OUT_OF_RANGE',
  VALUE_NOT_FOR_TYPE: 'VALUE_NOT_FOR_TYPE',
  MIN_SUBTOTAL_OUT_OF_RANGE: 'MIN_SUBTOTAL_OUT_OF_RANGE',
  WINDOW_INVERTED: 'WINDOW_INVERTED',
  NO_FULFILLMENT: 'NO_FULFILLMENT',
  PUBLIC_REQUIRES_HEADLINE: 'PUBLIC_REQUIRES_HEADLINE',
  PUBLIC_REQUIRES_CAP: 'PUBLIC_REQUIRES_CAP',
  PUBLIC_REQUIRES_END: 'PUBLIC_REQUIRES_END',
  PUBLIC_REQUIRES_PHONE_CAP: 'PUBLIC_REQUIRES_PHONE_CAP',
  WELCOME_REQUIRES_PUBLIC: 'WELCOME_REQUIRES_PUBLIC',
  WELCOME_REQUIRES_FIRST_ORDER: 'WELCOME_REQUIRES_FIRST_ORDER',
  HEADLINE_TOO_LONG: 'HEADLINE_TOO_LONG',
  DESCRIPTION_TOO_LONG: 'DESCRIPTION_TOO_LONG',
} as const;

export type CouponDraftRefusal =
  (typeof COUPON_DRAFT_REFUSAL)[keyof typeof COUPON_DRAFT_REFUSAL];

export type CouponDraftProblem = {
  reason: CouponDraftRefusal;
  message: string;
};

/**
 * SO LETRAS E NUMEROS, no minimo tres.
 *
 * Esta e a unica regra deste arquivo que nao espelha um CHECK, e a razao e a
 * mesma que fez `normalizeCouponCode` existir: o codigo e digitado por um
 * cliente, num celular, com corretor ligado. A normalizacao ja resolve
 * maiuscula, acento e espaco — mas ela NAO resolve `%`, `-` e `_`, que o
 * teclado do telefone esconde atras de duas trocas de camada e que o cliente
 * vai errar. Um cupom que "as vezes funciona" e uma reclamacao que ninguem
 * consegue reproduzir, e o suporte gasta mais do que a promocao rendeu.
 *
 * O PISO DE TRES CARACTERES e o outro lado da recusa generica: a loja responde
 * "aplicado" ou "nao aplicado" para qualquer codigo, entao um cupom de uma ou
 * duas letras tem um espaco de busca que um humano varre a mao numa tarde.
 */
const CODE_SHAPE = /^[A-Z0-9]{3,32}$/;

/**
 * O que impede este cupom de existir — ou `null` quando ele pode nascer.
 *
 * Devolve o PRIMEIRO problema, e nao a lista: a tela do dono aponta um campo de
 * cada vez, e um formulario que acende onze erros de uma vez ensina a ignorar
 * todos eles.
 */
export function refuseCouponDraft(
  draft: CouponDraft,
): CouponDraftProblem | null {
  const code = normalizeCouponCode(draft.code);
  if (code.length < 3) {
    return {
      reason: COUPON_DRAFT_REFUSAL.CODE_TOO_SHORT,
      message: 'O codigo do cupom precisa de ao menos 3 caracteres.',
    };
  }
  if (!CODE_SHAPE.test(code)) {
    return {
      reason: COUPON_DRAFT_REFUSAL.CODE_CHARSET,
      message:
        'O codigo do cupom aceita apenas letras e numeros — sem simbolos, ' +
        'porque o cliente vai redigita-lo no celular.',
    };
  }

  // Espelho de `Coupon_value_matches_type`: o tipo tem que carregar o proprio
  // valor. Um PERCENT sem percentual e um desconto de zero que o dono acha que
  // criou, e ele so descobre quando o cliente reclama que o codigo nao pega.
  switch (draft.type) {
    case CouponType.PERCENT: {
      if (draft.percentOff === null) {
        return {
          reason: COUPON_DRAFT_REFUSAL.PERCENT_REQUIRED,
          message: 'Informe o percentual de desconto do cupom.',
        };
      }
      if (
        !Number.isInteger(draft.percentOff) ||
        draft.percentOff < 1 ||
        draft.percentOff > 100
      ) {
        return {
          reason: COUPON_DRAFT_REFUSAL.PERCENT_OUT_OF_RANGE,
          message: 'O desconto percentual vai de 1% a 100%.',
        };
      }
      if (draft.amountOffCents !== null) {
        return {
          reason: COUPON_DRAFT_REFUSAL.VALUE_NOT_FOR_TYPE,
          message:
            'Um cupom percentual nao carrega valor fixo. Escolha um dos dois.',
        };
      }
      break;
    }
    case CouponType.FIXED: {
      if (draft.amountOffCents === null) {
        return {
          reason: COUPON_DRAFT_REFUSAL.AMOUNT_REQUIRED,
          message: 'Informe o valor de desconto do cupom.',
        };
      }
      if (
        !Number.isInteger(draft.amountOffCents) ||
        draft.amountOffCents < 1 ||
        draft.amountOffCents > MAX_PUBLIC_ORDER_CENTS
      ) {
        return {
          reason: COUPON_DRAFT_REFUSAL.AMOUNT_OUT_OF_RANGE,
          message: 'O valor de desconto esta fora do limite aceito.',
        };
      }
      if (draft.percentOff !== null) {
        return {
          reason: COUPON_DRAFT_REFUSAL.VALUE_NOT_FOR_TYPE,
          message:
            'Um cupom de valor fixo nao carrega percentual. Escolha um dos dois.',
        };
      }
      break;
    }
    case CouponType.FREE_SHIPPING: {
      if (draft.percentOff !== null || draft.amountOffCents !== null) {
        return {
          reason: COUPON_DRAFT_REFUSAL.VALUE_NOT_FOR_TYPE,
          message:
            'Frete gratis desconta exatamente a taxa de entrega e nao aceita ' +
            'outro valor.',
        };
      }
      break;
    }
    default:
      return {
        reason: COUPON_DRAFT_REFUSAL.VALUE_NOT_FOR_TYPE,
        message: 'Tipo de cupom desconhecido.',
      };
  }

  // Espelho de `Coupon_amounts_money01_check`. O teto nao e paranoia de
  // formulario: um piso de subtotal digitado com dois zeros a mais e um cupom
  // que nunca vale, e ninguem descobre porque a loja continua vendendo.
  if (
    !Number.isInteger(draft.minSubtotalCents) ||
    draft.minSubtotalCents < 0 ||
    draft.minSubtotalCents > MAX_PUBLIC_ORDER_CENTS
  ) {
    return {
      reason: COUPON_DRAFT_REFUSAL.MIN_SUBTOTAL_OUT_OF_RANGE,
      message: 'O pedido minimo esta fora do limite aceito.',
    };
  }

  // Espelho de `Coupon_window_ordered`. Janela invertida e um cupom que nunca
  // vale, criado sem ninguem perceber — o pior desfecho possivel para uma
  // promocao anunciada.
  if (
    draft.startsAt &&
    draft.endsAt &&
    draft.startsAt.getTime() >= draft.endsAt.getTime()
  ) {
    return {
      reason: COUPON_DRAFT_REFUSAL.WINDOW_INVERTED,
      message: 'A data de fim precisa ser depois da data de inicio.',
    };
  }

  // Espelho de `Coupon_applies_somewhere`.
  if (!draft.appliesToPickup && !draft.appliesToDelivery) {
    return {
      reason: COUPON_DRAFT_REFUSAL.NO_FULFILLMENT,
      message:
        'Escolha ao menos uma modalidade: o cupom precisa valer na retirada ' +
        'ou na entrega.',
    };
  }

  return refusePublicCouponDraft(draft);
}

/**
 * AS REGRAS DO CUPOM PUBLICO E DO DE BOAS-VINDAS (Loja App v5, §2.7).
 *
 * Um cupom PUBLICO e uma promocao ANUNCIADA na loja para qualquer visitante, e
 * por isso precisa do que um anuncio precisa: um titulo legivel, um teto
 * global (senao o custo e ilimitado por construcao), uma data de fim (uma
 * promocao "para sempre" na lista publica e um desconto permanente disfarcado)
 * e uma cota por telefone de ao menos 1 (sem ela a lista publica ensina a
 * repetir). O de BOAS-VINDAS herda tudo isso e exige `firstOrderOnly` — a
 * faixa "10% no primeiro pedido" nao pode valer para o cliente de sempre.
 *
 * Os tamanhos de `headline`/`description` espelham as colunas VarChar(48/120);
 * o DTO ja recusa antes, e esta copia existe para o estado FINAL da edicao.
 */
function refusePublicCouponDraft(
  draft: CouponDraft,
): CouponDraftProblem | null {
  const headline = draft.headline?.trim() ?? '';
  if (headline.length > COUPON_HEADLINE_MAX) {
    return {
      reason: COUPON_DRAFT_REFUSAL.HEADLINE_TOO_LONG,
      message: `O titulo do cupom cabe em ${COUPON_HEADLINE_MAX} caracteres.`,
    };
  }
  if ((draft.description?.trim().length ?? 0) > COUPON_DESCRIPTION_MAX) {
    return {
      reason: COUPON_DRAFT_REFUSAL.DESCRIPTION_TOO_LONG,
      message: `A descricao do cupom cabe em ${COUPON_DESCRIPTION_MAX} caracteres.`,
    };
  }

  if (draft.isWelcome && !draft.isPublic) {
    return {
      reason: COUPON_DRAFT_REFUSAL.WELCOME_REQUIRES_PUBLIC,
      message:
        'O cupom de boas-vindas aparece na loja para todo visitante: marque-o ' +
        'como publico.',
    };
  }
  if (draft.isWelcome && !draft.firstOrderOnly) {
    return {
      reason: COUPON_DRAFT_REFUSAL.WELCOME_REQUIRES_FIRST_ORDER,
      message:
        'O cupom de boas-vindas vale so no primeiro pedido: ligue ' +
        '"somente no primeiro pedido".',
    };
  }

  if (!draft.isPublic) return null;

  if (headline.length === 0) {
    return {
      reason: COUPON_DRAFT_REFUSAL.PUBLIC_REQUIRES_HEADLINE,
      message:
        'Um cupom publico precisa de um titulo: e o que o cliente le na ' +
        'lista de cupons da loja.',
    };
  }
  if (draft.maxRedemptions <= 0) {
    return {
      reason: COUPON_DRAFT_REFUSAL.PUBLIC_REQUIRES_CAP,
      message:
        'Um cupom anunciado na loja precisa de um teto de usos: sem ele o ' +
        'custo da promocao e ilimitado.',
    };
  }
  if (!draft.endsAt) {
    return {
      reason: COUPON_DRAFT_REFUSAL.PUBLIC_REQUIRES_END,
      message:
        'Um cupom anunciado na loja precisa de data de fim: promocao publica ' +
        'para sempre e desconto permanente.',
    };
  }
  if (draft.maxRedemptionsPerPhone < 1) {
    return {
      reason: COUPON_DRAFT_REFUSAL.PUBLIC_REQUIRES_PHONE_CAP,
      message:
        'Um cupom anunciado na loja precisa de cota por telefone (ao menos 1): ' +
        'a lista publica ensinaria a repetir.',
    };
  }

  return null;
}

/**
 * O ROTULO que a tela mostra ao lado de cada cupom.
 *
 * Quatro estados e nao cinco: "esgotado" NAO entra aqui de proposito. O teto
 * global e uma comparacao entre duas colunas (`redeemedCount` contra
 * `maxRedemptions`), e o Prisma nao filtra coluna contra coluna — pelo mesmo
 * motivo que `redeemOnAccept` le o teto antes e o injeta como literal. Um
 * rotulo que a lista mostra mas o filtro nao encontra e uma tela que mente, e
 * o consumo ja viaja como numero (`usage`), que e a forma que a tela consegue
 * pintar sem inventar um quinto estado.
 */
export type CouponLifecycle = 'ACTIVE' | 'PAUSED' | 'SCHEDULED' | 'EXPIRED';

export function couponLifecycle(
  coupon: Pick<CouponDraft, 'startsAt' | 'endsAt'> & { active: boolean },
  now: Date,
): CouponLifecycle {
  // Vencido vence desligado: um cupom pausado que ja passou da data nao volta
  // a valer quando alguem reativa, e a tela precisa dizer isso antes do clique.
  if (coupon.endsAt && now.getTime() >= coupon.endsAt.getTime()) {
    return 'EXPIRED';
  }
  if (!coupon.active) return 'PAUSED';
  if (coupon.startsAt && now.getTime() < coupon.startsAt.getTime()) {
    return 'SCHEDULED';
  }
  return 'ACTIVE';
}
