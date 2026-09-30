import { useEffect, useState, type CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import {
  ExternalLink,
  House,
  MapPin,
  ShoppingBag,
  Ticket,
  UserRound,
  Star,
} from "lucide-react";
import { formatCurrency } from "../../ui/formatters";
import type {
  Product,
  StorefrontConfig,
  StorefrontPublishedState,
  StorefrontGradientKey,
} from "../../lib/api";
import {
  STOREFRONT_GRADIENTS,
  STOREFRONT_PREVIEW_COLORS,
} from "../../lib/storefront-gradient-presets";
import "@fontsource-variable/space-grotesk";
import "@fontsource-variable/hanken-grotesk";
import "./storefront-preview.css";

export type StorefrontCampaignPreview = {
  id: string;
  title?: string;
  label?: string;
  eyebrow?: string | null;
  imageUrl?: string | null;
  gradientKey?: StorefrontGradientKey | null;
  emoji?: string | null;
};
type Props = {
  data: StorefrontConfig;
  storeName: string;
  publicLink: string | null;
  publicState?: StorefrontPublishedState;
  products?: Product[];
  draft: boolean;
  accentColor?: string;
  campaignDraft?: {
    banner?: StorefrontCampaignPreview | null;
    story?: StorefrontCampaignPreview | null;
  };
};
export function StorefrontPreview({
  data,
  storeName,
  publicLink,
  publicState,
  products = [],
  draft,
  accentColor,
  campaignDraft,
}: Props) {
  const { t } = useTranslation();
  const [dark, setDark] = useState(false);
  const [variant, setVariant] = useState<"CAPA" | "PROMO" | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [brokenLogo, setBrokenLogo] = useState(false);
  const [brokenCover, setBrokenCover] = useState(false);
  useEffect(() => setBrokenLogo(false), [data.logoUrl]);
  useEffect(() => setBrokenCover(false), [data.coverUrl]);
  useEffect(() => {
    let disposed = false;
    setQr(null);
    if (publicLink)
      void import("qrcode-generator")
        .then(({ default: qrcode }) => {
          const code = qrcode(0, "M");
          code.addData(publicLink);
          code.make();
          if (!disposed) setQr(code.createDataURL(4));
        })
        .catch(() => undefined);
    return () => {
      disposed = true;
    };
  }, [publicLink]);
  const colors = STOREFRONT_PREVIEW_COLORS[dark ? "dark" : "light"];
  const style = {
    "--ros-sfv-paper": colors.paper,
    "--ros-sfv-ink": colors.ink,
    "--ros-sfv-muted": colors.muted,
    "--ros-sfv-surface": colors.surface,
    "--ros-sfv-border": colors.border,
    // Arte da loja mantém contraste próprio, sem inverter os tokens do painel escuro.
    "--ros-sfv-white": STOREFRONT_PREVIEW_COLORS.light.surface,
    "--ros-sfv-scrim": STOREFRONT_PREVIEW_COLORS.light.ink,
    "--ros-sfv-accent":
      accentColor && /^#[0-9a-f]{6}$/i.test(accentColor)
        ? accentColor
        : "var(--ros-brand-action)",
  } as CSSProperties;
  const home = variant ?? data.homeVariant;
  const name = data.networkName || storeName;
  const initials = name
    .trim()
    .split(/\s+/)
    .map((word) => word[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
  const banner = campaignDraft?.banner ?? publicState?.banners[0];
  const stories = campaignDraft?.story
    ? [
        campaignDraft.story,
        ...(publicState?.stories ?? []).filter(
          (item) => item.id !== campaignDraft.story?.id,
        ),
      ]
    : (publicState?.stories ?? []);
  const bannerArt = banner?.gradientKey
    ? STOREFRONT_GRADIENTS[banner.gradientKey]
    : STOREFRONT_GRADIENTS.ember;
  return (
    <aside className="sfv-preview" aria-labelledby="sfv-preview-title">
      <header>
        <h4 id="sfv-preview-title">{t("storefrontV5.preview.title")}</h4>
        <span className={draft ? "sfv__draft" : "sfv__saved"}>
          {t(
            draft ? "storefrontV5.preview.draft" : "storefrontV5.preview.saved",
          )}
        </span>
      </header>
      <p className="sfv__hint">{t("storefrontV5.preview.hint")}</p>
      <div className="sfv-preview__tools">
        <button
          type="button"
          aria-pressed={dark}
          onClick={() => setDark(!dark)}
        >
          {t(dark ? "storefrontV5.options.dark" : "storefrontV5.options.light")}
        </button>
        {(["CAPA", "PROMO"] as const).map((value) => (
          <button
            key={value}
            type="button"
            aria-pressed={home === value}
            onClick={() => setVariant(value)}
          >
            {t(`storefrontV5.options.${value}`)}
          </button>
        ))}
        {variant !== null ? (
          <button type="button" onClick={() => setVariant(null)}>
            {t("storefrontV5.preview.follow")}
          </button>
        ) : null}
      </div>
      <div
        className={`sfv-phone sfv-phone--${home.toLowerCase()}`}
        style={style}
        aria-label={t("storefrontV5.preview.phone")}
      >
        <div
          className="sfv-phone__hero"
          style={{ background: STOREFRONT_GRADIENTS.ember }}
        >
          {home === "CAPA" && data.coverUrl && !brokenCover ? (
            <img
              className="sfv-phone__cover"
              src={data.coverUrl}
              alt=""
              referrerPolicy="no-referrer"
              onError={() => setBrokenCover(true)}
            />
          ) : null}
          <div className="sfv-phone__top">
            <span>
              <MapPin size={13} />
              {data.branchLabel || storeName}
            </span>
            <UserRound size={18} />
          </div>
          <div className="sfv-phone__identity">
            <span className="sfv-phone__logo">
              {data.logoUrl && !brokenLogo ? (
                <img
                  src={data.logoUrl}
                  alt=""
                  referrerPolicy="no-referrer"
                  onError={() => setBrokenLogo(true)}
                />
              ) : (
                initials
              )}
            </span>
            <div>
              {data.tagline ? <small>{data.tagline}</small> : null}
              <h5>{name}</h5>
            </div>
          </div>
          <div className="sfv-phone__meta">
            <span>{t("storefrontV5.preview.status")}</span>
            <span>
              {data.prepMinutesMin}–{data.prepMinutesMax}{" "}
              {t("storefrontV5.preview.minutes")}
            </span>
            {data.showRating &&
            data.rating?.average != null &&
            data.rating.count >= data.ratingMinReviews ? (
              <span>
                <Star size={12} />
                {data.rating.average.toFixed(1)}
              </span>
            ) : null}
          </div>
        </div>
        <div className="sfv-phone__body">
          <div className="sfv-phone__modes">
            {data.acceptsPickup ? (
              <span>{t("storefrontV5.preview.pickup")}</span>
            ) : null}
            {data.acceptsDelivery ? (
              <span>{t("storefrontV5.preview.delivery")}</span>
            ) : null}
            {data.acceptsTable ? (
              <span>{t("storefrontV5.preview.table")}</span>
            ) : null}
          </div>
          {data.notice ? (
            <p className="sfv-phone__notice">{data.notice}</p>
          ) : data.freeDeliveryAboveCents != null ? (
            <p className="sfv-phone__notice">
              {t("storefrontV5.preview.freeDelivery", {
                amount: formatCurrency(data.freeDeliveryAboveCents),
              })}
            </p>
          ) : null}
          {home === "PROMO" ? (
            <div className="sfv-phone__promo" style={{ background: bannerArt }}>
              {banner?.imageUrl ? (
                <img
                  src={banner.imageUrl}
                  alt=""
                  referrerPolicy="no-referrer"
                />
              ) : (
                <span aria-hidden="true">{banner?.emoji || "🍽️"}</span>
              )}
              <div>
                <strong>
                  {banner?.title || t("storefrontV5.preview.noBanner")}
                </strong>
                {banner?.eyebrow ? <small>{banner.eyebrow}</small> : null}
              </div>
            </div>
          ) : null}
          {stories.length ? (
            <div className="sfv-phone__stories">
              {stories.map((story) => (
                <div key={story.id}>
                  <span
                    style={{
                      background:
                        STOREFRONT_GRADIENTS[story.gradientKey ?? "fry"],
                    }}
                  >
                    {story.imageUrl ? (
                      <img
                        src={story.imageUrl}
                        alt=""
                        referrerPolicy="no-referrer"
                      />
                    ) : (
                      story.emoji
                    )}
                  </span>
                  <small>{story.label}</small>
                </div>
              ))}
            </div>
          ) : null}
          <h6>{t("storefrontV5.preview.menu")}</h6>
          {products.length ? (
            <div className="sfv-phone__products">
              {products.slice(0, 2).map((product) => (
                <article key={product.id}>
                  {product.imageUrl ? (
                    <img
                      src={product.imageUrl}
                      alt=""
                      referrerPolicy="no-referrer"
                    />
                  ) : (
                    <ShoppingBag aria-hidden="true" />
                  )}
                  <div>
                    <strong>{product.name}</strong>
                    <span>{formatCurrency(product.priceCents)}</span>
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <p className="sfv-phone__empty">
              {t("storefrontV5.preview.noProducts")}
            </p>
          )}
        </div>
        <div className="sfv-phone__tabs" aria-hidden="true">
          <House size={20} />
          <ShoppingBag size={20} />
          <Ticket size={20} />
          <UserRound size={20} />
        </div>
      </div>
      {brokenLogo || brokenCover ? (
        <p className="sfv__notice" role="status">
          {t("storefrontV5.preview.imageFallback")}
        </p>
      ) : null}
      {publicLink ? (
        <div className="sfv-preview__link">
          {qr ? (
            <img
              src={qr}
              alt={t("storefrontV5.preview.qr")}
              width={96}
              height={96}
            />
          ) : null}
          <div>
            <p className="sfv__hint">{t("storefrontV5.preview.publicHint")}</p>
            <a href={publicLink} target="_blank" rel="noreferrer">
              <ExternalLink size={16} />
              {t("storefrontV5.preview.open")}
            </a>
          </div>
        </div>
      ) : (
        <p className="sfv__notice">{t("storefrontV5.preview.noSlug")}</p>
      )}
    </aside>
  );
}
