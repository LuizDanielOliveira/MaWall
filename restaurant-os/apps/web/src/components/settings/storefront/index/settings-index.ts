import type {
  CouponListPage,
  StorefrontConfig,
  StorefrontLoyalty,
  StorefrontOpeningHours,
  StorefrontPublishedState,
} from "../../../../lib/api";
import type {
  StorefrontPaymentMethod,
  StorefrontPaymentState,
} from "../../../../lib/storefront-payment-status";
import {
  STOREFRONT_AREA_IDS,
  STOREFRONT_PANELS,
  type StorefrontAreaId,
  type StorefrontPanelId,
} from "../areas";
import { accountSignal, couponSignal, defenseOn } from "../signals";
import { hasStoreAddress } from "../signals";

/*
 * "TODAS AS CONFIGURACOES" — os 88 ajustes do desenho (SPEC §3, enxerto do P3),
 * cada um com o VALOR ATUAL, o nivel (basico ou avancado, em italico) e o
 * endereco que o clique abre: o painel e a aba. Nenhum ajuste mora fora daqui:
 * o teste `storefront-shell.behavior` cobra que todo painel do registro
 * apareca, que todo endereco exista e que os dois catalogos tenham o rotulo.
 *
 * Os valores sao DADO, nunca frase pronta: cada um devolve uma chave do
 * catalogo (`storefrontV5.shell.values.*`) ou o texto que o proprio dono
 * gravou (o endereco, o telefone, o nome). Leitura que nao chegou vira "—",
 * nunca "desligado". So o que a aba ja le entra — este indice nao faz consulta
 * nenhuma.
 */

export type SettingValue =
  { key: string; params?: Record<string, string | number> } | { text: string };

export type SettingsValueTools = {
  money: (cents: number) => string;
  clock: (date: Date, timeZone: string) => string;
};

export type SettingsValueContext = {
  /** O que esta GRAVADO (o indice mostra a configuracao, nao o rascunho). */
  data: StorefrontConfig;
  hours?: StorefrontOpeningHours;
  published?: StorefrontPublishedState;
  coupons?: CouponListPage;
  loyalty?: StorefrontLoyalty;
  paymentStates: Record<StorefrontPaymentMethod, StorefrontPaymentState>;
  /** O nome da filial (o nome da loja que o cliente ve). */
  storeName: string;
  /** A cor da filial; `undefined` = a cor padrao. */
  accentColor?: string | null;
  /** Quantos dos 8 essenciais estao feitos. */
  essentialsDone: number;
  now: Date;
};

export type SettingsIndexEntry = {
  key: string;
  area: StorefrontAreaId;
  /** O painel que o clique abre; `null` = a area em si (o Inicio). */
  panel: StorefrontPanelId | null;
  tab: string | null;
  /** Ajuste avancado: o nome aparece em italico (SPEC §3). */
  advanced: boolean;
  /** Chave do rotulo: `storefrontV5.shell.index.items.<key>`. */
  labelKey: string;
  value: (
    context: SettingsValueContext,
    tools: SettingsValueTools,
  ) => SettingValue | null;
};

type Row = [
  key: string,
  panel: StorefrontPanelId | null,
  tab: string | null,
  value: SettingsIndexEntry["value"],
  advanced?: "a",
];

const v = (
  key: string,
  params?: Record<string, string | number>,
): SettingValue => (params ? { key, params } : { key });
const yes = (on: boolean | undefined): SettingValue | null =>
  on === undefined ? null : v(on ? "on" : "off");
const text = (value: string | null | undefined): SettingValue | null =>
  value && value.trim() ? { text: value.trim() } : null;
const pay = (state: StorefrontPaymentState): SettingValue => v(`pay.${state}`);

function pausedValue(
  context: SettingsValueContext,
  tools: SettingsValueTools,
  idle: string,
): SettingValue | null {
  const hours = context.hours;
  if (!hours) return null;
  const until = hours.pause ? Date.parse(hours.pause.until) : Number.NaN;
  if (Number.isFinite(until) && until > context.now.getTime())
    return v("pausedUntil", {
      time: tools.clock(new Date(until), hours.timezone),
    });
  return v(idle);
}

