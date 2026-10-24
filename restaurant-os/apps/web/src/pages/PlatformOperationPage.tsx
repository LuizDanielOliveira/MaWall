import {
  usePlatformReadPermitted,
  tenantNeedsReview,
} from "./platform-page-model";
import type { QueryKey, UseQueryResult } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type {
  api,
  PlatformDeadLetterSummary,
  PlatformTenant,
} from "../lib/api";
import {
  PlatformLink,
  PlatformReadState,
  type PlatformNavigate,
} from "./platform-page-shared";

type Overview = Awaited<ReturnType<typeof api.platformOverview>>;
export function PlatformOperationPage({
  tenants,
  overview,
  queue,
  navigate,
  queryKeys,
}: {
  tenants: UseQueryResult<PlatformTenant[], Error>;
  overview: UseQueryResult<Overview, Error>;
  queue: UseQueryResult<PlatformDeadLetterSummary, Error>;
  navigate: PlatformNavigate;
  queryKeys: { tenants: QueryKey; overview: QueryKey; queue: QueryKey };
}) {
  const { t } = useTranslation();
  const portfolio = usePlatformReadPermitted(tenants, queryKeys.tenants)
    ? tenants.data
    : undefined;
  const totals = usePlatformReadPermitted(overview, queryKeys.overview)
    ? overview.data
    : undefined;
  const dlq = usePlatformReadPermitted(queue, queryKeys.queue)
    ? queue.data
    : undefined;
  const needsReview = portfolio?.filter(tenantNeedsReview).length;
  return (
    <section className="pa-operation" data-platform-page="operation">
      <p className="pa-intro">{t("platformPage.redesign.operationIntro")}</p>
      <div className="pa-observed">
        <span>
          <strong>{totals?.tenants ?? "—"}</strong>{" "}
          {t("platformPage.accounts.kpis.clients")}
        </span>
        <span>
          <strong>{totals?.branches ?? "—"}</strong>{" "}
          {t("platformPage.accounts.kpis.branches")}
        </span>
        <span>
          <strong>{totals?.users ?? "—"}</strong>{" "}
          {t("platformPage.accounts.kpis.users")}
        </span>
      </div>
      <p className="pa-meta">{t("platformPage.redesign.portfolioScope")}</p>
      <div className="pa-operation-grid">
        <section className="pa-panel">
          <h2>{t("platformPage.redesign.attention")}</h2>
          <ul className="pa-review-list">
            <li>
              <PlatformLink
                href="/platform/clients?condition=review"
                navigate={navigate}
              >
                {t("platformPage.redesign.commercialReview")}
              </PlatformLink>
              <p>
                {needsReview === undefined
                  ? t("platformPage.redesign.unknown")
                  : t("platformPage.redesign.clientCount", {
                      count: needsReview,
                    })}
              </p>
            </li>
            <li>
              <PlatformLink href="/platform/review/queue" navigate={navigate}>
                {t("platformPage.redesign.queueReview")}
              </PlatformLink>
              {dlq ? (
                <>
                  <p>
                    {t("platformPage.redesign.queueScope", {
                      total: dlq.total,
                      groups: dlq.awaitingHumanGroups,
                    })}
                  </p>
                  <p>
                    {t(
                      dlq.scanExhausted
                        ? "platformPage.redesign.queueComplete"
                        : "platformPage.redesign.partial",
                    )}
                  </p>
                </>
              ) : (
                <p>{t("platformPage.redesign.unknown")}</p>
              )}
            </li>
            <li>
              <PlatformLink href="/platform/review/outbox" navigate={navigate}>
                {t("platformPage.redesign.outboxReview")}
              </PlatformLink>
              <p>{t("platformPage.redesign.notConsulted")}</p>
            </li>
          </ul>
        </section>
        <aside className="pa-panel">
          <h2>{t("platformPage.redesign.coverage")}</h2>
          <PlatformReadState
            query={overview}
            queryKey={queryKeys.overview}
            label={t("platformPage.redesign.overview")}
          />
          <PlatformReadState
            query={tenants}
            queryKey={queryKeys.tenants}
            label={t("platformPage.redesign.clients")}
          />
          <PlatformReadState
            query={queue}
            queryKey={queryKeys.queue}
            label={t("platformPage.redesign.queue")}
          />
          <p className="pa-meta">{t("platformPage.redesign.noGlobalHealth")}</p>
        </aside>
      </div>
    </section>
  );
}
