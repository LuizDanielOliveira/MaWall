import {
  CARD_CHALLENGE_CODE,
  CARD_DECLINED_CODE,
  SHOP_REFUSED,
  type ShopError,
} from '../api.ts';
import { describeWait } from '../format.ts';
import { t } from '../strings.ts';

/**
 * DE UMA FALHA NO ENVIO PARA A FRASE QUE O CLIENTE LE.
 *
 * Regras, na ordem em que custaram tela errada (auditoria de 02/09/2026):
 *
 * 1. NUNCA transporte. Sem frase do servidor (`userMessage` nulo) a tela nao
 *    mostra "unavailable", "malformed", "timeout" nem "HTTP 503": quando o
 *    desfecho e desconhecido, quem fala e o bloco de "nao conseguimos
 *    confirmar o envio" do App (transacao `unknown`), e esta funcao devolve
 *    `null` para nao empilhar duas frases sobre o mesmo pedido.
 * 2. Ramifica pelo `code` do corpo, nunca pelo status. Todo 409 virava "loja
 *    fechada, volte no proximo horario" (inclusive Pix indisponivel) e todo
 *    400 virava "revise a sacola" (inclusive captcha). O status e compartilhado
 *    entre causas com saidas diferentes; o code nao.
 * 3. A frase do servidor, quando existe, e o titulo — e ela que sabe qual
 *    regra pegou. Mas nome de cabecalho HTTP nunca chega a tela, mesmo vindo
 *    de um servidor antigo: o code da chave de envio tem frase propria aqui.
 */

export const CHECKOUT_FAILURE_CODES = Object.freeze({
  captcha: 'PUBLIC_CHECKOUT_CAPTCHA_REQUIRED',
  idempotency: 'PUBLIC_ORDER_IDEMPOTENCY_KEY_MISMATCH',
  attempts: 'PUBLIC_CHECKOUT_ATTEMPTS_EXCEEDED',
  capacity: 'PUBLIC_ORDER_CAPACITY_EXCEEDED',
  fulfillment: 'PUBLIC_FULFILLMENT_UNAVAILABLE',
  payment: 'PUBLIC_PAYMENT_METHOD_UNAVAILABLE',
  paymentAccount: 'PUBLIC_ORDER_PAYMENT_ACCOUNT_MISMATCH',
  cardMethodUnresolved: 'PUBLIC_ORDER_CARD_METHOD_UNRESOLVED',
  storeClosed: 'PUBLIC_STORE_CLOSED',
  itemGone: 'PUBLIC_ORDER_ITEM_UNAVAILABLE',
  belowMinimum: 'PUBLIC_ORDER_BELOW_MINIMUM',
  aboveMaximum: 'PUBLIC_ORDER_ABOVE_MAXIMUM',
  schedule: 'PUBLIC_ORDER_SCHEDULE_REFUSED',
  coupon: 'PUBLIC_COUPON_UNAVAILABLE',
  storeUnavailable: 'PUBLIC_STORE_UNAVAILABLE',
});

export type CheckoutFailureCopy = { title: string; hint?: string };

export type CheckoutFailureContext = {
  /** A modalidade escolhida e entrega (a cotacao pode ter envelhecido). */
  delivering: boolean;
  /** Ha um pedido confirmado em andamento nesta loja, neste aparelho. */
  hasActiveOrder: boolean;
};

/**
 * Um veredito do SERVIDOR, e nao do transporte: houve resposta HTTP e o corpo
 * declarou um `code` com forma (ver `serverDeclaredCode` em api.ts). Um 503
 * com `PUBLIC_ORDER_CAPACITY_EXCEEDED` e recusa — nada nasceu —, ao contrario
 * de um 503 vazio do proxy, cujo desfecho ninguem sabe.
 */
export function hasServerVerdict(error: ShopError): boolean {
  return (
    error.status > 0 &&
    error.kind !== 'malformed' &&
    !/^http_/.test(error.code) &&
    error.code !== 'network_failure'
  );
}

/** Kinds em que NAO houve veredito: a resposta nao veio ou nao e legivel. */
function isTransportFailure(error: ShopError): boolean {
  return (
    error.status === 0 ||
    error.kind === 'network' ||
    error.kind === 'timeout' ||
    error.kind === 'malformed' ||
    (error.kind === 'unavailable' && !hasServerVerdict(error))
  );
}

function wait(error: ShopError): string | null {
  return error.retryAfterSeconds === null
    ? null
    : describeWait(error.retryAfterSeconds);
}

/** Frase do servidor como titulo, com a dica generica de recusa. */
function serverTitle(error: ShopError, hint: string): CheckoutFailureCopy | null {
  return error.userMessage ? { title: error.userMessage, hint } : null;
}