const INICIO: Row[] = [
  [
    "noar",
    "situacao",
    null,
    ({ data }) =>
      v(!hasStoreAddress(data) ? "noAddress" : data.enabled ? "live" : "offAir"),
  ],
  [
    "link",
    "situacao",
    null,
    ({ data }) => (data.slug ? v("link", { slug: data.slug }) : null),
  ],
  [
    "pausar",
    "horarios",
    "pausa",
    (context, tools) => pausedValue(context, tools, "normal"),
  ],
  ["aviso", "aviso", null, ({ data }) => v(data.notice ? "on" : "empty")],
  [
    "vendas",
    null,
    null,
    ({ data }) =>
      data.funnel
        ? v("ordersIn", {
            count: data.funnel.orders,
            hours: data.funnel.windowHours,
          })
        : null,
  ],
  [
    "pronta",
    "pronta",
    null,
    ({ essentialsDone }) => v("essentials", { done: essentialsDone }),
  ],
];

const APARENCIA: Row[] = [
  [
    "logo",
    "marca",
    "fotos",
    ({ data }) => v(data.logoUrl ? "sent" : "missing"),
  ],
  [
    "capa",
    "marca",
    "fotos",
    ({ data }) => v(data.coverUrl ? "chosen" : "missing"),
  ],
  ["nomeLoja", "marca", "nomes", ({ storeName }) => text(storeName)],
  ["nomeRede", "marca", "nomes", ({ data }) => text(data.networkName), "a"],
  ["nomeCurto", "marca", "nomes", ({ data }) => text(data.branchLabel)],
  ["frase", "marca", "nomes", ({ data }) => text(data.tagline)],
  ["marcas", "marcas", null, () => null],
  [
    "sobre",
    "sobre",
    "sobre",
    ({ data }) => v(data.description ? "filled" : "empty"),
  ],
  ["telefone", "sobre", "contato", ({ data }) => text(data.contactPhone)],
  ["whatsapp", "sobre", "contato", ({ data }) => yes(data.contactWhatsApp)],
  ["tema", "cor", "tema", ({ data }) => v(`theme.${data.theme}`)],
  [
    "cor",
    "cor",
    "cor",
    ({ accentColor }) =>
      accentColor ? { text: accentColor.toUpperCase() } : v("defaultColor"),
  ],
  ["entrada", "entrada", null, ({ data }) => v(`home.${data.homeVariant}`)],
];

const VITRINE: Row[] = [
  [
    "banners",
    "banners",
    null,
    ({ published }) =>
      published ? v("inStore", { count: published.banners.length }) : null,
  ],
  [
    "stories",
    "stories",
    null,
    ({ published }) =>
      published ? v("inStore", { count: published.stories.length }) : null,
  ],
  [
    "categoria",
    "destaques",
    "categoria",
    ({ data }) => v(data.featuredCategoryId ? "chosenCategory" : "noCategory"),
  ],
  [
    "peca",
    "destaques",
    "peca",
    ({ data }) => v("products", { count: data.upsellProductIds?.length ?? 0 }),
  ],
  [
    "novo",
    "destaques",
    "novo",
    ({ data }) => v("days", { count: data.newBadgeDays }),
    "a",
  ],
  [
    "produto",
    "jeito",
    "produto",
    ({ data }) => v(`product.${data.productVariant}`),
    "a",
  ],
  [
    "finalizacao",
    "jeito",
    "finalizacao",
    ({ data }) => v(`checkout.${data.checkoutVariant}`),
    "a",
  ],
  ["nota", "jeito", "capa", ({ data }) => yes(data.showRating)],
  ["distancia", "jeito", "capa", ({ data }) => yes(data.showDistance), "a"],
  [
    "trocarFilial",
    "jeito",
    "capa",
    ({ data }) => yes(data.showBranchSwitcher),
    "a",
  ],
  ["meio", "meio", null, () => v("inMenu")],
];

