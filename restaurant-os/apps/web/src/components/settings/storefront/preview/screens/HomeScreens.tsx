import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  ChevronDown,
  Clock,
  Info,
  MapPin,
  MessagesSquare,
  Phone,
  UserRound,
  Utensils,
  X,
} from "lucide-react";
import {
  formatCurrency,
  shortMoney,
} from "../../clients-format";
import { initialsOf } from "../../status-text";
import { hot, usePreview } from "../preview-context";
import {
  BannersRow,
  ClubTeaser,
  CompactHeader,
  DraftRibbon,
  ModesCard,
  NoticeBlock,
  OpenChips,
  ProductRail,
  StatusBar,
  StoreLogo,
  StoriesRow,
  TabBar,
} from "../parts";

/*
 * Telas de entrada: a capa (CAPA) ou o cabecalho de campanhas (PROMO), o
 * pop-up de boas-vindas, a folha "Sobre a loja" e o pedido na mesa — todas por
 * cima da mesma tela inicial, como na loja.
 */

function Hero() {
  const { t } = useTranslation();
  const data = usePreview();
  const network = data.network || data.name;
  return (
    <div
      className={`sfs-hero${data.coverUrl ? "" : " no-cover"}`}
      style={
        data.coverUrl
          ? {
              backgroundImage: `url("${data.coverUrl}")`,
              backgroundPosition: data.coverPosition,
            }
          : undefined
      }
      {...hot("marca", t("storefrontV5.preview.hot.cover"), "fotos")}
    >
      {data.coverUrl ? null : (
        <span className="sfs-hero__mark" aria-hidden="true">
          {initialsOf(network).charAt(0)}
        </span>
      )}
      <div className="sfs-hero__top">
        <span
          className="sfs-loc"
          {...hot("marca", t("storefrontV5.preview.hot.label"), "nomes")}
        >
          <MapPin size={18} aria-hidden="true" />
          {data.label}
        </span>
        <span className="sfs-round">
          {data.profile === "member" ? (
            <b>{t("storefrontV5.preview.store.memberInitials")}</b>
          ) : (
            <UserRound size={20} aria-hidden="true" />
          )}
        </span>
      </div>
      <div className="sfs-brand">
        <StoreLogo />
        {/* `sfv-phone__identity`: apelido provisorio do nome e da frase, lido
            pelo teste de comportamento do Agente A ate ele migrar (Onda 2). */}
        <div
          className="sfs-brand__t sfv-phone__identity"
          {...hot("marca", t("storefrontV5.preview.hot.names"), "nomes")}
        >
          {data.view.tagline ? (
            <div className="sfs-tag">{data.view.tagline}</div>
          ) : null}
          <div className="sfs-name">{data.name}</div>
        </div>
        <span
          className="sfs-round sfs-round--bare"
          {...hot("sobre", t("storefrontV5.preview.hot.about"), "sobre")}
        >
          <Info size={20} aria-hidden="true" />
        </span>
      </div>
      <div className="sfs-chips">
        <OpenChips />
      </div>
    </div>
  );
}

function PromoHead() {
  const { t } = useTranslation();
  const data = usePreview();
  return (
    <>
      <div className="sfs-head">
        <StoreLogo />
        <div
          className="sfs-head__t sfv-phone__identity"
          {...hot("marca", t("storefrontV5.preview.hot.names"), "nomes")}
        >
          <small>{t("storefrontV5.preview.store.youAreAt")}</small>
          <b>
            {data.name}
            {data.view.showBranchSwitcher ? (
              <ChevronDown size={18} aria-hidden="true" />
            ) : null}
          </b>
        </div>
        <span className="sfs-round sfs-round--line">
          {data.profile === "member" ? (
            <b>{t("storefrontV5.preview.store.memberInitials")}</b>
          ) : (
            <UserRound size={20} aria-hidden="true" />
          )}
        </span>
      </div>
      <BannersRow top />
      <div className="sfs-chiprow">
        <OpenChips />
      </div>
    </>
  );
}

/** A tela inicial; `overlay` vai por cima (pop-up, folha "Sobre"). */
export function HomeScreen({ overlay }: { overlay?: ReactNode }) {
  const data = usePreview();
  const promo = data.view.homeVariant === "PROMO";
  return (
    <>
      <StatusBar light={!promo} solid={promo} />
      <CompactHeader />
      <div className="sfs__scroll" data-sfscroll data-hero={promo ? 0 : 250}>
        {promo ? <PromoHead /> : <Hero />}
        <ModesCard flat={promo} />
        <NoticeBlock />
        <StoriesRow />
        {promo ? null : <BannersRow />}
        <ProductRail />
        <ClubTeaser />
        <div className="sfs-spacer" />
      </div>
      <DraftRibbon />
      {overlay}
      <TabBar on="menu" />
    </>
  );
}

