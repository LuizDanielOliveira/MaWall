/**
 * "Precisa de voce": o aviso aberto mais urgente, ou "Tudo em ordem". Os dois
 * estados (e o carregando e o erro) tem a MESMA altura: a tela nao pula quando
 * um aviso chega ou some.
 */
import { useTranslation } from "react-i18next";
import {
  alertIcon,
  alertTone,
  needCopy,
  pickUrgentAlert,
} from "../../../lib/owner-today-model";
import { OwnerIcon } from "../../ui/Icon";
import { ErrorRetry, Skeleton } from "../../ui/States";
import { useOwner } from "../../use-owner";
import type { TodayData } from "./use-today-data";

export function NeedCard({ alerts }: Pick<TodayData, "alerts">) {
  const { t } = useTranslation();
  const { lens, openAlert } = useOwner();

  if (alerts.isError && !alerts.data) {
    return (
      <div className="ow-card ow-need ow-need--state ow-in" data-ow-need="">
        <ErrorRetry inline busy={alerts.isFetching} onRetry={() => void alerts.refetch()} />
      </div>
    );
  }
  if (!alerts.data) {
    return (
      <div className="ow-card ow-need ow-need--state ow-in" data-ow-need="" aria-hidden="true">
        <Skeleton width="2.5rem" height="2.5rem" />
        <span className="ow-need__lines">
          <Skeleton width="70%" height="1rem" />
          <Skeleton width="45%" height="0.875rem" />
        </span>
      </div>
    );
  }

  const pick = pickUrgentAlert(alerts.data, lens.brandId);
  const copy = needCopy(pick);

  if (!pick || copy.state === "clear") {
    return (
      <div className="ow-card ow-need ow-in" data-ow-need="">
        <span className="ow-sq ow-sq--ok">
          <OwnerIcon name="check" />
        </span>
        <span className="ow-need__text">
          <strong className="ow-need__title">{t("owner.today.need.clearTitle")}</strong>
          <span className="ow-need__sub" data-ow-message="">{t("owner.today.need.clearBody")}</span>
        </span>
        <span />
      </div>
    );
  }

  const tone = alertTone(pick.alert.severity);
  return (
    <button
      type="button"
      className={pick.critical ? "ow-card ow-need ow-need--critical ow-in" : "ow-card ow-need ow-in"}
      data-ow-need=""
      onClick={() => openAlert(pick.alert.id)}
    >
      <span className={`ow-sq ow-sq--${tone}`}>
        <OwnerIcon name={alertIcon(pick.alert.module)} />
      </span>
      <span className="ow-need__text">
        <strong className="ow-need__title">{copy.title}</strong>
        <span className="ow-need__sub" data-ow-message="">{t(copy.subKey, copy.params)}</span>
      </span>
      <OwnerIcon name="right" />
    </button>
  );
}
