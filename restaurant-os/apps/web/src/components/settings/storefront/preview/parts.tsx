import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  ChevronRight,
  Clock,
  Eye,
  House,
  Info,
  MapPin,
  Pause,
  Plus,
  Receipt,
  Search,
  ShoppingBag,
  Sparkles,
  Star,
  Ticket,
  TrendingUp,
  Truck,
  UserRound,
  Utensils,
  Wifi,
} from "lucide-react";
import { formatCurrency } from "../clients-format";
import { relativeDay, storefrontWeekdayIndex, wallClock } from "../../../../lib/storefront-availability";
import { initialsOf } from "../status-text";
import type { CouponMath } from "./model";
import { hot, usePreview } from "./preview-context";

/*
 * AS PECAS DA LOJA NO CELULAR — o mesmo desenho de `apps/menu` (tokens de
 * `shop-tokens.css`, copiados e presos por teste em `storefront-store.css`),
 * alimentado pelo payload real e pelo rascunho. Cada trecho editavel leva
 * `hot(painel, rotulo, aba)`; o texto da loja e o da loja (pt-BR nos dois
 * catalogos, como os padroes do banner do Clube).
 */

export function StatusBar({ light, solid }: { light?: boolean; solid?: boolean }) {
  const data = usePreview();
  return (
    <div
      className={`sfs-status${solid ? " sfs-status--solid" : ""}${light && !solid ? " sfs-status--light" : ""}`}
      aria-hidden="true"
    >
      <span>{wallClock(data.now, data.timezone)}</span>
      <span className="sfs-status__ic">
        <Wifi size={16} />
        <i />
      </span>
    </div>
  );
}

export function TabBar({ on }: { on: "menu" | "orders" | "coupons" | "account" }) {
  const { t } = useTranslation();
  const tabs = [
    ["menu", House, null],
    ["orders", Receipt, null],
    ["coupons", Ticket, hot("cupons", t("storefrontV5.preview.hot.coupons"), "lista")],
    ["account", UserRound, hot("contacliente", t("storefrontV5.preview.hot.account"))],
  ] as const;
  return (
    <div className="sfs-tabbar">
      {tabs.map(([id, Icon, attrs]) => (
        <span key={id} className={on === id ? "on" : undefined} {...(attrs ?? {})}>
          <Icon size={22} aria-hidden="true" />
          {t(`storefrontV5.preview.store.tab.${id}`)}
        </span>
      ))}
    </div>
  );
}

export function Price({ cents }: { cents: number }) {
  return <span className="sfs-price">{formatCurrency(cents)}</span>;
}

export function StoreLogo({ square }: { square?: boolean }) {
  const { t } = useTranslation();
  const data = usePreview();
  return (
    <span
      className={`sfs-logo${square ? " sfs-logo--sq" : ""}`}
      style={data.logoUrl ? { backgroundImage: `url("${data.logoUrl}")` } : undefined}
      {...hot("marca", t("storefrontV5.preview.hot.logo"), "fotos")}
    >
      {data.logoUrl ? null : initialsOf(data.name)}
    </span>
  );
}

