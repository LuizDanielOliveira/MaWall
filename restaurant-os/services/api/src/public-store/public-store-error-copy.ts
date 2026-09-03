import { BadRequestException, ConflictException } from '@nestjs/common';

/**
 * TEXTO E CODIGO DAS RECUSAS PUBLICAS — a unica fonte.
 *
 * Duas coisas moram aqui, e as duas foram pagas com tela errada na frente do
 * cliente (auditoria de microcopy, 02/09/2026):
 *
 * 1. O `code`. O storefront ramificava por STATUS: todo 409 virava "loja
 *    fechada, volte no proximo horario" (inclusive Pix indisponivel, cuja saida
 *    real e trocar a forma de pagamento agora) e todo 400 virava "revise a
 *    sacola" (inclusive o captcha, que a sacola nao resolve). O corpo passa a
 *    declarar POR QUE recusou, e a tela ramifica por isso — nunca pela frase,
 *    que e traduzivel, nem pelo status, que e compartilhado.
 *
 * 2. O acento. As frases chegavam ao cliente final sem acento ("indisponivel",
 *    "peca para retirar no balcao") — comentario de codigo nao tem acento por
 *    convencao do repositorio; texto de tela tem. E cada uma diz o que fazer e
 *    se algo foi cobrado, porque "indisponivel neste momento" sugeria esperar
 *    quando a saida era trocar de opcao.
 *
 * Os codigos que ja existiam (`PUBLIC_CHECKOUT_CAPTCHA_REQUIRED`,
 * `PUBLIC_ORDER_IDEMPOTENCY_KEY_MISMATCH`, `PUBLIC_CHECKOUT_ATTEMPTS_EXCEEDED`,
 * `PUBLIC_ORDER_CAPACITY_EXCEEDED`, `DELIVERY_QUOTE_QUOTA_EXCEEDED`) continuam
 * onde nasceram; este modulo cobre as recusas que nao tinham codigo nenhum.
 */

export const PUBLIC_FULFILLMENT_UNAVAILABLE = 'PUBLIC_FULFILLMENT_UNAVAILABLE';
export const PUBLIC_PAYMENT_METHOD_UNAVAILABLE =
  'PUBLIC_PAYMENT_METHOD_UNAVAILABLE';
export const PUBLIC_STORE_CLOSED = 'PUBLIC_STORE_CLOSED';
export const PUBLIC_ORDER_ITEM_UNAVAILABLE = 'PUBLIC_ORDER_ITEM_UNAVAILABLE';
export const PUBLIC_ORDER_BELOW_MINIMUM = 'PUBLIC_ORDER_BELOW_MINIMUM';
export const PUBLIC_ORDER_ABOVE_MAXIMUM = 'PUBLIC_ORDER_ABOVE_MAXIMUM';
export const PUBLIC_ORDER_SCHEDULE_REFUSED = 'PUBLIC_ORDER_SCHEDULE_REFUSED';
export const PUBLIC_COUPON_UNAVAILABLE = 'PUBLIC_COUPON_UNAVAILABLE';
export const PUBLIC_ADDRESS_MAP_UNAVAILABLE = 'PUBLIC_ADDRESS_MAP_UNAVAILABLE';

export type PublicFulfillmentKind = 'PICKUP' | 'DELIVERY';
export type PublicPaymentMethodKind =
  'PIX_ONLINE' | 'CARD_ONLINE' | 'VOUCHER_ON_DELIVERY';

/** "nada foi cobrado" vem na frase porque e a pergunta que o cliente tem. */
const NADA_COBRADO = 'nada foi cobrado e sua sacola continua igual.';

export const PUBLIC_FULFILLMENT_UNAVAILABLE_MESSAGE: Record<
  PublicFulfillmentKind,
  string
> = {
  PICKUP:
    'A retirada não está disponível agora. Mude para entrega e envie de novo — ' +
    NADA_COBRADO,
  DELIVERY:
    'A entrega não está disponível agora. Você ainda pode retirar no balcão: ' +
    'mude para retirada e envie de novo — ' +
    NADA_COBRADO,
};

export const PUBLIC_PAYMENT_METHOD_UNAVAILABLE_MESSAGE: Record<
  PublicPaymentMethodKind,
  string
> = {
  PIX_ONLINE:
    'O Pix online não está disponível agora. Escolha outra forma de pagamento ' +
    'e envie de novo — ' +
    NADA_COBRADO,
  CARD_ONLINE:
    'O cartão online não está disponível agora. Escolha outra forma de ' +
    'pagamento e envie de novo — ' +
    NADA_COBRADO,
  VOUCHER_ON_DELIVERY:
    'O vale-refeição não está disponível agora. Escolha outra forma de ' +
    'pagamento e envie de novo — ' +
    NADA_COBRADO,
};

export const PUBLIC_STORE_NOT_TAKING_ORDERS_MESSAGE =
  'A loja não está recebendo pedidos agora. Nada foi enviado nem cobrado.';

export const PUBLIC_ORDER_ITEM_UNAVAILABLE_MESSAGE =
  'Um item da sacola não está mais disponível. Revise a sacola e envie de novo — ' +
  NADA_COBRADO;

export const PUBLIC_ORDER_BELOW_MINIMUM_MESSAGE =
  'O pedido ainda não atingiu o valor mínimo da loja. Acrescente algo e envie de novo.';

export const PUBLIC_ORDER_ABOVE_MAXIMUM_MESSAGE =
  'O pedido passou do limite aceito por este link. Reduza a sacola e envie de novo.';