export function describeCheckoutFailure(
  error: ShopError,
  context: CheckoutFailureContext,
): CheckoutFailureCopy | null {
  // Sucesso opaco com total zerado, nascido no cliente: sabemos que NADA nasceu.
  if (error.status === SHOP_REFUSED) {
    return { title: t.errors.notPlaced, hint: t.errors.notPlacedHint };
  }

  // Sem veredito, sem frase: o bloco de transacao `unknown` do App ja diz "o
  // pedido pode ter chegado" e oferece a verificacao sem duplicar.
  if (isTransportFailure(error)) return null;

  switch (error.code) {
    case CARD_CHALLENGE_CODE:
      // Vem ANTES do recusado: mesmo status 402, desfecho oposto.
      return {
        title: t.errors.cardChallenge,
        hint: t.errors.cardChallengeHint,
      };
    case CARD_DECLINED_CODE:
      return { title: t.errors.cardDeclined, hint: t.errors.cardDeclinedHint };
    case CHECKOUT_FAILURE_CODES.paymentAccount:
      return {
        title: t.errors.paymentAccountMismatch,
        hint: t.errors.paymentAccountMismatchHint,
      };
    case CHECKOUT_FAILURE_CODES.cardMethodUnresolved:
      return {
        title: t.errors.cardMethodUnresolved,
        hint: t.errors.cardMethodUnresolvedHint,
      };
    case CHECKOUT_FAILURE_CODES.captcha:
      return { title: t.errors.captcha, hint: t.errors.captchaHint };
    case CHECKOUT_FAILURE_CODES.idempotency:
      return { title: t.errors.sendRefused, hint: t.errors.sendRefusedHint };
    case CHECKOUT_FAILURE_CODES.attempts:
      return {
        title: t.errors.tooManyAttempts,
        hint: context.hasActiveOrder
          ? t.errors.tooManyAttemptsOpenOrderHint(wait(error))
          : t.errors.tooManyAttemptsHint(wait(error)),
      };
    case CHECKOUT_FAILURE_CODES.capacity:
      return { title: t.errors.storeBusy, hint: t.errors.storeBusyHint(wait(error)) };
    case CHECKOUT_FAILURE_CODES.fulfillment:
      return (
        serverTitle(error, t.errors.fulfillmentUnavailableHint) ?? {
          title: t.errors.fulfillmentUnavailable,
          hint: t.errors.fulfillmentUnavailableHint,
        }
      );
    case CHECKOUT_FAILURE_CODES.payment:
      return (
        serverTitle(error, t.errors.paymentUnavailableHint) ?? {
          title: t.errors.paymentUnavailable,
          hint: t.errors.paymentUnavailableHint,
        }
      );
    case CHECKOUT_FAILURE_CODES.coupon:
      return (
        serverTitle(error, t.errors.couponUnavailableHint) ?? {
          title: t.coupon.refused,
          hint: t.errors.couponUnavailableHint,
        }
      );
    case CHECKOUT_FAILURE_CODES.storeClosed:
      return (
        serverTitle(error, t.errors.storeClosedHint) ?? {
          title: t.errors.storeClosed,
          hint: t.errors.storeClosedHint,
        }
      );
    case CHECKOUT_FAILURE_CODES.itemGone:
      return (
        serverTitle(error, t.errors.itemGoneHint) ?? {
          title: t.errors.itemGone,
          hint: t.errors.itemGoneHint,
        }
      );
    case CHECKOUT_FAILURE_CODES.belowMinimum:
      return { title: t.errors.minimumOrder, hint: t.errors.itemGoneHint };
    case CHECKOUT_FAILURE_CODES.aboveMaximum:
      return {
        title: error.userMessage ?? t.errors.maximumOrder,
        hint: t.errors.itemGoneHint,
      };
    case CHECKOUT_FAILURE_CODES.schedule:
      // O TITULO E A FRASE DO SERVIDOR: so ele conhece a agenda.
      return (
        serverTitle(error, t.schedule.refusedHint) ?? {
          title: t.errors.storeClosed,
          hint: t.schedule.refusedHint,
        }
      );
    case CHECKOUT_FAILURE_CODES.storeUnavailable:
      return (
        serverTitle(error, t.errors.serverRefusedHint) ?? {
          title: t.errors.storeUnavailable,
        }
      );
    default:
      break;
  }

  // Token de cotacao recusado: a taxa que o cliente viu envelheceu. A frase
  // precisa dizer ONDE tocar para refazer, senao ele fica preso no "enviar".
  if (context.delivering && error.status === 422) {
    return { title: t.errors.quoteStale, hint: t.errors.quoteStaleHint };
  }

  // Sem code conhecido: a frase do servidor (escrita para o cliente) e o
  // titulo, com a dica que vale para toda recusa. Sem frase, o generico —
  // nunca o transporte.
  return (
    serverTitle(error, t.errors.serverRefusedHint) ?? {
      title: t.errors.network,
      hint: t.errors.networkHint,
    }
  );
}
