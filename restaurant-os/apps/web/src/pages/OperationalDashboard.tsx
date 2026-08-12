import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useState,
  useTransition,
} from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "../auth/auth-context";
import {
  AppShell,
  type AppSection,
  type NavBadge,
} from "../components/layout/AppShell";
import type { LiveConnectionState } from "../components/layout/LiveShiftChip";
import { withLocalePart } from "../i18n";
import {
  api,
  type KitchenTicket,
  type OperationalAlertTarget,
  type RestaurantTable,
  type TableStatus,
} from "../lib/api";
import { useBranchSettingsContext } from "../app/settings-context";
import { useRealtime } from "../realtime/RealtimeProvider";
import {
  dashboardIntegrationPath,
  dashboardSectionPath,
  dashboardTablePath,
  parseDashboardRoute,
  reconcileDashboardTableSelection,
  type IntegrationTab,
} from "../lib/dashboard-route";
import { enabledHelpFlags } from "../components/help/help-feature";
import { useEffectiveFeatureFlags } from "../app/feature-flags-context";
import { releaseCapabilitiesAllowDashboardSection } from "../lib/effective-feature-flags";
import {
  deriveRemoteDataState,
  type RemoteDataState,
} from "../lib/remote-data-state";
import { FloorSection } from "../features/floor/FloorSection";
import { TablesSection } from "../features/operations/TablesSection";
import { OverviewSection } from "../features/overview/OverviewSection";
import { SellCenter } from "../components/sell/SellCenter";
import { getOperationalProfile } from "./operational-shared";
import { LoadingPanel } from "./LoadingPanel";
import "../features/overview/overview-v2.css";
import "../features/operations/operations-v2.css";

// KDS dual-mode — telas gêmeas: a mesma seção serve Cozinha e Bar.
const KdsSection = lazy(() =>
  import("../kds/KdsSection").then((module) => ({
    default: module.KdsSection,
  })),
);

const BillingCenter = lazy(() =>
  import("../components/billing/BillingCenter").then(({ BillingCenter }) => ({
    default: BillingCenter,
  })),
);
const CashCenter = lazy(() =>
  import("../components/cash/CashCenter").then(({ CashCenter }) => ({
    default: CashCenter,
  })),
);
const CustomersCenter = lazy(() =>
  import("../components/customers/CustomersCenter").then(
    ({ CustomersCenter }) => ({ default: CustomersCenter }),
  ),
);
const ReservationsCenter = lazy(() =>
  import("../components/reservations/ReservationsCenter").then(
    ({ ReservationsCenter }) => ({ default: ReservationsCenter }),
  ),
);
const SettingsCenter = lazy(() =>
  import("../components/settings/SettingsCenter").then(
    ({ SettingsCenter }) => ({ default: SettingsCenter }),
  ),
);
// Ver `withLocalePart`: a parte do catalogo viaja com o chunk da rota.
const ReportsCenter = lazy(
  withLocalePart("reports", () =>
    import("../components/reports/ReportsCenter").then(({ ReportsCenter }) => ({
      default: ReportsCenter,
    })),
  ),
);
const IntegrationCenter = lazy(
  withLocalePart("integrations", () =>
    import("../components/integrations/IntegrationCenter").then(
      ({ IntegrationCenter }) => ({ default: IntegrationCenter }),
    ),
  ),
);
const OnboardingChecklist = lazy(() =>
  import("../components/onboarding/OnboardingChecklist").then(
    ({ OnboardingChecklist }) => ({ default: OnboardingChecklist }),
  ),
);
const AlertsCenter = lazy(() =>
  import("../components/alerts/AlertsCenter").then(({ AlertsCenter }) => ({
    default: AlertsCenter,
  })),
);
const InventoryCenter = lazy(() =>
  import("../components/inventory/InventoryCenter").then(
    ({ InventoryCenter }) => ({ default: InventoryCenter }),
  ),
);
const MenuCenter = lazy(() =>
  import("../components/menu/MenuCenter").then(({ MenuCenter }) => ({
    default: MenuCenter,
  })),
);
import { StorefrontInbox } from "../features/commerce/StorefrontInbox";
import { StorefrontAlert } from "../features/commerce/StorefrontAlert";

const OrdersCenter = lazy(() =>
  import("../components/orders/OrdersCenter").then(({ OrdersCenter }) => ({
    default: OrdersCenter,
  })),
);
const BrainCenter = lazy(
  withLocalePart("brain", () =>
    import("../components/brain/BrainCenter").then(({ BrainCenter }) => ({
      default: BrainCenter,
    })),
  ),
);
const RoutesDeliveries = lazy(() =>
  import("../components/delivery/RoutesDeliveries").then(
    ({ RoutesDeliveries }) => ({ default: RoutesDeliveries }),
  ),
);
const TableOperationModal = lazy(() =>
  import("../components/table-action/TableOperationModal").then(
    ({ TableOperationModal }) => ({ default: TableOperationModal }),
  ),
);
const HelpCenter = lazy(() =>
  import("../components/help/HelpCenter").then(({ HelpCenter }) => ({
    default: HelpCenter,
  })),
);
const HelpDrawer = lazy(() =>
  import("../components/help/HelpDrawer").then(({ HelpDrawer }) => ({
    default: HelpDrawer,
  })),
);

const sectionModuleLoaders: Partial<
  Record<AppSection, () => Promise<unknown>>
