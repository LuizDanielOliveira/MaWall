import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';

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
/**
 * A MESA NAO ESTA ABERTA (Loja App v5, D5/S-06). O QR impresso identifica a
 * mesa; quem prova que ha gente sentada nela e o garcom, abrindo o
 * atendimento. Sem `TableSession` OPEN o pedido nao entra — e a frase manda
 * chamar o garcom, que e a unica saida que o cliente tem.
 */
export const PUBLIC_TABLE_CLOSED = 'PUBLIC_TABLE_CLOSED';
/**
 * O QR NAO RESOLVE NUMA MESA DESTA LOJA. Um codigo so, uniforme, para token
 * mal formado, rotacionado, de outra filial ou inexistente: o `POST /orders`
 * nao pode ser um oraculo melhor que o `GET /table/:token`, que responde 404
 * sem distinguir os casos.
 */
export const PUBLIC_TABLE_NOT_FOUND = 'PUBLIC_TABLE_NOT_FOUND';
/**
 * A MESA FOI FECHADA E REABERTA DEPOIS DO PEDIDO (revisao da onda 1c, M2).
 *
 * Recusa do ACEITE (lado do operador), nao do cliente. O ticket carrega a
 * MESA, e o aceite procura a sessao aberta dela na hora; se essa sessao nasceu
 * DEPOIS do ticket, quem esta sentado agora nao e quem pediu — pendurar o
 * pedido ali poria prato e cobranca de outra pessoa na conta de quem chegou
 * depois. O unico desfecho honesto e o operador recusar o ticket.
 */
export const PUBLIC_TABLE_SESSION_CHANGED = 'PUBLIC_TABLE_SESSION_CHANGED';
/**
 * PEDIDO DE MESA COM CUPOM, NO ACEITE (revisao da onda 1c, M4). O `POST`
 * publico ja recusa cupom na mesa; este codigo e para o ticket que chegou
 * assim mesmo (dado antigo, requisicao montada a mao), e o operador precisa
 * saber por que o botao nao aceita.
 */
export const PUBLIC_TABLE_COUPON_REFUSED = 'PUBLIC_TABLE_COUPON_REFUSED';

export type PublicFulfillmentKind = 'PICKUP' | 'DELIVERY' | 'TABLE';
export type PublicPaymentMethodKind =
  'PIX_ONLINE' | 'CARD_ONLINE' | 'VOUCHER_ON_DELIVERY';

/*
 * OS TITULOS — CURTOS, E SEM O "NADA FOI COBRADO" (onda R4, 03/10/2026).
 *
 * A loja mostra esta frase como TITULO em negrito e emenda a DICA dela na
 * mesma linha (`<strong>titulo</strong> dica`, `state/checkout-failure.ts`,
 * `serverTitle`). A dica ja diz a saida e "Nada foi cobrado" ("Escolha outra
 * forma de receber. Nada foi cobrado.", "Remova o cupom e envie de novo. Nada
 * foi cobrado.", "Nada foi cobrado. Ajuste e envie de novo."). Com as frases
 * antigas o cliente lia as duas coisas DUAS vezes, em quatro linhas a 360 px —
 * contra a regra do dono de 03/10 ("mensagem com no maximo 2 linhas").
 *
 * Por isso cada titulo diz SO o que aconteceu (e a acao, quando a dica da loja
 * e generica demais para o caso: mesa, QR, mapa), com no maximo 50 caracteres,
 * e titulo + dica cabem em ~80. `public-store-error-copy.spec.ts` le as dicas
 * da loja e prende as duas metades: o teto e a garantia de dinheiro na dica.
 */
export const PUBLIC_FULFILLMENT_UNAVAILABLE_MESSAGE: Record<
  PublicFulfillmentKind,
  string
> = {
  PICKUP: 'Retirada indisponível agora.',
  DELIVERY: 'Entrega indisponível agora.',
  TABLE: 'Pedido na mesa indisponível.',
};

/*
 * AS DUAS DA MESA FALAM COMO A HOME (revisao de UX da R4): a loja ja diz "Não
 * achamos esta mesa." e "Peça à equipe para abrir a mesa." (`strings-app.ts`,
 * `table.missing` e `home.tableClosed`); o servidor dizia "Mesa não achada" e
 * "garçom", e o cliente lia duas vozes para a mesma mesa. No pedido da mesa a
 * loja mostra a frase SOZINHA (`App.tsx`, `setTableError(caught.message)`):
 * por isso a acao fica no titulo.
 */
export const PUBLIC_TABLE_CLOSED_MESSAGE = 'Peça à equipe para abrir a mesa.';

export const PUBLIC_TABLE_NOT_FOUND_MESSAGE =
  'Não achamos esta mesa: leia o QR.';

