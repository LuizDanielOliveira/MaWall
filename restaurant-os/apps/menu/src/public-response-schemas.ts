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

/*
 * Detailed field paths are useful in development and direct Node tests.
 * publicRequest reports only the schema id, so production keeps the validator
 * code and drops diagnostic labels at build time. Validation itself is identical.
 * The paymentStatus and acao-exactKeys frozen blocks remain byte-for-byte intact.
 */
const DIAGNOSTICS = import.meta.env?.DEV !== false;

function record(value: unknown, label: string): JsonRecord {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(DIAGNOSTICS ? `${label}:object` : "object");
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
    throw new Error(DIAGNOSTICS ? `${label}:keys` : "keys");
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
    throw new Error(DIAGNOSTICS ? `${label}:keys` : "keys");
  }
}

function array(value: unknown, label: string): unknown[] {
  if (!Array.isArray(value)) throw new Error(DIAGNOSTICS ? `${label}:array` : "array");
  return value;
}

function string(value: unknown, label: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(DIAGNOSTICS ? `${label}:string` : "string");
  }
  return value;
}

function plainString(value: unknown, label: string): string {
  if (typeof value !== "string") throw new Error(DIAGNOSTICS ? `${label}:string` : "string");
  return value;
}

function boolean(value: unknown, label: string): boolean {
  if (typeof value !== "boolean") throw new Error(DIAGNOSTICS ? `${label}:boolean` : "boolean");
  return value;
}

function finiteNumber(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(DIAGNOSTICS ? `${label}:number` : "number");
  }
  return value;
}

function nonNegativeInteger(value: unknown, label: string): number {
  const parsed = finiteNumber(value, label);
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    throw new Error(DIAGNOSTICS ? `${label}:non-negative-integer` : "non-negative-integer");
  }
  return parsed;
}

function moneyCents(
  value: unknown,
  label: string,
  maxCents = MAX_PUBLIC_ORDER_CENTS,
): number {
  const parsed = nonNegativeInteger(value, label);
  if (parsed > maxCents) throw new Error(DIAGNOSTICS ? `${label}:money-out-of-range` : "money-out-of-range");
  return parsed;
}

function nullableString(value: unknown, label: string): void {
  if (value !== null && value !== undefined && typeof value !== "string") {
    throw new Error(DIAGNOSTICS ? `${label}:nullable-string` : "nullable-string");
  }
}

function optionalNonNegativeInteger(value: unknown, label: string): void {
  if (value !== null && value !== undefined) nonNegativeInteger(value, label);
}

/*
 * OS TRES VALIDADORES "SO SE VIER" DA LOJA APP v5 (29/09/2026). A regra e a
 * de sempre neste arquivo — ausente ou `null` passa, presente com tipo errado
 * derruba o parse — escrita uma vez em vez de vinte `if`s.
 */
function optionalBoolean(value: unknown, label: string): void {
  if (value !== null && value !== undefined) boolean(value, label);
}

function optionalFiniteNumber(value: unknown, label: string): void {
  if (value !== null && value !== undefined) finiteNumber(value, label);
}

function optionalStringArray(value: unknown, label: string): void {
  if (value === null || value === undefined) return;
  array(value, label).forEach((item, index) => string(item, `${label}[${index}]`));
}

function timestamp(value: unknown, label: string): string {
  const parsed = string(value, label);
  try {
    parseExplicitInstant(parsed);
  } catch {
    throw new Error(DIAGNOSTICS ? `${label}:timestamp` : "timestamp");
  }
  return parsed;
}


function requiredNullableString(value: unknown, label: string): void {
  if (value !== null && typeof value !== "string") {
    throw new Error(DIAGNOSTICS ? `${label}:nullable-string` : "nullable-string");
  }
}