> = {
  kitchen: () => import("../kds/KdsSection"),
  bar: () => import("../kds/KdsSection"),
  orders: () => import("../components/orders/OrdersCenter"),
  billing: () => import("../components/billing/BillingCenter"),
  cash: () => import("../components/cash/CashCenter"),
  menu: () => import("../components/menu/MenuCenter"),
  inventory: () => import("../components/inventory/InventoryCenter"),
  customers: () => import("../components/customers/CustomersCenter"),
  reservations: () => import("../components/reservations/ReservationsCenter"),
  // Estes tres tem parte propria de catalogo: o prefetch precisa trazer o texto
  // junto, senao a rota abre instantanea e o texto chega depois.
  ai: withLocalePart("brain", () => import("../components/brain/BrainCenter")),
  delivery: () => import("../components/delivery/RoutesDeliveries"),
  alerts: () => import("../components/alerts/AlertsCenter"),
  reports: withLocalePart(
    "reports",
    () => import("../components/reports/ReportsCenter"),
  ),
  integrations: withLocalePart(
    "integrations",
    () => import("../components/integrations/IntegrationCenter"),
  ),
  onboarding: () => import("../components/onboarding/OnboardingChecklist"),
  settings: () => import("../components/settings/SettingsCenter"),
  help: () => import("../components/help/HelpCenter"),
};

const warmedSectionModules = new Set<AppSection>();

function shouldWarmSectionModules() {
  const connection = (
    navigator as Navigator & {
      connection?: { effectiveType?: string; saveData?: boolean };
    }
  ).connection;
  return (
    !connection?.saveData &&
    connection?.effectiveType !== "slow-2g" &&
    connection?.effectiveType !== "2g"
  );
}

function warmSectionModule(section: AppSection) {
  const load = sectionModuleLoaders[section];
  if (
    !load ||
    warmedSectionModules.has(section) ||
    !shouldWarmSectionModules()
  ) {
    return;
  }

  warmedSectionModules.add(section);
  void load().catch(() => {
    warmedSectionModules.delete(section);
  });
}

// Permissions that unlock each sidebar section (any one is enough).
const sectionPermissions: Partial<Record<AppSection, string[]>> = {
  // Vender exige criar pedido, nao so ver: a tela existe para registrar venda.
  sell: ["order.create"],
  floor: ["floor_map.view", "table.view"],
  tables: ["table.view"],
  kitchen: ["kitchen.queue.view"],
  bar: ["bar.queue.view"],
  orders: ["order.view"],
  billing: ["bill.view"],
  cash: ["cash_register.view"],
  menu: ["product.view", "category.view"],
  inventory: ["inventory.view", "ingredient.view"],
  customers: ["customer.view"],
  reservations: ["reservation.manage", "reservation.view"],
  alerts: ["alert.view"],
  reports: ["report.view"],
  integrations: ["settings.manage"],
  onboarding: ["settings.manage"],
  delivery: ["delivery.view"],
  settings: [
    "settings.view",
    "user.view",
    "role.view",
    "delivery.config.manage",
  ],
};