/**
 * CUPOM NAO VALE NA MESA (revisao da onda 1c, M4). O desconto do link iria
 * para a conta COMPARTILHADA da mesa (`Bill.discountCents`), e o desconto
 * manual do garcom SUBSTITUI esse valor em vez de somar — o cliente pagaria
 * mais do que o total que confirmou. Ate existir desconto POR PEDIDO na conta
 * da mesa, a recusa manda tirar o cupom (a dica da loja para `code` de cupom
 * diz isso e que nada foi cobrado).
 */
export const PUBLIC_TABLE_COUPON_MESSAGE = 'Cupom não vale na mesa.';

export const PUBLIC_PAYMENT_METHOD_UNAVAILABLE_MESSAGE: Record<
  PublicPaymentMethodKind,
  string
> = {
  PIX_ONLINE: 'Pix online indisponível agora.',
  CARD_ONLINE: 'Cartão online indisponível agora.',
  VOUCHER_ON_DELIVERY: 'Vale-refeição indisponível agora.',
};

export const PUBLIC_STORE_NOT_TAKING_ORDERS_MESSAGE =
  'A loja não recebe pedidos agora.';

// A dica que a loja emenda aqui ("Revise a sacola para continuar.") nao diz
// nada sobre dinheiro — entao, so neste titulo, a garantia vem do servidor.
export const PUBLIC_ORDER_ITEM_UNAVAILABLE_MESSAGE =
  'Um item da sacola acabou. Nada foi cobrado.';

export const PUBLIC_ORDER_BELOW_MINIMUM_MESSAGE =
  'O pedido não atingiu o mínimo da loja.';

export const PUBLIC_ORDER_ABOVE_MAXIMUM_MESSAGE =
  'O pedido passou do limite deste link.';

export const PUBLIC_COUPON_UNAVAILABLE_MESSAGE = 'Cupons indisponíveis agora.';

export const PUBLIC_ADDRESS_MAP_UNAVAILABLE_MESSAGE =
  'Mapa indisponível: use CEP e número.';

/*
 * AS TRES DE BAIXO (chave de envio, captcha, tentativas) FICAM LONGAS, e de
 * proposito (R4): a loja NUNCA mostra a frase delas — cada `code` tem titulo e
 * dica proprios e curtos em `state/checkout-failure.ts`, escritos com o
 * contexto que so a tela tem (ha pedido em andamento neste aparelho?). Aqui
 * elas sao a versao completa da garantia de dinheiro para quem le o corpo
 * cru (log, suporte, um cliente que nao conheca o codigo), e os specs prendem
 * a ordem dessa garantia.
 */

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
  'pedido de novo — nada foi cobrado e sua sacola continua igual.';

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

/** 409: conflito de ESTADO do salao (a mesa fecha e abre), nao dado invalido. */
export function tableClosed() {
  return new ConflictException({
    code: PUBLIC_TABLE_CLOSED,
    message: PUBLIC_TABLE_CLOSED_MESSAGE,
  });
}

/** 404 uniforme, o MESMO status do `GET /table/:token` (S-06). */
export function tableNotFound() {
  return new NotFoundException({
    code: PUBLIC_TABLE_NOT_FOUND,
    message: PUBLIC_TABLE_NOT_FOUND_MESSAGE,
  });
}

/**
 * O TITULO DA RECUSA COM NOME, pela conta do contrato de duas linhas: titulo ate
 * 50 e titulo + dica ate 80. A dica desta recusa e "Revise a sacola para
 * continuar." (31), mais o espaco que as emenda: sobram 48.
 */
const SOLD_OUT_TITLE_MAX = 48;

/**
 * Com os nomes, a frase diz o que tirar da sacola. A loja ja mostra a frase do
 * servidor (`serverTitle` em `checkout-failure.ts`), entao nada muda no bundle.
 * O nome e o que encolhe: a garantia de que nada foi cobrado nao sai da frase.
 */
export function orderItemUnavailable(productNames: readonly string[] = []) {
  const [first] = productNames;
  if (!first) {
    return new BadRequestException({
      code: PUBLIC_ORDER_ITEM_UNAVAILABLE,
      message: PUBLIC_ORDER_ITEM_UNAVAILABLE_MESSAGE,
    });
  }
  const tail =
    productNames.length > 1
      ? ` e mais ${productNames.length - 1} acabaram. Nada foi cobrado.`
      : ' acabou. Nada foi cobrado.';
  const room = SOLD_OUT_TITLE_MAX - tail.length;
  const name =
    first.length > room ? `${first.slice(0, room - 1).trimEnd()}…` : first;
  return new BadRequestException({
    code: PUBLIC_ORDER_ITEM_UNAVAILABLE,
    message: `${name}${tail}`,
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

/**
 * 409 com o MESMO `code` da recusa de cupom que a tela ja trata (tirar o cupom
 * e enviar de novo), mais `fulfillment: 'TABLE'` para ela poder trocar a frase
 * sem inventar um ramo novo.
 */
export function couponNotForTable() {
  return new ConflictException({
    code: PUBLIC_COUPON_UNAVAILABLE,
    fulfillment: 'TABLE',
    message: PUBLIC_TABLE_COUPON_MESSAGE,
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
