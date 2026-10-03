import type { StorefrontConfig, StorefrontPublishedState } from "./api";

/*
 * O QUE A LOJA PUBLICADA OFERECE, E NAO O QUE O PAINEL GRAVOU.
 *
 * Ate 01/10/2026 a secao de pagamento descrevia o produto com frases fixas, e
 * tres delas diziam o contrario da producao (relatorio da main, X21): "dinheiro,
 * cartao e Pix na entrega estao sempre disponiveis" numa filial com os dois
 * ultimos desligados; "o cartao so aparece quando liberado" com o cartao ja
 * oferecido; e um aviso de Pix que valia para qualquer estado. Frase fixa sobre
 * estado variavel e mentira com data marcada.
 *
 * A verdade sai de duas leituras que a aba JA faz:
 *  - a configuracao da filial (`GET /v1/storefront/config`) diz o que o dono
 *    LIGOU;
 *  - a projecao anonima (`GET /public/v1/s/:slug`, a mesma que o cliente le)
 *    diz o que a loja OFERECE depois das outras chaves: liberacao da
 *    plataforma, conta de recebimento vinculada, chave publica do cartao.
 *
 * Ligado aqui e oferecido la = ativo. Ligado aqui e ausente la = aguardando
 * liberacao (a outra chave ainda esta fechada). Desligado aqui = desligado,
 * qualquer que seja a outra chave. Sem leitura publica nao ha afirmacao:
 * loja fora do ar e leitura que falhou tem estados proprios, e NUNCA viram
 * "ativo" nem "aguardando" por deducao.
 *
 * Pura e sem React de proposito: o redesenho da aba reaproveita o mesmo
 * juizo, e o teste prova a tabela inteira sem montar tela.
 */

/** Formas de pagamento que a loja publica pode oferecer. Lista fechada. */
export const STOREFRONT_PAYMENT_METHODS = [
  "onlinePix",
  "onlineCard",
  "voucher",
  "cashOnDelivery",
  "cardOnDelivery",
  "pixOnDelivery",
] as const;
export type StorefrontPaymentMethod =
  (typeof STOREFRONT_PAYMENT_METHODS)[number];

/**
 * - `active`: ligada na filial E oferecida pela loja publicada.
 * - `off`: desligada na filial.
 * - `pending`: ligada na filial, mas a loja publicada ainda nao oferece
 *   (liberacao da plataforma ou conta de recebimento pendente).
 * - `unpublished`: ligada, mas a loja esta fora do ar — nada e oferecido.
 * - `unverified`: ligada, e a leitura publica ainda nao respondeu (carregando,
 *   falhou, ou uma API anterior que nao publica o campo).
 * - `blocked`: ligada, mas a loja publicada recusa TODO pedido agora — a
 *   filial exige Pix antes do pedido e o Pix esta desligado na plataforma
 *   (`onlinePayment.unavailable`). Nenhuma forma aparece para o cliente, e a
 *   loja nao recebe pedido nenhum (revisao de pagamento da R1+R2, M-A: a aba
 *   dizia "Ativo na loja" em dinheiro e cartao na porta enquanto isso).
 */
export const STOREFRONT_PAYMENT_STATES = [
  "active",
  "off",
  "pending",
  "unpublished",
  "unverified",
  "blocked",
] as const;
export type StorefrontPaymentState =
  (typeof STOREFRONT_PAYMENT_STATES)[number];

type PaymentConfig = Pick<
  StorefrontConfig,
  | "enabled"
  | "slug"
  | "onlinePixMode"
  | "acceptsOnlineCard"
  | "acceptsVoucher"
  | "acceptsCashOnDelivery"
  | "acceptsCardOnDelivery"
  | "acceptsPixOnDelivery"
>;
type PublishedPayment = Pick<
  StorefrontPublishedState,
  "onlinePayment" | "onDeliveryPayment"
>;

function intended(config: PaymentConfig, method: StorefrontPaymentMethod) {
  switch (method) {
    case "onlinePix":
      return config.onlinePixMode !== "DISABLED";
    case "onlineCard":
      return config.acceptsOnlineCard;
    case "voucher":
      return config.acceptsVoucher;
    case "cashOnDelivery":
      return config.acceptsCashOnDelivery;
    case "cardOnDelivery":
      return config.acceptsCardOnDelivery;
    case "pixOnDelivery":
      return config.acceptsPixOnDelivery;
  }
}