/** "Aberto agora" · tempo de preparo · nota — os chips da capa. */
export function OpenChips() {
  const { t } = useTranslation();
  const data = usePreview();
  const { open, view } = data;
  const state =
    !open || open.kind === "open" || open.kind === "cashier" ? (
      <span
        className="sfs-chip sfs-chip--open"
        {...hot("horarios", t("storefrontV5.preview.hot.hours"), "semana")}
      >
        {t(
          open?.kind === "cashier"
            ? "storefrontV5.preview.store.openCashier"
            : "storefrontV5.preview.store.openNow",
        )}
      </span>
    ) : open.kind === "paused" ? (
      <span
        className="sfs-chip sfs-chip--paused"
        {...hot("horarios", t("storefrontV5.preview.hot.pause"), "pausa")}
      >
        <Pause size={14} aria-hidden="true" />
        {t("storefrontV5.preview.store.pausedUntil", {
          time: wallClock(open.until, data.timezone),
        })}
      </span>
    ) : (
      <span
        className="sfs-chip sfs-chip--closed"
        {...hot("horarios", t("storefrontV5.preview.hot.hours"), "semana")}
      >
        {t("storefrontV5.preview.store.closed")}
      </span>
    );
  const rating =
    view.showRating &&
    data.caps.reviews &&
    view.reviewsEnabled &&
    data.rating &&
    data.rating.count >= view.ratingMinReviews ? (
      <span
        className="sfs-chip sfs-chip--rate"
        {...hot("jeito", t("storefrontV5.preview.hot.rating"), "capa")}
      >
        <Star size={14} aria-hidden="true" />
        {data.rating.average.toLocaleString(data.locale, {
          minimumFractionDigits: 1,
          maximumFractionDigits: 1,
        })}
      </span>
    ) : null;
  return (
    <>
      {state}
      <span
        className="sfs-chip sfs-chip--time"
        {...hot("tempos", t("storefrontV5.preview.hot.prep"), "preparo")}
      >
        <Clock size={14} aria-hidden="true" />
        {t("storefrontV5.preview.store.prep", {
          min: view.prepMinutesMin,
          max: view.prepMinutesMax,
        })}
      </span>
      {rating}
    </>
  );
}

export function ModesCard({
  flat,
  selected,
}: {
  flat?: boolean;
  selected?: "pickup" | "delivery" | "table";
}) {
  const { t } = useTranslation();
  const data = usePreview();
  const attrs = hot("recebe", t("storefrontV5.preview.hot.modes"));
  if (!data.modes.length)
    return (
      <div className={`sfs-modes${flat ? " flat" : ""}`} data-anchor="modes" {...attrs}>
        <div className="sfs-modes__addr">
          <Info size={16} aria-hidden="true" />
          {t("storefrontV5.preview.store.noModes")}
        </div>
      </div>
    );
  const on = selected && data.modes.includes(selected) ? selected : data.modes[0];
  return (
    <div className={`sfs-modes${flat ? " flat" : ""}`} data-anchor="modes" {...attrs}>
      <div className="sfs-seg">
        {data.modes.map((mode) => (
          <span key={mode} className={mode === on ? "on" : undefined}>
            {t(`storefrontV5.preview.store.mode.${mode}`)}
          </span>
        ))}
      </div>
      <div className="sfs-modes__addr">
        {on === "pickup" ? (
          <MapPin size={16} aria-hidden="true" />
        ) : on === "delivery" ? (
          <Truck size={16} aria-hidden="true" />
        ) : (
          <Utensils size={16} aria-hidden="true" />
        )}
        {on === "pickup" && data.pickupAddress
          ? data.pickupAddress
          : t(`storefrontV5.preview.store.modeHint.${on}`)}
      </div>
    </div>
  );
}

