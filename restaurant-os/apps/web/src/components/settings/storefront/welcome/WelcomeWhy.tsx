import { useTranslation } from "react-i18next";
import { BarChart3, ChevronRight, Smartphone } from "lucide-react";
import { formatCurrency } from "../clients-format";
import { useCouponRefusals } from "../../storefront-clients-data";
import { usePanelTab } from "../panel-chrome";
import { useWelcomeInputs } from "./use-welcome";
import {
  REFUSAL_GROUP_IDS,
  WELCOME_RULE,
  refusalGroupCounts,
  whyReasons,
  type RefusalGroup,
} from "./welcome-rules";

/*
 * Presente de boas-vindas › Por que nao ganhou (SPEC §4.3, aba 3; captura 23).
 *
 * Sete motivos na ordem do que mais acontece em teste — o telefone que ja
 * pediu vem em primeiro, porque e o caso do dono e da equipe. Os que valem
 * AGORA acendem; os que nao podem acontecer nesta loja ficam "nao vale hoje".
 *
 * RECUSAS REAIS (contrato c4). O servidor conta cada recusa por cupom e por
 * motivo, numa janela de 7 dias, e nunca por cliente. Telefone, conta e
 * internet chegam juntos como "nao e o 1o pedido": a tela mostra o numero
 * no primeiro dos tres e diz que os tres estao juntos, em vez de inventar uma
 * divisao que o contador nao tem.
 */