/** `undefined` = a projecao nao diz (campo ausente): nao se deduz nada. */
function offered(
  published: PublishedPayment,
  method: StorefrontPaymentMethod,
): boolean | undefined {
  const online = published.onlinePayment;
  const door = published.onDeliveryPayment;
  const flag = (value: unknown) =>
    typeof value === "boolean" ? value : undefined;
  switch (method) {
    case "onlinePix":
      return online?.pix === "offered" || online?.pix === "required"
        ? true
        : online?.pix === "disabled"
          ? false
          : undefined;
    case "onlineCard":
      // `card: null` e contrato do servidor: liberacao fechada = DESLIGADO.
      // Chave ausente (API anterior) nao e a mesma coisa e nao vira "false".
      if (!online || !("card" in online)) return undefined;
      return online.card?.mode === "offered";
    case "voucher":
      return flag(door?.voucher);
    case "cashOnDelivery":
      return flag(door?.cash);
    case "cardOnDelivery":
      return flag(door?.card);
    case "pixOnDelivery":
      return flag(door?.pix);
  }
}

/**
 * `predatesSave`: a leitura publica e ANTERIOR a ultima gravacao que mexeu em
 * pagamento (o painel a invalida a cada gravacao). Logo depois de LIGAR uma
 * forma, a leitura velha ainda diz "nao oferece", e afirmar "aguardando
 * liberacao" nesse meio segundo seria acusar uma parede que talvez nem
 * exista. Enquanto a leitura nova nao chega, "pendente" vira "nao conferido";
 * "ativo" continua ativo (a loja ja o oferecia).
 *
 * Nao e "esta buscando": a releitura de rotina (foco da janela, `staleTime`)
 * nao muda nada do que foi gravado, e trocar o selo a cada foco faria o motivo
 * piscar e o paginador da aba reempacotar a pagina debaixo do dono.
 */
export type StorefrontPaymentReading = { predatesSave?: boolean };

/**
 * As chaves da configuracao que mudam o selo. Gravar qualquer uma delas deixa
 * a leitura publica anterior velha para este juizo; gravar o resto, nao.
 */
export const STOREFRONT_PAYMENT_CONFIG_KEYS = [
  "enabled",
  "slug",
  "onlinePixMode",
  "acceptsOnlineCard",
  "acceptsVoucher",
  "acceptsCashOnDelivery",
  "acceptsCardOnDelivery",
  "acceptsPixOnDelivery",
] as const satisfies readonly (keyof PaymentConfig)[];

export function touchesStorefrontPayment(patch: object): boolean {
  return STOREFRONT_PAYMENT_CONFIG_KEYS.some((key) => key in patch);
}

export function storefrontPaymentState(
  method: StorefrontPaymentMethod,
  config: PaymentConfig,
  published: PublishedPayment | null | undefined,
  reading: StorefrontPaymentReading = {},
): StorefrontPaymentState {
  if (!intended(config, method)) return "off";
  if (!config.enabled || !config.slug) return "unpublished";
  if (!published) return "unverified";
  // A loja publicada recusa TODO pedido (Pix exigido com o Pix da plataforma
  // desligado): nenhuma forma ligada esta "ativa", por mais que o servidor
  // ainda liste as da porta — o cliente nao ve forma nenhuma.
  if (published.onlinePayment?.unavailable === true) return "blocked";
  const live = offered(published, method);
  if (live === undefined) return "unverified";
  if (live) return "active";
  return reading.predatesSave ? "unverified" : "pending";
}

/** A tabela inteira de uma vez, na ordem fixa de `STOREFRONT_PAYMENT_METHODS`. */
export function storefrontPaymentStates(
  config: PaymentConfig,
  published: PublishedPayment | null | undefined,
  reading: StorefrontPaymentReading = {},
): Record<StorefrontPaymentMethod, StorefrontPaymentState> {
  return Object.fromEntries(
    STOREFRONT_PAYMENT_METHODS.map((method) => [
      method,
      storefrontPaymentState(method, config, published, reading),
    ]),
  ) as Record<StorefrontPaymentMethod, StorefrontPaymentState>;
}