export function OperationalDashboard() {
  const { t } = useTranslation();
  const { token, user, logout } = useAuth();
  const queryClient = useQueryClient();
  const {
    connected,
    status: realtimeStatus,
    lastDisconnectReason,
    lastEventAt,
    transport,
    reconnect,
  } = useRealtime();

  // Offline real do navegador — diferencia "sem rede" de "socket instável".
  const [browserOnline, setBrowserOnline] = useState(() => navigator.onLine);
  useEffect(() => {
    const goOnline = () => setBrowserOnline(true);
    const goOffline = () => setBrowserOnline(false);
    window.addEventListener("online", goOnline);
    window.addEventListener("offline", goOffline);
    return () => {
      window.removeEventListener("online", goOnline);
      window.removeEventListener("offline", goOffline);
    };
  }, []);

  // Máquina de estados da navbar: connected/syncing/degraded/offline/error.
  const connection: LiveConnectionState = !browserOnline
    ? "offline"
    : realtimeStatus === "connected"
      ? "connected"
      : realtimeStatus === "connecting" || realtimeStatus === "idle"
        ? "syncing"
        : realtimeStatus === "error"
          ? "error"
          : "degraded";
  const permissions = user?.permissions ?? [];
  const effectiveFlags = useEffectiveFeatureFlags();
  const helpEnabled = effectiveFlags.isEnabled("HELP_CENTER_ENABLED");
  const integrationHubV2Enabled = effectiveFlags.isEnabled(
    "INTEGRATION_HUB_V2_ENABLED",
  );
  const releaseCapabilities = effectiveFlags.releaseCapabilities;
  const operationalProfile = useMemo(
    () =>
      getOperationalProfile(
        user?.roles ?? [],
        permissions,
        t,
        user?.operationalView,
      ),
    [permissions, user?.roles, t, user?.operationalView],
  );
  const initialRoute = useMemo(
    () => parseDashboardRoute(window.location.pathname),
    [],
  );

  // Visual gating: each section only appears if the user has one of its permissions.
  const visibleSections = useMemo(() => {
    const allowed = operationalProfile.sections.filter((section) => {
      if (
        !releaseCapabilitiesAllowDashboardSection(section, releaseCapabilities)
      ) {
        return false;
      }
      const required = sectionPermissions[section];
      if (!required || required.length === 0) return true;
      return required.some((permission) => permissions.includes(permission));
    });
    return helpEnabled && !allowed.includes("help")
      ? [...allowed, "help" as const]
      : allowed;
  }, [
    helpEnabled,
    operationalProfile.sections,
    permissions,
    releaseCapabilities,
  ]);

  const fallbackSection = visibleSections.includes(
    operationalProfile.defaultSection,
  )
    ? operationalProfile.defaultSection
    : (visibleSections[0] ?? "overview");
  const initialRouteAllowed = Boolean(
    initialRoute && visibleSections.includes(initialRoute.section),
  );

  const [activeSection, setActiveSectionState] = useState<AppSection>(
    initialRouteAllowed && initialRoute
      ? initialRoute.section
      : fallbackSection,
  );
  const [reportedRemoteState, setReportedRemoteState] = useState<{
    section: AppSection;
    state: RemoteDataState;
    updatedAt: number;
  } | null>(null);
  const reportRemoteState = useCallback(
    (section: AppSection, state: RemoteDataState, updatedAt: number) => {
      setReportedRemoteState((current) =>
        current?.section === section &&
        current.state === state &&
        current.updatedAt === updatedAt
          ? current
          : { section, state, updatedAt },
      );
    },
    [],
  );
  const reportOrdersRemoteState = useCallback(
    (state: RemoteDataState, updatedAt: number) =>
      reportRemoteState("orders", state, updatedAt),
    [reportRemoteState],
  );
  const reportBillingRemoteState = useCallback(
    (state: RemoteDataState, updatedAt: number) =>
      reportRemoteState("billing", state, updatedAt),
    [reportRemoteState],
  );
  const reportCashRemoteState = useCallback(
    (state: RemoteDataState, updatedAt: number) =>
      reportRemoteState("cash", state, updatedAt),
    [reportRemoteState],
  );
  const reportAlertsRemoteState = useCallback(
    (state: RemoteDataState, updatedAt: number) =>
      reportRemoteState("alerts", state, updatedAt),
    [reportRemoteState],
  );
  const [integrationRoute, setIntegrationRoute] = useState<{
    id: string;
    tab: IntegrationTab;
  } | null>(() =>
    initialRoute?.entity?.type === "integration"
      ? { id: initialRoute.entity.id, tab: initialRoute.entity.tab }
      : null,
  );
  const [selectedTableId, setSelectedTableId] = useState<string | null>(
    initialRouteAllowed && initialRoute?.entity?.type === "table"
      ? initialRoute.entity.id
      : null,
  );
  const [tableServiceOpen, setTableServiceOpen] = useState(
    initialRouteAllowed && initialRoute?.entity?.type === "table",
  );
  // Launcher global da Sinapse: um nonce que sinaliza "abra o chat" ao BrainCenter.
  const [sinapseChatNonce, setSinapseChatNonce] = useState(0);
  // AI recommendation that triggered opening the modal (implicit feedback).
  const [tableServiceAiDecisionId, setTableServiceAiDecisionId] = useState<
    string | null
  >(null);
  const [focusedAlertId, setFocusedAlertId] = useState<string | null>(null);
  const [helpDrawerOpen, setHelpDrawerOpen] = useState(false);
  const [operationTarget, setOperationTarget] =
    useState<OperationalAlertTarget | null>(null);

  // Troca de seção como TRANSIÇÃO: o React mantém a tela atual visível
  // enquanto o chunk lazy da próxima carrega — sem flash branco do Suspense.
  const [sectionPending, startSectionTransition] = useTransition();

  const navigateDashboard = useCallback(
    (
      section: AppSection,
      options: { tableId?: string; replace?: boolean } = {},
    ) => {
      const nextPath = options.tableId
        ? dashboardTablePath(section, options.tableId)
        : dashboardSectionPath(section);
      if (window.location.pathname !== nextPath) {
        const method = options.replace ? "replaceState" : "pushState";
        window.history[method]({ restaurantOsDashboard: true }, "", nextPath);
      }
      setIntegrationRoute(null);
      startSectionTransition(() => {
        setActiveSectionState(section);
      });
    },
    [],
  );

  useEffect(() => {
    if (
      effectiveFlags.status === "pending" ||
      effectiveFlags.status === "anonymous" ||
      integrationHubV2Enabled ||
      !integrationRoute
    ) {
      return;
    }
    setIntegrationRoute(null);
    const canonicalPath = dashboardSectionPath("integrations");
    if (window.location.pathname !== canonicalPath) {
      window.history.replaceState(
        { restaurantOsDashboard: true },
        "",
        canonicalPath,
      );
    }
  }, [effectiveFlags.status, integrationHubV2Enabled, integrationRoute]);

  useEffect(() => {
    if (!helpEnabled && helpDrawerOpen) setHelpDrawerOpen(false);
  }, [helpDrawerOpen, helpEnabled]);

  const setActiveSection = useCallback(
    (section: AppSection) => {
      setTableServiceOpen(false);
      setTableServiceAiDecisionId(null);
      navigateDashboard(section);
    },
    [navigateDashboard],
  );

  const handleSectionIntent = useCallback((section: AppSection) => {
    warmSectionModule(section);
  }, []);

  useEffect(() => {
    const candidates = (["kitchen", "orders"] as AppSection[]).filter(
      (section) =>
        visibleSections.includes(section) && section !== activeSection,
    );
    if (candidates.length === 0 || !shouldWarmSectionModules()) return;

    const idleWindow = window as Window & {
      cancelIdleCallback?: (id: number) => void;
      requestIdleCallback?: (
        callback: () => void,
        options?: { timeout: number },
      ) => number;
    };
    const warmFrequentDestinations = () => {
      for (const section of candidates) warmSectionModule(section);
    };

    if (idleWindow.requestIdleCallback) {
      const idleId = idleWindow.requestIdleCallback(warmFrequentDestinations, {
        timeout: 1_800,
      });
      return () => idleWindow.cancelIdleCallback?.(idleId);
    }

    const timer = window.setTimeout(warmFrequentDestinations, 900);
    return () => window.clearTimeout(timer);
  }, [activeSection, visibleSections]);

  const overviewActive = activeSection === "overview";
  const productDataRequired =
    tableServiceOpen || ["overview", "floor", "tables"].includes(activeSection);

  const tablesQuery = useQuery({
    queryKey: ["tables"],
    queryFn: () => api.tables(token as string),
    // Mesas alimentam o badge operacional de cobrança em todas as rotas.
    // O fetch segue em background; apenas floor/tables aguardam seu loading.
    enabled: Boolean(token && permissions.includes("table.view")),
    refetchInterval: connected ? false : 3_000,
  });

  const productsQuery = useQuery({
    queryKey: ["products"],
    queryFn: () => api.products(token as string),
    enabled: Boolean(
      token && permissions.includes("product.view") && productDataRequired,
    ),
    staleTime: 1000 * 60 * 5,
  });

  const sessionsQuery = useQuery({
    queryKey: ["table-sessions", "open"],
    queryFn: () => api.openSessions(token as string),
    enabled: Boolean(
      token && permissions.includes("table.view") && overviewActive,
    ),
    refetchInterval: connected ? false : 3_000,
  });

  const kitchenQuery = useQuery({
    queryKey: ["kitchen", "tickets"],
    queryFn: () => api.kitchenTickets(token as string),
    enabled: Boolean(token && permissions.includes("kitchen.queue.view")),
    refetchInterval: connected ? false : 3_000,
  });

  const barQuery = useQuery({
    queryKey: ["bar", "tickets"],
    queryFn: () => api.barTickets(token as string),
    enabled: Boolean(token && permissions.includes("bar.queue.view")),
    refetchInterval: connected ? false : 3_000,
  });

  const cashCurrentQuery = useQuery({
    queryKey: ["cash-register-current"],
    queryFn: () => api.cashRegisterCurrent(token as string),
    enabled: Boolean(
      token && permissions.includes("cash_register.view") && overviewActive,
    ),
    refetchInterval: connected ? false : 5_000,
  });

  const cashHistoryQuery = useQuery({
    queryKey: ["cash-registers", "dashboard"],
    queryFn: () =>
      api.cashRegisters(token as string, {
        status: "CLOSED",
        page: 1,
        limit: 1,
      }),
    enabled: Boolean(
      token && permissions.includes("cash_register.view") && overviewActive,
    ),
    staleTime: 1000 * 60,
    refetchInterval: connected ? false : 10_000,
  });

  const deliveryQuery = useQuery({
    queryKey: ["delivery", "overview"],
    queryFn: () => api.deliveryOverview(token as string),
    enabled: Boolean(
      token &&
      releaseCapabilities.DELIVERY_ENABLED &&
      permissions.includes("delivery.view"),
    ),
    refetchInterval: connected ? 30_000 : 20_000,
  });

  // Badges da navegação: mesma fonte de dados do AlertsBell (cache partilhado).
  const alertSummaryQuery = useQuery({
    queryKey: ["operational-alerts-summary"],
    queryFn: () => api.alertSummary(token as string),
    enabled: Boolean(token && permissions.includes("alert.view")),
    refetchInterval: 30_000,
  });

  const reservationsBadgeQuery = useQuery({
    queryKey: ["floor-reservations"],
    queryFn: () => api.reservations(token as string, { status: "CONFIRMED" }),
    enabled: Boolean(token && permissions.includes("reservation.manage")),
    staleTime: 60_000,
  });

  useEffect(() => {
    if (
      visibleSections.length > 0 &&
      !visibleSections.includes(activeSection)
    ) {
      setTableServiceOpen(false);
      setTableServiceAiDecisionId(null);
      navigateDashboard(fallbackSection, { replace: true });
    }
  }, [activeSection, fallbackSection, navigateDashboard, visibleSections]);

  useEffect(() => {
    // `/` remains a valid entry point, but receives a canonical URL after auth.
    const route = parseDashboardRoute(window.location.pathname);
    if (!route || route.section !== activeSection) {
      navigateDashboard(activeSection, { replace: true });
    }
  }, [activeSection, navigateDashboard]);

  useEffect(() => {
    const syncFromBrowserHistory = () => {
      const route = parseDashboardRoute(window.location.pathname);
      const routeAllowed = Boolean(
        route && visibleSections.includes(route.section),
      );
      const nextSection =
        routeAllowed && route ? route.section : fallbackSection;
      startSectionTransition(() => {
        setActiveSectionState(nextSection);
      });
      setTableServiceAiDecisionId(null);

      if (routeAllowed && route?.entity?.type === "table") {
        setSelectedTableId(route.entity.id);
        setTableServiceOpen(true);
      } else {
        setTableServiceOpen(false);
      }

      setIntegrationRoute(
        routeAllowed && route?.entity?.type === "integration"
          ? { id: route.entity.id, tab: route.entity.tab }
          : null,
      );

      if (!routeAllowed) {
        navigateDashboard(fallbackSection, { replace: true });
      }
    };

    window.addEventListener("popstate", syncFromBrowserHistory);
    return () => window.removeEventListener("popstate", syncFromBrowserHistory);
  }, [fallbackSection, navigateDashboard, visibleSections]);

  const tables = useMemo(() => tablesQuery.data ?? [], [tablesQuery.data]);
  const products = productsQuery.data ?? [];
  const sessions = sessionsQuery.data ?? [];
  const kitchenTickets = useMemo(
    () => kitchenQuery.data ?? [],
    [kitchenQuery.data],
  );
  const barTickets = useMemo(() => barQuery.data ?? [], [barQuery.data]);
  const kitchenRemoteState = deriveRemoteDataState({
    signals: [kitchenQuery],
    hasData: kitchenQuery.data !== undefined,
    isEmpty: kitchenQuery.data !== undefined && kitchenTickets.length === 0,
    online: browserOnline,
  });
  const barRemoteState = deriveRemoteDataState({
    signals: [barQuery],
    hasData: barQuery.data !== undefined,
    isEmpty: barQuery.data !== undefined && barTickets.length === 0,
    online: browserOnline,
  });
  const activeRemoteState =
    activeSection === "kitchen"
      ? { state: kitchenRemoteState, updatedAt: kitchenQuery.dataUpdatedAt }
      : activeSection === "bar"
        ? { state: barRemoteState, updatedAt: barQuery.dataUpdatedAt }
        : reportedRemoteState?.section === activeSection
          ? reportedRemoteState
          : null;

  useEffect(() => {
    const reconciliation = reconcileDashboardTableSelection({
      selectedTableId,
      availableTableIds: tables.map((table) => table.id),
      isQuerySuccess: tablesQuery.isSuccess,
      isQueryFetching: tablesQuery.isFetching,
      isQueryRefetchError: tablesQuery.isRefetchError,
    });

    if (reconciliation.action === "preserve") return;

    setSelectedTableId(reconciliation.selectedTableId);
    if (tableServiceOpen) {
      setTableServiceOpen(false);
      navigateDashboard(activeSection, { replace: true });
    }
  }, [
    activeSection,
    navigateDashboard,
    selectedTableId,
    tableServiceOpen,
    tables,
    tablesQuery.isFetching,
    tablesQuery.isRefetchError,
    tablesQuery.isSuccess,
  ]);

  const selectedTable = useMemo(() => {
    return tables.find((table) => table.id === selectedTableId) ?? null;
  }, [tables, selectedTableId]);

  const tableStats = useMemo(() => {
    return {
      total: tables.length,
      available: tables.filter((table) => table.status === "AVAILABLE").length,
      occupied: tables.filter((table) => table.status === "OCCUPIED").length,
      waitingService: tables.filter(
        (table) => table.status === "WAITING_SERVICE",
      ).length,
      progress: tables.filter((table) => table.status === "ORDER_IN_PROGRESS")
        .length,
      payment: tables.filter((table) => table.status === "WAITING_PAYMENT")
        .length,
      dirty: tables.filter((table) => table.status === "DIRTY").length,
      blocked: tables.filter((table) => table.status === "BLOCKED").length,
    };
  }, [tables]);

  const operationalHealth = useMemo(() => {
    const activeProduction = [...kitchenTickets, ...barTickets].filter(
      (ticket) => ["OPEN", "IN_PREPARATION", "READY"].includes(ticket.status),
    ).length;

    const tablesNeedingAction =
      tableStats.waitingService + tableStats.payment + tableStats.dirty;

    return {
      activeProduction,
      tablesNeedingAction,
      openSessions: sessions.length,
      menuItems: products.length,
      cashOpen: Boolean(cashCurrentQuery.data),
      expectedCashCents: cashCurrentQuery.data?.cash.expectedCashCents ?? null,
      lastCashDifferenceCents:
        cashHistoryQuery.data?.data[0]?.cash.differenceCents ?? null,
    };
  }, [
    barTickets,
    cashCurrentQuery.data,
    cashHistoryQuery.data,
    kitchenTickets,
    products.length,
    sessions.length,
    tableStats,
  ]);

  // Badges reais da navegação — nunca renderizados com contagem 0.
  const { settings: branchSettings } = useBranchSettingsContext();
  const lateThresholdMinutes = branchSettings?.lateOrderThresholdMinutes ?? 10;

  const navBadges = useMemo<Partial<Record<AppSection, NavBadge>>>(() => {
    const badges: Partial<Record<AppSection, NavBadge>> = {};
    const now = Date.now();
    const lateMs = lateThresholdMinutes * 60_000;
    const activeOf = (tickets: KitchenTicket[]) =>
      tickets.filter((ticket) =>
        ["OPEN", "IN_PREPARATION", "READY"].includes(ticket.status),
      );
    const hasLate = (tickets: KitchenTicket[]) =>
      tickets.some(
        (ticket) =>
          ["OPEN", "IN_PREPARATION"].includes(ticket.status) &&
          now - new Date(ticket.createdAt).getTime() > lateMs,
      );

    const kitchenActive = activeOf(kitchenTickets);
    if (kitchenActive.length > 0) {
      badges.kitchen = {
        count: kitchenActive.length,
        tone: hasLate(kitchenTickets) ? "critical" : "normal",
      };
    }
    const barActive = activeOf(barTickets);
    if (barActive.length > 0) {
      badges.bar = {
        count: barActive.length,
        tone: hasLate(barTickets) ? "critical" : "normal",
      };
    }
    const alertsOpen = alertSummaryQuery.data?.totalOpen ?? 0;
    if (alertsOpen > 0) {
      badges.alerts = {
        count: alertsOpen,
        tone:
          (alertSummaryQuery.data?.totalCritical ?? 0) > 0
            ? "critical"
            : "warning",
      };
    }
    const deliveryStats = deliveryQuery.data?.stats;
    const deliveriesMoving =
      (deliveryStats?.pending ?? 0) +
      (deliveryStats?.assigned ?? 0) +
      (deliveryStats?.dispatched ?? 0);
    if (deliveriesMoving > 0) {
      badges.delivery = {
        count: deliveriesMoving,
        tone:
          (deliveryQuery.data?.intel?.late?.length ?? 0) > 0
            ? "critical"
            : "info",
      };
    }
    const soonReservations = (reservationsBadgeQuery.data ?? []).filter(
      (reservation) => {
        const startsAt = new Date(reservation.startsAt).getTime();
        return (
          startsAt >= now - 15 * 60_000 && startsAt <= now + 2 * 60 * 60_000
        );
      },
    ).length;
    if (soonReservations > 0) {
      badges.reservations = { count: soonReservations, tone: "info" };
    }
    if (tableStats.payment > 0) {
      badges.billing = { count: tableStats.payment, tone: "warning" };
    }
    return badges;
  }, [
    alertSummaryQuery.data,
    barTickets,
    deliveryQuery.data,
    kitchenTickets,
    lateThresholdMinutes,
    reservationsBadgeQuery.data,
    tableStats.payment,
  ]);

  async function refreshOperationalData() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["tables"] }),
      queryClient.invalidateQueries({ queryKey: ["table-sessions"] }),
      queryClient.invalidateQueries({ queryKey: ["table-session-detail"] }),
      queryClient.invalidateQueries({ queryKey: ["kitchen"] }),
      queryClient.invalidateQueries({ queryKey: ["bar"] }),
      queryClient.invalidateQueries({ queryKey: ["orders"] }),
      queryClient.invalidateQueries({ queryKey: ["bills"] }),
      queryClient.invalidateQueries({ queryKey: ["products"] }),
      queryClient.invalidateQueries({ queryKey: ["categories"] }),
      queryClient.invalidateQueries({ queryKey: ["kitchen-stations"] }),
      queryClient.invalidateQueries({ queryKey: ["ingredients"] }),
      queryClient.invalidateQueries({ queryKey: ["ingredient-detail"] }),
      queryClient.invalidateQueries({ queryKey: ["stock-movements"] }),
      queryClient.invalidateQueries({ queryKey: ["suppliers"] }),
      queryClient.invalidateQueries({ queryKey: ["purchase-orders"] }),
      queryClient.invalidateQueries({ queryKey: ["cash-register-current"] }),
      queryClient.invalidateQueries({ queryKey: ["cash-registers"] }),
      queryClient.invalidateQueries({ queryKey: ["cash-register-summary"] }),
      queryClient.invalidateQueries({ queryKey: ["delivery"] }),
      queryClient.invalidateQueries({ queryKey: ["shift-current"] }),
      queryClient.invalidateQueries({ queryKey: ["shifts"] }),
      queryClient.invalidateQueries({ queryKey: ["brain"] }),
      queryClient.invalidateQueries({ queryKey: ["assistant"] }),
      queryClient.invalidateQueries({ queryKey: ["ai-learning"] }),
    ]);
  }

  async function changeTableStatus(
    table: RestaurantTable,
    status: TableStatus,
  ) {
    if (!token) return;

    await api.updateTableStatus(
      token,
      table.id,
      status,
      `Alterado pelo dashboard web para ${status}`,
    );

    await refreshOperationalData();
  }

  function openTableService(tableId: string, ai?: { decisionId: string }) {
    setSelectedTableId(tableId);
    setTableServiceAiDecisionId(ai?.decisionId ?? null);
    setTableServiceOpen(true);
    navigateDashboard(activeSection === "tables" ? "tables" : "floor", {
      tableId,
    });
  }

  function openOperationalTarget(target: OperationalAlertTarget) {
    setOperationTarget(target);
    setFocusedAlertId(null);
    if (target.section === "floor" && target.entityId) {
      setSelectedTableId(target.entityId);
      setTableServiceOpen(true);
      navigateDashboard("floor", { tableId: target.entityId });
      return;
    }
    setActiveSection(target.section);
  }

  function renderActiveSection() {
    if (
      permissions.includes("table.view") &&
      tablesQuery.isLoading &&
      (activeSection === "floor" || activeSection === "tables")
    ) {
      return <LoadingPanel label={t("overview.loading.operation")} />;
    }

    switch (activeSection) {
      case "overview":
        return (
          <OverviewSection
            tables={tables}
            operationalHealth={operationalHealth}
            cashSummary={cashCurrentQuery.data ?? null}
            deliveryOverview={deliveryQuery.data ?? null}
            sourceStates={{
              floor: !permissions.includes("table.view")
                ? "unavailable"
                : tablesQuery.isLoading
                  ? "loading"
                  : tablesQuery.isError
                    ? "error"
                    : "ready",
              production:
                !permissions.includes("kitchen.queue.view") &&
                !permissions.includes("bar.queue.view")
                  ? "unavailable"
                  : kitchenQuery.isLoading || barQuery.isLoading
                    ? "loading"
                    : kitchenQuery.isError || barQuery.isError
                      ? "error"
                      : "ready",
              cash: !permissions.includes("cash_register.view")
                ? "unavailable"
                : cashCurrentQuery.isLoading
                  ? "loading"
                  : cashCurrentQuery.isError
                    ? "error"
                    : "ready",
              delivery: !permissions.includes("delivery.view")
                ? "unavailable"
                : deliveryQuery.isLoading
                  ? "loading"
                  : deliveryQuery.isError
                    ? "error"
                    : "ready",
            }}
            onRetry={() => {
              void refreshOperationalData();
            }}
            onGoToFloor={() => setActiveSection("floor")}
            onGoToKitchen={() => setActiveSection("kitchen")}
            onGoToBilling={() => setActiveSection("billing")}
            onGoToCash={() => setActiveSection("cash")}
            onGoToDelivery={() => setActiveSection("delivery")}
            onFocusTable={(tableId) => {
              setSelectedTableId(tableId);
              setActiveSection("floor");
            }}
          />
        );

      case "floor":
        return (
          <FloorSection
            tables={tables}
            selectedTableId={selectedTableId}
            token={token}
            canEditMap={permissions.includes("floor_map.edit")}
            onSelectTable={setSelectedTableId}
            onOpenTable={openTableService}
            onChangeStatus={changeTableStatus}
            onRefresh={refreshOperationalData}
          />
        );

      case "tables":
        return (
          <TablesSection
            tables={tables}
            permissions={permissions}
            selectedTableId={selectedTableId}
            onSelectTable={openTableService}
            onChangeStatus={changeTableStatus}
          />
        );

      case "kitchen":
        return (
          <KdsSection
            kind="kitchen"
            token={token}
            tickets={kitchenTickets}
            dataUpdatedAt={kitchenQuery.dataUpdatedAt}
            remoteState={kitchenRemoteState}
            permissions={{
              canView: permissions.includes("kitchen.queue.view"),
              canStart: permissions.includes("kitchen.item.start"),
              canReady: permissions.includes("kitchen.item.ready"),
              canDeliver: permissions.includes("kitchen.item.ready"),
              canSignalReady: permissions.includes("order.notify_ready"),
            }}
            onRefresh={refreshOperationalData}
            focusedTicketId={
              operationTarget?.section === "kitchen"
                ? operationTarget.entityId
                : null
            }
          />
        );

      case "bar":
        return (
          <KdsSection
            kind="bar"
            token={token}
            tickets={barTickets}
            dataUpdatedAt={barQuery.dataUpdatedAt}
            remoteState={barRemoteState}
            permissions={{
              canView: permissions.includes("bar.queue.view"),
              canStart: permissions.includes("bar.item.start"),
              canReady: permissions.includes("bar.item.ready"),
              canDeliver: permissions.includes("bar.item.ready"),
              canSignalReady: permissions.includes("order.notify_ready"),
            }}
            onRefresh={refreshOperationalData}
            focusedTicketId={
              operationTarget?.section === "bar"
                ? operationTarget.entityId
                : null
            }
          />
        );

      case "sell":
        return <SellCenter token={token} />;
      case "orders":
        return (
          <>
            {/* Antes da central de pedidos de proposito: o que chegou pelo link
                ainda NAO e pedido, e cada minuto parado aqui e um cliente
                esperando sem resposta. */}
            <StorefrontInbox
              token={token}
              canReview={
                permissions.includes("order.view") &&
                permissions.includes("order.create")
              }
            />
            <OrdersCenter
              token={token}
              tables={tables}
              canView={permissions.includes("order.view")}
              canCreate={permissions.includes("order.create")}
              canCreateDelivery={permissions.includes("delivery.create")}
              canCancel={permissions.includes("order.item.cancel")}
              canReview={permissions.includes("order.send_to_kitchen")}
              canSignalReady={permissions.includes("order.notify_ready")}
              realtimeActive={connected}
              onOpenTable={(tableId) => {
                setSelectedTableId(tableId);
                setActiveSection("floor");
              }}
              onGoToFloor={() => setActiveSection("floor")}
              onGoToKitchen={() => setActiveSection("kitchen")}
              onGoToBar={() => setActiveSection("bar")}
              onGoToBilling={() => setActiveSection("billing")}
              onRefreshOperation={refreshOperationalData}
              onRemoteStateChange={reportOrdersRemoteState}
            />
          </>
        );

      case "billing":
        return (
          <BillingCenter
            token={token}
            tables={tables}
            permissions={permissions}
            realtimeActive={connected}
            onOpenTable={(tableId) => {
              setSelectedTableId(tableId);
              setActiveSection("floor");
            }}
            onRefreshOperation={refreshOperationalData}
            onRemoteStateChange={reportBillingRemoteState}
          />
        );

      case "cash":
        return (
          <CashCenter
            token={token}
            canView={permissions.includes("cash_register.view")}
            canManage={permissions.includes("cash_register.manage")}
            canWithdraw={permissions.includes("cash_register.withdraw")}
            canAdjust={permissions.includes("cash_register.adjust")}
            canViewShifts={permissions.includes("shift.view")}
            canManageShifts={permissions.includes("shift.manage")}
            realtimeActive={connected}
            focusedCashRegisterId={
              operationTarget?.section === "cash"
                ? operationTarget.entityId
                : null
            }
            onRemoteStateChange={reportCashRemoteState}
          />
        );

      case "menu":
        return (
          <MenuCenter
            token={token}
            canView={permissions.includes("product.view")}
            canManage={permissions.includes("product.manage")}
            canViewInventory={permissions.includes("inventory.view")}
            canManageInventory={permissions.includes("inventory.manage")}
            realtimeActive={connected}
          />
        );

      case "inventory":
        return (
          <InventoryCenter
            token={token}
            canView={permissions.includes("inventory.view")}
            canViewProducts={permissions.includes("product.view")}
            canManage={permissions.includes("inventory.manage")}
            canManageSuppliers={permissions.includes("supplier.manage")}
            realtimeActive={connected}
            focusedIngredientId={
              operationTarget?.section === "inventory"
                ? operationTarget.entityId
                : null
            }
          />
        );

      case "customers":
        return (
          <CustomersCenter
            token={token}
            canView={permissions.includes("customer.view")}
            canManage={permissions.includes("customer.manage")}
            realtimeActive={connected}
          />
        );

      case "reservations":
        return (
          <ReservationsCenter
            token={token}
            canManage={permissions.includes("reservation.manage")}
            realtimeActive={connected}
            focusedEntity={
              operationTarget?.section === "reservations"
                ? operationTarget
                : null
            }
          />
        );

      case "ai":
        return (
          <BrainCenter
            token={token}
            realtimeActive={connected}
            openChatSignal={sinapseChatNonce}
            onOpenTable={(tableId) => {
              setActiveSection("floor");
              openTableService(tableId);
            }}
            onOpenCash={() => setActiveSection("cash")}
          />
        );

      case "delivery":
        return (
          <RoutesDeliveries
            token={token}
            realtimeActive={connected}
            permissions={permissions}
          />
        );

      case "alerts":
        return (
          <AlertsCenter
            token={token}
            canView={permissions.includes("alert.view")}
            canManage={permissions.includes("alert.manage")}
            focusedAlertId={focusedAlertId}
            onNavigate={openOperationalTarget}
            onRemoteStateChange={reportAlertsRemoteState}
          />
        );

      case "reports":
        return (
          <ReportsCenter
            token={token}
            canView={permissions.includes("report.view")}
            canExport={permissions.includes("report.export")}
          />
        );

      case "integrations":
        return (
          <IntegrationCenter
            token={token}
            canManage={permissions.includes("settings.manage")}
            experience={integrationHubV2Enabled ? "hub-v2" : "legacy"}
            // Publicar cardapio exige autoridade de CARDAPIO, o mesmo par que
            // o servidor cobra no publish (menu.manage + product.view).
            // `settings.manage` sozinho nao publica.
            canPublishMenu={
              permissions.includes("menu.manage") &&
              permissions.includes("product.view")
            }
            initialIntegrationPublicId={
              integrationHubV2Enabled ? (integrationRoute?.id ?? null) : null
            }
            initialIntegrationTab={
              integrationHubV2Enabled ? (integrationRoute?.tab ?? null) : null
            }
            onRouteChange={
              integrationHubV2Enabled
                ? (publicId, tab) => {
                    const nextPath = dashboardIntegrationPath(publicId, tab);
                    if (window.location.pathname !== nextPath) {
                      window.history.pushState(
                        { restaurantOsDashboard: true },
                        "",
                        nextPath,
                      );
                    }
                    setIntegrationRoute({ id: publicId, tab });
                  }
                : undefined
            }
          />
        );

      case "onboarding":
        return (
          <OnboardingChecklist
            token={token}
            canManage={permissions.includes("settings.manage")}
          />
        );

      case "settings":
        return (
          <SettingsCenter
            token={token}
            canView={permissions.includes("settings.view")}
            canManage={permissions.includes("settings.manage")}
            canManageStorefront={permissions.includes("branch.manage")}
            canViewUsers={permissions.includes("user.view")}
            canManageUsers={permissions.includes("user.manage")}
            canViewRoles={permissions.includes("role.view")}
            canManageRoles={permissions.includes("role.manage")}
            canViewDelivery={permissions.includes("delivery.view")}
            canManageDelivery={permissions.includes("delivery.config.manage")}
            canManageTenant={permissions.includes("tenant.manage")}
          />
        );

      case "help":
        return <HelpCenter permissions={permissions} />;

      default:
        return null;
    }
  }

  return (
    <>
      {/* Fora do AppShell de propósito: o aviso precisa alcançar QUALQUER
          seção, inclusive as que renderizam em tela cheia. */}
      <StorefrontAlert
        token={token}
        canReview={
          permissions.includes("order.view") &&
          permissions.includes("order.create")
        }
        canAcceptChannel={permissions.includes("order.send_to_kitchen")}
        onOpenInbox={() => setActiveSection("orders")}
      />
      <AppShell
        activeSection={activeSection}
        onSectionChange={setActiveSection}
        onSectionIntent={handleSectionIntent}
        availableSections={visibleSections}
        profileLabel={operationalProfile.label}
        focused={operationalProfile.focused}
        userName={user?.name ?? t("overview.common.userFallback")}
        userEmail={user?.email ?? "admin@demo.com"}
        navBadges={navBadges}
        connection={connection}
        networkOnline={browserOnline}
        dataState={activeRemoteState?.state}
        dataUpdatedAt={activeRemoteState?.updatedAt ?? 0}
        realtimeTransport={transport}
        realtimeLastEventAt={lastEventAt}
        realtimeDisconnectReason={lastDisconnectReason}
        canViewShift={permissions.includes("shift.view")}
        canCloseShift={permissions.includes("shift.manage")}
        onRefresh={() => refreshOperationalData()}
        onReconnect={reconnect}
        onOpenTable={(tableId) => openTableService(tableId)}
        onLogout={logout}
        onOpenAlerts={(alertId) => {
          setFocusedAlertId(alertId ?? null);
          setActiveSection("alerts");
        }}
        onAskSinapse={() => {
          setActiveSection("ai");
          setSinapseChatNonce((n) => n + 1);
        }}
        helpEnabled={helpEnabled}
        helpOpen={helpDrawerOpen}
        onOpenHelp={() => setHelpDrawerOpen(true)}
      >
        <Suspense
          fallback={<LoadingPanel label={t("overview.loading.area")} />}
        >
          <div
            key={activeSection}
            className={`app-section-swap${sectionPending ? " is-pending" : ""}`}
            aria-busy={sectionPending}
          >
            {renderActiveSection()}
          </div>
        </Suspense>
      </AppShell>

      {helpEnabled && helpDrawerOpen ? (
        <Suspense fallback={null}>
          <HelpDrawer
            open
            onClose={() => setHelpDrawerOpen(false)}
            pathname={window.location.pathname}
            pageId={`dashboard.${activeSection}`}
            surfaceId={
              activeSection === "integrations" && integrationRoute
                ? `dashboard.integrations.${integrationRoute.tab}`
                : activeSection === "reports" &&
                    parseDashboardRoute(window.location.pathname)?.entity
                      ?.type === "report"
                  ? `dashboard.reports.${parseDashboardRoute(window.location.pathname)?.entity?.id}`
                  : activeSection === "settings" &&
                      parseDashboardRoute(window.location.pathname)?.entity
                        ?.type === "settings"
                    ? "dashboard.settings.subscription"
                    : `dashboard.${activeSection}.main`
            }
            audience="authenticated"
            permissions={permissions}
            flags={enabledHelpFlags(helpEnabled)}
          />
        </Suspense>
      ) : null}

      {tableServiceOpen && selectedTable && (
        <Suspense fallback={null}>
          <TableOperationModal
            token={token}
            table={selectedTable}
            products={products}
            aiDecisionId={tableServiceAiDecisionId}
            onClose={() => {
              setTableServiceOpen(false);
              setTableServiceAiDecisionId(null);
              navigateDashboard(activeSection, { replace: true });
            }}
            onRefresh={refreshOperationalData}
          />
        </Suspense>
      )}
    </>
  );
}
