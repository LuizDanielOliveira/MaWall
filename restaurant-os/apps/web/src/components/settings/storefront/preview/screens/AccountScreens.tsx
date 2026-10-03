import { useTranslation } from "react-i18next";
import {
  ChevronLeft,
  PartyPopper,
  Sparkles,
  Star,
  Ticket,
  UserRound,
  X,
} from "lucide-react";
import {
  formatCurrency,
  reviewTagLabel,
  shortMoney,
} from "../../clients-format";
import { SAMPLE_ORDER, type PreviewCoupon } from "../model";
import { hot, usePreview } from "../preview-context";
import { ClubTeaser, StatusBar, TabBar } from "../parts";

/*
 * Telas de depois e de fora do cardapio: a aba Cupons, Conta e Clube,
 * acompanhar o pedido, avaliar, e "Quem abre o link agora" (a loja fora do
 * ar). Com o perfil "Cliente com conta", a previa mostra o que muda para
 * quem ja pediu: o presente de 1o pedido aparece recusado, com a frase da
 * loja.
 */

function TicketOff({ coupon }: { coupon: PreviewCoupon }) {
  const { t } = useTranslation();
  return (
    <div className="sfs-ticket__l">
      {coupon.type === "PERCENT"
        ? `${coupon.percentOff ?? 0}%`
        : coupon.type === "FIXED"
          ? shortMoney(coupon.amountOffCents ?? 0)
          : t("storefrontV5.welcome.gift.shipping")}
      <small>
        {t(
          coupon.type === "FREE_SHIPPING"
            ? "storefrontV5.preview.store.freeCaps"
            : "storefrontV5.preview.store.offCaps",
        )}
      </small>
    </div>
  );
}