/** Fechada, pausada, "abre com o caixa", aviso do dia ou frete gratis. */
export function NoticeBlock() {
  const { t } = useTranslation();
  const data = usePreview();
  const { open, view } = data;
  if (open?.kind === "closed" || open?.kind === "paused") {
    /*
     * A MESMA REGRA DA LOJA (`HomeContent`, revisao de UX da R4, m6): com a
     * proxima abertura conhecida — inclusive a volta da pausa — a manchete
     * diz quando ("Fechado · abre hoje as 11:00", sem acento aqui so
     * porque o comentario conta no portao de i18n); sem ela, "Fechado agora"
     * ou "Pedidos pausados agora". O dia e o do calendario da FILIAL, e o dia
     * da semana sai sem "-feira", como na loja.
     */
    const opens = open.nextOpenAt;
    const paused = open.kind === "paused" && !opens;
    const day = opens ? relativeDay(opens, data.now, data.timezone) : null;
    return (
      <div
        className="sfs-closed"
        data-anchor="notice"
        {...hot(
          "horarios",
          t(paused ? "storefrontV5.preview.hot.pause" : "storefrontV5.preview.hot.hours"),
          paused ? "pausa" : "semana",
        )}
      >
        <span className="sfs-closed__ic">
          {paused ? <Pause size={20} aria-hidden="true" /> : <Clock size={20} aria-hidden="true" />}
        </span>
        <div>
          <b>
            {opens
              ? t("storefrontV5.preview.store.closedOpens", {
                  when:
                    day === "today"
                      ? t("storefrontV5.preview.store.closedToday")
                      : day === "tomorrow"
                        ? t("storefrontV5.preview.store.closedTomorrow")
                        : t(`storefrontV5.preview.store.weekday.${storefrontWeekdayIndex(opens, data.timezone)}`),
                  time: wallClock(opens, data.timezone),
                })
              : t(
                  paused
                    ? "storefrontV5.preview.store.pausedTitle"
                    : "storefrontV5.preview.store.closedTitle",
                )}
          </b>
          <small>
            {t(
              paused
                ? "storefrontV5.preview.store.pausedBody"
                : "storefrontV5.preview.store.closedBody",
            )}
          </small>
        </div>
      </div>
    );
  }
  if (open?.kind === "cashier")
    return (
      <div
        className="sfs-notice"
        data-anchor="notice"
        {...hot("horarios", t("storefrontV5.preview.hot.hours"), "semana")}
      >
        <Clock size={20} aria-hidden="true" />
        <span>{t("storefrontV5.preview.store.cashier")}</span>
      </div>
    );
  if (view.notice)
    return (
      <div
        className="sfs-notice"
        data-anchor="notice"
        {...hot("aviso", t("storefrontV5.preview.hot.notice"))}
      >
        <Info size={20} aria-hidden="true" />
        <span>{view.notice}</span>
      </div>
    );
  if (view.freeDeliveryAboveCents !== null && view.acceptsDelivery)
    return (
      <div
        className="sfs-notice"
        data-anchor="notice"
        {...hot("tempos", t("storefrontV5.preview.hot.free"), "frete")}
      >
        <Info size={20} aria-hidden="true" />
        <span>
          {t("storefrontV5.preview.store.freeDelivery", {
            value: formatCurrency(view.freeDeliveryAboveCents),
          })}
        </span>
      </div>
    );
  return null;
}

/** O fundo de uma campanha: foto com enquadramento, ou a arte da loja. */
function campaignStyle(item: {
  imageUrl?: string | null;
  gradientKey?: string | null;
  focalX?: number | null;
  focalY?: number | null;
}) {
  if (item.imageUrl)
    return {
      backgroundImage: `url("${item.imageUrl}")`,
      backgroundPosition: `${(item.focalX ?? 0.5) * 100}% ${(item.focalY ?? 0.5) * 100}%`,
    };
  return { backgroundImage: `var(--store-art-${item.gradientKey ?? "ember"})` };
}

export function StoriesRow() {
  const { t } = useTranslation();
  const data = usePreview();
  if (!data.stories.length) return null;
  return (
    <div
      className="sfs-stories"
      data-anchor="stories"
      {...hot("stories", t("storefrontV5.preview.hot.stories"))}
    >
      {data.stories.map((story) => (
        <div key={story.id} className="sfs-story">
          <div className="sfs-story__ring">
            <div className="sfs-story__img" style={campaignStyle(story)}>
              {story.imageUrl ? null : story.emoji}
            </div>
          </div>
          <span>{story.label || story.title}</span>
        </div>
      ))}
    </div>
  );
}

