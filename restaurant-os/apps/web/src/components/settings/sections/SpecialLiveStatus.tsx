import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { RefreshCw } from "lucide-react";
import { api } from "../../../lib/api";
import { readFiscalReadiness } from "../../../lib/fiscal-api";
import { useOnlineStatus } from "../../remote-data/use-online-status";
import { FISCAL_QUERY_KEYS } from "../fiscal/fiscal-view";
import { useSpecialSettings } from "./section-context";

function LiveReadState({
  loading,
  failed,
  retry,
}: {
  loading: boolean;
  failed: boolean;
  retry: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div
      className="ssec-live ssec-live--unread"
      role={failed ? "alert" : "status"}
    >
      <strong>
        {t(`settings.sections.common.live.${loading ? "loading" : "unread"}`)}
      </strong>
      {failed && (
        <button type="button" onClick={retry} className="ssec-live__retry">
          <RefreshCw size={14} aria-hidden="true" />
          {t("settings.sections.common.live.retry")}
        </button>
      )}
    </div>
  );
}

/** Same key, endpoint and invalidation as FiscalPanel. No extra profile read
 * is needed: readiness already supplies environment, blockers and coverage. */
export function FiscalOverview() {
  const { t } = useTranslation();
  const { token } = useSpecialSettings();
  const online = useOnlineStatus();
  const query = useQuery({
    queryKey: FISCAL_QUERY_KEYS.readiness,
    queryFn: ({ signal }) => readFiscalReadiness(token as string, signal),
    enabled: Boolean(token),
  });
  const loading = query.isPending && online && Boolean(token);
  if (!online || !token || query.isError || !query.data) {
    return (
      <LiveReadState
        loading={loading}
        failed={!loading}
        retry={() => void query.refetch()}
      />
    );
  }
  const data = query.data;
  return (
    <div className="ssec-live" data-fiscal-overview={data.state}>
      <strong role="status">
        {t(`settings.sections.common.live.fiscal.${data.state}`)}
      </strong>
      <span className="ssec-live__environment">
        {t(
          `settings.sections.common.live.environment.${data.profile.sefazEnvironment}`,
        )}
      </span>
      <dl className="ssec-live__metrics">
        <div>
          <dt>{t("settings.sections.common.live.products")}</dt>
          <dd>
            {data.products.covered} / {data.products.active}
          </dd>
        </div>
        <div>
          <dt>{t("settings.sections.common.live.requirements")}</dt>
          <dd>{data.blockers.length}</dd>
        </div>
      </dl>
      <p>{t(`settings.sections.common.live.fiscalNext.${data.state}`)}</p>
    </div>
  );
}

/** Mirrors the account panel's status precedence. Being ACTIVE is not enough
 * by itself: linked is the server's effective capability. */
export function AccountOverview() {
  const { t } = useTranslation();
  const { token } = useSpecialSettings();
  const online = useOnlineStatus();
  const query = useQuery({
    queryKey: ["payment-account", "mercadopago"],
    queryFn: () => api.paymentAccount.mercadoPagoStatus(token as string),
    enabled: Boolean(token),
    refetchInterval: 150_000,
    refetchIntervalInBackground: false,
  });
  const loading = query.isPending && online && Boolean(token);
  if (!online || !token || query.isError || !query.data) {
    return (
      <LiveReadState
        loading={loading}
        failed={!loading}
        retry={() => void query.refetch()}
      />
    );
  }
  const data = query.data;
  const state = !data.configured
    ? "unavailable"
    : data.lastErrorCode === "BRANCH_REQUIRED"
      ? "branch"
      : data.linked
        ? "linked"
        : data.state === "PENDING_AUTHORIZATION"
          ? "pending"
          : data.state === "REVOKED"
            ? "revoked"
            : data.state === "SUSPENDED"
              ? "suspended"
              : "unlinked";
  return (
    <div className="ssec-live" data-account-overview={state}>
      <strong role="status">
        {t(`settings.sections.common.live.account.${state}`)}
      </strong>
      {data.environment === "production" || data.environment === "sandbox" ? (
        <span className="ssec-live__environment">
          {t(
            `settings.sections.common.live.accountEnvironment.${data.environment}`,
          )}
        </span>
      ) : null}
      {data.linked && (
        <p>
          {t(
            `settings.sections.common.live.${data.cardReady ? "cardReady" : "cardPending"}`,
          )}
        </p>
      )}
    </div>
  );
}