function enumValue(
  value: unknown,
  allowed: readonly string[],
  label: string,
): string {
  if (typeof value !== "string" || !allowed.includes(value)) {
    throw new Error(DIAGNOSTICS ? `${label}:enum` : "enum");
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
  // O piso da recusa (c7) e cosmetico: um valor torto vira "sem piso" (a frase
  // de sempre), nunca uma cotacao recusada inteira por causa de uma frase.
  if (coupon.minSubtotalCents !== undefined && !(Number.isSafeInteger(coupon.minSubtotalCents) && (coupon.minSubtotalCents as number) >= 0)) delete coupon.minSubtotalCents;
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
    if (rule.rewardProductId !== undefined) string(rule.rewardProductId, `${label}.rule.rewardProductId`);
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
  // Loja App v5: a linha sob o titulo. Mesmas tres formas da porta.
  nullableString(category.note, `categories[${index}].note`);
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
          throw new Error(DIAGNOSTICS ? `${label}.galleryImageUrls:invalid` : "invalid");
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
      /*
       * LOJA APP v5 (29/09/2026): os selos do card e o montador. Opcionais
       * e validados so quando vem — `tags: "vegano"` (texto em vez de lista)
       * e `isNew: "sim"` sao defeito de servidor e nao viram selo por
       * acidente; `builderKind` e texto porque quem decide o que fazer com um
       * valor desconhecido e a tela (cai no configurador de sempre).
       */
      optionalStringArray(item.tags, `${label}.tags`);
      optionalBoolean(item.isNew, `${label}.isNew`);
      nullableString(item.builderKind, `${label}.builderKind`);
      // Loja publica 2.0: preco de antes e selo "Mais pedido", so se vierem.
      if (item.compareAtCents != null) moneyCents(item.compareAtCents, `${label}.compareAtCents`);
      optionalBoolean(item.popular, `${label}.popular`);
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
          // Loja App v5 (D6): como o grupo precifica. Texto, nao enum — um
          // modo que este bundle nao conhece cai em SUM na tela, e o total
          // continua sendo do servidor.
          nullableString(group.pricingMode, `${groupLabel}.pricingMode`);
          if (group.builderRole != null && (typeof group.builderRole !== 'string' || !['STANDARD', 'SIZE', 'HALVES'].includes(group.builderRole))) {
            throw new Error(DIAGNOSTICS ? `${groupLabel}.builderRole:invalid` : "invalid");
          }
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
              if (option.priceMultiplierBps !== undefined && (!Number.isInteger(option.priceMultiplierBps) || (option.priceMultiplierBps as number) < 2500 || (option.priceMultiplierBps as number) > 100000)) {
                throw new Error(DIAGNOSTICS ? `${optionLabel}.priceMultiplierBps:invalid` : "invalid");
              }
              // Loja App v5 (D22): a foto da opcao no montador.
              nullableString(option.imageUrl, `${optionLabel}.imageUrl`);
              // O que vem no sabor; API anterior nao manda.
              nullableString(option.description, `${optionLabel}.description`);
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
    nullableString(session.cartSession, "cartSession");
    return session as { cartSession: string | null };
  },
});