const PEDIDOS: Row[] = [
  ["retirada", "recebe", null, ({ data }) => yes(data.acceptsPickup)],
  ["entrega", "recebe", null, ({ data }) => yes(data.acceptsDelivery)],
  ["mesa", "recebe", null, ({ data }) => yes(data.acceptsTable)],
  ["aceite", "recebe", null, ({ data }) => yes(data.autoAccept)],
  [
    "semana",
    "horarios",
    "semana",
    ({ hours }) => {
      if (!hours) return null;
      const days = new Set(hours.windows.map((window) => window.weekday)).size;
      return days ? v("weekDays", { count: days }) : v("cashier");
    },
  ],
  [
    "datas",
    "horarios",
    "datas",
    ({ hours }) =>
      hours ? v("dates", { count: hours.exceptions.length }) : null,
  ],
  [
    "pausa",
    "horarios",
    "pausa",
    (context, tools) => pausedValue(context, tools, "notPaused"),
  ],
  [
    "preparo",
    "tempos",
    "preparo",
    ({ data }) =>
      v("prep", { min: data.prepMinutesMin, max: data.prepMinutesMax }),
  ],
  [
    "extra",
    "tempos",
    "preparo",
    ({ data }) => v("extra", { count: data.deliveryExtraMinutes }),
    "a",
  ],
  [
    "minimo",
    "tempos",
    "minimo",
    ({ data }, { money }) =>
      data.minOrderCents ? { text: money(data.minOrderCents) } : v("noMinimum"),
  ],
  [
    "frete",
    "tempos",
    "frete",
    ({ data }, { money }) =>
      data.freeDeliveryAboveCents == null
        ? v("off")
        : v("above", { value: money(data.freeDeliveryAboveCents) }),
  ],
  [
    "mesas",
    "mesas",
    null,
    ({ data }) => v("withQr", { count: data.activeTableQrCount ?? 0 }),
  ],
  [
    "itens",
    "acompanhamento",
    "mostrar",
    ({ data }) => yes(data.trackingShowsItems),
  ],
  [
    "entregador",
    "acompanhamento",
    "mostrar",
    ({ data }) => yes(data.trackingShowsCourier),
  ],
  ["mapa", "acompanhamento", "mapa", ({ data }) => yes(data.trackingShowsMap)],
  [
    "mapaLimite",
    "acompanhamento",
    "mapa",
    ({ data }) => v("perMonth", { count: data.trackingMapMonthlyCap }),
    "a",
  ],
];

const PAGAMENTOS: Row[] = [
  ["pix", "pix", null, ({ paymentStates }) => pay(paymentStates.onlinePix)],
  [
    "pixAcima",
    "pix",
    null,
    ({ data }, { money }) =>
      data.onlinePixMode === "REQUIRED"
        ? v("above", { value: money(data.prepayAboveCents) })
        : null,
    "a",
  ],
  [
    "cartao",
    "cartao",
    "cartao",
    ({ paymentStates }) => pay(paymentStates.onlineCard),
  ],
  [
    "parcelas",
    "cartao",
    "parcelas",
    ({ data }) => v("installments", { count: data.cardMaxInstallments }),
    "a",
  ],
  [
    "parcelaMinima",
    "cartao",
    "parcelas",
    ({ data }, { money }) =>
      data.cardMinInstallmentCents
        ? { text: money(data.cardMinInstallmentCents) }
        : v("noMinimum"),
    "a",
  ],
  [
    "dinheiro",
    "entrega",
    null,
    ({ paymentStates }) => pay(paymentStates.cashOnDelivery),
  ],
  [
    "maquininha",
    "entrega",
    null,
    ({ paymentStates }) => pay(paymentStates.cardOnDelivery),
  ],
  ["debito", "entrega", null, ({ data }) => yes(data.acceptsDebitOnDelivery)],
  [
    "pixPorta",
    "entrega",
    null,
    ({ paymentStates }) => pay(paymentStates.pixOnDelivery),
  ],
  ["vale", "entrega", null, ({ paymentStates }) => pay(paymentStates.voucher)],
  ["contaMp", "contamp", null, () => v("inReceiving")],
];

