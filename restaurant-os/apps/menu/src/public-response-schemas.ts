import {
  MAX_MONEY_INPUT_CENTS,
  MAX_PUBLIC_ORDER_CENTS,
  parseExplicitInstant,
} from "@restaurant-os/money-core";
import type {
  CancelOrderResult,
  MenuCategory,
  OnlineCharge,
  PlaceOrderResult,
  PublicStoreStatus,
  Quote,
  Store,
  TrackedOrder,
} from "./api";
import type { RuntimeSchema } from "./http-contract";
import { productGalleryImageUrl } from "./state/product-media.ts";

type JsonRecord = Record<string, unknown>;

function record(value: unknown, label: string): JsonRecord {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${label}:object`);
  }
  return value as JsonRecord;
}

function exactKeys(
  value: JsonRecord,
  allowed: readonly string[],
  label: string,
): void {
  const actual = Object.keys(value).sort();
  const expected = [...allowed].sort();
  if (
    actual.length !== expected.length ||
    actual.some((key, index) => key !== expected[index])
  ) {
    throw new Error(`${label}:keys`);
  }
}

// Para contratos que ganham campo novo do lado do servidor: o campo entra como
// OPCIONAL aqui, senao a vitrine publicada antes da API (ou depois de um
// rollback dela) rejeita a resposta inteira e o acompanhamento morre — foi
// exatamente o que `awaitingPayment` causou em producao. Chave fora das duas
// listas continua derrubando o parse, como em `exactKeys`.
function allowedKeys(
  value: JsonRecord,
  required: readonly string[],
  optional: readonly string[],
  label: string,
): void {
  const allowed = new Set<string>([...required, ...optional]);
  const actual = Object.keys(value);
  if (
    actual.some((key) => !allowed.has(key)) ||
    required.some((key) => !actual.includes(key))
  ) {
    throw new Error(`${label}:keys`);
  }
}

function array(value: unknown, label: string): unknown[] {
  if (!Array.isArray(value)) throw new Error(`${label}:array`);
  return value;
}

function string(value: unknown, label: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`${label}:string`);
  }
  return value;
}

function plainString(value: unknown, label: string): string {
  if (typeof value !== "string") throw new Error(`${label}:string`);
  return value;
}

function boolean(value: unknown, label: string): boolean {
  if (typeof value !== "boolean") throw new Error(`${label}:boolean`);
  return value;
}

function finiteNumber(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`${label}:number`);
  }
  return value;
}

function nonNegativeInteger(value: unknown, label: string): number {
  const parsed = finiteNumber(value, label);
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    throw new Error(`${label}:non-negative-integer`);
  }
  return parsed;
}

function moneyCents(
  value: unknown,
  label: string,
  maxCents = MAX_PUBLIC_ORDER_CENTS,
): number {
  const parsed = nonNegativeInteger(value, label);
  if (parsed > maxCents) throw new Error(`${label}:money-out-of-range`);
  return parsed;
}

function nullableString(value: unknown, label: string): void {
  if (value !== null && value !== undefined && typeof value !== "string") {
    throw new Error(`${label}:nullable-string`);
  }
}

function optionalNonNegativeInteger(value: unknown, label: string): void {
  if (value !== null && value !== undefined) nonNegativeInteger(value, label);
}

function timestamp(value: unknown, label: string): string {
  const parsed = string(value, label);
  try {
    parseExplicitInstant(parsed);
  } catch {
    throw new Error(`${label}:timestamp`);
  }
  return parsed;
}


function requiredNullableString(value: unknown, label: string): void {
  if (value !== null && typeof value !== "string") {
    throw new Error(`${label}:nullable-string`);
  }
}

function enumValue(
  value: unknown,
  allowed: readonly string[],
  label: string,
): string {
  if (typeof value !== "string" || !allowed.includes(value)) {
    throw new Error(`${label}:enum`);
  }
  return value;
}

function validateOnlineCharge(value: unknown, label: string): OnlineCharge {
  const charge = record(value, label);
  string(charge.chargeId, `${label}.chargeId`);
  string(charge.qrCodeText, `${label}.qrCodeText`);
  nullableString(charge.qrCodeImageUrl, `${label}.qrCodeImageUrl`);
  timestamp(charge.expiresAt, `${label}.expiresAt`);
  return value as OnlineCharge;
}

function validateCoupon(value: unknown, label: string): void {
  if (value === null || value === undefined) return;
  const coupon = record(value, label);
  boolean(coupon.applied, `${label}.applied`);
  nullableString(coupon.code, `${label}.code`);
  moneyCents(coupon.discountCents, `${label}.discountCents`);
  if (coupon.rule !== null) {
    const rule = record(coupon.rule, `${label}.rule`);
    enumValue(
      rule.type,
      ["PERCENT", "FIXED", "FREE_SHIPPING"],
      `${label}.rule.type`,
    );
    optionalNonNegativeInteger(rule.percentOff, `${label}.rule.percentOff`);
    if (rule.amountOffCents !== null && rule.amountOffCents !== undefined) {
      moneyCents(rule.amountOffCents, `${label}.rule.amountOffCents`);
    }
    moneyCents(rule.minSubtotalCents, `${label}.rule.minSubtotalCents`);
  }
}

function validateMenuCategory(value: unknown, index: number): MenuCategory {
  const category = record(value, `categories[${index}]`);
  string(category.id, `categories[${index}].id`);
  string(category.name, `categories[${index}].name`);
  /*
   * A COLEÇÃO EM DESTAQUE — "Mais pedidos", "Combos" — antes das categorias
   * comuns. O servidor já entrega as destacadas PRIMEIRO no array, porque neste
   * payload a ordem do array é o contrato; esta bandeira serve para a tela poder
   * dar a elas outra aparência, não outra posição.
   *
   * Opcional para tolerar API anterior a esta frente. Validar o tipo quando o
   * campo vem é o que impede um `featured: "sim"` de virar uma seção destacada
   * por acidente — `validateMenuCategory` não usa `exactKeys`, então chave
   * desconhecida passa em silêncio e só o que é validado fica protegido.
   */
  if (category.featured !== null && category.featured !== undefined) {
    boolean(category.featured, `categories[${index}].featured`);
  }
  array(category.items, `categories[${index}].items`).forEach(
    (rawItem, itemIndex) => {
      const label = `categories[${index}].items[${itemIndex}]`;
      const item = record(rawItem, label);
      string(item.id, `${label}.id`);
      string(item.name, `${label}.name`);
      nullableString(item.description, `${label}.description`);
      nullableString(item.imageUrl, `${label}.imageUrl`);
      if (item.galleryImageUrls !== undefined) {
        const gallery = array(
          item.galleryImageUrls,
          `${label}.galleryImageUrls`,
        );
        const normalized = gallery.map(productGalleryImageUrl);
        if (
          gallery.length > 7 ||
          normalized.some((url) => !url) ||
          new Set(normalized).size !== gallery.length
        ) {
          throw new Error(`${label}.galleryImageUrls:invalid`);
        }
      }
      if (item.videoUrl !== undefined) {
        nullableString(item.videoUrl, `${label}.videoUrl`);
      }
      moneyCents(item.priceCents, `${label}.priceCents`);
      boolean(item.available, `${label}.available`);
      /*
       * OS TRÊS CAMPOS QUE A VITRINE PRECISA E O CARDÁPIO AINDA NÃO MANDA.
       *
       * `priceFromCents` é o que impede a mentira de preço: uma pizza cujo
       * tamanho é grupo obrigatório mostra o preço-base no card e o cliente
       * descobre o valor real dentro do modal. Quando ele chegar, o card passa a
       * dizer "a partir de".
       *
       * `prepMinutes` alimenta "prontos mais rápido"; `popularity`, "mais
       * pedidos". Todos opcionais e validados um a um: campo presente com tipo
       * errado continua sendo erro, campo ausente não.
       */
      optionalNonNegativeInteger(item.prepMinutes, `${label}.prepMinutes`);
      if (item.priceFromCents !== null && item.priceFromCents !== undefined) {
        moneyCents(item.priceFromCents, `${label}.priceFromCents`);
      }
      optionalNonNegativeInteger(item.popularity, `${label}.popularity`);
      array(item.modifierGroups, `${label}.modifierGroups`).forEach(
        (rawGroup, groupIndex) => {
          const groupLabel = `${label}.modifierGroups[${groupIndex}]`;
          const group = record(rawGroup, groupLabel);
          string(group.id, `${groupLabel}.id`);
          string(group.name, `${groupLabel}.name`);
          nullableString(group.description, `${groupLabel}.description`);
          nonNegativeInteger(group.minSelected, `${groupLabel}.minSelected`);
          nonNegativeInteger(group.maxSelected, `${groupLabel}.maxSelected`);
          boolean(group.required, `${groupLabel}.required`);
          string(group.rule, `${groupLabel}.rule`);
          array(group.options, `${groupLabel}.options`).forEach(
            (rawOption, optionIndex) => {
              const optionLabel = `${groupLabel}.options[${optionIndex}]`;
              const option = record(rawOption, optionLabel);
              string(option.id, `${optionLabel}.id`);
              string(option.name, `${optionLabel}.name`);
              moneyCents(
                option.priceCents,
                `${optionLabel}.priceCents`,
              );
              boolean(option.available, `${optionLabel}.available`);
            },
          );
        },
      );
    },
  );
  return value as MenuCategory;
}

/**
 * A SESSAO DE CARRINHO, agora numa rota propria.
 *
 * Ate 02/09/2026 ela viajava dentro do cabecalho da loja, e era ela que
 * tornava aquele corpo incacheavel (PUB-02): token assinado novo a cada
 * chamada e resposta cacheavel sao incompativeis por construcao. Corpo de UM
 * campo — `exactKeys`, e nao `allowedKeys`, porque aqui nao ha compatibilidade
 * a preservar: a rota nasce hoje, e campo novo numa resposta que so carrega
 * segredo de sessao merece falhar alto em vez de passar em silencio.
 *
 * `null` e legitimo: o servidor pode deixar de emitir (chave ausente,
 * modalidade desligada) e a loja cota sem sessao — o caminho que ele tolera e
 * conta.
 */
export const sessionResponseV1: RuntimeSchema<{
  cartSession: string | null;
}> = Object.freeze({
  id: "public.session.response.v1",
  parse(value: unknown) {
    const session = record(value, "session");
    exactKeys(session, ["cartSession"], "session");
    nullableString(session.cartSession, "session.cartSession");
    return session as { cartSession: string | null };
  },
});

export const storeResponseV1: RuntimeSchema<Store> = Object.freeze({
  id: "public.store.response.v1",
  parse(value: unknown): Store {
    const store = record(value, "store");
    string(store.name, "store.name");
    string(store.slug, "store.slug");
    string(store.currency, "store.currency");
    string(store.locale, "store.locale");
    nullableString(store.logoUrl, "store.logoUrl");
    nullableString(store.accentColor, "store.accentColor");
    /*
     * O TEMA da loja — claro, escuro ou o do aparelho.
     *
     * Opcional porque a loja pode estar apontando para uma API anterior a esta
     * frente (rollback, deploy pela metade); ali o campo não vem e
     * `resolveTheme` cai no claro.
     *
     * NÃO é preciso aceitá-lo para o servidor poder mandá-lo: `storeResponseV1`
     * valida campo a campo e só `statusResponseV1`, `cancelResponseV1` e
     * `trackedOrderResponseV1` chamam `exactKeys`. Chave desconhecida aqui passa
     * em silêncio. O que esta linha garante é o oposto: se o campo VIER, ele tem
     * de ser texto — um `theme: 42` é defeito de servidor e vira erro de
     * contrato em vez de virar `data-theme="42"` no `<html>`.
     *
     * O valor não é restringido a um enum porque quem decide o que fazer com um
     * tema desconhecido é `resolveTheme`, que cai no claro — o estado seguro.
     * Recusar aqui transformaria "tema que este bundle ainda não conhece" em
     * "loja fora do ar".
     */
    if (store.theme !== null && store.theme !== undefined) {
      string(store.theme, "store.theme");
    }
    nullableString(store.notice, "store.notice");
    nullableString(store.coverUrl, "store.coverUrl");
    nullableString(store.description, "store.description");
    nullableString(store.addressLabel, "store.addressLabel");
    nullableString(store.contactPhone, "store.contactPhone");
    string(store.timezone, "store.timezone");
    // Valida o trio autoritativo no mesmo Intl que o Money Core usa. Um valor
    // inválido não pode cair silenciosamente no locale/fuso do aparelho.
    new Intl.NumberFormat(store.locale as string, {
      style: "currency",
      currency: store.currency as string,
    }).format(0);
    new Intl.DateTimeFormat(store.locale as string, {
      timeZone: store.timezone as string,
    }).format(0);
    moneyCents(store.minOrderCents, "store.minOrderCents");
    moneyCents(
      store.maxChangeCents,
      "store.maxChangeCents",
      MAX_MONEY_INPUT_CENTS,
    );
    if (store.maxOrderCents !== null && store.maxOrderCents !== undefined) {
      moneyCents(store.maxOrderCents, "store.maxOrderCents");
    }
    if (store.pickupMaxChangeCents !== undefined) {
      moneyCents(store.pickupMaxChangeCents, "store.pickupMaxChangeCents", MAX_MONEY_INPUT_CENTS);
    }
    optionalNonNegativeInteger(store.maxItems, "store.maxItems");
    const prep = record(store.prepMinutes, "store.prepMinutes");
    nonNegativeInteger(prep.min, "store.prepMinutes.min");
    nonNegativeInteger(prep.max, "store.prepMinutes.max");
    const fulfillment = record(store.fulfillment, "store.fulfillment");
    boolean(fulfillment.pickup, "store.fulfillment.pickup");
    boolean(fulfillment.delivery, "store.fulfillment.delivery");
    const capabilities = record(store.capabilities, "store.capabilities");
    boolean(capabilities.coupon, "store.capabilities.coupon");
    boolean(capabilities.addressMap, "store.capabilities.addressMap");
    /*
     * SO VALIDADO SE VIER. Desde 02/09/2026 a sessao mora em
     * `GET /s/:slug/session` e este corpo nao a traz mais; a linha continua
     * aqui porque a loja publicada pode estar falando com uma API anterior
     * (rollback, deploy pela metade), e ali o campo ainda chega.
     */
    nullableString(store.cartSession, "store.cartSession");
    if (store.onlinePayment !== null && store.onlinePayment !== undefined) {
      const payment = record(store.onlinePayment, "store.onlinePayment");
      for (const field of ["prepaymentRequired", "unavailable"] as const) {
        if (payment[field] !== undefined) boolean(payment[field], `store.onlinePayment.${field}`);
      }
      enumValue(
        payment.pix,
        ["disabled", "offered", "required"],
        "store.onlinePayment.pix",
      );
      moneyCents(
        payment.requiredAboveCents,
        "store.onlinePayment.requiredAboveCents",
      );
      /*
       * CARTAO ONLINE — validado so quando VEM, pelo mesmo motivo do bloco
       * inteiro acima: hoje a capability `PUBLIC_CARD_ONLINE` esta fechada
       * (BLK-CARD-001) e nenhuma API publica este objeto. Recusar a resposta
       * inteira por causa dele derrubaria a loja para todo mundo.
       *
       * `publicKey` e `provider` sao nulaveis e nao `string`: vazio e um valor
       * legitimo do servidor ("liguei o modo mas a filial ainda nao vinculou
       * conta"), e quem transforma isso em "nao oferecer" e a politica, nao o
       * parser. Recusar aqui trocaria uma opcao ausente por uma loja que nao
       * abre.
       *
       * `provider` NAO E UM ENUM AQUI, e isso e deliberado. Um enum fechado
       * derrubaria a loja inteira no dia em que o servidor publicasse um
       * trilho novo — cardapio, precos e Pix junto, por causa de um campo que
       * so decide se um formulario aparece. O parser aceita a string; quem
       * fecha a porta e `onlineCardPolicy`, que so reconhece `mercadopago`.
       *
       * `threeDSecure` deixou de ser exigido e `threeDSecureSession` saiu:
       * eram a forma do trilho anterior (sessao pedida ANTES da cifra), e no
       * Mercado Pago o desafio volta na resposta da cobranca. Exigir aqui um
       * campo que o servidor novo nao publica mais seria uma loja que nao abre
       * por causa de um vestigio.
       */
      if (payment.card !== null && payment.card !== undefined) {
        const card = record(payment.card, "store.onlinePayment.card");
        enumValue(
          card.mode,
          ["disabled", "offered"],
          "store.onlinePayment.card.mode",
        );
        nullableString(card.provider, "store.onlinePayment.card.provider");
        nullableString(card.publicKey, "store.onlinePayment.card.publicKey");
        nonNegativeInteger(
          card.maxInstallments,
          "store.onlinePayment.card.maxInstallments",
        );
        moneyCents(
          card.minInstallmentCents,
          "store.onlinePayment.card.minInstallmentCents",
        );
        if (card.threeDSecure !== null && card.threeDSecure !== undefined) {
          enumValue(
            card.threeDSecure,
            ["off", "required"],
            "store.onlinePayment.card.threeDSecure",
          );
        }
        if (card.environment !== null && card.environment !== undefined) {
          enumValue(
            card.environment,
            ["sandbox", "production"],
            "store.onlinePayment.card.environment",
          );
        }
      }
    }
    // Ausente = API mais velha que esta tela. A tela trata como desligado, que
    // e o comportamento de sempre; recusar a resposta inteira aqui derrubaria
    // a loja num rollback parcial por causa de uma forma de pagamento a menos.
    if (
      store.onDeliveryPayment !== null &&
      store.onDeliveryPayment !== undefined
    ) {
      const onDelivery = record(
        store.onDeliveryPayment,
        "store.onDeliveryPayment",
      );
      boolean(onDelivery.voucher, "store.onDeliveryPayment.voucher");
      /*
       * OS TRES CLASSICOS SAO OPCIONAIS, e ausentes por um motivo real: contra
       * uma API anterior a esta frente eles nao vem, e naquele mundo a loja
       * aceita as tres. Exigi-los aqui derrubaria a vitrine inteira num deploy
       * em que ela subisse antes da API — e derrubaria por causa de tres
       * campos cuja ausencia a tela ja sabe interpretar.
       *
       * Quando VEM, o tipo e conferido: um `"false"` em texto viraria
       * verdadeiro no `if` da tela e ofereceria dinheiro numa loja so-online.
       */
      for (const forma of ["cash", "card", "pix"] as const) {
        if (onDelivery[forma] !== undefined) {
          boolean(onDelivery[forma], `store.onDeliveryPayment.${forma}`);
        }
      }
    }
    // Mesma regra: ausente = API mais velha, e o comportamento de sempre e o
    // pedido chegar a loja na hora.
    if (store.paymentFirst !== undefined) {
      boolean(store.paymentFirst, "store.paymentFirst");
    }
    return value as Store;
  },
});

export const menuResponseV1: RuntimeSchema<{
  etag: string;
  categories: MenuCategory[];
}> = Object.freeze({
  id: "public.menu.response.v1",
  parse(value) {
    const menu = record(value, "menu");
    string(menu.etag, "menu.etag");
    array(menu.categories, "menu.categories").forEach(validateMenuCategory);
    return value as { etag: string; categories: MenuCategory[] };
  },
});

export const statusResponseV1: RuntimeSchema<PublicStoreStatus> = Object.freeze(
  {
    id: "public.status.response.v1",
    parse(value) {
      const status = record(value, "status");
      exactKeys(
        status,
        ["open", "reason", "nextOpenAt", "serverNow", "staleAfter"],
        "status",
      );
      boolean(status.open, "status.open");
      requiredNullableString(status.reason, "status.reason");
      requiredNullableString(status.nextOpenAt, "status.nextOpenAt");
      if (status.nextOpenAt) timestamp(status.nextOpenAt, "status.nextOpenAt");
      timestamp(status.staleAfter, "status.staleAfter");
      timestamp(status.serverNow, "status.serverNow");
      return value as PublicStoreStatus;
    },
  },
);

export const quoteResponseV1: RuntimeSchema<Quote> = Object.freeze({
  id: "public.quote.response.v1",
  parse(value) {
    const quote = record(value, "quote");
    string(quote.quoteToken, "quote.quoteToken");
    const address = record(quote.address, "quote.address");
    for (const field of ["street", "district", "city", "state", "postalCode"]) {
      // Retirada nao possui endereco por contrato e devolve strings vazias.
      // Ainda exigimos o campo e seu tipo para distinguir isso de uma resposta
      // truncada ou de HTML convertido acidentalmente em objeto.
      plainString(address[field], `quote.address.${field}`);
    }
    if (quote.coordinate !== null) {
      const coordinate = record(quote.coordinate, "quote.coordinate");
      finiteNumber(coordinate.latitude, "quote.coordinate.latitude");
      finiteNumber(coordinate.longitude, "quote.coordinate.longitude");
    }
    const precision = record(quote.precision, "quote.precision");
    string(precision.source, "quote.precision.source");
    finiteNumber(precision.meters, "quote.precision.meters");
    boolean(precision.preciseEnough, "quote.precision.preciseEnough");
    const delivery = record(quote.delivery, "quote.delivery");
    boolean(delivery.withinRange, "quote.delivery.withinRange");
    moneyCents(delivery.feeCents, "quote.delivery.feeCents");
    nonNegativeInteger(
      delivery.distanceMeters,
      "quote.delivery.distanceMeters",
    );
    if (delivery.etaMinutes !== null) {
      nonNegativeInteger(delivery.etaMinutes, "quote.delivery.etaMinutes");
    }
    if (delivery.estimated !== undefined) {
      boolean(delivery.estimated, "quote.delivery.estimated");
    }
    validateCoupon(quote.coupon, "quote.coupon");
    if (quote.totals !== undefined) {
      const totals = record(quote.totals, "quote.totals");
      for (const field of [
        "subtotalCents",
        "feeCents",
        "discountCents",
        "totalCents",
      ]) {
        moneyCents(totals[field], `quote.totals.${field}`);
      }
    }
    return value as Quote;
  },
});

export const orderResponseV1: RuntimeSchema<PlaceOrderResult> = Object.freeze({
  id: "public.order.response.v1",
  parse(value) {
    const order = record(value, "order");
    string(order.trackingToken, "order.trackingToken");
    enumValue(
      order.status,
      [
        "PENDING_REVIEW",
        "ACCEPTED",
        "REJECTED",
        "EXPIRED",
        "CANCELLED_BY_CUSTOMER",
      ],
      "order.status",
    );
    moneyCents(order.totalCents, "order.totalCents");
    if (order.payment !== undefined && order.payment !== null) {
      validateOnlineCharge(order.payment, "order.payment");
    }
    if (order.scheduledFor !== undefined) {
      timestamp(order.scheduledFor, "order.scheduledFor");
    }
    /*
     * O DESAFIO DO EMISSOR — validado quando vem, ignorado quando nao vem.
     *
     * Ausente e o caso comum (a maioria dos cartoes nao abre desafio) e tambem
     * a API anterior a esta frente. Exigir aqui derrubaria todo pedido de toda
     * loja por um campo que quase nunca existe.
     *
     * `url` e conferido como TEXTO aqui; que ele seja https e conferido na
     * pagina do desafio, que e quem de fato navega. Duas guardas para a mesma
     * coisa em camadas diferentes: esta protege o contrato, aquela protege o
     * navegador.
     */
    if (order.cardChallenge !== undefined && order.cardChallenge !== null) {
      const desafio = record(order.cardChallenge, "order.cardChallenge");
      string(desafio.url, "order.cardChallenge.url");
      if (desafio.creq !== null) {
        string(desafio.creq, "order.cardChallenge.creq");
      }
    }
    return value as PlaceOrderResult;
  },
});

/**
 * O cancelamento devolve UM campo, e a lista de valores e fechada de proposito:
 * o 200 so existe quando a intencao de quem clicou ("nao quero mais este
 * pedido") ja esta satisfeita — cancelado por ele, recusado pela loja ou
 * expirado. `ACEITO` nunca chega aqui: vira 409 na fronteira, porque fingir
 * sucesso com a comida em preparo seria a mentira mais cara desta rota.
 */
export const cancelResponseV1: RuntimeSchema<CancelOrderResult> = Object.freeze(
  {
    id: "public.cancel.response.v1",
    parse(value) {
      const cancelled = record(value, "cancel");
      exactKeys(cancelled, ["status"], "cancel");
      enumValue(
        cancelled.status,
        ["CANCELADO", "RECUSADO", "EXPIRADO"],
        "cancel.status",
      );
      return value as CancelOrderResult;
    },
  },
);

export const trackedOrderResponseV1: RuntimeSchema<TrackedOrder> =
  Object.freeze({
    id: "public.tracked-order.response.v1",
    parse(value) {
      const tracked = record(value, "trackedOrder");
      allowedKeys(
        tracked,
        [
          "journeyStep",
          "fulfillment",
          "promisedWindow",
          "totalCents",
          "placedAt",
          "serverNow",
          "rejectReason",
          "paymentStatus",
        ],
        /*
         * OPCIONAIS, E A ORDEM DE DEPLOY DEPENDE DISSO.
         *
         * `paymentAction` (01/09/2026) e o copia-e-cola do Pix na resposta de
         * acompanhamento — o que faz o pedido sobreviver ao F5 e a troca de
         * aparelho. Ele entra aqui ANTES de a API passar a envia-lo, e a ordem
         * nao e detalhe: uma vitrine publicada sem a chave na lista rejeita a
         * RESPOSTA INTEIRA e o acompanhamento morre para quem esta com fome.
         * Foi exatamente o que `awaitingPayment` causou em producao, e e por
         * isso que este bloco existe.
         *
         * Na pratica: `apps/menu` sobe primeiro, a API depois. Os dois servicos
         * tem `watchPatterns` proprios na Railway, entao "subir junto" nao e
         * uma garantia — e a janela entre os dois builds e justamente quando o
         * cliente esta com o pedido na mao.
         */
        [
          "awaitingPayment",
          "displayCode",
          "scheduledFor",
          "paymentAction",
          "deliveryCode",
        ],
        "trackedOrder",
      );
      moneyCents(tracked.totalCents, "trackedOrder.totalCents");
      timestamp(tracked.placedAt, "trackedOrder.placedAt");
      timestamp(tracked.serverNow, "trackedOrder.serverNow");
      enumValue(
        tracked.fulfillment,
        ["PICKUP", "DELIVERY"],
        "trackedOrder.fulfillment",
      );
      enumValue(
        tracked.journeyStep,
        [
          "PENDING_REVIEW",
          "ACEITO",
          "EM_PREPARO",
          "PRONTO",
          "PRONTO_PARA_RETIRAR",
          "SAIU_PARA_ENTREGA",
          "ENTREGUE",
          "RECUSADO",
          "EXPIRADO",
          "CANCELADO",
        ],
        "trackedOrder.journeyStep",
      );
      if (tracked.promisedWindow !== null) {
        const promised = record(
          tracked.promisedWindow,
          "trackedOrder.promisedWindow",
        );
        timestamp(promised.from, "trackedOrder.promisedWindow.from");
        timestamp(promised.to, "trackedOrder.promisedWindow.to");
      }
      requiredNullableString(
        tracked.rejectReason,
        "trackedOrder.rejectReason",
      );
      if (tracked.paymentStatus !== null) {
        // A lista tem de ser a UNIAO INTEIRA que o servidor sabe emitir, e nao
        // a que esta tela sabe pintar: um valor de fora derruba a resposta
        // toda, o acompanhamento para de perguntar e o cliente fica olhando um
        // estado velho. `REFUND_PENDING` faltava aqui e custou exatamente
        // isso. O teste `payment-status-contract` guarda a igualdade das duas
        // pontas.
        enumValue(
          tracked.paymentStatus,
          ["PENDING", "PAID", "REFUND_PENDING", "EXPIRED", "REFUNDED"],
          "trackedOrder.paymentStatus",
        );
      }
      // Opcional pela mesma razao das tres formas da porta: uma API anterior a
      // esta frente nao manda o campo, e ausente significa "a loja ja recebeu",
      // que e o comportamento de sempre.
      if (tracked.awaitingPayment !== undefined) {
        boolean(tracked.awaitingPayment, "trackedOrder.awaitingPayment");
      }
      // O numero do balcao (Tela 03): opcional pela mesma razao, e nulo
      // enquanto o pedido interno nao existe.
      if (
        tracked.displayCode !== undefined &&
        tracked.displayCode !== null
      ) {
        string(tracked.displayCode, "trackedOrder.displayCode");
      }
      /*
       * O COPIA-E-COLA DA RETOMADA (01/09), pelas mesmas tres formas da porta:
       * API anterior nao manda (`undefined`), pedido sem nada a pagar manda
       * `null`, e o pedido retido manda o bloco.
       *
       * VALIDADO CAMPO A CAMPO, e nao aceito como objeto qualquer: esta tela
       * copia o texto para a area de transferencia e conta um relogio ate o
       * vencimento. Um `expiresAt` que nao e data vira "Invalid Date" ao lado
       * do dinheiro, e um `qrCodeText` que nao e string vira um botao de copiar
       * que entrega `[object Object]` para o aplicativo do banco.
       */
      if (
        tracked.paymentAction !== undefined &&
        tracked.paymentAction !== null
      ) {
        const acao = record(tracked.paymentAction, "trackedOrder.paymentAction");
        exactKeys(
          acao,
          ["qrCodeText", "qrCodeImageUrl", "expiresAt"],
          "trackedOrder.paymentAction",
        );
        string(acao.qrCodeText, "trackedOrder.paymentAction.qrCodeText");
        if (acao.qrCodeImageUrl !== null) {
          string(
            acao.qrCodeImageUrl,
            "trackedOrder.paymentAction.qrCodeImageUrl",
          );
        }
        timestamp(acao.expiresAt, "trackedOrder.paymentAction.expiresAt");
      }
      /*
       * O CODIGO DA PORTA, pelas mesmas tres formas da porta: API anterior a
       * esta frente nao manda (`undefined`), entrega sem codigo — ou com o
       * codigo ja gasto — manda `null`, e a entrega em rota manda a string.
       *
       * Validado como string e nada mais: o formato ("seis digitos") e regra do
       * servidor, e uma vitrine que exigisse `/^\d{6}$/` aqui rejeitaria a
       * RESPOSTA INTEIRA no dia em que a loja passasse a sortear sete — o
       * acompanhamento morreria para quem esta esperando na porta por causa de
       * um digito. A tela desenha o que vier; quem confere e o servidor.
       */
      if (tracked.deliveryCode !== undefined && tracked.deliveryCode !== null) {
        string(tracked.deliveryCode, "trackedOrder.deliveryCode");
      }
      /*
       * A HORA AGENDADA (29/08), opcional pelas mesmas tres formas da porta:
       * API anterior nao manda (`undefined`), pedido para agora manda `null`, e
       * o agendado manda o instante.
       *
       * VALIDADA COMO TIMESTAMP quando existe, e nao aceita como string
       * qualquer: esta tela FORMATA o valor com fuso e locale. Um texto que nao
       * e data vira "Invalid Date" no lugar mais visivel da confirmacao — o
       * numero gigante do hero — e o cliente le lixo sobre o proprio pedido.
       */
      if (
        tracked.scheduledFor !== undefined &&
        tracked.scheduledFor !== null
      ) {
        timestamp(tracked.scheduledFor, "trackedOrder.scheduledFor");
      }
      return value as TrackedOrder;
    },
  });
