import { useState, type CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import {
  Check,
  CircleAlert,
  Info,
  PartyPopper,
  Pencil,
  Plus,
  TriangleAlert,
} from "lucide-react";
import type { CouponSummary } from "../../../../lib/api";
import { storefrontReadableInk } from "../../../../lib/storefront-gradient-presets";
import {
  formatCurrency,
  formatDayMonth,
  shortMoney,
} from "../clients-format";
import { useWelcomeSwap } from "../../storefront-clients-data";
import { KConfirm, KMeter } from "../clients-kit";
import { PanelNote } from "../panel-kit";
import { previewBus } from "../preview-bus";
import { useStorefrontShell } from "../shell-context";
import { useWelcomeInputs } from "./use-welcome";
import {
  couponExhaustedNow,
  couponOff,
  welcomeBlocked,
  welcomeChecks,
  type WelcomeCheck,
} from "./welcome-rules";

/*
 * Presente de boas-vindas › O presente (SPEC §4.3, aba 1; captura 20).
 *
 * O ticket na cor da filial (o mesmo que o pop-up mostra), a conferencia ao
 * vivo "O visitante novo ve o presente?" e a escolha de QUAL cupom e o
 * presente. A conferencia sai das leituras que o painel ja tem — a lista de
 * cupons, a loja publicada e, desde o contrato c3, o ticket medio dos ultimos
 * 30 dias — e cada item diz o que fazer quando esta vermelho.
 */

/** O valor do desconto no ticket ("30%", "R$ 15", "Frete"). */
function OffText({ coupon }: { coupon: CouponSummary }) {
  const { t } = useTranslation();
  const off = couponOff(coupon);
  // Um so filho flex: o valor e o "OFF" ficam juntos, o presente na ponta.
  return (
    <span>
      {off.kind === "percent"
        ? `${off.value}%`
        : off.kind === "amount"
          ? shortMoney(off.cents)
          : t("storefrontV5.welcome.gift.shipping")}
      <small>
        {t(
          off.kind === "shipping"
            ? "storefrontV5.welcome.gift.free"
            : "storefrontV5.welcome.gift.off",
        )}
      </small>
    </span>
  );
}

function CheckIcon({ tone }: { tone: WelcomeCheck["tone"] }) {
  if (tone === "ok") return <Check size={14} aria-hidden="true" />;
  if (tone === "info") return <Info size={14} aria-hidden="true" />;
  if (tone === "warn") return <CircleAlert size={14} aria-hidden="true" />;
  return <TriangleAlert size={14} aria-hidden="true" />;
}

/** Titulo e explicacao de cada item da conferencia, ja com os valores. */
function checkText(
  t: TFunction,
  check: WelcomeCheck,
  ipTrusted: boolean,
): [string, string] {
  const base = `storefrontV5.welcome.checks.${check.id}`;
  switch (check.id) {
    case "platform":
      return [t(`${base}.${check.state}`), t(`${base}.${check.state}Hint`)];
    case "state":
      return [
        t(`${base}.${check.state}`, {
          date: check.endsAt ? formatDayMonth(check.endsAt) : "",
          start: check.startsAt ? formatDayMonth(check.startsAt) : "",
        }),
        t(`${base}.${check.state}Hint`),
      ];
    case "uses":
      return [
        t(`${base}.${check.state}`, { left: check.left, cap: check.cap }),
        check.perPhone > 0
          ? t(`${base}.perPhone`, { count: check.perPhone })
          : t(`${base}.perPhoneFree`),
      ];
    case "modes":
      return [t(`${base}.${check.state}`), t(`${base}.${check.state}Hint`)];
    case "account":
      return [
        t(`${base}.${check.state}`),
        t(
          check.state === "optional" && !ipTrusted
            ? `${base}.optionalNoIpHint`
            : `${base}.${check.state}Hint`,
        ),
      ];
    case "minimum": {
      // O titulo e a dica usam os mesmos valores (a dica cita o ticket medio).
      const values = {
        min: formatCurrency(check.minCents),
        avg: check.avgCents === null ? "" : formatCurrency(check.avgCents),
      };
      return [
        t(`${base}.${check.state}`, values),
        t(`${base}.${check.state}Hint`, values),
      ];
    }
  }
}

export function WelcomeGift() {
  const { t } = useTranslation();
  const shell = useStorefrontShell();
  const inputs = useWelcomeInputs();
  const { engine, coupon } = inputs;
  const swap = useWelcomeSwap(engine.token);
  const [asking, setAsking] = useState<CouponSummary | null>(null);
  const [outcome, setOutcome] = useState<"halfway" | "failed" | null>(null);

  const checks = coupon
    ? welcomeChecks({
        coupon,
        platform: inputs.platform,
        acceptsPickup: inputs.acceptsPickup,
        acceptsDelivery: inputs.acceptsDelivery,
        requireAccount: inputs.requireAccount,
        avgTicketCents30d: inputs.avgTicketCents30d,
        now: inputs.now,
      })
    : [];
  const blocked = welcomeBlocked(checks);
  // "Ve o pop-up" so com a loja publicada confirmando o presente; a
  // conferencia local pode estar toda verde e a loja ainda nao ter relido.
  const seen = inputs.signal.welcome === "visible" && !blocked;
  const accent = inputs.accent && /^#[0-9a-f]{6}$/i.test(inputs.accent)
    ? inputs.accent
    : null;
  const ticketStyle = accent
    ? ({
        "--sfx-k-acc": accent,
        "--sfx-k-acc-ink": storefrontReadableInk(accent),
      } as CSSProperties)
    : undefined;

  function editCoupon(id: string) {
    previewBus.set({ couponIntent: { kind: "edit", id } });
    shell.openPanel("cupons");
  }
  function createGift() {
    previewBus.set({ couponIntent: { kind: "new", welcome: true } });
    shell.openPanel("cupons");
  }

  return (
    <div className="sfk-wtop">
      <div className="sfk-wticket">
        {coupon ? (
          <div className="sfk-bigticket" style={ticketStyle}>
            {/* "Editar o cupom" mora na faixa do desconto (M1 da revisao de
                fidelidade): como linha propria embaixo do ticket ele somava
                ~50 px e o corpo da gaveta rolava a 1280x800 e no celular. O
                desenho 20 nao tem enfeite nessa faixa; o confete saiu e o
                botao (44 px, com nome) entrou no lugar dele. */}
            <div className="sfk-bigticket__off">
              <OffText coupon={coupon} />
              <button
                type="button"
                className="sfk-bigticket__edit"
                onClick={() => editCoupon(coupon.id)}
              >
                <Pencil size={14} aria-hidden="true" />
                {t("storefrontV5.welcome.gift.edit")}
              </button>
            </div>
            <div className="sfk-bigticket__t">
              <b>{coupon.code}</b>
              {coupon.headline ? <span>{coupon.headline}</span> : null}
              <small>
                {[
                  coupon.minSubtotalCents > 0
                    ? t("storefrontV5.welcome.gift.from", {
                        value: formatCurrency(coupon.minSubtotalCents),
                      })
                    : t("storefrontV5.welcome.gift.noMinimum"),
                  coupon.endsAt
                    ? t("storefrontV5.welcome.gift.until", {
                        date: formatDayMonth(coupon.endsAt),
                      })
                    : null,
                  coupon.usage.cap > 0
                    ? t("storefrontV5.welcome.gift.left", {
                        count: Math.max(
                          0,
                          coupon.usage.cap - coupon.usage.redeemed,
                        ),
                      })
                    : t("storefrontV5.welcome.gift.unlimited"),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </small>
              <KMeter
                used={coupon.usage.redeemed}
                cap={coupon.usage.cap}
                label={t("storefrontV5.welcome.gift.meter")}
              />
            </div>
          </div>
        ) : (
          <div className="sfk-empty sfk-empty--gift">
            <span className="sfk-empty__art" aria-hidden="true">
              <PartyPopper size={26} />
            </span>
            <b>{t("storefrontV5.welcome.gift.noneTitle")}</b>
            <span>{t("storefrontV5.welcome.gift.noneHint")}</span>
          </div>
        )}
      </div>

      <div className="sfk-wpickwrap">
        <h4 className="sfx-psec__title">{t("storefrontV5.welcome.gift.which")}</h4>
        {asking ? (
          <KConfirm
            tone="warn"
            title={t("storefrontV5.welcome.gift.swapTitle", {
              code: asking.code,
            })}
            body={
              coupon
                ? t("storefrontV5.welcome.gift.swapBody", { old: coupon.code })
                : undefined
            }
            confirmLabel={t("storefrontV5.welcome.gift.swapConfirm")}
            keepLabel={t("storefrontV5.welcome.gift.swapKeep")}
            busy={swap.busy}
            onKeep={() => setAsking(null)}
            onConfirm={() => {
              const next = asking;
              setOutcome(null);
              void swap.swap(coupon, next).then((result) => {
                setAsking(null);
                setOutcome(result === "done" ? null : result);
              });
            }}
          />
        ) : null}
        {outcome ? (
          <PanelNote tone="bad" role="alert">
            <p>
              {t(
                outcome === "halfway"
                  ? "storefrontV5.welcome.gift.halfway"
                  : "storefrontV5.welcome.gift.failed",
              )}
            </p>
            {swap.error ? <p>{swap.error}</p> : null}
          </PanelNote>
        ) : null}
        <div
          className="sfk-wpick"
          role="radiogroup"
          aria-label={t("storefrontV5.welcome.gift.which")}
        >
          {inputs.candidates.map((candidate) => {
            const picked = candidate.isWelcome;
            return (
              <button
                key={candidate.id}
                type="button"
                role="radio"
                aria-checked={picked}
                className={`sfk-wpick__item${picked ? " is-picked" : ""}`}
                disabled={swap.busy || !engine.canManage}
                onClick={() => {
                  if (picked) return;
                  setOutcome(null);
                  setAsking(candidate);
                }}
              >
                <span className="sfk-wpick__off" aria-hidden="true">
                  <OffText coupon={candidate} />
                </span>
                <span className="sfk-wpick__t">
                  <b>{candidate.code}</b>
                  <small>
                    {[
                      candidate.headline,
                      couponExhaustedNow(candidate)
                        ? t("storefrontV5.panels.cupons.exhausted")
                        : t(`settings.coupons.status.${candidate.status}`),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </small>
                </span>
                {picked ? (
                  <span className="sfx-okmark">
                    <Check size={14} aria-hidden="true" />
                  </span>
                ) : null}
              </button>
            );
          })}
          <button
            type="button"
            className="sfk-wpick__add"
            disabled={!engine.canManage}
            onClick={createGift}
          >
            <Plus size={16} aria-hidden="true" />
            {t("storefrontV5.welcome.gift.create")}
          </button>
        </div>
        {/* Dica secundaria: sai na faixa de ate 860 px de altura (SPEC §2). */}
        <p className="sfk-f__hint sfx-dense-hide">
          {t("storefrontV5.welcome.gift.pickHint")}
        </p>
      </div>

      <section
        className="sfk-seecheck"
        aria-labelledby="sfk-seecheck-title"
      >
        <div className="sfk-seecheck__h">
          <h4 id="sfk-seecheck-title">
            {t("storefrontV5.welcome.gift.seesTitle")}
          </h4>
          {!coupon ? (
            <span className="sfx-pill sfx-pill--off">
              {t("storefrontV5.welcome.gift.seesNone")}
            </span>
          ) : blocked || inputs.signal.welcome === "hidden" ? (
            <span className="sfx-pill sfx-pill--bad">
              {t("storefrontV5.welcome.gift.seesNo")}
            </span>
          ) : seen ? (
            <span className="sfx-pill sfx-pill--ok">
              <Check size={13} aria-hidden="true" />
              {t("storefrontV5.welcome.gift.seesYes")}
            </span>
          ) : (
            <span className="sfx-pill sfx-pill--info">
              {t("storefrontV5.welcome.gift.seesUnknown")}
            </span>
          )}
        </div>
        {coupon ? (
          <ul className="sfk-checks">
            {checks.map((check) => {
              const [title, hint] = checkText(t, check, inputs.clientIpTrusted);
              return (
                <li key={check.id} className={`is-${check.tone}`}>
                  <i>
                    <CheckIcon tone={check.tone} />
                  </i>
                  <span>
                    <b>{title}</b>
                    <small>{hint}</small>
                  </span>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="sfx-phint">{t("storefrontV5.welcome.gift.seesNoneHint")}</p>
        )}
        {inputs.signal.welcome === "hidden" && !blocked ? (
          <p className="sfx-phint sfx-phint--bad">
            {t("storefrontV5.panels.boasvindas.visibility.hidden")}
          </p>
        ) : null}
      </section>
    </div>
  );
}
