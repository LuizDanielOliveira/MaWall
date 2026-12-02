/**
 * "Avisar no celular", no topo da folha de avisos: a chave e o estado em
 * palavras. Cada estado tem frase propria (`lib/owner-push-model.js`); onde
 * ligar nao e possivel, nao ha chave (nada de controle morto), e onde ha como
 * resolver, uma linha diz como.
 *
 * F6: a linha "o celular toca para..." segue a gravidade que a filial
 * escolheu, e quem ve as configuracoes da filial (`settings.view`) tem, no pe
 * do cartao, a entrada "Quando o celular toca" (a pagina filha da folha).
 */
import { useTranslation } from "react-i18next";
import { minutesToClock, pushView } from "../../../lib/owner-push-model";
import { OwnerIcon } from "../../ui/Icon";
import { Skeleton } from "../../ui/States";
import { Switch } from "../../ui/Switch";
import { useOwner } from "../../use-owner";
import { useAlertPush } from "./use-alert-push";
import { usePushPolicy } from "./use-push-policy";

/** Um celular com a onda do toque (nao ha este desenho em `ui/Icon`). */
function PhoneIcon() {
  return (
    <svg className="ow-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <rect x="7" y="3" width="10" height="18" rx="2.5" />
      <path d="M11 18h2M3.5 9.5a8 8 0 0 0 0 5M20.5 9.5a8 8 0 0 1 0 5" />
    </svg>
  );
}

/** A linha "o celular toca para..." diz a gravidade que a FILIAL escolheu (padrao: so o critico). */
const RINGS_FOR = { CRITICAL: "critical", WARNING: "criticalWarning", INFO: "criticalAll" } as const;

export function PushRow({ onAdjust }: { onAdjust?: () => void }) {
  const { t } = useTranslation();
  const { access } = useOwner();
  const push = useAlertPush({ canView: access.can.alerts, canReceive: access.can.alertsManage });
  const view = pushView(push.state);
  const on = push.state === "on" || push.state === "off-error";
  // O ajuste da filial (F6): so quem ve as configuracoes da filial le.
  const policy = usePushPolicy(access.can.stores);
  const read = policy.policy;
  const ringsFor = read?.available ? RINGS_FOR[read.minSeverity] : "critical";

  let summary;
  if (policy.query.isError && !read) summary = t("owner.alerts.push.summaryError");
  else if (!read) summary = null;
  else if (!read.available) summary = t("owner.alerts.push.summaryUnavailable");
  else if (read.quietStart !== null && read.quietEnd !== null) {
    summary = t("owner.alerts.push.quietOn", {
      start: minutesToClock(read.quietStart),
      end: minutesToClock(read.quietEnd),
    });
  } else summary = t("owner.alerts.push.quietOff");

  return (
    <section className="ow-card ow-push ow-in" aria-label={t("owner.alerts.push.title")} data-ow-push={push.state}>
      <span className={on ? "ow-push__icon ow-push__icon--on" : "ow-push__icon"}>
        <PhoneIcon />
      </span>
      <div className="ow-push__text">
        <strong className="ow-push__title">{t("owner.alerts.push.title")}</strong>
        {push.state === "checking" ? (
          <span className="ow-push__skel" aria-hidden="true">
            <Skeleton width="9rem" height="0.875rem" />
          </span>
        ) : (
          <span
            className={
              push.state === "error" || push.state === "off-error" || push.state === "denied"
                ? "ow-push__state ow-push__state--alert"
                : "ow-push__state"
            }
            data-ow-message=""
            role="status"
          >
            {t(`owner.alerts.push.state.${view.messageKey}`)}
          </span>
        )}
      </div>
      {view.toggle ? (
        <Switch
          checked={view.checked}
          busy={view.busy}
          label={t("owner.alerts.push.title")}
          onChange={(next) => void (next ? push.enable() : push.disable())}
        />
      ) : view.retry ? (
        <button type="button" className="ow-btn-soft ow-push__retry" onClick={() => void push.retry()}>
          <OwnerIcon name="retry" />
          {t("owner.state.retry")}
        </button>
      ) : null}
      {view.howKey ? (
        <p className="ow-push__line" data-ow-message="">
          {t(`owner.alerts.push.state.${view.howKey}`)}
        </p>
      ) : null}
      {view.critical ? (
        <p className="ow-push__line" data-ow-message="">
          {t(`owner.alerts.push.${ringsFor}`)}
        </p>
      ) : null}
      {access.can.stores && onAdjust ? (
        <button
          type="button"
          className="ow-push__adjust"
          aria-label={t("owner.alerts.push.adjustLabel")}
          onClick={onAdjust}
          data-ow-push-adjust=""
        >
          <span className="ow-push__adjust-text">
            <strong>{t("owner.alerts.push.adjust")}</strong>
            {summary ? (
              <small>{summary}</small>
            ) : (
              <span className="ow-push__skel" aria-hidden="true">
                <Skeleton width="8rem" height="0.8125rem" />
              </span>
            )}
          </span>
          <OwnerIcon name="right" />
        </button>
      ) : null}
    </section>
  );
}