const CLIENTES: Row[] = [
  [
    "cupons",
    "cupons",
    "lista",
    ({ coupons, published }) => {
      if (!coupons) return null;
      if (couponSignal(published, coupons).platform === "off")
        return v("couponsHidden");
      return v("activeCoupons", {
        count: coupons.data.filter((coupon) => coupon.status === "ACTIVE")
          .length,
      });
    },
  ],
  ["usoCupons", "cupons", "uso", () => v("perCoupon")],
  [
    "presente",
    "boasvindas",
    "presente",
    ({ coupons }) => {
      if (!coupons) return null;
      const welcome = coupons.data.find(
        (coupon) => coupon.isWelcome && coupon.active,
      );
      return welcome ? { text: welcome.code } : v("noGift");
    },
  ],
  [
    "quemGanha",
    "boasvindas",
    "regra",
    ({ data }) =>
      v(
        data.requireCustomerAccountBeforePayment &&
          !data.requireAccountBlockedReason
          ? "ruleAccount"
          : data.clientIpTrusted
            ? "rulePhoneNetwork"
            : "rulePhone",
      ),
  ],
  ["porqueNao", "boasvindas", "porque", () => v("reasons")],
  ["testar", "boasvindas", "testar", () => v("stepByStep")],
  [
    "clube",
    "clube",
    "programa",
    ({ loyalty }) =>
      loyalty ? v(loyalty.enabled ? "active" : "pausedProgram") : null,
  ],
  [
    "niveis",
    "clube",
    "niveis",
    ({ loyalty }) =>
      loyalty ? v("levels", { count: loyalty.levels.length }) : null,
  ],
  [
    "recompensas",
    "clube",
    "recompensas",
    ({ loyalty }) =>
      loyalty ? v("items", { count: loyalty.rewards.length }) : null,
  ],
  [
    "bannerClube",
    "clube",
    "banner",
    ({ data }) =>
      data.loyaltyTeaser
        ? v(data.loyaltyTeaser.enabled ? "inMenuBanner" : "hidden")
        : null,
  ],
  ["avaliar", "avaliacoes", "config", ({ data }) => yes(data.reviewsEnabled)],
  [
    "diasAvaliar",
    "avaliacoes",
    "config",
    ({ data }) => v("days", { count: data.reviewWindowDays }),
    "a",
  ],
  [
    "notaMinima",
    "avaliacoes",
    "config",
    ({ data }) => v("reviewsCount", { count: data.ratingMinReviews }),
    "a",
  ],
  [
    "recebidas",
    "avaliacoes",
    "recebidas",
    ({ data }) =>
      data.rating?.count
        ? v("rating", {
            count: data.rating.count,
            average: (data.rating.average ?? 0).toFixed(1),
          })
        : v("noReviews"),
  ],
  ["conta", "contacliente", null, ({ data }) => yes(data.customerLoginEnabled)],
  [
    "exigirConta",
    "contacliente",
    null,
    ({ data, published }) =>
      data.requireCustomerAccountBeforePayment &&
      accountSignal(data, published) === "requiredDown"
        ? v("requiredBlocked")
        : yes(data.requireCustomerAccountBeforePayment),
  ],
  [
    "cartoesSalvos",
    "contacliente",
    null,
    ({ data }) => yes(data.customerSavedCardsEnabled),
    "a",
  ],
  ["lgpd", "privacidade", null, () => v("serveCustomer"), "a"],
];

