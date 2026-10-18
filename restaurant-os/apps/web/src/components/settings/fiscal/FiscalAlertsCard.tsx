import { useQuery } from "@tanstack/react-query";
import { BellRing, RefreshCw } from "lucide-react";
import { useId } from "react";
import { useTranslation } from "react-i18next";
import { readFiscalAlerts } from "../../../lib/fiscal-api";
import { formatDateTime } from "../../../ui/formatters";
import { fiscalErrorMessage } from "./fiscal-view";

export function FiscalAlertsCard({
  token,
  onRenewCertificate,
}: {
  token: string;
  onRenewCertificate: () => void;
}) {
  const { t } = useTranslation();
  const titleId = useId();
  const query = useQuery({
    queryKey: ["fiscal", "alerts"],
    queryFn: ({ signal }) => readFiscalAlerts(token, signal),
    refetchInterval: 60_000,
  });
  return (
    <section className="fsc-card fsc-alerts" aria-labelledby={titleId}>
      <header className="fsc-section-head">
        <span className="fsc-section-icon" aria-hidden="true">
          <BellRing size={18} />
        </span>
        <div>
          <h3 id={titleId}>{t("fiscal.alerts.title")}</h3>
          <p>{t("fiscal.alerts.intro")}</p>
        </div>
        <button
          type="button"
          className="fsc-btn is-quiet"
          disabled={query.isFetching}
          onClick={() => void query.refetch()}
          aria-label={t("fiscal.alerts.refresh")}
        >
          <RefreshCw size={16} aria-hidden="true" />
          {t("fiscal.alerts.refresh")}
        </button>
      </header>
      {query.isError ? (
        <p className="fsc-notice is-error" role="alert">
          {fiscalErrorMessage(query.error, t, t("fiscal.alerts.failed"))}
        </p>
      ) : null}
      {!query.data && !query.isError ? (
        <p aria-busy="true">{t("fiscal.alerts.loading")}</p>
      ) : null}
      {query.data ? (
        <>
          {query.data.alerts.length === 0 && !query.isError ? (
            <p className="fsc-muted" role="status">
              {t("fiscal.alerts.clear")}
            </p>
          ) : null}
          <ul className="fsc-alerts__list">
            {query.data.alerts.map((alert) => (
              <li
                key={alert.code}
                className={`fsc-alerts__item is-${alert.severity}`}
              >
                <div>
                  <strong>
                    {t(`fiscal.alerts.codes.${alert.code}`, {
                      count: alert.count,
                      days: query.data.certificate?.daysRemaining,
                    })}
                  </strong>
                  <p>{t(`fiscal.alerts.hints.${alert.code}`)}</p>
                </div>
                {alert.code === "CERTIFICATE_EXPIRING" ||
                alert.code === "CERTIFICATE_EXPIRED" ? (
                  <button
                    type="button"
                    className="fsc-btn is-quiet"
                    onClick={onRenewCertificate}
                  >
                    {t("fiscal.alerts.renew")}
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
          {query.data.truncated ? (
            <p className="fsc-notice">{t("fiscal.alerts.truncated")}</p>
          ) : null}
          <p className="fsc-muted">
            {t("fiscal.alerts.checkedAt", {
              date: formatDateTime(query.data.checkedAt),
            })}
          </p>
        </>
      ) : null}
    </section>
  );
}
