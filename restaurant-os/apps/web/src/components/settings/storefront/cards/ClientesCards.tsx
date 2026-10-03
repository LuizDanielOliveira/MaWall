import type { CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import {
  Check,
  ChevronRight,
  Download,
  Fingerprint,
  KeyRound,
  PartyPopper,
  Search,
  Smartphone,
  Star,
  Ticket,
  Trash2,
  Truck,
} from "lucide-react";
import type { CouponSummary } from "../../../../lib/api";
import { storefrontReadableInk } from "../../../../lib/storefront-gradient-presets";
import {
  formatDayMonth,
  formatNumber,
  reviewTagLabel,
  shortMoney,
} from "../clients-format";
import { useReviewSummary } from "../../storefront-clients-data";
import { KMeter } from "../clients-kit";
import { useStorefrontEngine } from "../engine-context";
import { useStorefrontShell } from "../shell-context";
import { accountSignal, couponSignal } from "../signals";
import {
  couponExhaustedNow,
  couponOff,
  welcomeCouponOf,
} from "../welcome/welcome-rules";
import { SummaryCard } from "./SummaryCard";

/*
 * O QUADRO "CLIENTES E PROMOCOES" (SPEC §3, captura 16): seis cartoes, cada um
 * com o valor de hoje e um pedaco do que o cliente ve — os cupons ativos como
 * tickets, o presente na cor da filial (o mesmo do pop-up), o Clube com as
 * recompensas, a nota que a loja mostra, os tres interruptores da conta e o
 * atendimento LGPD. O cartao inteiro abre o painel (`SummaryCard`); o unico
 * botao interno e o atalho "Testar como cliente novo", por cima do cartao.
 *
 * Os selos dizem estado, nunca fracao de opcional (SPEC §1.2 item 6): "3
 * ativos", "Visitante ve", "Ninguem ve", "Sem presente".
 */

function OffMini({ coupon }: { coupon: CouponSummary }) {
  const { t } = useTranslation();
  const off = couponOff(coupon);
  if (off.kind === "shipping")
    return (
      <span className="sfk-tk__off">
        <Truck size={15} aria-hidden="true" />
        <span className="sfk-sr">
          {t("storefrontV5.cards.cupons.shipping")}
        </span>
      </span>
    );
  return (
    <span className="sfk-tk__off">
      {off.kind === "percent" ? `${off.value}%` : shortMoney(off.cents)}
    </span>
  );
}

export function ClientesCards() {
  const { t } = useTranslation();
  const engine = useStorefrontEngine();
  const shell = useStorefrontShell();
  const data = engine.data;
  const coupons = engine.coupons.data;
  const signal = couponSignal(engine.publishedState, coupons);
  const list = coupons?.data ?? [];
  const active = list.filter(
    (coupon) => coupon.status === "ACTIVE" && !couponExhaustedNow(coupon),
  );
  const welcome = welcomeCouponOf(coupons);
  const loyalty = engine.loyalty.data;
  const products = engine.catalog.data ?? [];
  const summary = useReviewSummary(
    engine.token,
    data.reviewsEnabled && engine.canManage,
  );
  const account = accountSignal(data, engine.publishedState);
  const accent =
    engine.accentColor && /^#[0-9a-f]{6}$/i.test(engine.accentColor)
      ? engine.accentColor
      : null;
  const ticketStyle = accent
    ? ({
        "--sfx-k-acc": accent,
        "--sfx-k-acc-ink": storefrontReadableInk(accent),
      } as CSSProperties)
    : undefined;
  const rewardImages = (loyalty?.rewards ?? [])
    .filter((reward) => reward.active)
    .map(
      (reward) =>
        reward.imageUrl ??
        products.find((product) => product.id === reward.productId)
          ?.imageUrl ??
        null,
    )
    .filter((url): url is string => Boolean(url))
    .slice(0, 3);
  const welcomeOffValue = welcome ? couponOff(welcome) : null;
  const welcomeOff = !welcomeOffValue
    ? null
    : welcomeOffValue.kind === "percent"
      ? `${welcomeOffValue.value}%`
      : welcomeOffValue.kind === "amount"
        ? shortMoney(welcomeOffValue.cents)
        : t("storefrontV5.welcome.gift.shipping");
  const rating = summary.data?.average ?? data.rating.average;
  const ratingCount = summary.data?.count ?? data.rating.count;
  const tags = Object.entries(summary.data?.tags ?? {})
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3);

  return (
    <div className="sfx-board sfx-board--clientes sfk-board">
      <SummaryCard
        panel="cupons"
        status={
          signal.platform === "off" ? (
            <span className="sfx-pill sfx-pill--bad">
              {t("storefrontV5.cards.cupons.blocked")}
            </span>
          ) : (
            <span className="sfx-pill">
              {t("storefrontV5.cards.cupons.active", { count: active.length })}
            </span>
          )
        }
        sub={t(
          signal.platform === "off"
            ? "storefrontV5.cards.cupons.subBlocked"
            : "storefrontV5.cards.cupons.sub",
        )}
      >
        {list.length ? (
          <div className="sfk-tickets">
            {active.slice(0, 3).map((coupon) => (
              <span key={coupon.id} className="sfk-tk">
                <OffMini coupon={coupon} />
                <b>{coupon.code}</b>
              </span>
            ))}
            {active.length > 3 ? (
              <small className="sfk-muted">
                {t("storefrontV5.cards.cupons.more", {
                  count: active.length - 3,
                })}
              </small>
            ) : null}
            {active.length === 0 ? (
              <small className="sfk-muted">
                {t("storefrontV5.cards.cupons.noneActive")}
              </small>
            ) : null}
          </div>
        ) : (
          <div className="sfk-cardempty">
            <Ticket size={22} aria-hidden="true" />
            <b>{t("storefrontV5.cards.cupons.empty")}</b>
          </div>
        )}
      </SummaryCard>

      <SummaryCard
        panel="boasvindas"
        go={t("storefrontV5.cards.boasvindas.go")}
        status={
          !welcome ? (
            <span className="sfx-pill sfx-pill--off">
              {t("storefrontV5.cards.boasvindas.none")}
            </span>
          ) : signal.welcome === "visible" && signal.platform !== "off" ? (
            <span className="sfx-pill sfx-pill--ok">
              <Check size={13} aria-hidden="true" />
              {t("storefrontV5.cards.boasvindas.seen")}
            </span>
          ) : signal.welcome === "unknown" ? (
            <span className="sfx-pill sfx-pill--info">
              {t("storefrontV5.cards.boasvindas.unknown")}
            </span>
          ) : (
            <span className="sfx-pill sfx-pill--bad">
              {t("storefrontV5.cards.boasvindas.hidden")}
            </span>
          )
        }
        // Sem linha secundaria: a regra (o pedaco que importa) ja esta no
        // cartao, junto do atalho do teste.
        sub={false}
      >
        {welcome ? (
          <div className="sfk-vticket" style={ticketStyle}>
            <div className="sfk-vticket__top">
              <span className="sfk-vticket__off">
                {welcomeOff}
                <small>
                  {t(
                    welcome.type === "FREE_SHIPPING"
                      ? "storefrontV5.welcome.gift.free"
                      : "storefrontV5.welcome.gift.off",
                  )}
                </small>
              </span>
              <span className="sfk-vticket__gift">
                <PartyPopper size={16} aria-hidden="true" />
              </span>
              <b>{welcome.code}</b>
            </div>
            <div className="sfk-vticket__bot">
              <small>
                {[
                  welcome.minSubtotalCents > 0
                    ? t("storefrontV5.welcome.gift.from", {
                        value: shortMoney(welcome.minSubtotalCents),
                      })
                    : t("storefrontV5.welcome.gift.noMinimum"),
                  welcome.endsAt
                    ? t("storefrontV5.welcome.gift.until", {
                        date: formatDayMonth(welcome.endsAt),
                      })
                    : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </small>
              <KMeter
                used={welcome.usage.redeemed}
                cap={welcome.usage.cap}
                label={t("storefrontV5.welcome.gift.meter")}
              />
            </div>
          </div>
        ) : (
          <div className="sfk-cardempty">
            <PartyPopper size={22} aria-hidden="true" />
            <b>{t("storefrontV5.cards.boasvindas.emptyTitle")}</b>
            <span>{t("storefrontV5.cards.boasvindas.emptyHint")}</span>
          </div>
        )}
        <div className="sfk-wrule">
          <Smartphone size={16} aria-hidden="true" />
          <div>
            <span>
              {t(
                data.requireCustomerAccountBeforePayment
                  ? "storefrontV5.cards.boasvindas.ruleAccount"
                  : "storefrontV5.cards.boasvindas.rule",
              )}
            </span>
            <button
              type="button"
              className="sfx-linkbtn sfk-inner"
              onClick={() => shell.openPanel("boasvindas", "testar")}
            >
              {t("storefrontV5.cards.boasvindas.test")}
              <ChevronRight size={15} aria-hidden="true" />
            </button>
          </div>
        </div>
      </SummaryCard>

      <SummaryCard
        panel="clube"
        status={
          !engine.canManageNetwork ? (
            <span className="sfx-pill sfx-pill--off">
              {t("storefrontV5.cards.clube.network")}
            </span>
          ) : loyalty?.enabled ? (
            <span className="sfx-pill sfx-pill--ok">
              <Check size={13} aria-hidden="true" />
              {t("storefrontV5.cards.clube.on")}
            </span>
          ) : (
            <span className="sfx-pill sfx-pill--off">
              {t("storefrontV5.cards.clube.off")}
            </span>
          )
        }
        sub={
          loyalty && !loyalty.customerLoginResolved
            ? t("storefrontV5.cards.clube.needsLogin")
            : t("storefrontV5.cards.clube.sub")
        }
      >
        <div className="sfk-clubvis">
          <img src="/assets/club-rewards-v1.webp" alt="" width={56} height={56} />
          {rewardImages.length ? (
            <span className="sfk-avatars" aria-hidden="true">
              {rewardImages.map((url) => (
                <i key={url} style={{ backgroundImage: `url("${url}")` }} />
              ))}
            </span>
          ) : null}
        </div>
        {loyalty ? (
          <dl className="sfk-kvcard">
            <dt>{t("storefrontV5.cards.clube.points")}</dt>
            <dd>
              {t("storefrontV5.cards.clube.rate", {
                count: loyalty.pointsPerReal,
              })}
            </dd>
            <dt>{t("storefrontV5.cards.clube.levels")}</dt>
            <dd>
              {loyalty.levels.length
                ? loyalty.levels
                    .slice(0, 3)
                    .map((level) => level.name)
                    .join(" · ") + (loyalty.levels.length > 3 ? " …" : "")
                : t("storefrontV5.cards.clube.noLevels")}
            </dd>
            <dt>{t("storefrontV5.cards.clube.rewards")}</dt>
            <dd>
              {t("storefrontV5.cards.clube.rewardCount", {
                count: loyalty.rewards.length,
              })}
            </dd>
          </dl>
        ) : null}
      </SummaryCard>

      <SummaryCard
        panel="avaliacoes"
        status={
          data.reviewsEnabled ? (
            <span className="sfx-pill sfx-pill--ok">
              <Check size={13} aria-hidden="true" />
              {t("storefrontV5.cards.avaliacoes.on")}
            </span>
          ) : (
            <span className="sfx-pill sfx-pill--off">
              {t("storefrontV5.cards.avaliacoes.off")}
            </span>
          )
        }
        sub={
          data.showRating
            ? t("storefrontV5.cards.avaliacoes.showRating", {
                count: data.ratingMinReviews,
              })
            : t("storefrontV5.cards.avaliacoes.hiddenRating")
        }
      >
        <div className="sfk-revvis">
          <b>
            {rating === null || rating === undefined
              ? t("storefrontV5.cards.avaliacoes.noRating")
              : formatNumber(rating, {
                  minimumFractionDigits: 1,
                  maximumFractionDigits: 1,
                })}
          </b>
          <span>
            <span className="sfk-stars" aria-hidden="true">
              {[0, 1, 2, 3, 4].map((index) => (
                <Star key={index} size={14} />
              ))}
            </span>
            <small>
              {t("storefrontV5.cards.avaliacoes.count", { count: ratingCount })}
            </small>
          </span>
        </div>
        {tags.length ? (
          <ul className="sfk-tagcloud sfk-tagcloud--sm">
            {tags.map(([tag, count]) => (
              <li key={tag}>
                {reviewTagLabel(t, tag)}
                <span>{count}</span>
              </li>
            ))}
          </ul>
        ) : null}
      </SummaryCard>

      <SummaryCard
        panel="contacliente"
        status={
          account === "available" ? (
            <span className="sfx-pill sfx-pill--ok">
              <Check size={13} aria-hidden="true" />
              {t("storefrontV5.cards.contacliente.available")}
            </span>
          ) : account === "off" ? (
            <span className="sfx-pill sfx-pill--off">
              {t("storefrontV5.cards.contacliente.off")}
            </span>
          ) : account === "requiredDown" ? (
            <span className="sfx-pill sfx-pill--bad">
              {t("storefrontV5.cards.contacliente.requiredDown")}
            </span>
          ) : account === "unavailable" ? (
            <span className="sfx-pill sfx-pill--warn">
              {t("storefrontV5.cards.contacliente.unavailable")}
            </span>
          ) : (
            <span className="sfx-pill sfx-pill--info">
              {t("storefrontV5.cards.contacliente.unknown")}
            </span>
          )
        }
        sub={t(
          data.requireCustomerAccountBeforePayment
            ? "storefrontV5.cards.contacliente.required"
            : "storefrontV5.cards.contacliente.optional",
        )}
      >
        <ul className="sfk-acctvis">
          {(
            [
              "customerLoginEnabled",
              "requireCustomerAccountBeforePayment",
              "customerSavedCardsEnabled",
            ] as const
          ).map((field) => (
            <li key={field} className={data[field] ? "is-on" : undefined}>
              <i aria-hidden="true" />
              {t(`storefrontV5.cards.contacliente.${field}`)}
              <span className="sfk-sr">
                {t(
                  data[field]
                    ? "storefrontV5.cards.contacliente.isOn"
                    : "storefrontV5.cards.contacliente.isOff",
                )}
              </span>
            </li>
          ))}
        </ul>
      </SummaryCard>

      <SummaryCard
        panel="privacidade"
        go={t("storefrontV5.cards.privacidade.go")}
        sub={t("storefrontV5.cards.privacidade.sub")}
      >
        <div className="sfk-lgpdvis">
          <span aria-hidden="true">
            <Fingerprint size={20} />
          </span>
          <p>{t("storefrontV5.cards.privacidade.question")}</p>
        </div>
        <ul className="sfk-lgpdsteps" aria-hidden="true">
          <li>
            <Search size={14} />
            <span>{t("storefrontV5.cards.privacidade.search")}</span>
          </li>
          <li>
            <Download size={14} />
            <span>{t("storefrontV5.cards.privacidade.export")}</span>
          </li>
          <li>
            <KeyRound size={14} />
            <span>{t("storefrontV5.cards.privacidade.reset")}</span>
          </li>
          <li>
            <Trash2 size={14} />
            <span>{t("storefrontV5.cards.privacidade.erase")}</span>
          </li>
        </ul>
      </SummaryCard>
    </div>
  );
}
