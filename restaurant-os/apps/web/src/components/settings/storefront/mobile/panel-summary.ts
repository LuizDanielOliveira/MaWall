import type { TFunction } from "i18next";
import {
  adminOpenState,
  type AdminOpenState,
} from "../../../../lib/storefront-availability";
import type { StorefrontPanelId } from "../areas";
import type {
  SettingsValueContext,
  SettingsValueTools,
} from "../index/settings-index";
import {
  accountSignal,
  couponSignal,
  defenseOn,
  type StoreStatus,
} from "../signals";
import { statusText } from "../status-text";
import { hasStoreAddress } from "../signals";

/*
 * A LINHA DE CADA CARTAO NO CELULAR (SPEC §2, "area → ate 6 cartoes de 64-76
 * px"). No telefone o cartao nao tem espaco para a miniatura do desktop: ele
 * diz o VALOR ATUAL em uma linha ("Aberta ate 23:00", "3 ativos", "Faltam
 * fotos"). As leituras sao as mesmas do indice "Todas as configuracoes" — o
 * celular nao tem uma segunda verdade.
 */
export type PanelSummaryTools = SettingsValueTools & {
  t: TFunction;
  locale: string;
};

const PAY_DOOR = [
  "cashOnDelivery",
  "cardOnDelivery",
  "pixOnDelivery",
  "voucher",
] as const;

/** O horario como o cliente le, sem o estado do link (so a grade e a pausa). */
function openLine(
  context: SettingsValueContext,
  tools: PanelSummaryTools,
): string {
  const hours = context.hours;
  if (!hours) return tools.t("storefrontV5.shell.values.none");
  const open: AdminOpenState = adminOpenState(hours, context.now);
  const timezone = hours.timezone;
  const status: StoreStatus =
    open.kind === "open"
      ? { kind: "open", tone: "ok", until: open.until, timezone }
      : open.kind === "closed"
        ? {
            kind: "closed",
            tone: "info",
            nextOpenAt: open.nextOpenAt,
            timezone,
          }
        : open.kind === "paused"
          ? { kind: "paused", tone: "warn", until: open.until, timezone }
          : { kind: "cashier", tone: "warn" };
  return statusText(tools.t, tools.locale, status, context.now);
}

export function panelSummary(
  panel: StorefrontPanelId,
  context: SettingsValueContext,
  tools: PanelSummaryTools,
): string {
  const { t, money } = tools;
  const { data, published, coupons, loyalty, paymentStates } = context;
  const m = (key: string, params?: Record<string, string | number>) =>
    t(`storefrontV5.shell.mobile.sum.${key}`, params);
  const value = (key: string, params?: Record<string, string | number>) =>
    t(`storefrontV5.shell.values.${key}`, params);
  switch (panel) {
    case "situacao":
      return value(
        !hasStoreAddress(data) ? "noAddress" : data.enabled ? "live" : "offAir",
      );
    case "pronta":
      return value("essentials", { done: context.essentialsDone });
    case "marca":
      return m(data.logoUrl && data.coverUrl ? "photosDone" : "photosMissing");
    case "marcas":
      return t("storefrontV5.panels.marcas.where");
    case "sobre":
      return data.contactPhone?.trim() || m("noPhone");
    case "cor":
      return m(`colorTheme.${data.theme}`, {
        color: context.accentColor
          ? context.accentColor.toUpperCase()
          : m("defaultColor"),
      });
    case "entrada":
      return value(`home.${data.homeVariant}`);
    case "aviso":
      return data.notice?.trim() || m("noNotice");
    case "banners":
      return published
        ? value("inStore", { count: published.banners.length })
        : value("none");
    case "stories":
      return published
        ? value("inStore", { count: published.stories.length })
        : value("none");
    case "destaques":
      return m(data.featuredCategoryId ? "categoryChosen" : "categoryNone");
    case "jeito":
      return m(`product.${data.productVariant}`);
    case "meio":
      return m("inMenu");
    case "recebe": {
      const modes = (
        [
          ["pickup", data.acceptsPickup],
          ["delivery", data.acceptsDelivery],
          ["table", data.acceptsTable],
        ] as const
      )
        .filter(([, on]) => on)
        .map(([mode]) => t(`storefrontV5.home.modes.${mode}`));
      return modes.length ? modes.join(" · ") : m("nothingOn");
    }
    case "horarios":
      return openLine(context, tools);
    case "tempos":
      return m("times", {
        min: data.prepMinutesMin,
        max: data.prepMinutesMax,
        extra: data.deliveryExtraMinutes,
      });
    case "mesas":
      return value("withQr", { count: data.activeTableQrCount ?? 0 });
    case "acompanhamento": {
      const shown = [
        data.trackingShowsItems && "items",
        data.trackingShowsCourier && "courier",
        data.trackingShowsMap && "map",
      ].filter((item): item is string => Boolean(item));
      return shown.length
        ? shown.map((item) => m(`tracking.${item}`)).join(" · ")
        : m("tracking.none");
    }
    case "pix":
      return value(`pay.${paymentStates.onlinePix}`);
    case "cartao":
      return value(`pay.${paymentStates.onlineCard}`);
    case "entrega":
      return m("doorMethods", {
        count: PAY_DOOR.filter((method) => paymentStates[method] !== "off")
          .length,
      });
    case "contamp":
      return m("inReceiving");
    case "cupons": {
      if (!coupons) return value("none");
      if (couponSignal(published, coupons).platform === "off")
        return m("couponsHidden");
      return value("activeCoupons", {
        count: coupons.data.filter((coupon) => coupon.status === "ACTIVE")
          .length,
      });
    }
    case "boasvindas": {
      if (!coupons) return value("none");
      const welcome = coupons.data.find(
        (coupon) => coupon.isWelcome && coupon.active,
      );
      if (!welcome) return m("noGift");
      const off =
        welcome.type === "PERCENT" && welcome.percentOff
          ? `${welcome.percentOff}%`
          : welcome.type === "FIXED" && welcome.amountOffCents
            ? money(welcome.amountOffCents)
            : m("freeShipping");
      return `${welcome.code} · ${off}`;
    }
    case "clube":
      return loyalty
        ? m(loyalty.enabled ? "clubOn" : "clubOff")
        : value("none");
    case "avaliacoes":
      return data.rating?.count
        ? m("rating", {
            average: new Intl.NumberFormat(tools.locale, {
              maximumFractionDigits: 1,
              minimumFractionDigits: 1,
            }).format(data.rating.average ?? 0),
            count: data.rating.count,
          })
        : value("noReviews");
    case "contacliente":
      return m(`account.${accountSignal(data, published)}`);
    case "privacidade":
      return m("privacy");
    case "endereco":
      return data.slug
        ? value("link", { slug: data.slug })
        : m("chooseAddress");
    case "protecao":
      return defenseOn(data)
        ? m("defense")
        : m("hourly", { count: data.hourlyCap });
    case "diagnostico":
      return m("diagnostics");
    case "agendados":
      // Indisponivel na loja (D-R3-2), qualquer que seja a coluna.
      return value("scheduleOff");
  }
}
