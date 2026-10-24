import { useEffect, useMemo, useState } from "react";
import type { QueryKey, UseQueryResult } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { ArrowRight } from "lucide-react";
import type { PlatformTenant } from "../lib/api";
import {
  platformTenantTabPath,
  platformClientsPath,
  type PlatformClientFilters,
} from "../lib/platform-tenant-route";
import { gateBlockedReasonKey } from "../lib/subscription-gate";
import {
  Badge,
  Button,
  EmptyState,
  Field,
  Input,
  Select,
} from "../ui/components";
import {
  PlatformLink,
  PlatformReadState,
  type PlatformNavigate,
} from "./platform-page-shared";

import {
  usePlatformReadPermitted,
  platformDate,
  tenantNeedsReview,
  platformSubscriptionStatusKey,
} from "./platform-page-model";

export function PlatformClientsPage({
  query,
  queryKey,
  filters,
  navigate,
}: {
  query: UseQueryResult<PlatformTenant[], Error>;
  queryKey: QueryKey;
  filters: PlatformClientFilters;
  navigate: PlatformNavigate;
}) {
  const { t, i18n } = useTranslation();
  const permitted = usePlatformReadPermitted(query, queryKey);
  const [snapshot, setSnapshot] = useState<{
    data: PlatformTenant[];
    at: number;
  } | null>(() =>
    query.data ? { data: query.data, at: query.dataUpdatedAt } : null,
  );
  useEffect(() => {
    if (!permitted) setSnapshot(null);
    else if (!snapshot && query.data)
      setSnapshot({ data: query.data, at: query.dataUpdatedAt });
  }, [query.data, query.dataUpdatedAt, query.error, snapshot, permitted]);
  const visibleSnapshot = !permitted ? null : snapshot;
  const unconfirmed = query.isError || query.isFetching || !query.isSuccess;
  const rows = useMemo(() => {
    const needle = filters.q.trim().toLocaleLowerCase(i18n.language);
    return (visibleSnapshot?.data ?? [])
      .filter((tenant) => {
        if (
          needle &&
          !`${tenant.name} ${tenant.slug} ${tenant.id}`
            .toLocaleLowerCase(i18n.language)
            .includes(needle)
        )
          return false;
        if (filters.condition === "review" && !tenantNeedsReview(tenant))
          return false;
        if (
          filters.condition === "blocked" &&
          tenant.account?.canOperate !== false &&
          tenant.subscription?.effective !== false &&
          tenant.account?.state !== "NO_SUBSCRIPTION"
        )
          return false;
        if (
          filters.condition === "unconfirmed" &&
          !unconfirmed &&
          tenant.account &&
          tenant.subscription !== undefined
        )
          return false;
        return true;
      })
      .sort(
        (a, b) =>
          (filters.sort === "za" ? -1 : 1) *
          (a.name.localeCompare(b.name, i18n.language) ||
            a.id.localeCompare(b.id)),
      );
  }, [visibleSnapshot, filters, i18n.language, unconfirmed]);
  function filter(patch: Partial<PlatformClientFilters>) {
    navigate(platformClientsPath({ ...filters, ...patch }), { replace: true });
  }
  return (
    <section
      className="pa-clients"
      data-platform-page="clients"
      aria-busy={query.isFetching}
    >
      <p className="pa-intro">{t("platformPage.redesign.portfolioScope")}</p>
      <PlatformReadState
        query={query}
        queryKey={queryKey}
        label={t("platformPage.redesign.clients")}
      />
      <div className="pa-filters">
        <Input
          id="pa-client-search"
          label={t("platformPage.redesign.search")}
          type="search"
          value={filters.q}
          onChange={(event) => filter({ q: event.target.value })}
        />
        <Field
          htmlFor="pa-client-condition"
          label={t("platformPage.redesign.condition")}
        >
          <Select
            id="pa-client-condition"
            value={filters.condition}
            onChange={(event) =>
              filter({
                condition: event.target
                  .value as PlatformClientFilters["condition"],
              })
            }
          >
            {["all", "review", "blocked", "unconfirmed"].map((value) => (
              <option key={value} value={value}>
                {t(`platformPage.redesign.${value}`)}
              </option>
            ))}
          </Select>
        </Field>
        <Field htmlFor="pa-client-sort" label={t("platformPage.redesign.sort")}>
          <Select
            id="pa-client-sort"
            value={filters.sort}
            onChange={(event) =>
              filter({ sort: event.target.value as "az" | "za" })
            }
          >
            <option value="az">{t("platformPage.redesign.az")}</option>
            <option value="za">{t("platformPage.redesign.za")}</option>
          </Select>
        </Field>
        <Button
          disabled={query.isFetching}
          onClick={() => void query.refetch()}
        >
          {t("platformPage.common.refresh")}
        </Button>
      </div>
      {visibleSnapshot && query.data && query.data !== visibleSnapshot.data && (
        <div className="pa-note" role="status">
          {t("platformPage.redesign.newResults")}{" "}
          <Button
            size="sm"
            onClick={() =>
              setSnapshot({ data: query.data!, at: query.dataUpdatedAt })
            }
          >
            {t("platformPage.redesign.applyResults")}
          </Button>
        </div>
      )}
      <p className="pa-result-count" role="status">
        {visibleSnapshot
          ? t("platformPage.redesign.clientCount", { count: rows.length })
          : t("platformPage.redesign.unknown")}
      </p>
      {visibleSnapshot && !rows.length ? (
        <EmptyState
          title={t(
            visibleSnapshot.data.length
              ? "platformPage.redesign.filteredEmpty"
              : "platformPage.accounts.clients.emptyTitle",
          )}
          description={t(
            visibleSnapshot.data.length
              ? "platformPage.redesign.search"
              : "platformPage.accounts.clients.emptyBody",
          )}
          actions={
            visibleSnapshot.data.length ? (
              <Button onClick={() => filter({ q: "", condition: "all" })}>
                {t("platformPage.redesign.clearFilters")}
              </Button>
            ) : (
              <PlatformLink href="/platform/new" navigate={navigate}>
                {t("platformPage.redesign.newClient")}
              </PlatformLink>
            )
          }
        />
      ) : (
        visibleSnapshot && (
          <div
            className="pa-table-scroll"
            role="region"
            tabIndex={0}
            aria-label={t("platformPage.redesign.clients")}
          >
            <table className="pa-client-table">
              <caption>
                {t("platformPage.redesign.clients")} ·{" "}
                {platformDate(visibleSnapshot.at, i18n.language)}
              </caption>
              <thead>
                <tr>
                  {[
                    "client",
                    "plan",
                    "access",
                    "expiry",
                    "counts",
                    "readings",
                    "open",
                  ].map((key) => (
                    <th scope="col" key={key}>
                      {t(`platformPage.redesign.${key}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((tenant) => (
                  <tr key={tenant.id}>
                    <th scope="row">
                      <PlatformLink
                        id={`pa-client-${encodeURIComponent(tenant.id)}`}
                        href={platformTenantTabPath(tenant.id)}
                        navigate={navigate}
                      >
                        {tenant.name}
                      </PlatformLink>
                      <small>{tenant.slug}</small>
                      <Badge
                        tone={
                          tenant.lifecycleStatus === "ACTIVE"
                            ? "neutral"
                            : "warning"
                        }
                      >
                        {tenant.lifecycleStatus
                          ? t(
                              `platformPage.lifecycle.state${tenant.lifecycleStatus[0]}${tenant.lifecycleStatus.slice(1).toLowerCase()}`,
                            )
                          : t("platformPage.redesign.unknown")}
                      </Badge>
                    </th>
                    <td>
                      {tenant.subscription ? (
                        <>
                          {tenant.subscription.planCode}
                          <small>
                            {t(
                              platformSubscriptionStatusKey(
                                tenant.subscription.status,
                              ),
                            )}
                          </small>
                        </>
                      ) : tenant.subscription === null ? (
                        t("platformPage.accounts.clients.noPlan")
                      ) : (
                        t("platformPage.redesign.unknown")
                      )}
                    </td>
                    <td>
                      <Badge
                        tone={
                          tenant.subscription?.effective
                            ? "success"
                            : tenant.subscription
                              ? "warning"
                              : "neutral"
                        }
                      >
                        {tenant.subscription
                          ? t(
                              tenant.subscription.effective
                                ? "platformPage.redesign.effective"
                                : "platformPage.redesign.denied",
                            )
                          : tenant.subscription === null
                            ? t("platformPage.accounts.clients.noPlan")
                            : t("platformPage.redesign.unknown")}
                      </Badge>
                      {tenant.subscription?.effective === false && (
                        <small>
                          {t(
                            gateBlockedReasonKey(
                              tenant.subscription.state,
                              tenant.subscription.blockedAt,
                            ),
                            {
                              date: platformDate(
                                tenant.subscription.blockedAt,
                                i18n.language,
                              ),
                            },
                          )}
                        </small>
                      )}
                    </td>
                    <td>
                      {platformDate(
                        tenant.subscription?.periodEnd,
                        i18n.language,
                      )}
                    </td>
                    <td>
                      {tenant._count.branches} / {tenant._count.users}
                    </td>
                    <td>
                      <small>
                        {t("platformPage.redesign.client")} ·{" "}
                        {platformDate(visibleSnapshot.at, i18n.language)}
                      </small>
                      <small>
                        {t("platformPage.redesign.commercial")} ·{" "}
                        {t(
                          unconfirmed
                            ? "platformPage.redesign.unconfirmed"
                            : "platformPage.redesign.confirmed",
                        )}
                      </small>
                    </td>
                    <td>
                      <PlatformLink
                        className="pa-open-client"
                        href={platformTenantTabPath(tenant.id)}
                        navigate={navigate}
                        aria-label={`${t("platformPage.redesign.open")}: ${tenant.name}`}
                      >
                        <ArrowRight size={19} />
                      </PlatformLink>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}
    </section>
  );
}