export function BannersRow({ top }: { top?: boolean }) {
  const { t } = useTranslation();
  const data = usePreview();
  if (!data.banners.length)
    return data.panel === "banners" ? (
      <div className={`sfs-banners${top ? " top" : ""}`} data-anchor="banners">
        <div className="sfs-banner sfs-banner--empty">
          {t("storefrontV5.preview.store.firstBanner")}
        </div>
      </div>
    ) : null;
  return (
    <div data-anchor="banners" {...hot("banners", t("storefrontV5.preview.hot.banners"))}>
      <div className={`sfs-banners${top ? " top" : ""}`}>
        {data.banners.slice(0, 6).map((banner) => (
          <div
            key={banner.id}
            className={`sfs-banner${banner.imageUrl ? " has-img" : ""}`}
            style={campaignStyle(banner)}
          >
            {banner.eyebrow ? <small>{banner.eyebrow}</small> : null}
            <b>{banner.title || t("storefrontV5.preview.store.bannerTitle")}</b>
            {banner.subtitle ? <p>{banner.subtitle}</p> : null}
            {banner.imageUrl ? null : (
              <span className="sfs-banner__emoji">{banner.emoji}</span>
            )}
          </div>
        ))}
      </div>
      <div className="sfs-dots" aria-hidden="true">
        {data.banners.slice(0, 6).map((banner, index) => (
          <i key={banner.id} className={index === 0 ? "on" : undefined} />
        ))}
      </div>
    </div>
  );
}

export function ProductCard({
  item,
  compact,
}: {
  item: { name: string; priceCents: number; imageUrl: string | null; minutes?: number | null; isNew?: boolean };
  compact?: boolean;
}) {
  const { t } = useTranslation();
  const data = usePreview();
  return (
    <div className="sfs-pcard">
      <div
        className="sfs-pcard__img"
        style={item.imageUrl ? { backgroundImage: `url("${item.imageUrl}")` } : undefined}
      >
        {item.imageUrl ? null : (
          <span className="sfs-pcard__initial">{initialsOf(item.name)}</span>
        )}
        {!compact && item.isNew && data.view.newBadgeDays > 0 ? (
          <span className="sfs-pcard__tag sfs-pcard__tag--new">
            {t("storefrontV5.preview.store.new")}
          </span>
        ) : null}
        <span className="sfs-pcard__plus">
          <Plus size={20} aria-hidden="true" />
        </span>
      </div>
      <div className="sfs-pcard__t">
        <b>{item.name}</b>
        <Price cents={item.priceCents} />
        {!compact && item.minutes ? (
          <span className="sfs-eta">
            <Clock size={13} aria-hidden="true" />
            {t("storefrontV5.preview.store.minutes", { count: item.minutes })}
          </span>
        ) : null}
      </div>
    </div>
  );
}

export function ProductRail() {
  const { t } = useTranslation();
  const data = usePreview();
  const featured = data.categories.find(
    (category) => category.id === data.view.featuredCategoryId,
  );
  return (
    <>
      <div className="sfs-search">
        <Search size={20} aria-hidden="true" />
        {t("storefrontV5.preview.store.search")}
      </div>
      {data.categories.length ? (
        <div className="sfs-cats">
          {data.categories.slice(0, 6).map((category, index) => (
            <span key={category.id} className={`sfs-cat${index === 0 ? " on" : ""}`}>
              {category.name}
            </span>
          ))}
        </div>
      ) : null}
      <div
        data-anchor="rail"
        {...hot("destaques", t("storefrontV5.preview.hot.featured"), "categoria")}
      >
        <div className="sfs-sec">
          <span className="sfs-sec__ic">
            {featured ? (
              <Star size={16} aria-hidden="true" />
            ) : (
              <TrendingUp size={16} aria-hidden="true" />
            )}
          </span>
          <h2>{featured ? featured.name : t("storefrontV5.preview.store.popular")}</h2>
          <small>
            {t(
              featured
                ? "storefrontV5.preview.store.featured"
                : "storefrontV5.preview.store.house",
            )}
          </small>
        </div>
        {data.items.length ? (
          <div className="sfs-rail">
            {data.items.slice(0, 4).map((item) => (
              <ProductCard key={item.id} item={item} />
            ))}
          </div>
        ) : (
          <p className="sfs-muted sfs-pad">
            {t(
              data.canViewCatalog
                ? "storefrontV5.preview.store.noProducts"
                : "storefrontV5.preview.store.noCatalogPermission",
            )}
          </p>
        )}
      </div>
    </>
  );
}