export const storeResponseV1: RuntimeSchema<Store> = Object.freeze({
  id: "public.store.response.v1",
  parse(value: unknown): Store {
    const store = record(value, "store");
    if (store.captcha !== undefined && store.captcha !== null) {
      const captcha = record(store.captcha, "captcha");
      exactKeys(captcha, ["provider", "siteKey"], "captcha");
      if (captcha.provider !== "turnstile" && captcha.provider !== "recaptcha") throw new TypeError("provider");
      string(captcha.siteKey, "siteKey");
      if (!/^[A-Za-z0-9_-]{1,200}$/.test(captcha.siteKey as string)) throw new TypeError("siteKey");
    }
    string(store.name, "name");
    string(store.slug, "slug");
    string(store.currency, "currency");
    string(store.locale, "locale");
    nullableString(store.logoUrl, "logoUrl");
    nullableString(store.accentColor, "accentColor");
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
      string(store.theme, "theme");
    }
    nullableString(store.notice, "notice");
    nullableString(store.coverUrl, "coverUrl");
    // Ponto focal da capa (c3): cosmetico. Fora de 0..100 vira "sem ponto"
    // (centro), nunca uma loja fora do ar por causa do recorte de uma foto.
    if (store.coverFocal != null) {
      const focal = store.coverFocal as { x?: unknown; y?: unknown };
      const percent = (value: unknown) => typeof value === "number" && value >= 0 && value <= 100;
      if (typeof focal !== "object" || !percent(focal.x) || !percent(focal.y)) store.coverFocal = null;
    }
    nullableString(store.description, "description");
    nullableString(store.addressLabel, "addressLabel");
    nullableString(store.contactPhone, "contactPhone");
    string(store.timezone, "timezone");
    // Valida o trio autoritativo no mesmo Intl que o Money Core usa. Um valor
    // inválido não pode cair silenciosamente no locale/fuso do aparelho.
    new Intl.NumberFormat(store.locale as string, {
      style: "currency",
      currency: store.currency as string,
    }).format(0);
    new Intl.DateTimeFormat(store.locale as string, {
      timeZone: store.timezone as string,
    }).format(0);
    moneyCents(store.minOrderCents, "minOrderCents");
    moneyCents(
      store.maxChangeCents,
      "maxChangeCents",
      MAX_MONEY_INPUT_CENTS,
    );
    if (store.maxOrderCents !== null && store.maxOrderCents !== undefined) {
      moneyCents(store.maxOrderCents, "maxOrderCents");
    }
    if (store.pickupMaxChangeCents !== undefined) {
      moneyCents(store.pickupMaxChangeCents, "pickupMaxChangeCents", MAX_MONEY_INPUT_CENTS);
    }
    optionalNonNegativeInteger(store.maxItems, "maxItems");
    const prep = record(store.prepMinutes, "prepMinutes");
    nonNegativeInteger(prep.min, "min");
    nonNegativeInteger(prep.max, "max");
    const fulfillment = record(store.fulfillment, "fulfillment");
    boolean(fulfillment.pickup, "pickup");
    boolean(fulfillment.delivery, "delivery");
    const capabilities = record(store.capabilities, "capabilities");
    boolean(capabilities.coupon, "coupon");
    boolean(capabilities.addressMap, "addressMap");
    /*
     * SO VALIDADO SE VIER. Desde 02/09/2026 a sessao mora em
     * `GET /s/:slug/session` e este corpo nao a traz mais; a linha continua
     * aqui porque a loja publicada pode estar falando com uma API anterior
     * (rollback, deploy pela metade), e ali o campo ainda chega.
     */
    nullableString(store.cartSession, "cartSession");
    if (store.onlinePayment !== null && store.onlinePayment !== undefined) {
      const payment = record(store.onlinePayment, "onlinePayment");
      for (const field of ["prepaymentRequired", "unavailable"] as const) {
        if (payment[field] !== undefined) boolean(payment[field], `store.onlinePayment.${field}`);
      }
      enumValue(
        payment.pix,
        ["disabled", "offered", "required"],
        "pix",
      );
      moneyCents(
        payment.requiredAboveCents,
        "requiredAboveCents",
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
        const card = record(payment.card, "card");
        enumValue(
          card.mode,
          ["disabled", "offered"],
          "mode",
        );
        nullableString(card.provider, "provider");
        nullableString(card.publicKey, "publicKey");
        nonNegativeInteger(
          card.maxInstallments,
          "maxInstallments",
        );
        moneyCents(
          card.minInstallmentCents,
          "minInstallmentCents",
        );
        if (card.threeDSecure !== null && card.threeDSecure !== undefined) {
          enumValue(
            card.threeDSecure,
            ["off", "required"],
            "threeDSecure",
          );
        }
        if (card.environment !== null && card.environment !== undefined) {
          enumValue(
            card.environment,
            ["sandbox", "production"],
            "environment",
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
        "onDeliveryPayment",
      );
      boolean(onDelivery.voucher, "voucher");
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
      boolean(store.paymentFirst, "paymentFirst");
    }
    /*
     * =====================================================================
     * LOJA APP v5 (29/09/2026, plano §3.2) — CADA CAMPO NOVO VALIDADO SO SE
     * VIER. Ausente ou `null` = desligado, e a Home abre como a de hoje; tipo
     * errado e defeito de servidor e derruba o parse, como sempre. Chave que
     * este bundle nao conhece continua passando (este schema nao usa
     * `exactKeys`). `publicStorePauseReason` NUNCA e publicado (S-22) — o
     * teste de contrato do servidor afirma isso em negativo.
     * =====================================================================
     */
    nullableString(store.tenantRef, "tenantRef");
    if (store.network !== null && store.network !== undefined) {
      string(record(store.network, "network").name, "name");
    }
    nullableString(store.branchLabel, "branchLabel");
    nullableString(store.tagline, "tagline");
    if (store.variants !== null && store.variants !== undefined) {
      const variants = record(store.variants, "variants");
      for (const screen of ["home", "product", "checkout"] as const) {
        nullableString(variants[screen], `store.variants.${screen}`);
      }
    }
    // O escopo do `fulfillment`/`capabilities` ja foi lido acima; aqui so as
    // chaves novas, opcionais, dos mesmos objetos.
    optionalBoolean(fulfillment.table, "table");
    optionalBoolean(store.requireCustomerAccountBeforePayment, "requireCustomerAccountBeforePayment");
    if (store.customerSessionTenantRefs !== undefined) {
      const refs = array(store.customerSessionTenantRefs, "customerSessionTenantRefs");
      if (refs.length > 8 || refs.some(ref => typeof ref !== 'string' || !/^[A-Za-z0-9_-]{22}$/.test(ref))) throw new TypeError('store.customerSessionTenantRefs');
    }
    for (const capability of [
      "customerLogin",
      "customerPasswordLogin",
      "customerOtpLogin",
      "reviews",
      "loyalty",
      "branches",
      "couponsList",
      "table",
      "couponConfirmation",
      "marketingAttribution",
      "fiscalReceipt",
    ] as const) {
      optionalBoolean(
        capabilities[capability],
        `store.capabilities.${capability}`,
      );
    }
    if (store.banners !== undefined) {
      array(store.banners, "banners").forEach((raw, index) => {
        const label = `store.banners[${index}]`;
        const banner = record(raw, label);
        string(banner.id, `${label}.id`);
        string(banner.title, `${label}.title`);
        string(banner.targetKind, `${label}.targetKind`);
        for (const field of [
          "eyebrow",
          "subtitle",
          "imageUrl",
          "gradientKey",
          "emoji",
          "targetRef",
        ] as const) {
          nullableString(banner[field], `${label}.${field}`);
        }
        optionalFiniteNumber(banner.focalX, `${label}.focalX`);
        optionalFiniteNumber(banner.focalY, `${label}.focalY`);
      });
    }
    if (store.stories !== undefined) {
      array(store.stories, "stories").forEach((raw, index) => {
        const label = `store.stories[${index}]`;
        const story = record(raw, label);
        string(story.id, `${label}.id`);
        string(story.label, `${label}.label`);
        string(story.targetKind, `${label}.targetKind`);
        for (const field of [
          "imageUrl",
          "gradientKey",
          "emoji",
          "targetRef",
        ] as const) {
          nullableString(story[field], `${label}.${field}`);
        }
      });
    }
    // `openingHours` (as janelas publicadas) nao e mais lido pela loja desde
    // que o seletor de horario saiu (R3, C9): a chave passa sem validacao, como
    // toda chave que este schema nao declara. Validar campo que ninguem le so
    // derrubaria a loja inteira por um defeito que nao muda nada na tela.
    if (store.location !== null && store.location !== undefined) {
      const location = record(store.location, "location");
      finiteNumber(location.latitude, "latitude");
      finiteNumber(location.longitude, "longitude");
    }
    if (store.rating !== null && store.rating !== undefined) {
      const rating = record(store.rating, "rating");
      finiteNumber(rating.average, "average");
      nonNegativeInteger(rating.count, "count");
    }
    if (store.loyalty !== null && store.loyalty !== undefined) {
      const loyalty = record(store.loyalty, "loyalty");
      string(loyalty.name, "name");
      finiteNumber(loyalty.pointsPerReal, "pointsPerReal");
      array(loyalty.levels, "levels").forEach((raw, index) => {
        const label = `store.loyalty.levels[${index}]`;
        const level = record(raw, label);
        string(level.name, `${label}.name`);
        nonNegativeInteger(level.minPoints, `${label}.minPoints`);
      });
    }
    if (store.schedule !== null && store.schedule !== undefined) {
      const schedule = record(store.schedule, "schedule");
      boolean(schedule.enabled, "enabled");
      nonNegativeInteger(schedule.minLeadMinutes, "minLeadMinutes");
      nonNegativeInteger(schedule.maxDays, "maxDays");
      nonNegativeInteger(schedule.slotMinutes, "slotMinutes");
    }
    if (store.delivery !== null && store.delivery !== undefined) {
      const delivery = record(store.delivery, "delivery");
      nonNegativeInteger(delivery.extraMinutes, "extraMinutes");
      if (delivery.freeAboveCents !== null && delivery.freeAboveCents !== undefined) {
        moneyCents(delivery.freeAboveCents, "freeAboveCents");
      }
    }
    optionalStringArray(store.upsellProductIds, "upsellProductIds");
    optionalNonNegativeInteger(store.newBadgeDays, "newBadgeDays");
    if (store.tracking !== null && store.tracking !== undefined) {
      const tracking = record(store.tracking, "tracking");
      for (const flag of ["showsItems", "showsCourier", "showsMap"] as const) {
        boolean(tracking[flag], `store.tracking.${flag}`);
      }
    }
    if (store.welcomeCoupon !== null && store.welcomeCoupon !== undefined) {
      const coupon = record(store.welcomeCoupon, "welcomeCoupon");
      string(coupon.code, "code");
      string(coupon.headline, "headline");
      optionalNonNegativeInteger(coupon.percentOff, "percentOff");
      if (coupon.amountOffCents !== null && coupon.amountOffCents !== undefined) {
        moneyCents(coupon.amountOffCents, "amountOffCents");
      }
      moneyCents(coupon.minSubtotalCents, "minSubtotalCents");
      if (coupon.endsAt !== null && coupon.endsAt !== undefined) {
        timestamp(coupon.endsAt, "endsAt");
      }
      boolean(coupon.firstOrderOnly, "firstOrderOnly");
    }
    /*
     * "EXIGIR CONTA" SO VALE COM UMA PORTA DE ENTRADA QUE FUNCIONE (achado X8,
     * contrato c6, 02/10/2026). Se o login da plataforma cair (capacidade
     * desligada, ou o CAPTCHA que o login exige fora do ar), a loja que exige
     * conta ficava com ZERO pedidos: a tela pedia uma conta que ninguem
     * conseguia abrir. O servidor passou a aceitar o pedido como visitante
     * nesse caso (e a avisar a loja); a tela faz o espelho, aqui na borda, para
     * que a casca, o fechamento e o envio leiam a MESMA resposta.
     *
     * A unica porta e a SENHA desde a onda R3: a entrada por SMS saiu da loja
     * (D-R3-1), e o servidor deixou de contar o codigo legado como porta
     * (`customerLoginAvailable`, store-account-requirement.ts). As duas pontas
     * mudaram juntas para nunca discordarem.
     */
    /*
     * LOJA PUBLICA 2.0: as outras lojas da filial. COSMETICO como o ponto
     * focal da capa: lista torta vira vazia e loja irma torta some, nunca
     * uma loja fora do ar por causa da folha "N cardapios". O slug passa
     * pelo mesmo alfabeto dos enderecos, porque vira link.
     */
    if (store.siblingBrands !== undefined) {
      store.siblingBrands = Array.isArray(store.siblingBrands)
        ? store.siblingBrands.filter((raw: unknown) => {
            const sibling = raw as JsonRecord | null;
            return (
              !!sibling &&
              typeof sibling.name === "string" && sibling.name.length > 0 &&
              typeof sibling.slug === "string" && /^[a-z0-9-]{1,80}$/.test(sibling.slug) &&
              (sibling.logoUrl == null || typeof sibling.logoUrl === "string") &&
              (sibling.tagline == null || typeof sibling.tagline === "string") &&
              typeof sibling.open === "boolean"
            );
          }).slice(0, 12)
        : [];
    }
    const capabilityRow = store.capabilities as { customerLogin?: unknown; customerPasswordLogin?: unknown };
    const captchaRow = store.captcha as { provider?: unknown } | null | undefined;
    if (store.requireCustomerAccountBeforePayment === true && !(capabilityRow.customerLogin === true && capabilityRow.customerPasswordLogin === true && captchaRow?.provider === "turnstile")) {
      store.requireCustomerAccountBeforePayment = false;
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
    string(menu.etag, "etag");
    array(menu.categories, "categories").forEach(validateMenuCategory);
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
      boolean(status.open, "open");
      requiredNullableString(status.reason, "reason");
      requiredNullableString(status.nextOpenAt, "nextOpenAt");
      if (status.nextOpenAt) timestamp(status.nextOpenAt, "nextOpenAt");
      timestamp(status.staleAfter, "staleAfter");
      timestamp(status.serverNow, "serverNow");
      return value as PublicStoreStatus;
    },
  },
);

export const quoteResponseV1: RuntimeSchema<Quote> = Object.freeze({
  id: "public.quote.response.v1",
  parse(value) {
    const quote = record(value, "quote");
    string(quote.quoteToken, "quoteToken");
    const address = record(quote.address, "address");
    for (const field of ["street", "district", "city", "state", "postalCode"]) {
      // Retirada nao possui endereco por contrato e devolve strings vazias.
      // Ainda exigimos o campo e seu tipo para distinguir isso de uma resposta
      // truncada ou de HTML convertido acidentalmente em objeto.
      plainString(address[field], `quote.address.${field}`);
    }
    if (quote.coordinate !== null) {
      const coordinate = record(quote.coordinate, "coordinate");
      finiteNumber(coordinate.latitude, "latitude");
      finiteNumber(coordinate.longitude, "longitude");
    }
    const precision = record(quote.precision, "precision");
    string(precision.source, "source");
    finiteNumber(precision.meters, "meters");
    boolean(precision.preciseEnough, "preciseEnough");
    const delivery = record(quote.delivery, "delivery");
    boolean(delivery.withinRange, "withinRange");
    moneyCents(delivery.feeCents, "feeCents");
    nonNegativeInteger(
      delivery.distanceMeters,
      "distanceMeters",
    );
    if (delivery.etaMinutes !== null) {
      nonNegativeInteger(delivery.etaMinutes, "etaMinutes");
    }
    if (delivery.estimated !== undefined) {
      boolean(delivery.estimated, "estimated");
    }
    validateCoupon(quote.coupon, "coupon");
    if (quote.totals !== undefined) {
      const totals = record(quote.totals, "totals");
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
    string(order.trackingToken, "trackingToken");
    enumValue(
      order.status,
      [
        "PENDING_REVIEW",
        "ACCEPTED",
        "REJECTED",
        "EXPIRED",
        "CANCELLED_BY_CUSTOMER",
      ],
      "status",
    );
    moneyCents(order.totalCents, "totalCents");
    if (order.payment !== undefined && order.payment !== null) {
      validateOnlineCharge(order.payment, "payment");
    }
    if (order.scheduledFor !== undefined) {
      timestamp(order.scheduledFor, "scheduledFor");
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
      const desafio = record(order.cardChallenge, "cardChallenge");
      string(desafio.url, "url");
      if (desafio.creq !== null) {
        string(desafio.creq, "creq");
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
        "status",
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
          /*
           * LOJA APP v5 (29/09/2026, plano §3.2 + D30): as onze chaves do
           * acompanhamento redesenhado entram AQUI PRIMEIRO, e a API so
           * passa a emiti-las ≥24 h depois de esta loja estar publicada —
           * pelo motivo escrito acima e por um a mais: `api.track` esta
           * congelado (§4.1), entao nao ha marcador de versao na requisicao
           * que possa dizer ao servidor "este bundle ja entende". O relogio
           * de 24 h substitui o marcador.
           *
           * O que NUNCA entra nesta lista: `destination`, `plate`, `phone`,
           * `document`, `note` dos itens (S-04). O teste do servidor afirma
           * isso em negativo; este arquivo afirma-o por omissao — uma dessas
           * chaves chegando derruba o parse, que e o comportamento certo
           * para um vazamento.
           */
          "acceptedAt",
          "readyAt",
          "dispatchedAt",
          "deliveredAt",
          "items",
          "courier",
          "courierPosition",
          "mapImageUrl",
          "review",
          "serviceMode",
          "tableLabel",
        ],
        "trackedOrder",
      );
      moneyCents(tracked.totalCents, "totalCents");
      timestamp(tracked.placedAt, "placedAt");
      timestamp(tracked.serverNow, "serverNow");
      enumValue(
        tracked.fulfillment,
        ["PICKUP", "DELIVERY"],
        "fulfillment",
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
        "journeyStep",
      );
      if (tracked.promisedWindow !== null) {
        const promised = record(
          tracked.promisedWindow,
          "promisedWindow",
        );
        timestamp(promised.from, "from");
        timestamp(promised.to, "to");
      }
      requiredNullableString(
        tracked.rejectReason,
        "rejectReason",
      );
      // [freeze:schemas:paymentStatus:start] bloco congelado do trilho de pagamento (plano §4.1/§4.4); hash em payment-rail-freeze.test.mjs — o enum paymentStatus do acompanhamento
      if (tracked.paymentStatus !== null) {
        // A lista tem de ser a UNIAO INTEIRA que o servidor sabe emitir, e nao
        // a que esta tela sabe pintar: um valor de fora derruba a resposta
        // toda, o acompanhamento para de perguntar e o cliente fica olhando um
        // estado velho. `REFUND_PENDING` faltava aqui e custou exatamente
        // isso. O teste `payment-status-contract` guarda a igualdade das duas
        // pontas.
        enumValue(
          tracked.paymentStatus,
          ["PENDING", "PAID", "REFUND_PENDING", "EXPIRED", "REFUNDED", "CARD_REFUSED"],
          "trackedOrder.paymentStatus",
        );
      }
      // [freeze:schemas:paymentStatus:end]
      // Opcional pela mesma razao das tres formas da porta: uma API anterior a
      // esta frente nao manda o campo, e ausente significa "a loja ja recebeu",
      // que e o comportamento de sempre.
      if (tracked.awaitingPayment !== undefined) {
        boolean(tracked.awaitingPayment, "awaitingPayment");
      }
      // O numero do balcao (Tela 03): opcional pela mesma razao, e nulo
      // enquanto o pedido interno nao existe.
      if (
        tracked.displayCode !== undefined &&
        tracked.displayCode !== null
      ) {
        string(tracked.displayCode, "displayCode");
      }
      // [freeze:schemas:acao-exactKeys:start] bloco congelado do trilho de pagamento (plano §4.1/§4.4); hash em payment-rail-freeze.test.mjs — exactKeys(acao, ...) do paymentAction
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
      // [freeze:schemas:acao-exactKeys:end]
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
        string(tracked.deliveryCode, "deliveryCode");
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
        timestamp(tracked.scheduledFor, "scheduledFor");
      }
      /*
       * LOJA APP v5 (29/09/2026): a linha do tempo, os itens, o entregador e
       * a mesa — cada um validado SO SE VIER, pelas tres formas da porta.
       *
       * Os marcos sao TIMESTAMP quando existem: esta tela os formata com fuso
       * e locale, e "Invalid Date" no degrau "Aceito" e o mesmo defeito que o
       * `scheduledFor` ja protege. Os itens sao validados campo a campo
       * porque viram dinheiro na tela (`unitCents`); `courier` e
       * `courierPosition` sao conferidos para que a tela nunca desenhe um
       * pino com `NaN`. Nenhum destes objetos usa `exactKeys` — o servidor
       * pode crescer dentro deles sem derrubar quem ja esta com fome.
       */
      for (const marco of [
        "acceptedAt",
        "readyAt",
        "dispatchedAt",
        "deliveredAt",
      ] as const) {
        if (tracked[marco] !== undefined && tracked[marco] !== null) {
          timestamp(tracked[marco], `trackedOrder.${marco}`);
        }
      }
      if (tracked.items !== undefined && tracked.items !== null) {
        array(tracked.items, "items").forEach((raw, index) => {
          const label = `trackedOrder.items[${index}]`;
          const item = record(raw, label);
          string(item.name, `${label}.name`);
          nonNegativeInteger(item.quantity, `${label}.quantity`);
          moneyCents(item.unitCents, `${label}.unitCents`);
        });
      }
      if (tracked.courier !== undefined && tracked.courier !== null) {
        const courier = record(tracked.courier, "courier");
        string(courier.firstName, "firstName");
        nullableString(courier.vehicle, "vehicle");
      }
      if (
        tracked.courierPosition !== undefined &&
        tracked.courierPosition !== null
      ) {
        const position = record(
          tracked.courierPosition,
          "courierPosition",
        );
        finiteNumber(position.latitude, "latitude");
        finiteNumber(
          position.longitude,
          "longitude",
        );
        timestamp(position.at, "at");
      }
      nullableString(tracked.mapImageUrl, "mapImageUrl");
      if (tracked.review !== undefined && tracked.review !== null) {
        const review = record(tracked.review, "review");
        nonNegativeInteger(review.rating, "rating");
      }
      nullableString(tracked.serviceMode, "serviceMode");
      nullableString(tracked.tableLabel, "tableLabel");
      return value as TrackedOrder;
    },
  });

/*
 * ===========================================================================
 * LOJA APP v5 — AS ROTAS NOVAS DO CATALOGO (onda 0, 29/09/2026)
 * ===========================================================================
 *
 * `GET /s/:slug/branches` (plano §3.2, D13): as filiais IRMAS da mesma rede,
 * com pedido online ligado e slug ativo. A rota ainda NAO EXISTE no servidor
 * (nasce na onda 1b); o schema entra antes pelo mesmo motivo de sempre neste
 * arquivo — a loja publicada antes da API tem de aceitar a resposta no dia em
 * que ela aparecer, e o modulo que a consome (`api-catalog.ts`) precisa
 * compilar hoje.
 *
 * TOLERANTE, e nao exato: `allowedKeys` so no envelope (uma chave nova no
 * topo e contrato ampliado sem revisao), e cada filial validada campo a campo,
 * com `latitude`/`longitude` OPCIONAIS — o servidor so as publica quando a
 * filial ligou `publicShowDistance` (S-15), e uma lista sem coordenadas e a
 * lista normal.
 */
export type StoreBranchSummary = {
  slug: string;
  label: string;
  name: string;
  addressLabel: string | null;
  latitude?: number | null;
  longitude?: number | null;
  open: boolean;
  reason: string | null;
  nextOpenAt: string | null;
  closesAt: string | null;
  prepMinutes: { min: number; max: number };
};

export const branchesResponseV1: RuntimeSchema<{
  branches: StoreBranchSummary[];
}> = Object.freeze({
  id: "public.branches.response.v1",
  parse(value: unknown) {
    const body = record(value, "branches");
    allowedKeys(body, ["branches"], [], "branches");
    array(body.branches, "branches").forEach((raw, index) => {
      const label = `branches[${index}]`;
      const branch = record(raw, label);
      string(branch.slug, `${label}.slug`);
      string(branch.label, `${label}.label`);
      string(branch.name, `${label}.name`);
      requiredNullableString(branch.addressLabel, `${label}.addressLabel`);
      optionalFiniteNumber(branch.latitude, `${label}.latitude`);
      optionalFiniteNumber(branch.longitude, `${label}.longitude`);
      boolean(branch.open, `${label}.open`);
      requiredNullableString(branch.reason, `${label}.reason`);
      requiredNullableString(branch.nextOpenAt, `${label}.nextOpenAt`);
      if (branch.nextOpenAt) timestamp(branch.nextOpenAt, `${label}.nextOpenAt`);
      requiredNullableString(branch.closesAt, `${label}.closesAt`);
      if (branch.closesAt) timestamp(branch.closesAt, `${label}.closesAt`);
      const prep = record(branch.prepMinutes, `${label}.prepMinutes`);
      nonNegativeInteger(prep.min, `${label}.prepMinutes.min`);
      nonNegativeInteger(prep.max, `${label}.prepMinutes.max`);
    });
    return value as { branches: StoreBranchSummary[] };
  },
});
