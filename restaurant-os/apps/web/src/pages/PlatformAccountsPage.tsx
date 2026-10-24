import { usePlatformReadPermitted } from "./platform-page-model";
import { Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { ArrowLeft, Building2, Activity, Plus, ListChecks } from "lucide-react";
import { useAuth } from "../auth/use-auth";
import { useEffectiveFeatureFlags } from "../app/use-effective-feature-flags";
import { api } from "../lib/api";
import { platformQueryKeys } from "../lib/platform-query-keys";
import { isPlatformConsoleAllowed } from "../lib/section-access";
import {
  parsePlatformRoute,
  parsePlatformClientFilters,
  platformTenantTabPath,
  type PlatformTenantTab,
} from "../lib/platform-tenant-route";
import { retryableLazyComponent } from "../lib/retryable-lazy";
import { RestaurantOsMark } from "../design-system/v2/BrandMark";
import { useTheme, type ThemePreference } from "../design-system/v2/theme";
import { Badge, Button, EmptyState, Input, Select } from "../ui/components";
import { StandaloneHelpEntry } from "../components/help/StandaloneHelpEntry";
import { BackgroundJobsDeadLetterPanel } from "../components/platform/BackgroundJobsDeadLetterPanel";
import {
  PlatformTenantPlanPanel,
  PlatformTenantBillingPanel,
  PlatformTenantOnboardingPanel,
  PlatformTenantIntegrationPanel,
  PlatformTenantImpactPanel,
} from "../components/platform/PlatformTenantPanels";
import { PlatformTenantIfoodOrdersPanel } from "../components/platform/PlatformTenantIfoodOrdersPanel";
import PlatformTenantLifecyclePanel from "../components/platform/PlatformTenantLifecyclePanel";
import { usePlatformCommandAttempts } from "../components/platform/use-platform-command-attempt";
import {
  PlatformLink,
  PlatformReadState,
  type PlatformNavigate,
} from "./platform-page-shared";
import { PlatformClientsPage } from "./PlatformClientsPage";
import { PlatformOperationPage } from "./PlatformOperationPage";
import {
  PlatformPeoplePage,
  type PlatformEmailAttempts,
} from "./PlatformPeoplePage";
import { PlatformProvisioningPage } from "./PlatformProvisioningPage";
import { PlatformActivityPage } from "./PlatformActivityPage";
import "./platform-accounts.css";
import "../features/platform/platform-v2.css";

const OutboxNotificationDispositionPanel = retryableLazyComponent(
  () => import("../components/platform/OutboxNotificationDispositionPanel"),
);
const groups: Array<{ label: string; tabs: PlatformTenantTab[] }> = [
  { label: "overview", tabs: ["summary", "impact"] },
  { label: "people", tabs: ["people"] },
  { label: "commercial", tabs: ["plan", "billing"] },
  { label: "onboarding", tabs: ["onboarding"] },
  {
    label: "integrations",
    tabs: ["integrations", "data-health", "ifood-orders"],
  },
  { label: "account", tabs: ["account"] },
];
const tabKeys: Record<PlatformTenantTab, string> = {
  summary: "platformPage.accounts.tabs.summary",
  impact: "platformPage.accounts.tabs.impact",
  people: "platformPage.redesign.people",
  plan: "platformPage.accounts.tabs.plan",
  billing: "platformPage.accounts.tabs.billing",
  onboarding: "platformPage.redesign.onboarding",
  integrations: "platformPage.accounts.tabs.integrations",
  "data-health": "platformPage.accounts.tabs.dataHealth",
  "ifood-orders": "platformPage.accounts.tabs.ifoodOrders",
  account: "platformPage.redesign.account",
};
type ClientContext = { href: string; scroll: number; focus: string | null };
function currentLocation() {
  return { pathname: window.location.pathname, search: window.location.search };
}
export function PlatformAccountsPage() {
  const { t } = useTranslation();
  const auth = useAuth();
  const { token, user } = auth;
  const theme = useTheme();
  const { releaseCapabilities } = useEffectiveFeatureFlags();
  const [location, setLocation] = useState(currentLocation);
  const route = parsePlatformRoute(location.pathname);
  const tenantId = route.kind === "tenant" ? route.tenantId : null;
  const commands = usePlatformCommandAttempts({ selectedTenantId: tenantId });
  const isSuper = isPlatformConsoleAllowed(user);
  const [loaded, setLoaded] = useState(() => ({
    clients: route.kind === "clients",
    activity: route.kind === "activity",
    new: route.kind === "new",
    outbox: route.kind === "outbox",
    queue: route.kind === "queue",
  }));
  const [clientFilters, setClientFilters] = useState(() =>
    parsePlatformClientFilters(route.kind === "clients" ? location.search : ""),
  );
  const clientContext = useRef<ClientContext | null>(
    window.history.state?.platformClients ?? null,
  );
  const restore = useRef(false);
  const heading = useRef<HTMLHeadingElement | null>(null);
  useEffect(() => {
    const sync = () => {
      restore.current = window.location.pathname === "/platform/clients";
      clientContext.current =
        window.history.state?.platformClients ?? clientContext.current;
      setLocation(currentLocation());
    };
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, []);
  useEffect(() => {
    setLoaded((previous) =>
      route.kind in previous && !previous[route.kind as keyof typeof previous]
        ? { ...previous, [route.kind]: true }
        : previous,
    );
  }, [route.kind]);
  useEffect(() => {
    if (route.kind === "clients")
      setClientFilters(parsePlatformClientFilters(location.search));
  }, [location.search, route.kind]);
  const navigate: PlatformNavigate = (href, options) => {
    if (location.pathname === "/platform/clients" && !options?.replace) {
      clientContext.current = {
        href: `${location.pathname}${location.search}`,
        scroll: window.scrollY,
        focus: document.activeElement?.id || null,
      };
      window.history.replaceState(
        { ...window.history.state, platformClients: clientContext.current },
        "",
        window.location.href,
      );
    }
    const url = new URL(href, window.location.origin);
    restore.current =
      !!options?.restore ||
      (url.pathname === "/platform/clients" &&
        location.pathname !== url.pathname &&
        !!clientContext.current &&
        href === clientContext.current.href);
    const state = {
      ...window.history.state,
      platformClients: clientContext.current,
    };
    if (options?.replace) window.history.replaceState(state, "", url);
    else window.history.pushState(state, "", url);
    setLocation({ pathname: url.pathname, search: url.search });
  };
  useLayoutEffect(() => {
    if (restore.current && clientContext.current) {
      const context = clientContext.current;
      requestAnimationFrame(() => {
        if (context.focus)
          document
            .getElementById(context.focus)
            ?.focus({ preventScroll: true });
        window.scrollTo(0, context.scroll);
      });
      restore.current = false;
    } else {
      heading.current?.focus({ preventScroll: true });
      window.scrollTo(0, 0);
    }
  }, [location.pathname]);
  const sessionKey = `${auth.sessionVersion}:${auth.authorizationIdentity}:${user?.id ?? ""}`;
  const emailOwner = useRef({
    owner: sessionKey,
    attempts: new Map() as PlatformEmailAttempts,
  });
  if (emailOwner.current.owner !== sessionKey)
    emailOwner.current = { owner: sessionKey, attempts: new Map() };
  const tenantsKey = [...platformQueryKeys.tenants(), sessionKey];
  const overviewKey = [...platformQueryKeys.overview(), sessionKey];
  const queueKey = ["platform-background-dead-letter-summary", sessionKey];
  const detailKey = [...platformQueryKeys.tenant(tenantId ?? ""), sessionKey];
  const tenantsQuery = useQuery({
    queryKey: tenantsKey,
    queryFn: ({ signal }) => api.platformTenants(token ?? "", { signal }),
    enabled: Boolean(token && isSuper),
  });
  const overviewQuery = useQuery({
    queryKey: overviewKey,
    queryFn: ({ signal }) => api.platformOverview(token ?? "", { signal }),
    enabled: Boolean(token && isSuper),
    refetchInterval: route.kind === "operation" ? 15000 : false,
  });
  const deadLetterQuery = useQuery({
    queryKey: queueKey,
    queryFn: () => api.platformBackgroundDeadLetterSummary(token ?? ""),
    enabled: Boolean(token && isSuper),
    refetchInterval: route.kind === "operation" ? 30000 : false,
  });
  const detailQuery = useQuery({
    queryKey: detailKey,
    queryFn: ({ signal }) =>
      api.platformTenantDetail(token ?? "", tenantId ?? "", { signal }),
    enabled: Boolean(token && isSuper && tenantId),
  });
  const detailPermitted = usePlatformReadPermitted(detailQuery, detailKey);
  const tenantsPermitted = usePlatformReadPermitted(tenantsQuery, tenantsKey);
  const detail = detailPermitted ? detailQuery.data : undefined;
  const tenants = tenantsPermitted ? (tenantsQuery.data ?? []) : [];
  const tenant = tenants.find((item) => item.id === tenantId);
  const pageTitle =
    route.kind === "tenant"
      ? (detail?.name ?? tenant?.name ?? tenantId)
      : t(
          `platformPage.redesign.${({ operation: "operation", clients: "clients", activity: "activity", new: "newClient", outbox: "outbox", queue: "queue", "not-found": "notFound" } as const)[route.kind]}`,
        );
  if (!isSuper)
    return (
      <div className="pa-shell" data-ui-version="2">
        <EmptyState
          title={t("platformPage.accounts.denied.title")}
          description={t("platformPage.accounts.denied.body")}
          actions={<a href="/">{t("platformPage.accounts.denied.back")}</a>}
        />
      </div>
    );
  const backHref = clientContext.current?.href ?? "/platform/clients";
  return (
    <div
      className="pa-shell pc-shell"
      data-ui-version="2"
      data-density="comfortable"
    >
      <a className="pa-skip" href="#pa-main">
        {t("platformPage.redesign.skip")}
      </a>
      <header className="pa-topbar">
        <a
          className="pa-brand"
          href="/platform"
          onClick={(event) => {
            event.preventDefault();
            navigate("/platform");
          }}
        >
          <RestaurantOsMark width={34} height={34} />
          <span>
            MaWall <small>{t("platformPage.redesign.platform")}</small>
          </span>
        </a>
        <div className="pa-topbar-actions">
          <StandaloneHelpEntry
            audience="platform"
            pageId="platform.accounts"
            compact
          />
          <Select
            aria-label={t("platformPage.redesign.theme")}
            value={theme.preference}
            onChange={(event) =>
              theme.setPreference(event.target.value as ThemePreference)
            }
          >
            {["light", "dark", "system"].map((value) => (
              <option key={value} value={value}>
                {t(`platformPage.redesign.${value}`)}
              </option>
            ))}
          </Select>
          <a className="pa-back-system" href="/">
            <ArrowLeft size={16} />
            {t("platformPage.accounts.backToSystem")}
          </a>
        </div>
      </header>
      <div className="pa-workspace">
        <aside className="pa-sidebar">
          <nav aria-label={t("platformPage.redesign.navigation")}>
            {[
              {
                kind: "operation",
                href: "/platform",
                label: "operation",
                Icon: ListChecks,
              },
              {
                kind: "clients",
                href: "/platform/clients",
                label: "clients",
                Icon: Building2,
              },
              {
                kind: "activity",
                href: "/platform/activity",
                label: "activity",
                Icon: Activity,
              },
            ].map(({ kind, href, label, Icon }) => (
              <PlatformLink
                key={kind}
                href={href}
                navigate={navigate}
                aria-current={
                  route.kind === kind ||
                  (kind === "clients" && route.kind === "tenant")
                    ? "page"
                    : undefined
                }
              >
                <Icon size={18} />
                {t(`platformPage.redesign.${label}`)}
              </PlatformLink>
            ))}
            <PlatformLink
              className="pa-new-client"
              href="/platform/new"
              navigate={navigate}
              aria-current={route.kind === "new" ? "page" : undefined}
            >
              <Plus size={18} />
              {t("platformPage.redesign.newClient")}
            </PlatformLink>
          </nav>
          <p className="pa-sidebar-note">
            {t("platformPage.accounts.isolation.audited")}
          </p>
        </aside>
        <main id="pa-main" className="pa-main" tabIndex={-1}>
          <header className="pa-page-heading">
            {route.kind === "tenant" && (
              <PlatformLink
                className="pa-back"
                href={backHref}
                navigate={navigate}
              >
                <ArrowLeft size={16} />
                {t("platformPage.redesign.backClients")}
              </PlatformLink>
            )}
            <p className="pa-eyebrow">
              {t(
                route.kind === "tenant"
                  ? "platformPage.redesign.client"
                  : "platformPage.redesign.platform",
              )}
            </p>
            <h1 ref={heading} tabIndex={-1}>
              {pageTitle}
            </h1>
            {route.kind === "tenant" && (
              <p className="pa-meta">
                {detail?.slug ?? tenant?.slug ?? tenantId}
              </p>
            )}
          </header>
          {route.kind === "operation" && (
            <PlatformOperationPage
              tenants={tenantsQuery}
              overview={overviewQuery}
              queue={deadLetterQuery}
              queryKeys={{
                tenants: tenantsKey,
                overview: overviewKey,
                queue: queueKey,
              }}
              navigate={navigate}
            />
          )}
          {(loaded.clients || route.kind === "clients") && (
            <div hidden={route.kind !== "clients"}>
              <PlatformClientsPage
                key={sessionKey}
                query={tenantsQuery}
                queryKey={tenantsKey}
                filters={clientFilters}
                navigate={navigate}
              />
            </div>
          )}
          {(loaded.activity || route.kind === "activity") && (
            <div hidden={route.kind !== "activity"}>
              <PlatformActivityPage
                key={sessionKey}
                tenants={tenants}
                active={route.kind === "activity"}
              />
            </div>
          )}
          {(loaded.new || route.kind === "new") && (
            <div hidden={route.kind !== "new"}>
              <PlatformProvisioningPage
                key={sessionKey}
                token={token ?? ""}
                active={route.kind === "new"}
                navigate={navigate}
                requestedRunId={
                  route.kind === "new"
                    ? new URLSearchParams(location.search).get("run")
                    : null
                }
                expectedTenantId={
                  route.kind === "new"
                    ? new URLSearchParams(location.search).get("tenant")
                    : null
                }
              />
            </div>
          )}
          {(loaded.outbox || route.kind === "outbox") && (
            <div hidden={route.kind !== "outbox"} data-platform-page="outbox">
              <Suspense
                fallback={
                  <p role="status">{t("platformPage.outbox.loading")}</p>
                }
              >
                <OutboxNotificationDispositionPanel />
              </Suspense>
            </div>
          )}
          {(loaded.queue || route.kind === "queue") && (
            <div hidden={route.kind !== "queue"} data-platform-page="queue">
              <PlatformReadState
                query={deadLetterQuery}
                queryKey={queueKey}
                label={t("platformPage.redesign.queue")}
              />
              <BackgroundJobsDeadLetterPanel token={token ?? ""} />
            </div>
          )}
          {route.kind === "not-found" && (
            <EmptyState
              title={t("platformPage.redesign.notFound")}
              description={t("platformPage.redesign.notFoundBody")}
              actions={
                <PlatformLink href="/platform/clients" navigate={navigate}>
                  {t("platformPage.redesign.clients")}
                </PlatformLink>
              }
            />
          )}
          {route.kind === "tenant" && (
            <div
              className="pa-client-layout"
              data-platform-page={`tenant-${route.tab}`}
            >
              <nav
                className="pa-client-nav"
                aria-label={t("platformPage.accounts.drawer.tabsAria")}
              >
                {groups.map((group) => (
                  <div className="pa-client-group" key={group.label}>
                    <span>{t(`platformPage.redesign.${group.label}`)}</span>
                    {group.tabs.map((tab) => (
                      <PlatformLink
                        key={tab}
                        href={platformTenantTabPath(route.tenantId, tab)}
                        navigate={navigate}
                        aria-current={route.tab === tab ? "page" : undefined}
                      >
                        {t(tabKeys[tab])}
                      </PlatformLink>
                    ))}
                  </div>
                ))}
              </nav>
              <div
                className="pa-client-content"
                key={`${sessionKey}:${route.tenantId}`}
              >
                <h2>{t(tabKeys[route.tab])}</h2>
                <div className="pa-client-state">
                  <Badge
                    tone={tenant?.account?.canOperate ? "success" : "neutral"}
                  >
                    {tenant?.lifecycleStatus
                      ? t(
                          `platformPage.lifecycle.state${tenant.lifecycleStatus[0]}${tenant.lifecycleStatus.slice(1).toLowerCase()}`,
                        )
                      : t("platformPage.redesign.unknown")}
                  </Badge>
                  <span>
                    {t("platformPage.redesign.access")}:{" "}
                    {tenant?.subscription
                      ? t(
                          tenant.subscription.effective
                            ? "platformPage.redesign.effective"
                            : "platformPage.redesign.denied",
                        )
                      : tenant?.subscription === null
                        ? t("platformPage.accounts.clients.noPlan")
                        : t("platformPage.redesign.unknown")}
                  </span>
                </div>
                <PlatformReadState
                  query={detailQuery}
                  queryKey={detailKey}
                  label={t("platformPage.redesign.client")}
                />
                {detail && route.tab === "summary" && (
                  <section className="pa-overview-grid">
                    <div className="pa-panel">
                      <h3>{t("platformPage.redesign.overview")}</h3>
                      <dl className="pa-facts">
                        {(
                          [
                            "users",
                            "branches",
                            "openSessions",
                            "openRegisters",
                          ] as const
                        ).map((key) => (
                          <div key={key}>
                            <dt>{t(`platformPage.accounts.kpis.${key}`)}</dt>
                            <dd>{detail.stats[key]}</dd>
                          </div>
                        ))}
                      </dl>
                      <PlatformLink
                        href={platformTenantTabPath(route.tenantId, "people")}
                        navigate={navigate}
                      >
                        {t("platformPage.redesign.people")}
                      </PlatformLink>
                    </div>
                    <div className="pa-panel">
                      <h3>{t("platformPage.redesign.commercial")}</h3>
                      <p>
                        {tenant?.subscription?.planCode ??
                          t(
                            tenant?.subscription === null
                              ? "platformPage.accounts.clients.noPlan"
                              : "platformPage.redesign.unknown",
                          )}
                      </p>
                      <PlatformLink
                        href={platformTenantTabPath(route.tenantId, "plan")}
                        navigate={navigate}
                      >
                        {t("platformPage.redesign.plan")}
                      </PlatformLink>
                    </div>
                    {(["onboarding", "integrations"] as const).map((tab) => (
                      <div className="pa-panel" key={tab}>
                        <h3>{t(`platformPage.redesign.${tab}`)}</h3>
                        <p>{t("platformPage.redesign.notConsulted")}</p>
                        <PlatformLink
                          href={platformTenantTabPath(route.tenantId, tab)}
                          navigate={navigate}
                        >
                          {t(tabKeys[tab])}
                        </PlatformLink>
                      </div>
                    ))}
                  </section>
                )}
                {detail && route.tab === "people" && (
                  <PlatformPeoplePage
                    key={`${sessionKey}:${route.tenantId}`}
                    token={token ?? ""}
                    tenantId={route.tenantId}
                    users={detail.users}
                    emailAttempts={emailOwner.current.attempts}
                    supportAccessEnabled={
                      releaseCapabilities.IMPERSONATION_ENABLED === true
                    }
                  />
                )}
                {route.tab === "plan" && (
                  <PlatformTenantPlanPanel
                    token={token ?? ""}
                    tenantId={route.tenantId}
                    tenantLabel={detail?.name ?? route.tenantId}
                    commands={commands}
                  />
                )}
                {route.tab === "billing" && (
                  <PlatformTenantBillingPanel
                    token={token ?? ""}
                    tenantId={route.tenantId}
                  />
                )}
                {route.tab === "onboarding" && (
                  <>
                    <PlatformTenantOnboardingPanel
                      token={token ?? ""}
                      tenantId={route.tenantId}
                    />
                    <ProvisionJournalLink
                      key={route.tenantId}
                      tenantId={route.tenantId}
                      navigate={navigate}
                    />
                  </>
                )}
                {route.tab === "integrations" && (
                  <PlatformTenantIntegrationPanel
                    token={token ?? ""}
                    tenantId={route.tenantId}
                  />
                )}
                {route.tab === "data-health" && (
                  <PlatformTenantIntegrationPanel
                    token={token ?? ""}
                    tenantId={route.tenantId}
                    detailed
                  />
                )}
                {route.tab === "ifood-orders" && (
                  <PlatformTenantIfoodOrdersPanel
                    token={token ?? ""}
                    tenantId={route.tenantId}
                    commands={commands}
                  />
                )}
                {route.tab === "impact" && (
                  <PlatformTenantImpactPanel
                    supportAccessEnabled={
                      releaseCapabilities.IMPERSONATION_ENABLED
                    }
                    peopleHref={platformTenantTabPath(route.tenantId, "people")}
                  />
                )}
                {route.tab === "account" && (
                  <PlatformTenantLifecyclePanel
                    token={token ?? ""}
                    tenantId={route.tenantId}
                    commands={commands}
                  />
                )}
              </div>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
function ProvisionJournalLink({
  tenantId,
  navigate,
}: {
  tenantId: string;
  navigate: PlatformNavigate;
}) {
  const { t } = useTranslation();
  const [runId, setRunId] = useState("");
  return (
    <section className="pa-panel pa-form">
      <h3>{t("platformPage.redesign.delivery")}</h3>
      <p>{t("platformPage.redesign.notConsulted")}</p>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          navigate(
            `/platform/new?run=${encodeURIComponent(runId.trim())}&tenant=${encodeURIComponent(tenantId)}`,
          );
        }}
      >
        <Input
          label={t("platformPage.redesign.runId")}
          value={runId}
          required
          onChange={(event) => setRunId(event.target.value)}
        />
        <Button type="submit" disabled={!runId.trim()}>
          {t("platformPage.redesign.journal")}
        </Button>
      </form>
    </section>
  );
}