export function ClubTeaser() {
  const { t } = useTranslation();
  const data = usePreview();
  const teaser = data.teaser;
  if (!teaser.enabled || !data.loyalty?.enabled || !data.caps.loyalty) return null;
  const rate = data.loyalty.pointsPerReal;
  return (
    <div
      className="sfs-club"
      data-anchor="club"
      {...hot("clube", t("storefrontV5.preview.hot.clubBanner"), "banner")}
    >
      <div className="sfs-club__top">
        <div>
          <small>
            <Sparkles size={15} aria-hidden="true" />
            {teaser.eyebrow}
          </small>
          <b>{teaser.title}</b>
          {teaser.description ? <p>{teaser.description}</p> : null}
          {teaser.showRate ? (
            <span className="sfs-club__rate">
              {t("storefrontV5.preview.store.clubRate", { count: rate })}
            </span>
          ) : null}
          {teaser.showPoints && data.profile === "member" ? (
            <span className="sfs-club__rate">
              {t("storefrontV5.preview.store.clubPoints")}
            </span>
          ) : null}
        </div>
        <img src={teaser.imageUrl ?? "/assets/club-rewards-v1.webp"} alt="" />
      </div>
      <div className="sfs-club__foot">
        <span>{t("storefrontV5.preview.store.clubFoot")}</span>
        <span className="sfs-club__btn">
          {teaser.buttonLabel}
          <ChevronRight size={16} aria-hidden="true" />
        </span>
      </div>
    </div>
  );
}

/** O cabecalho compacto da loja ao rolar (logo · nome · estado · busca · sacola). */
export function CompactHeader() {
  const { t } = useTranslation();
  const data = usePreview();
  const open = data.open;
  const state =
    !open || open.kind === "open" || open.kind === "cashier"
      ? ["storefrontV5.preview.store.openNow", "ok"]
      : open.kind === "paused"
        ? ["storefrontV5.preview.store.pausedShort", "warn"]
        : ["storefrontV5.preview.store.closed", "off"];
  return (
    <div className="sfs-compact" aria-hidden="true">
      <StoreLogo square />
      <div
        className="sfs-compact__t"
        {...hot("marca", t("storefrontV5.preview.hot.name"), "nomes")}
      >
        <b>{data.name}</b>
        <small className={`is-${state[1]}`}>
          <i />
          {t(state[0])}
        </small>
      </div>
      <span className="sfs-round sfs-round--line">
        <Search size={20} aria-hidden="true" />
      </span>
      <span className="sfs-round sfs-round--acc">
        <ShoppingBag size={20} aria-hidden="true" />
      </span>
    </div>
  );
}

export function DraftRibbon() {
  const { t } = useTranslation();
  const data = usePreview();
  if (!data.ribbon) return null;
  return (
    <div className="sfs-ribbon" role="note">
      <Eye size={17} aria-hidden="true" />
      {t(
        data.ribbon === "noslug"
          ? "storefrontV5.preview.store.ribbonNoSlug"
          : "storefrontV5.preview.store.ribbonOffline",
      )}
    </div>
  );
}