export const PUBLIC_COUPON_UNAVAILABLE_MESSAGE =
  'Cupons não estão disponíveis agora. Remova o cupom e envie de novo — ' +
  NADA_COBRADO;

export const PUBLIC_ADDRESS_MAP_UNAVAILABLE_MESSAGE =
  'O mapa de endereço não está disponível agora. Confirme o endereço pelo CEP e número.';

/**
 * NUNCA um nome de cabeçalho HTTP na tela. Ate 02/09/2026 o cliente lia
 * "Idempotency-Key deve ser igual ao clientRequestId deste pedido." no topo do
 * checkout. O detalhe tecnico vive no `code`; a frase diz o que fazer.
 */
export const PUBLIC_ORDER_IDEMPOTENCY_KEY_MISMATCH =
  'PUBLIC_ORDER_IDEMPOTENCY_KEY_MISMATCH';
export const PUBLIC_ORDER_IDEMPOTENCY_KEY_MISMATCH_MESSAGE =
  'Não conseguimos concluir este envio. Nada foi cobrado e nenhum pedido foi ' +
  'criado. Recarregue a página e monte o pedido de novo — sua sacola continua guardada.';

export const PUBLIC_CHECKOUT_CAPTCHA_REQUIRED =
  'PUBLIC_CHECKOUT_CAPTCHA_REQUIRED';
export const PUBLIC_CHECKOUT_CAPTCHA_REQUIRED_MESSAGE =
  'Precisamos confirmar que é você. Refaça a verificação de segurança e envie o ' +
  'pedido de novo — ' +
  NADA_COBRADO;

/**
 * Limite de tentativas de pagamento: a pergunta de quem tentou quatro vezes e
 * uma so — "fui cobrado em alguma?" — e a garantia de dinheiro vem ANTES da
 * instrucao. O guard roda antes de qualquer escrita e de qualquer cobranca
 * desta tentativa, entao a primeira frase e sempre verdade. Sobre as
 * anteriores, o servidor diz o que e verificavel: aprovacao gera confirmacao
 * na tela, e um Pix aberto continua valendo — nao se paga de novo.
 */
export const PUBLIC_CHECKOUT_ATTEMPTS_EXCEEDED_MESSAGE =
  'Muitas tentativas de pagamento em pouco tempo. Esta tentativa não foi ' +
  'cobrada e nenhum pedido foi criado. Se uma tentativa anterior foi aprovada, ' +
  'ela apareceu na confirmação do pedido — não pague de novo. Aguarde alguns ' +
  'minutos para tentar outra vez, ou escolha pagar na entrega para enviar agora.';

export function fulfillmentUnavailable(kind: PublicFulfillmentKind) {
  return new ConflictException({
    code: PUBLIC_FULFILLMENT_UNAVAILABLE,
    fulfillment: kind,
    message: PUBLIC_FULFILLMENT_UNAVAILABLE_MESSAGE[kind],
  });
}

export function paymentMethodUnavailable(method: PublicPaymentMethodKind) {
  return new ConflictException({
    code: PUBLIC_PAYMENT_METHOD_UNAVAILABLE,
    paymentIntent: method,
    message: PUBLIC_PAYMENT_METHOD_UNAVAILABLE_MESSAGE[method],
  });
}

/** `message` vem de `storeClosedMessage` quando ha horario; senao a generica. */
export function storeClosed(message = PUBLIC_STORE_NOT_TAKING_ORDERS_MESSAGE) {
  return new ConflictException({ code: PUBLIC_STORE_CLOSED, message });
}

export function orderItemUnavailable() {
  return new BadRequestException({
    code: PUBLIC_ORDER_ITEM_UNAVAILABLE,
    message: PUBLIC_ORDER_ITEM_UNAVAILABLE_MESSAGE,
  });
}

export function orderBelowMinimum() {
  return new BadRequestException({
    code: PUBLIC_ORDER_BELOW_MINIMUM,
    message: PUBLIC_ORDER_BELOW_MINIMUM_MESSAGE,
  });
}

export function orderAboveMaximum(
  message = PUBLIC_ORDER_ABOVE_MAXIMUM_MESSAGE,
) {
  return new BadRequestException({
    code: PUBLIC_ORDER_ABOVE_MAXIMUM,
    message,
  });
}

/** 400 (piso/teto de antecedência) ou 409 (fora da agenda): mesmo `code`. */
export function scheduleRefused(message: string, conflict = false) {
  const body = { code: PUBLIC_ORDER_SCHEDULE_REFUSED, message };
  return conflict ? new ConflictException(body) : new BadRequestException(body);
}

export function couponUnavailable() {
  return new ConflictException({
    code: PUBLIC_COUPON_UNAVAILABLE,
    message: PUBLIC_COUPON_UNAVAILABLE_MESSAGE,
  });
}

export function addressMapUnavailable() {
  return new ConflictException({
    code: PUBLIC_ADDRESS_MAP_UNAVAILABLE,
    message: PUBLIC_ADDRESS_MAP_UNAVAILABLE_MESSAGE,
  });
}

export function idempotencyKeyMismatch() {
  return new ConflictException({
    code: PUBLIC_ORDER_IDEMPOTENCY_KEY_MISMATCH,
    message: PUBLIC_ORDER_IDEMPOTENCY_KEY_MISMATCH_MESSAGE,
  });
}

export function captchaRequired() {
  return new BadRequestException({
    code: PUBLIC_CHECKOUT_CAPTCHA_REQUIRED,
    message: PUBLIC_CHECKOUT_CAPTCHA_REQUIRED_MESSAGE,
  });
}