export function WelcomeWhy() {
  const { t } = useTranslation();
  const { setTab } = usePanelTab();
  const inputs = useWelcomeInputs();
  const { coupon } = inputs;
  const refusals = useCouponRefusals(
    inputs.engine.token,
    coupon?.id ?? null,
    Boolean(coupon),
  );
  const counts = refusalGroupCounts(refusals.data);
  const reasons = whyReasons({
    coupon,
    platform: inputs.platform,
    acceptsPickup: inputs.acceptsPickup,
    acceptsDelivery: inputs.acceptsDelivery,
    requireAccount: inputs.requireAccount,
    accountsExist: inputs.accountsExist,
    clientIpTrusted: inputs.clientIpTrusted,
    now: inputs.now,
  });
  const shownGroups = new Set<RefusalGroup>();
  /*
   * O resumo das recusas so lista os grupos que NAO tem linha propria
   * (telefone no limite, sacola mudou, conta trocada): os outros ja aparecem
   * como selo na linha do motivo. Repetir os dois deixava a aba mais alta que
   * a gaveta a 1440x900 — a lista e a dica do teste caiam para baixo da dobra
   * (bancada 23, integracao R1/R2).
   */
  const rowGroups = new Set(reasons.map((reason) => reason.group));
  const minimum = coupon ? formatCurrency(coupon.minSubtotalCents) : "";
  const subtitle = (id: (typeof reasons)[number]["id"]) => {
    const base = `storefrontV5.welcome.why.${id}`;
    if (id === "internet")
      return t(inputs.requireAccount ? `${base}.subOff` : `${base}.sub`, {
        hours: WELCOME_RULE.ipWindowHours,
      });
    if (id === "state" && coupon) {
      const reason = reasons.find((item) => item.id === "state");
      if (reason?.hit)
        return t(
          !coupon.active
            ? `${base}.subPaused`
            : coupon.endsAt &&
                new Date(coupon.endsAt).getTime() <= inputs.now.getTime()
              ? `${base}.subExpired`
              : coupon.startsAt &&
                  new Date(coupon.startsAt).getTime() > inputs.now.getTime()
                ? `${base}.subScheduled`
                : `${base}.subExhausted`,
        );
    }
    if (id === "platform")
      return t(
        inputs.platform === "off"
          ? `${base}.subOff`
          : inputs.platform === "on"
            ? `${base}.subOn`
            : `${base}.subUnknown`,
      );
    if (id === "mode")
      return t(
        reasons.find((item) => item.id === "mode")?.hit
          ? `${base}.subHit`
          : `${base}.sub`,
      );
    return t(`${base}.sub`);
  };

  return (
    <>
      <div className="sfk-whyhead">
        <p className="sfx-phint">{t("storefrontV5.welcome.why.intro")}</p>
      </div>
      {coupon ? (
        <section
          className="sfk-refcount"
          aria-labelledby="sfk-refcount-title"
        >
          <p className="sfk-refcount__h" id="sfk-refcount-title">
            <BarChart3 size={16} aria-hidden="true" />
            {t("storefrontV5.welcome.why.realTitle", {
              code: coupon.code,
              days: refusals.data?.days ?? 7,
            })}
          </p>
          {refusals.isLoading ? (
            <p className="sfx-phint" role="status">
              {t("storefrontV5.welcome.why.realLoading")}
            </p>
          ) : refusals.isError || !counts ? (
            <p className="sfx-phint">
              {t("storefrontV5.welcome.why.realUnavailable")}
            </p>
          ) : refusals.data?.total === 0 ? (
            <p className="sfx-phint">{t("storefrontV5.welcome.why.realNone")}</p>
          ) : (
            <ul className="sfk-refcount__list">
              <li className="sfk-refcount__total">
                <b>{refusals.data?.total ?? 0}</b>
                <span>{t("storefrontV5.welcome.why.realTotal")}</span>
              </li>
              {REFUSAL_GROUP_IDS.filter(
                (group) => counts[group] > 0 && !rowGroups.has(group),
              ).map(
                (group) => (
                  <li key={group}>
                    <b>{counts[group]}</b>
                    <span>{t(`storefrontV5.welcome.why.group.${group}`)}</span>
                  </li>
                ),
              )}
            </ul>
          )}
        </section>
      ) : null}
      <ol className="sfk-why">
        {reasons.map((reason, index) => {
          const count =
            counts && reason.group && !shownGroups.has(reason.group)
              ? counts[reason.group]
              : 0;
          if (reason.group) shownGroups.add(reason.group);
          const joined = reason.group === "firstOrder";
          // "Calmo": vale, nao acendeu e nao tem recusa contada. So nesse caso
          // a explicacao e secundaria e pode sumir nas alturas curtas (CSS);
          // a plataforma ilegivel NUNCA e calma, porque "nao conseguimos ler"
          // e informacao que o dono precisa ver.
          const calm =
            reason.applies &&
            !reason.hit &&
            count === 0 &&
            !(reason.id === "platform" && inputs.platform === "unknown");
          return (
            <li
              key={reason.id}
              className={[
                reason.hit ? "is-hit" : "",
                reason.applies ? "" : "is-off",
                calm ? "is-calm" : "",
              ]
                .filter(Boolean)
                .join(" ")}
            >
              <span className="sfk-why__n" aria-hidden="true">
                {index + 1}
              </span>
              <span className="sfk-why__t">
                <b>
                  {t(`storefrontV5.welcome.why.${reason.id}.title`, {
                    min: minimum,
                    hours: WELCOME_RULE.ipWindowHours,
                  })}
                </b>
                <small>{subtitle(reason.id)}</small>
              </span>
              <span className="sfk-why__tags">
                {reason.hit ? (
                  <span className="sfx-pill sfx-pill--bad">
                    {t("storefrontV5.welcome.why.now")}
                  </span>
                ) : !reason.applies ? (
                  <span className="sfx-pill sfx-pill--off">
                    {t("storefrontV5.welcome.why.notToday")}
                  </span>
                ) : null}
                {count > 0 ? (
                  <span className="sfx-pill sfx-pill--info">
                    {t(
                      joined
                        ? "storefrontV5.welcome.why.countJoined"
                        : "storefrontV5.welcome.why.count",
                      { count },
                    )}
                  </span>
                ) : null}
              </span>
            </li>
          );
        })}
      </ol>
      <div className="sfk-tip">
        <Smartphone size={18} aria-hidden="true" />
        <div>
          <b>{t("storefrontV5.welcome.why.tipTitle")}</b>
          <span>
            {t(
              inputs.requireAccount
                ? "storefrontV5.welcome.why.tipAccount"
                : "storefrontV5.welcome.why.tipGuest",
            )}{" "}
            <button
              type="button"
              className="sfx-linkbtn"
              onClick={() => setTab("testar")}
            >
              {t("storefrontV5.welcome.why.tipCta")}
              <ChevronRight size={15} aria-hidden="true" />
            </button>
          </span>
        </div>
      </div>
    </>
  );
}
