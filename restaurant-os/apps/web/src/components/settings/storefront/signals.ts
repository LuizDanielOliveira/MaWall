import type {
  CouponListPage,
  StorefrontConfig,
  StorefrontOpeningHours,
  StorefrontPublishedState,
} from "../../../lib/api";
import {
  adminOpenState,
  type AdminOpenState,
} from "../../../lib/storefront-availability";
import {
  STOREFRONT_PAYMENT_METHODS,
  type StorefrontPaymentMethod,
  type StorefrontPaymentState,
} from "../../../lib/storefront-payment-status";
import {
  storefrontEssentials,
  type StorefrontEssentialId,
} from "../../../lib/storefront-v5-state";
import type { StorefrontAreaId, StorefrontPanelId } from "./areas";

/*
 * OS SINAIS DA LOJA (SPEC §8), DERIVADOS — nunca uma frase fixa.
 *
 * Cada estado que a aba mostra (no ar, aberta ate, pausada, conta exigida
 * indisponivel, cupons desligados na plataforma, contadores do trilho, os 8
 * essenciais) sai daqui, de leituras que o motor JA faz: a configuracao
 * gravada, o horario, a loja publicada e a lista de cupons. Funcoes puras e
 * sem React, para o teste provar a tabela inteira sem montar tela — e para o
 * trilho, o Inicio, os quadros e a previa dizerem a MESMA coisa.
 *
 * Leitura que nao chegou e "nao conferido", nunca "desligado": a aba prefere
 * dizer que nao sabe a afirmar um estado que a loja contradiz.
 */

export type StorefrontTone = "ok" | "warn" | "bad" | "info";

export type SignalInputs = {
  data: StorefrontConfig;
  hours?: StorefrontOpeningHours;
  published?: StorefrontPublishedState;
  coupons?: CouponListPage;
  /** Produtos ativos no cardapio; `undefined` = sem permissao ou sem leitura. */
  catalogCount?: number;
  paymentStates: Record<StorefrontPaymentMethod, StorefrontPaymentState>;
  now: Date;
};

/** S1: o link existe e esta no ar? */
export type LinkSignal = "noslug" | "off" | "live";
/** A loja tem por onde ser aberta: o endereco da filial ou o de uma marca. */
export function hasStoreAddress(
  data: Pick<StorefrontConfig, "slug" | "brandStoreCount">,
): boolean {
  return Boolean(data.slug) || (data.brandStoreCount ?? 0) > 0;
}

export function linkSignal(data: StorefrontConfig): LinkSignal {
  if (!hasStoreAddress(data)) return "noslug";
  return data.enabled ? "live" : "off";
}

/**
 * S6: a conta do cliente.
 *
 * `requiredDown` e a combinacao que o dono precisa ver em vermelho: a loja
 * EXIGE conta e a conta nao esta disponivel. Desde o contrato c6 o pedido
 * entra como visitante (e um alerta operacional sobe) em vez de a loja
 * zerar — mas a exigencia que o dono ligou nao esta valendo, e isso e dito.
 * `requireAccountBlockedReason` (contrato c3) e a resposta do servidor; sem
 * ela (API anterior) vale a leitura publica.
 */
export type AccountSignal =
  | "off"
  | "available"
  | "unavailable"
  | "requiredDown"
  | "unknown";
export function accountSignal(
  data: StorefrontConfig,
  published: StorefrontPublishedState | undefined,
): AccountSignal {
  const required = data.requireCustomerAccountBeforePayment === true;
  if (required && data.requireAccountBlockedReason) return "requiredDown";
  if (!data.customerLoginEnabled) return required ? "requiredDown" : "off";
  if (!published || !data.enabled || !data.slug) return "unknown";
  if (published.capabilities.customerLogin) return "available";
  return required ? "requiredDown" : "unavailable";
}

/** S3: cada jeito de receber. */
export type FulfillmentMode = "pickup" | "delivery" | "table";
export type FulfillmentSignal = "offered" | "off" | "unavailable" | "unknown";
export function fulfillmentSignal(
  mode: FulfillmentMode,
  data: StorefrontConfig,
  published: StorefrontPublishedState | undefined,
): FulfillmentSignal {
  const on =
    mode === "pickup"
      ? data.acceptsPickup
      : mode === "delivery"
        ? data.acceptsDelivery
        : data.acceptsTable;
  if (!on) return "off";
  if (!published || !data.enabled || !data.slug) return "unknown";
  return published.fulfillment[mode] ? "offered" : "unavailable";
}

/** S8: cupons na plataforma e o presente de boas-vindas. */
export type CouponSignal = {
  platform: "on" | "off" | "unknown";
  welcome: "visible" | "hidden" | "none" | "unknown";
};
export function couponSignal(
  published: StorefrontPublishedState | undefined,
  coupons: CouponListPage | undefined,
): CouponSignal {
  const platform =
    coupons?.capabilities?.coupon === false ||
    published?.capabilities.coupon === false
      ? "off"
      : coupons?.capabilities?.coupon === true || published?.capabilities.coupon
        ? "on"
        : "unknown";
  const welcomeCoupon = coupons?.data.find(
    (coupon) => coupon.isWelcome && coupon.active,
  );
  const welcome = published?.welcomeCoupon
    ? "visible"
    : welcomeCoupon
      ? published
        ? "hidden"
        : "unknown"
      : coupons
        ? "none"
        : "unknown";
  return { platform, welcome };
}