const AVANCADO: Row[] = [
  ["endereco", "endereco", "endereco", ({ data }) => text(data.slug)],
  [
    "anteriores",
    "endereco",
    "anteriores",
    ({ data }) => v("count", { count: data.retiredSlugs?.length ?? 0 }),
    "a",
  ],
  [
    "defesa",
    "protecao",
    "modo",
    ({ data }) => v(defenseOn(data) ? "defenseOn" : "normal"),
  ],
  [
    "porHora",
    "protecao",
    "hora",
    ({ data }) => v("perHour", { count: data.hourlyCap }),
    "a",
  ],
  [
    "aceitesHora",
    "protecao",
    "hora",
    ({ data }) => v("perHour", { count: data.autoAcceptHourlyCap }),
    "a",
  ],
  [
    "dinheiroHora",
    "protecao",
    "dinheiro",
    ({ data }, { money }) =>
      data.hourlyValueCapCents
        ? { text: money(data.hourlyValueCapCents) }
        : v("noBrake"),
    "a",
  ],
  [
    "trocoHora",
    "protecao",
    "dinheiro",
    ({ data }, { money }) => ({ text: money(data.changeHourlyCapCents) }),
    "a",
  ],
  [
    "valorMaximo",
    "protecao",
    "pedido",
    ({ data }, { money }) => ({ text: money(data.maxOrderCents) }),
    "a",
  ],
  [
    "itensPedido",
    "protecao",
    "pedido",
    ({ data }) => ({ text: String(data.maxItems) }),
    "a",
  ],
  [
    "trocoMaximo",
    "protecao",
    "pedido",
    ({ data }, { money }) => ({ text: money(data.maxChangeCents) }),
    "a",
  ],
  [
    "consultasMapa",
    "protecao",
    "mapa",
    ({ data }) => v("perHour", { count: data.quoteHourlyCap }),
    "a",
  ],
  ["diagnostico", "diagnostico", null, () => v("see")],
  // Agendado indisponivel na loja (D-R3-2, 02/10/2026): o valor nao segue a
  // coluna `scheduleEnabled`, que ficou ligada por padrao do cadastro.
  ["agendados", "agendados", null, () => v("scheduleOff")],
];

const ROWS: Record<StorefrontAreaId, Row[]> = {
  inicio: INICIO,
  aparencia: APARENCIA,
  vitrine: VITRINE,
  pedidos: PEDIDOS,
  pagamentos: PAGAMENTOS,
  clientes: CLIENTES,
  avancado: AVANCADO,
};

const ENTRIES: SettingsIndexEntry[] = STOREFRONT_AREA_IDS.flatMap((area) =>
  ROWS[area].map(([key, panel, tab, value, level]) => ({
    key,
    area,
    panel,
    tab,
    advanced: level === "a",
    labelKey: `storefrontV5.shell.index.items.${key}`,
    value,
  })),
);

export function settingsIndexEntries(): SettingsIndexEntry[] {
  return ENTRIES;
}

/** A area que o clique leva, para entradas que abrem a area e nao um painel. */
export function entryArea(entry: SettingsIndexEntry): StorefrontAreaId {
  return entry.panel ? STOREFRONT_PANELS[entry.panel].area : entry.area;
}

/** Busca sem acento e sem caixa: "horario" acha o rotulo acentuado. */
export function normalizeSearch(value: string): string {
  return value.toLocaleLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").trim();
}

/*
 * A BUSCA POR PALAVRA, NO SINGULAR (revisao de fidelidade da R1+R2, M5).
 *
 * "cupom" nao achava "Cupons", e "avaliacao" nao achava "Avaliacoes": a busca
 * comparava o texto inteiro. Agora cada palavra vira um radical sem plural
 * ("cupons" e "cupom", "avaliacoes" e "avaliacao", "imagens" e "imagem") dos
 * DOIS lados, e toda palavra digitada precisa comecar alguma palavra do item —
 * rotulo, valor, area ou as palavras-chave do catalogo (`index.keywords`).
 */
export function searchStem(word: string): string {
  return word
    .replace(/[oa]es$/, "ao")
    .replace(/ns$/, "m")
    .replace(/([rsz])es$/, "$1")
    .replace(/s$/, "");
}

function searchWords(value: string): string[] {
  return normalizeSearch(value)
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map(searchStem);
}

export function matchesSearch(haystack: string[], query: string): boolean {
  const wanted = searchWords(query);
  if (!wanted.length) return true;
  const words = haystack.flatMap(searchWords);
  return wanted.every((stem) => words.some((word) => word.startsWith(stem)));
}

/**
 * Onde a busca casou, no texto ORIGINAL (para o realce). A comparacao e sem
 * acento e sem caixa, e a normalizacao NFD de um texto ja composto tem o mesmo
 * comprimento quando so ha acentos removiveis — o caso de todo rotulo daqui.
 */
export function matchRange(
  value: string,
  needle: string,
): [start: number, end: number] | null {
  if (!needle) return null;
  const folded = Array.from(value)
    .map((character) => normalizeSearch(character) || character)
    .join("");
  if (folded.length !== value.length) return null;
  const at = folded.toLocaleLowerCase().indexOf(needle);
  return at < 0 ? null : [at, at + needle.length];
}