/** O pop-up de boas-vindas — ou por que ele nao aparece. */
export function WelcomeScreen() {
  const { t } = useTranslation();
  const data = usePreview();
  const coupon = data.welcome;
  if (!data.caps.coupon || !coupon || data.profile === "member") {
    const key = !data.caps.coupon
      ? "platformOff"
      : !coupon
        ? "noGift"
        : "member";
    return (
      <HomeScreen
        overlay={
          <>
            <div className="sfs-dim" />
            <div className="sfs-pop sfs-pop--note">
              <div className="sfs-pop__body">
                <b className="sfs-pop__title">
                  {t(`storefrontV5.preview.welcome.${key}.title`)}
                </b>
                <p className="sfs-muted">
                  {t(`storefrontV5.preview.welcome.${key}.body`)}
                </p>
              </div>
            </div>
          </>
        }
      />
    );
  }
  const big =
    coupon.type === "PERCENT"
      ? `${coupon.percentOff ?? 0}%`
      : coupon.type === "FIXED"
        ? shortMoney(coupon.amountOffCents ?? 0)
        : t("storefrontV5.welcome.gift.shipping");
  return (
    <HomeScreen
      overlay={
        <>
          <div className="sfs-dim" />
          <div
            className="sfs-pop"
            {...hot("boasvindas", t("storefrontV5.preview.hot.welcome"), "presente")}
          >
            <div className="sfs-pop__top">
              <span className="sfs-pop__ghost" aria-hidden="true">
                {initialsOf(data.name).charAt(0)}
              </span>
              <small>{t("storefrontV5.preview.store.giftKicker")}</small>
              <div className="sfs-pop__big">
                {big}
                <span>
                  {t(
                    coupon.type === "FREE_SHIPPING"
                      ? "storefrontV5.welcome.gift.free"
                      : "storefrontV5.welcome.gift.off",
                  )}
                </span>
              </div>
              <p>{coupon.headline || t("storefrontV5.preview.store.giftFallback")}</p>
              <span className="sfs-pop__x">
                <X size={18} aria-hidden="true" />
              </span>
            </div>
            <div className="sfs-pop__body">
              <div className="sfs-pop__code">
                <div>
                  <small>{t("storefrontV5.preview.store.yourCoupon")}</small>
                  <b>{coupon.code}</b>
                </div>
                <span>
                  {coupon.minSubtotalCents > 0
                    ? t("storefrontV5.preview.store.giftMinimum", {
                        value: formatCurrency(coupon.minSubtotalCents),
                      })
                    : t("storefrontV5.preview.store.giftFirst")}
                </span>
              </div>
              <div className="sfs-btn">{t("storefrontV5.preview.store.useCoupon")}</div>
              <div className="sfs-btn sfs-btn--ghost">
                {t("storefrontV5.preview.store.later")}
              </div>
            </div>
          </div>
        </>
      }
    />
  );
}

/** A folha "Sobre a loja" (o ⓘ da capa). */
export function InfoScreen() {
  const { t } = useTranslation();
  const data = usePreview();
  const phone = (data.view.contactPhone ?? "").replace(/\D/g, "");
  return (
    <HomeScreen
      overlay={
        <>
          <div className="sfs-dim" />
          <div
            className="sfs-sheet sfs-info"
            {...hot("sobre", t("storefrontV5.preview.hot.about"), "sobre")}
          >
            <div className="sfs-sheet__grab" />
            <h3>{data.name}</h3>
            <p>{data.view.description || t("storefrontV5.preview.store.noDescription")}</p>
            <div className="sfs-info__row">
              <Clock size={20} aria-hidden="true" />
              {data.hoursSummary ?? t("storefrontV5.preview.store.hoursCashier")}
            </div>
            {phone.length >= 8 ? (
              <div
                className={`sfs-btn sfs-btn--icon${data.view.contactWhatsApp ? " sfs-wa" : ""}`}
                {...hot("sobre", t("storefrontV5.preview.hot.contact"), "contato")}
              >
                {data.view.contactWhatsApp ? (
                  <MessagesSquare size={20} aria-hidden="true" />
                ) : (
                  <Phone size={20} aria-hidden="true" />
                )}
                {data.view.contactWhatsApp
                  ? t("storefrontV5.preview.store.whatsapp")
                  : t("storefrontV5.preview.store.call", {
                      phone: data.view.contactPhone,
                    })}
              </div>
            ) : null}
          </div>
        </>
      }
    />
  );
}

/** O pedido feito pelo QR da mesa. */
export function TableScreen() {
  const { t } = useTranslation();
  const data = usePreview();
  if (!data.view.acceptsTable || !data.caps.table)
    return (
      <>
        <StatusBar solid />
        <div className="sfs-404">
          <div>
            <b>{t("storefrontV5.preview.tableOrder.offTitle")}</b>
            <small>{t("storefrontV5.preview.tableOrder.offBody")}</small>
          </div>
        </div>
      </>
    );
  return (
    <>
      <StatusBar light />
      <CompactHeader />
      <div className="sfs__scroll" data-sfscroll data-hero={250}>
        <Hero />
        <div className="sfs-modes">
          <div className="sfs-seg">
            <span>{t("storefrontV5.preview.store.mode.pickup")}</span>
            <span>{t("storefrontV5.preview.store.mode.delivery")}</span>
            <span className="on">{t("storefrontV5.preview.store.mode.table")}</span>
          </div>
          <div className="sfs-modes__addr">
            <Utensils size={16} aria-hidden="true" />
            {t("storefrontV5.preview.tableOrder.where")}
          </div>
        </div>
        <div
          className="sfs-tablebar"
          data-anchor="table"
          {...hot("mesas", t("storefrontV5.preview.hot.tables"))}
        >
          <Utensils size={20} aria-hidden="true" />
          <span>
            <b>{t("storefrontV5.preview.tableOrder.title")}</b>
            <small>{t("storefrontV5.preview.tableOrder.body")}</small>
          </span>
        </div>
        <ProductRail />
        <div className="sfs-spacer" />
      </div>
      <TabBar on="menu" />
    </>
  );
}