/**
 * S13: o modo defensivo NAO e estado gravado; e o conjunto conservador dos
 * quatro tetos (ver `StorefrontDefenseBlock`). Mexer em um deles desfaz.
 */
export function defenseOn(data: StorefrontConfig): boolean {
  return (
    data.hourlyCap === 10 &&
    data.autoAccept === false &&
    data.maxChangeCents === 0 &&
    data.changeHourlyCapCents === 0
  );
}

/** S2 lido do horario; `undefined` enquanto o horario nao chegou. */
export function openSignal(
  hours: StorefrontOpeningHours | undefined,
  now: Date,
): AdminOpenState | undefined {
  return hours ? adminOpenState(hours, now) : undefined;
}

/**
 * A linha de situacao do trilho e do cabecalho das areas: S1, S6 e S2 numa
 * frase so, na ordem que importa ao dono (sem link > fora do ar > conta exigida
 * caida > horario).
 */
export type StoreStatus =
  | { kind: "noslug"; tone: "warn" }
  | { kind: "off"; tone: "bad" }
  | { kind: "accountDown"; tone: "bad" }
  | { kind: "live"; tone: "ok" }
  | { kind: "open"; tone: "ok"; until: Date | null; timezone: string }
  | { kind: "closed"; tone: "info"; nextOpenAt: Date | null; timezone: string }
  | { kind: "paused"; tone: "warn"; until: Date; timezone: string }
  | { kind: "cashier"; tone: "warn" };
export function storeStatus(inputs: SignalInputs): StoreStatus {
  const { data, hours, published, now } = inputs;
  const link = linkSignal(data);
  if (link === "noslug") return { kind: "noslug", tone: "warn" };
  if (link === "off") return { kind: "off", tone: "bad" };
  if (accountSignal(data, published) === "requiredDown")
    return { kind: "accountDown", tone: "bad" };
  const open = openSignal(hours, now);
  if (!open || !hours) return { kind: "live", tone: "ok" };
  const timezone = hours.timezone;
  switch (open.kind) {
    case "open":
      return { kind: "open", tone: "ok", until: open.until, timezone };
    case "closed":
      return {
        kind: "closed",
        tone: "info",
        nextOpenAt: open.nextOpenAt,
        timezone,
      };
    case "paused":
      return { kind: "paused", tone: "warn", until: open.until, timezone };
    case "cashier":
      return { kind: "cashier", tone: "warn" };
  }
}

/**
 * OS 8 ESSENCIAIS (SPEC §5), com o endereco de cada um: o painel e a aba que
 * resolvem o item. O juizo de feito/falta mora em `lib/storefront-v5-state`
 * (puro, testado sem tela); aqui so se liga cada item a casa dele.
 */
export type EssentialId = StorefrontEssentialId;
export type Essential = {
  id: EssentialId;
  done: boolean | null;
  panel: StorefrontPanelId;
  tab: string | null;
};
const ESSENTIAL_HOME: Record<
  EssentialId,
  { panel: StorefrontPanelId; tab: string | null }
> = {
  endereco: { panel: "endereco", tab: "endereco" },
  logo: { panel: "marca", tab: "fotos" },
  capa: { panel: "marca", tab: "fotos" },
  horarios: { panel: "horarios", tab: "semana" },
  recebe: { panel: "recebe", tab: null },
  cardapio: { panel: "meio", tab: null },
  pagamento: { panel: "pix", tab: null },
  noar: { panel: "situacao", tab: null },
};
export function essentials(inputs: SignalInputs): Essential[] {
  return storefrontEssentials({
    data: inputs.data,
    hours: inputs.hours,
    catalogCount: inputs.catalogCount,
    paymentStates: inputs.paymentStates,
  }).map((item) => ({ ...item, ...ESSENTIAL_HOME[item.id] }));
}

/** Enquanto a loja nao esta no ar, o Inicio vira a jornada da primeira vez. */
export function journeyMode(data: StorefrontConfig): boolean {
  return linkSignal(data) !== "live";
}

/**
 * O contador do trilho: SO problema, nunca fracao de opcional (SPEC §1.2
 * item 6). `bad` quando algo impede venda; `warn` quando algo falta.
 */
export type AreaIssues = { count: number; tone: "warn" | "bad" | null };
export function areaIssues(
  area: StorefrontAreaId,
  inputs: SignalInputs,
): AreaIssues {
  const { data, hours, published, coupons, paymentStates } = inputs;
  const found: Array<"warn" | "bad"> = [];
  if (area === "aparencia") {
    if (!data.logoUrl) found.push("warn");
    if (!data.coverUrl) found.push("warn");
  }
  if (area === "pedidos") {
    if (hours && hours.windows.length === 0) found.push("warn");
    if (!(data.acceptsPickup || data.acceptsDelivery || data.acceptsTable))
      found.push("bad");
  }
  if (area === "pagamentos") {
    const states = STOREFRONT_PAYMENT_METHODS.map(
      (method) => paymentStates[method],
    );
    if (
      linkSignal(data) === "live" &&
      published &&
      !states.includes("active")
    )
      found.push("bad");
    for (const state of states) if (state === "pending") found.push("warn");
  }
  if (area === "clientes") {
    if (
      couponSignal(published, coupons).platform === "off" &&
      coupons?.data.some((coupon) => coupon.active)
    )
      found.push("bad");
    if (accountSignal(data, published) === "requiredDown") found.push("bad");
  }
  if (area === "avancado" && !hasStoreAddress(data)) found.push("warn");
  return {
    count: found.length,
    tone: found.includes("bad") ? "bad" : found.length ? "warn" : null,
  };
}