/** O cartao do cupom na sacola: aplicado, recusado (com a frase da loja) ou vazio. */
export function CouponCard({ math }: { math: CouponMath }) {
  const { t } = useTranslation();
  const data = usePreview();
  const coupon = data.cartCoupon;
  if (!coupon || !data.caps.coupon || math.state === "none")
    return (
      <div
        className="sfs-card sfs-coupon"
        data-anchor="coupon"
        {...hot("cupons", t("storefrontV5.preview.hot.coupons"), "lista")}
      >
        <span className="sfs-coupon__ic">
          <Ticket size={20} aria-hidden="true" />
        </span>
        <div className="sfs-grow">
          <b>{t("storefrontV5.preview.store.addCoupon")}</b>
        </div>
        <ChevronRight size={20} aria-hidden="true" />
      </div>
    );
  if (math.state === "applied")
    return (
      <div
        className="sfs-card sfs-coupon sfs-coupon--ok"
        data-anchor="coupon"
        {...hot(
          coupon.isWelcome ? "boasvindas" : "cupons",
          t("storefrontV5.preview.hot.coupon"),
          coupon.isWelcome ? "presente" : "lista",
        )}
      >
        <span className="sfs-coupon__ic">
          <Ticket size={20} aria-hidden="true" />
        </span>
        <div className="sfs-grow">
          <b>{t("storefrontV5.preview.store.couponApplied", { code: coupon.code })}</b>
          <small>
            {math.freeShipping
              ? t("storefrontV5.preview.store.couponShipping")
              : t("storefrontV5.preview.store.couponDiscount", {
                  value: formatCurrency(math.discount),
                })}
          </small>
        </div>
        <span className="sfs-link">{t("storefrontV5.preview.store.remove")}</span>
      </div>
    );
  return (
    <div
      className="sfs-card sfs-coupon sfs-coupon--refused"
      data-anchor="coupon"
      {...hot("boasvindas", t("storefrontV5.preview.hot.why"), "porque")}
    >
      <span className="sfs-coupon__ic">
        <Ticket size={20} aria-hidden="true" />
      </span>
      <div className="sfs-grow">
        <b>{t("storefrontV5.preview.store.couponRefused", { code: coupon.code })}</b>
        <small className="is-bad">
          {t(
            math.state === "refusedFirst"
              ? "storefrontV5.welcome.quotes.first"
              : "storefrontV5.welcome.quotes.generic",
          )}
        </small>
      </div>
    </div>
  );
}

export function Totals({ math, delivery }: { math: CouponMath; delivery: boolean }) {
  const { t } = useTranslation();
  const data = usePreview();
  return (
    <div className="sfs-card">
      <div className="sfs-row">
        <span>{t("storefrontV5.preview.store.subtotal")}</span>
        <b>{formatCurrency(math.subtotal)}</b>
      </div>
      {math.state === "applied" && math.discount > 0 && data.cartCoupon ? (
        <div className="sfs-row sfs-row--ok">
          <span>
            {t("storefrontV5.preview.store.couponRow")}
          </span>
          <b>{`−${formatCurrency(math.discount)}`}</b>
        </div>
      ) : null}
      <div className="sfs-row">
        <span>
          {t(
            delivery
              ? "storefrontV5.preview.store.deliveryFee"
              : "storefrontV5.preview.store.pickupFee",
          )}
        </span>
        {/* A loja escreve "R$ 0,00" na taxa que nao ha (sacola real,
            r0-final-ux/A1-02), nao "Gratis" (m3 da revisao de fidelidade). */}
        <b>
          {delivery && !math.freeShipping
            ? t("storefrontV5.preview.store.feeAtAddress")
            : formatCurrency(0)}
        </b>
      </div>
      <div className="sfs-row sfs-row--total">
        <span>{t("storefrontV5.preview.store.total")}</span>
        <b>{formatCurrency(math.total)}</b>
      </div>
    </div>
  );
}

/** Rotulo "Rascunho" dentro do celular quando ha algo nao salvo. */
export function DraftPill({ show }: { show: boolean }) {
  const { t } = useTranslation();
  if (!show) return null;
  return <span className="sfs-draft">{t("storefrontV5.preview.draft")}</span>;
}

export function Round({ children, tone }: { children: ReactNode; tone?: "line" | "acc" | "bare" }) {
  return <span className={`sfs-round${tone ? ` sfs-round--${tone}` : ""}`}>{children}</span>;
}