export function CouponsScreen() {
  const { t } = useTranslation();
  const data = usePreview();
  const member = data.profile === "member";
  return (
    <>
      <StatusBar solid />
      <div className="sfs__scroll">
        <div className="sfs-scr" data-anchor="coupons">
          <div className="sfs-bar">
            <div>
              <h2>{t("storefrontV5.preview.store.couponsTitle")}</h2>
              <small>{data.label}</small>
            </div>
          </div>
          {!data.caps.coupon || !data.coupons.length ? (
            <div className="sfs-card sfs-gate">
              <div className="sfs-gate__ic">
                <Ticket size={30} aria-hidden="true" />
              </div>
              <h3>{t("storefrontV5.preview.store.noCouponsTitle")}</h3>
              <p>{t("storefrontV5.preview.store.noCouponsBody")}</p>
            </div>
          ) : (
            data.coupons.map((coupon) => {
              const refused = coupon.isWelcome && member;
              return (
                <div key={coupon.id ?? "draft"} className="sfs-coupon-item">
                  {coupon.isWelcome && !member ? (
                    <span className="sfs-gift">
                      <PartyPopper size={14} aria-hidden="true" />
                      {t("storefrontV5.preview.store.giftBadge")}
                    </span>
                  ) : null}
                  <div
                    className={`sfs-ticket${refused ? " is-refused" : ""}`}
                    {...hot(
                      coupon.isWelcome ? "boasvindas" : "cupons",
                      t(
                        coupon.isWelcome
                          ? "storefrontV5.preview.hot.welcome"
                          : "storefrontV5.preview.hot.coupons",
                      ),
                      coupon.isWelcome ? "presente" : "lista",
                    )}
                  >
                    <TicketOff coupon={coupon} />
                    <div className="sfs-ticket__r">
                      <b>{coupon.headline || coupon.code}</b>
                      <small>
                        {[
                          coupon.minSubtotalCents > 0
                            ? t("storefrontV5.preview.store.ordersFrom", {
                                value: formatCurrency(coupon.minSubtotalCents),
                              })
                            : t("storefrontV5.preview.store.noMinimum"),
                          coupon.firstOrderOnly
                            ? t("storefrontV5.preview.store.firstOnly")
                            : null,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </small>
                      {refused ? (
                        <small className="is-bad">
                          {t("storefrontV5.welcome.quotes.first")}
                        </small>
                      ) : (
                        <span className="sfs-mono">{coupon.code}</span>
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
      <TabBar on="coupons" />
    </>
  );
}

export function AccountScreen() {
  const { t } = useTranslation();
  const data = usePreview();
  const loyalty = data.loyalty;
  if (data.profile !== "member")
    return (
      <>
        <StatusBar solid />
        <div className="sfs__scroll">
          <div className="sfs-scr">
            <div className="sfs-bar">
              <div>
                <h2>{t("storefrontV5.preview.store.accountTitle")}</h2>
                <small>{data.network || data.name}</small>
              </div>
            </div>
            <div
              className="sfs-card sfs-gate"
              {...hot("contacliente", t("storefrontV5.preview.hot.account"))}
            >
              <div className="sfs-gate__ic">
                <UserRound size={30} aria-hidden="true" />
              </div>
              {data.view.customerLoginEnabled && data.caps.customerLogin ? (
                <>
                  <h3>{t("storefrontV5.preview.store.accountGateTitle")}</h3>
                  <p>
                    {t(
                      loyalty?.enabled
                        ? "storefrontV5.preview.store.accountGateBodyClub"
                        : "storefrontV5.preview.store.accountGateBody",
                      { club: loyalty?.name ?? "" },
                    )}
                  </p>
                  <div className="sfs-btn">
                    {t("storefrontV5.preview.store.accountGateCta")}
                  </div>
                </>
              ) : (
                <>
                  <h3>{t("storefrontV5.preview.store.accountOffTitle")}</h3>
                  <p>{t("storefrontV5.preview.store.accountOffBody")}</p>
                </>
              )}
            </div>
            <ClubTeaser />
          </div>
        </div>
        <TabBar on="account" />
      </>
    );
  const levels = loyalty?.levels ?? [];
  return (
    <>
      <StatusBar solid />
      <div className="sfs__scroll">
        <div className="sfs-scr" data-anchor="account">
          <div className="sfs-bar">
            <span className="sfs-round sfs-round--acc">
              <b>{t("storefrontV5.preview.store.memberInitials")}</b>
            </span>
            <div>
              <h2>{t("storefrontV5.preview.store.hello")}</h2>
              <small>{t("storefrontV5.preview.register.phoneMasked")}</small>
            </div>
          </div>
          {loyalty?.enabled ? (
            <>
              <div
                className="sfs-club sfs-club--account"
                {...hot("clube", t("storefrontV5.preview.hot.club"), "programa")}
              >
                <small>
                  <Sparkles size={15} aria-hidden="true" />
                  {loyalty.name}
                </small>
                <div className="sfs-points">
                  {"320"}
                  <span>{t("storefrontV5.preview.store.points")}</span>
                </div>
                <div className="sfs-level" aria-hidden="true">
                  <i />
                </div>
                <div className="sfs-level__t">
                  {levels.length > 1
                    ? t("storefrontV5.preview.store.levelNext", {
                        level: levels[0].name,
                        next: levels[1].name,
                        count: Math.max(0, levels[1].minPoints - 320),
                      })
                    : levels.length
                      ? t("storefrontV5.preview.store.levelOnly", {
                          level: levels[0].name,
                        })
                      : null}
                </div>
              </div>
              <div className="sfs-label">{t("storefrontV5.preview.store.redeem")}</div>
              <div
                className="sfs-rw"
                {...hot("clube", t("storefrontV5.preview.hot.rewards"), "recompensas")}
              >
                {loyalty.rewards.slice(0, 4).map((reward) => {
                  const image = reward.imageUrl ?? data.productImage(reward.productId);
                  return (
                    <div key={reward.id}>
                      <i style={image ? { backgroundImage: `url("${image}")` } : undefined} />
                      <b>{reward.name}</b>
                      <small>
                        {t("storefrontV5.preview.store.rewardCost", {
                          count: reward.costPoints,
                        })}
                      </small>
                    </div>
                  );
                })}
              </div>
            </>
          ) : (
            <div className="sfs-card">{t("storefrontV5.preview.store.clubOff")}</div>
          )}
        </div>
      </div>
      <TabBar on="account" />
    </>
  );
}

export function TrackScreen() {
  const { t } = useTranslation();
  const data = usePreview();
  const view = data.view;
  const item = data.bag[0]?.item;
  return (
    <>
      <StatusBar solid />
      <div
        className="sfs__scroll"
        {...hot("acompanhamento", t("storefrontV5.preview.hot.tracking"), "mostrar")}
      >
        <div className="sfs-scr">
          <div className="sfs-bar">
            <span className="sfs-round">
              <ChevronLeft size={20} aria-hidden="true" />
            </span>
            <div>
              <h2>
                {t("storefrontV5.preview.track.title", {
                  number: SAMPLE_ORDER.track,
                })}
              </h2>
              <small>{t("storefrontV5.preview.track.status")}</small>
            </div>
          </div>
          <div className="sfs-card sfs-center">
            <small className="sfs-muted">{t("storefrontV5.preview.track.eta")}</small>
            <div className="sfs-eta-big">{t("storefrontV5.preview.track.etaValue")}</div>
          </div>
          {view.trackingShowsMap ? (
            <div
              className="sfs-map"
              {...hot("acompanhamento", t("storefrontV5.preview.hot.map"), "mapa")}
            >
              <i />
            </div>
          ) : null}
          {view.trackingShowsCourier ? (
            <div className="sfs-card sfs-item">
              <span className="sfs-item__img sfs-item__img--round">
                {t("storefrontV5.preview.track.courierInitials")}
              </span>
              <div>
                <b>{t("storefrontV5.preview.track.courier")}</b>
                <small className="sfs-muted">{t("storefrontV5.preview.track.courierRole")}</small>
              </div>
            </div>
          ) : null}
          <div className="sfs-card">
            <div className="sfs-tl">
              <div>{t("storefrontV5.preview.track.received")}</div>
              <div>{t("storefrontV5.preview.track.preparing")}</div>
              <div>{t("storefrontV5.preview.track.out")}</div>
              <div className="off">{t("storefrontV5.preview.track.delivered")}</div>
            </div>
          </div>
          {view.trackingShowsItems && item ? (
            <div className="sfs-card sfs-item">
              <span
                className="sfs-item__img"
                style={item.imageUrl ? { backgroundImage: `url("${item.imageUrl}")` } : undefined}
              />
              <div>
                <b>
                  {t("storefrontV5.preview.store.lineItem", { n: 1, name: item.name })}
                </b>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </>
  );
}

export function RateScreen() {
  const { t } = useTranslation();
  const data = usePreview();
  if (!data.view.reviewsEnabled)
    return (
      <>
        <StatusBar solid />
        <div className="sfs-404" {...hot("avaliacoes", t("storefrontV5.preview.hot.reviews"), "config")}>
          <div>
            <b>{t("storefrontV5.preview.rate.offTitle")}</b>
            <small>{t("storefrontV5.preview.rate.offBody")}</small>
          </div>
        </div>
      </>
    );
  const bonus =
    data.loyalty?.enabled && data.loyalty.ratingBonusPoints
      ? data.loyalty.ratingBonusPoints
      : 0;
  return (
    <>
      <StatusBar solid />
      <div
        className="sfs__scroll"
        {...hot("avaliacoes", t("storefrontV5.preview.hot.reviews"), "config")}
      >
        <div className="sfs-scr sfs-center">
          <div className="sfs-bar">
            <span className="sfs-round">
              <X size={20} aria-hidden="true" />
            </span>
          </div>
          <h2 className="sfs-title-xl">{t("storefrontV5.preview.rate.title")}</h2>
          <p className="sfs-muted">
            {t("storefrontV5.preview.rate.sub", {
              name: data.name,
              number: SAMPLE_ORDER.rated,
            })}
          </p>
          <div className="sfs-stars" aria-hidden="true">
            {[0, 1, 2, 3, 4].map((index) => (
              <Star key={index} size={40} />
            ))}
          </div>
          <div className="sfs-tags">
            {(["SABOR", "TEMPERATURA", "EMBALAGEM", "RAPIDEZ", "PORCAO"] as const).map(
              (tag, index) => (
                <span key={tag} className={index < 2 ? "on" : undefined}>
                  {reviewTagLabel(t, tag)}
                </span>
              ),
            )}
          </div>
          <div className="sfs-field sfs-field--tall">
            {t("storefrontV5.preview.rate.more")}
          </div>
          {bonus ? (
            <span className="sfs-gift">
              <Sparkles size={14} aria-hidden="true" />
              {t("storefrontV5.preview.rate.bonus", { count: bonus })}
            </span>
          ) : null}
          <div className="sfs-btn">{t("storefrontV5.preview.rate.submit")}</div>
          <p className="sfs-muted sfs-small">
            {t("storefrontV5.preview.rate.window", {
              count: data.view.reviewWindowDays,
            })}
          </p>
        </div>
      </div>
    </>
  );
}

/** "Quem abre o link agora": a loja fora do ar ou sem endereco. */
export function NotFoundScreen() {
  const { t } = useTranslation();
  const data = usePreview();
  return (
    <>
      <StatusBar solid />
      <div className="sfs-404" {...hot("situacao", t("storefrontV5.preview.hot.status"))}>
        <div>
          <i>{"404"}</i>
          <b>{t("storefrontV5.preview.notfound.title")}</b>
          <small>
            {data.live
              ? t("storefrontV5.preview.notfound.liveBody")
              : data.view.slug
                ? t("storefrontV5.preview.notfound.offBody", { slug: data.view.slug })
                : t("storefrontV5.preview.notfound.noSlugBody")}
          </small>
        </div>
      </div>
    </>
  );
}
