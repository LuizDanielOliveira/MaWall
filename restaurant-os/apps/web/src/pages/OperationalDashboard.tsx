import { useQuery, useQueryClient } from "@tanstack/react-query";
import { formatCurrency } from "../ui/formatters";
import {
  Activity,
  AlertCircle,
  ArrowUpRight,
  ChefHat,
  CircleDollarSign,
  Clock,
  Landmark,
  Map,
  PackageCheck,
  ReceiptText,
  RefreshCcw,
  Search,
  Sparkles,
  Table2,
  Truck,
  Users,
} from "lucide-react";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { useAuth } from "../auth/auth-context";
import { AppShell, type AppSection } from "../components/layout/AppShell";
import {
  api,
  ApiError,
  type CashRegisterSummary,
  type DeliveryOverview,
  type OperationalAlertTarget,
  type RestaurantTable,
  type TableStatus,
} from "../lib/api";
import {
  buildAlerts,
  buildDaySummary,
  salonPulse,
  tableMeta,
  tableRisk,
  type FloorAlert,
} from "../lib/floor-intel";
import { useRealtime } from "../realtime/RealtimeProvider";
import {
  dashboardSectionPath,
  dashboardTablePath,
  parseDashboardRoute,
  reconcileDashboardTableSelection,
} from "../lib/dashboard-route";
import "../features/overview/overview-v2.css";
import "../features/operations/operations-v2.css";

const BillingCenter = lazy(() =>
  import("../components/billing/BillingCenter").then(({ BillingCenter }) => ({ default: BillingCenter })),
);
const CashCenter = lazy(() =>
  import("../components/cash/CashCenter").then(({ CashCenter }) => ({ default: CashCenter })),
);
const CustomersCenter = lazy(() =>
  import("../components/customers/CustomersCenter").then(({ CustomersCenter }) => ({ default: CustomersCenter })),
);
const ReservationsCenter = lazy(() =>
  import("../components/reservations/ReservationsCenter").then(({ ReservationsCenter }) => ({ default: ReservationsCenter })),
);
const SettingsCenter = lazy(() =>
  import("../components/settings/SettingsCenter").then(({ SettingsCenter }) => ({ default: SettingsCenter })),
);
const ReportsCenter = lazy(() =>
  import("../components/reports/ReportsCenter").then(({ ReportsCenter }) => ({ default: ReportsCenter })),
);
const IntegrationCenter = lazy(() =>
  import("../components/integrations/IntegrationCenter").then(({ IntegrationCenter }) => ({ default: IntegrationCenter })),
);
const OnboardingChecklist = lazy(() =>
  import("../components/onboarding/OnboardingChecklist").then(({ OnboardingChecklist }) => ({ default: OnboardingChecklist })),
);
const AlertsCenter = lazy(() =>
  import("../components/alerts/AlertsCenter").then(({ AlertsCenter }) => ({ default: AlertsCenter })),
);
const FloorMapCanvas = lazy(() =>
  import("../components/floor-map/FloorMapCanvas").then(({ FloorMapCanvas }) => ({ default: FloorMapCanvas })),
);
const SalonView = lazy(() =>
  import("../components/floor-map/SalonView").then(({ SalonView }) => ({ default: SalonView })),
);
const InventoryCenter = lazy(() =>
  import("../components/inventory/InventoryCenter").then(({ InventoryCenter }) => ({ default: InventoryCenter })),
);
const MenuCenter = lazy(() =>
  import("../components/menu/MenuCenter").then(({ MenuCenter }) => ({ default: MenuCenter })),
);
const OrdersCenter = lazy(() =>
  import("../components/orders/OrdersCenter").then(({ OrdersCenter }) => ({ default: OrdersCenter })),
);
const ProductionBoard = lazy(() =>
  import("../components/production/ProductionBoard").then(({ ProductionBoard }) => ({ default: ProductionBoard })),
);
const KitchenRankingStrip = lazy(() =>
  import("../components/production/KitchenRankingStrip").then(({ KitchenRankingStrip }) => ({ default: KitchenRankingStrip })),
);
const OperationalRiskBadge = lazy(() =>
  import("../components/production/OperationalRiskBadge").then(({ OperationalRiskBadge }) => ({ default: OperationalRiskBadge })),
);
const BrainCenter = lazy(() =>
  import("../components/brain/BrainCenter").then(({ BrainCenter }) => ({ default: BrainCenter })),
);
const RoutesDeliveries = lazy(() =>
  import("../components/delivery/RoutesDeliveries").then(({ RoutesDeliveries }) => ({ default: RoutesDeliveries })),
);
const TableOperationModal = lazy(() =>
  import("../components/table-action/TableOperationModal").then(({ TableOperationModal }) => ({ default: TableOperationModal })),
);

const tableStatusKey: Record<string, string> = {
  AVAILABLE: "available",
  OCCUPIED: "occupied",
  WAITING_SERVICE: "waitingService",
  ORDER_IN_PROGRESS: "orderInProgress",
  WAITING_PAYMENT: "waitingPayment",
  DIRTY: "dirty",
  BLOCKED: "blocked",
};

function tableStatusLabel(t: TFunction, status: string) {
  const key = tableStatusKey[status];
  return key ? t(`overview.status.${key}`) : status;
}

function tableStatusDescription(t: TFunction, status: string) {
  const key = tableStatusKey[status];
  return key ? t(`overview.statusDescription.${key}`) : status;
}

// Permissions that unlock each sidebar section (any one is enough).
const sectionPermissions: Partial<Record<AppSection, string[]>> = {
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
  delivery: ["report.view"],
  settings: ["settings.view", "user.view", "role.view"],
};

export function OperationalDashboard() {
  const { t } = useTranslation();
  const { token, user, logout } = useAuth();
  const queryClient = useQueryClient();
  const {
    connected,
    connecting,
    lastDisconnectReason,
    lastEventAt,
    transport,
  } = useRealtime();
  const permissions = user?.permissions ?? [];
  const operationalProfile = useMemo(
    () => getOperationalProfile(user?.roles ?? [], permissions, t),
    [permissions, user?.roles, t],
  );
  const initialRoute = useMemo(
    () => parseDashboardRoute(window.location.pathname),
    [],
  );

  // Visual gating: each section only appears if the user has one of its permissions.
  const visibleSections = useMemo(() => {
    return operationalProfile.sections.filter((section) => {
      const required = sectionPermissions[section];
      if (!required || required.length === 0) return true;
      return required.some((permission) => permissions.includes(permission));
    });
  }, [operationalProfile.sections, permissions]);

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
  const [tableServiceAiDecisionId, setTableServiceAiDecisionId] = useState<string | null>(null);
  const [focusedAlertId, setFocusedAlertId] = useState<string | null>(null);
  const [operationTarget, setOperationTarget] =
    useState<OperationalAlertTarget | null>(null);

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
      setActiveSectionState(section);
    },
    [],
  );

  const setActiveSection = useCallback(
    (section: AppSection) => {
      setTableServiceOpen(false);
      setTableServiceAiDecisionId(null);
      navigateDashboard(section);
    },
    [navigateDashboard],
  );

  const tablesQuery = useQuery({
    queryKey: ["tables"],
    queryFn: () => api.tables(token as string),
    enabled: Boolean(token && permissions.includes("table.view")),
    refetchInterval: connected ? false : 3_000,
  });

  const productsQuery = useQuery({
    queryKey: ["products"],
    queryFn: () => api.products(token as string),
    enabled: Boolean(token && permissions.includes("product.view")),
  });

  const sessionsQuery = useQuery({
    queryKey: ["table-sessions", "open"],
    queryFn: () => api.openSessions(token as string),
    enabled: Boolean(token && permissions.includes("table.view")),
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
    enabled: Boolean(token && permissions.includes("cash_register.view")),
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
    enabled: Boolean(token && permissions.includes("cash_register.view")),
    refetchInterval: connected ? false : 10_000,
  });

  const deliveryQuery = useQuery({
    queryKey: ["delivery", "overview"],
    queryFn: () => api.deliveryOverview(token as string),
    enabled: Boolean(token && permissions.includes("report.view")),
    refetchInterval: connected ? 30_000 : 20_000,
  });

  useEffect(() => {
    if (visibleSections.length > 0 && !visibleSections.includes(activeSection)) {
      setTableServiceOpen(false);
      setTableServiceAiDecisionId(null);
      navigateDashboard(fallbackSection, { replace: true });
    }
  }, [
    activeSection,
    fallbackSection,
    navigateDashboard,
    visibleSections,
  ]);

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
      const nextSection = routeAllowed && route
        ? route.section
        : fallbackSection;
      setActiveSectionState(nextSection);
      setTableServiceAiDecisionId(null);

      if (routeAllowed && route?.entity?.type === "table") {
        setSelectedTableId(route.entity.id);
        setTableServiceOpen(true);
      } else {
        setTableServiceOpen(false);
      }

      if (!routeAllowed) {
        navigateDashboard(fallbackSection, { replace: true });
      }
    };

    window.addEventListener("popstate", syncFromBrowserHistory);
    return () => window.removeEventListener("popstate", syncFromBrowserHistory);
  }, [fallbackSection, navigateDashboard, visibleSections]);

  const tables = tablesQuery.data ?? [];
  const products = productsQuery.data ?? [];
  const sessions = sessionsQuery.data ?? [];
  const kitchenTickets = kitchenQuery.data ?? [];
  const barTickets = barQuery.data ?? [];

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
    if (permissions.includes("table.view") && tablesQuery.isLoading) {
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
              delivery: !permissions.includes("report.view")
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
            canEditMap={permissions.includes("table.manage")}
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
          <ProductionSection
            token={token}
            kind="kitchen"
            title={t("overview.production.kitchen")}
            tickets={kitchenTickets}
            permissions={{
              canView: permissions.includes("kitchen.queue.view"),
              canStart: permissions.includes("kitchen.item.start"),
              canReady: permissions.includes("kitchen.item.ready"),
              canDeliver: permissions.includes("kitchen.item.ready"),
            }}
            realtimeActive={connected}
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
          <ProductionSection
            token={token}
            kind="bar"
            title={t("overview.production.bar")}
            tickets={barTickets}
            permissions={{
              canView: permissions.includes("bar.queue.view"),
              canStart: permissions.includes("bar.item.start"),
              canReady: permissions.includes("bar.item.ready"),
              canDeliver: permissions.includes("bar.item.ready"),
            }}
            realtimeActive={connected}
            onRefresh={refreshOperationalData}
            focusedTicketId={
              operationTarget?.section === "bar"
                ? operationTarget.entityId
                : null
            }
          />
        );

      case "orders":
        return (
          <OrdersCenter
            token={token}
            tables={tables}
            canView={permissions.includes("order.view")}
            canCreate={permissions.includes("order.create")}
            canCancel={permissions.includes("order.item.cancel")}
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
          />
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
          />
        );

      case "cash":
        return (
          <CashCenter
            token={token}
            canView={permissions.includes("cash_register.view")}
            canManage={permissions.includes("cash_register.manage")}
            canViewShifts={permissions.includes("shift.view")}
            canManageShifts={permissions.includes("shift.manage")}
            realtimeActive={connected}
            focusedCashRegisterId={
              operationTarget?.section === "cash"
                ? operationTarget.entityId
                : null
            }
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
          />
        );

      case "delivery":
        return <RoutesDeliveries token={token} realtimeActive={connected} />;

      case "alerts":
        return (
          <AlertsCenter
            token={token}
            canView={permissions.includes("alert.view")}
            canManage={permissions.includes("alert.manage")}
            focusedAlertId={focusedAlertId}
            onNavigate={openOperationalTarget}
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
        return <IntegrationCenter token={token} canManage={permissions.includes("settings.manage")} />;

      case "onboarding":
        return <OnboardingChecklist token={token} canManage={permissions.includes("settings.manage")} />;

      case "settings":
        return (
          <SettingsCenter
            token={token}
            canView={permissions.includes("settings.view")}
            canManage={permissions.includes("settings.manage")}
            canViewUsers={permissions.includes("user.view")}
            canManageUsers={permissions.includes("user.manage")}
            canViewRoles={permissions.includes("role.view")}
            canManageRoles={permissions.includes("role.manage")}
          />
        );

      default:
        return null;
    }
  }

  return (
    <>
      <AppShell
        activeSection={activeSection}
        onSectionChange={setActiveSection}
        availableSections={visibleSections}
        profileLabel={operationalProfile.label}
        focused={operationalProfile.focused}
        userName={user?.name ?? t("overview.common.userFallback")}
        userEmail={user?.email ?? "admin@demo.com"}
        realtimeActive={connected}
        realtimeConnecting={connecting}
        realtimeTransport={transport}
        realtimeLastEventAt={lastEventAt}
        realtimeDisconnectReason={lastDisconnectReason}
        onRefresh={() => {
          void refreshOperationalData();
        }}
        onLogout={logout}
        onOpenAlerts={(alertId) => {
          setFocusedAlertId(alertId ?? null);
          setActiveSection("alerts");
        }}
        onAskSinapse={() => {
          setActiveSection("ai");
          setSinapseChatNonce((n) => n + 1);
        }}
      >
        <Suspense fallback={<LoadingPanel label={t("overview.loading.area")} />}>
          {renderActiveSection()}
        </Suspense>
      </AppShell>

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

function OverviewSection({
  tables,
  operationalHealth,
  cashSummary,
  deliveryOverview,
  sourceStates,
  onRetry,
  onGoToFloor,
  onGoToKitchen,
  onGoToBilling,
  onGoToCash,
  onGoToDelivery,
  onFocusTable,
}: {
  tables: RestaurantTable[];
  operationalHealth: {
    activeProduction: number;
    tablesNeedingAction: number;
    openSessions: number;
    menuItems: number;
    cashOpen: boolean;
    expectedCashCents: number | null;
    lastCashDifferenceCents: number | null;
  };
  cashSummary: CashRegisterSummary | null;
  deliveryOverview: DeliveryOverview | null;
  sourceStates: OverviewSourceStates;
  onRetry: () => void;
  onGoToFloor: () => void;
  onGoToKitchen: () => void;
  onGoToBilling: () => void;
  onGoToCash: () => void;
  onGoToDelivery: () => void;
  onFocusTable: (tableId: string) => void;
}) {
  const { t } = useTranslation();
  const pulse = useMemo(() => salonPulse(tables), [tables]);
  const alerts = useMemo(() => buildAlerts(tables), [tables]);

  const ranked = useMemo(() => {
    return tables
      .map((table) => {
        const meta = tableMeta(table);
        return { table, meta, risk: tableRisk(table, meta) };
      })
      .sort((a, b) => b.risk.score - a.risk.score);
  }, [tables]);

  const topRisk = ranked.find((row) => row.risk.level !== "calm") ?? null;
  const topConsumption = [...ranked]
    .filter((row) => row.meta.billCents > 0)
    .sort((a, b) => b.meta.billCents - a.meta.billCents)[0] ?? null;

  const grossCents = cashSummary?.totals.grossPaymentsCents ?? null;
  const closedBills = cashSummary?.totals.closedBillsCount ?? null;
  const avgTicketCents =
    grossCents !== null && closedBills && closedBills > 0
      ? Math.round(grossCents / closedBills)
      : null;

  const summaryLines = useMemo(
    () =>
      buildDaySummary({
        pulse,
        topRiskTable: topRisk
          ? {
              label:
                topRisk.table.name ??
                t("overview.common.tableFallback", { code: topRisk.table.code }),
              risk: topRisk.risk,
            }
          : null,
        topConsumptionTable: topConsumption
          ? {
              label:
                topConsumption.table.name ??
                t("overview.common.tableFallback", {
                  code: topConsumption.table.code,
                }),
              billCents: topConsumption.meta.billCents,
            }
          : null,
        grossCents,
        closedBills,
        avgTicketCents,
      }),
    [pulse, topRisk, topConsumption, grossCents, closedBills, avgTicketCents, t],
  );

  const deliveryActive =
    (deliveryOverview?.stats.pending ?? 0) +
    (deliveryOverview?.stats.assigned ?? 0) +
    (deliveryOverview?.stats.dispatched ?? 0);
  const deliveryLate = deliveryOverview?.intel.late.length ?? 0;
  const criticalAlerts = alerts.filter((alert) =>
    ["critical", "high"].includes(alert.severity),
  ).length;
  const urgentFronts = criticalAlerts + (deliveryLate > 0 ? 1 : 0);

  const decisions = buildOverviewDecisions(t, {
    alerts,
    cashSummary,
    deliveryOverview,
    cashState: sourceStates.cash,
    onFocusTable,
    onGoToCash,
    onGoToDelivery,
  });

  const stateTone: OverviewTone =
    urgentFronts > 0
      ? "critical"
      : decisions.length > 0
        ? "attention"
        : pulse.total === 0
          ? "neutral"
          : "positive";
  const stateLabel = t(`overview.header.state.${stateTone}`);
  const stateTitle =
    stateTone === "critical"
      ? t("overview.header.title.critical", { count: urgentFronts })
      : t(`overview.header.title.${stateTone}`);

  const facts: OverviewFact[] = [
    {
      id: "attention",
      label: t("overview.facts.decisionsNow"),
      value: String(decisions.length),
      detail:
        criticalAlerts > 0
          ? t("overview.facts.highPriority", { count: criticalAlerts })
          : decisions.length > 0
            ? t("overview.facts.queuePrioritized")
            : t("overview.facts.noPending"),
      source: t("overview.facts.decisionsSource"),
      timeframe: t("overview.common.now"),
      tone: criticalAlerts > 0 ? "critical" : decisions.length > 0 ? "attention" : "positive",
      icon: <AlertCircle size={18} />,
      status: mergeOverviewStates(sourceStates.floor, sourceStates.delivery),
      onClick: decisions[0]?.onAction ?? onGoToFloor,
    },
    {
      id: "occupancy",
      label: t("overview.facts.occupancy"),
      value: `${pulse.occupancyPct}%`,
      detail: t("overview.facts.occupancyDetail", {
        used: pulse.total - pulse.free,
        total: pulse.total,
      }),
      source: t("overview.facts.occupancySource"),
      timeframe: t("overview.common.now"),
      tone: pulse.occupancyPct >= 85 ? "attention" : "neutral",
      icon: <Table2 size={18} />,
      status: sourceStates.floor,
      onClick: onGoToFloor,
    },
    {
      id: "production",
      label: t("overview.facts.productionActive"),
      value: String(operationalHealth.activeProduction),
      detail:
        pulse.barReady > 0
          ? t("overview.facts.readyToDeliver", { count: pulse.barReady })
          : t("overview.facts.productionSynced"),
      source: t("overview.facts.productionSource"),
      timeframe: t("overview.common.now"),
      tone: pulse.barReady > 0 ? "attention" : "neutral",
      icon: <ChefHat size={18} />,
      status: sourceStates.production,
      onClick: onGoToKitchen,
    },
    {
      id: "revenue",
      label: t("overview.facts.revenue"),
      value: cashSummary
        ? formatMoney(cashSummary.totals.grossPaymentsCents)
        : t("overview.facts.cashClosed"),
      detail: cashSummary
        ? t("overview.facts.closedBills", {
            count: cashSummary.totals.closedBillsCount,
          })
        : t("overview.facts.openCashHint"),
      source: t("overview.facts.revenueSource"),
      timeframe: t("overview.common.shift"),
      tone: cashSummary ? "positive" : "attention",
      icon: <CircleDollarSign size={18} />,
      status: sourceStates.cash,
      onClick: onGoToCash,
    },
    {
      id: "delivery",
      label: t("overview.facts.deliveries"),
      value: String(deliveryActive),
      detail:
        deliveryLate > 0
          ? t("overview.facts.deliveriesLate", { count: deliveryLate })
          : t("overview.facts.deliveredToday", {
              count: deliveryOverview?.stats.deliveredToday ?? 0,
            }),
      source: t("overview.facts.deliverySource"),
      timeframe: t("overview.common.now"),
      tone: deliveryLate > 0 ? "critical" : "neutral",
      icon: <Truck size={18} />,
      status: sourceStates.delivery,
      onClick: onGoToDelivery,
    },
  ];

  const recommendation = buildOverviewRecommendation(t, {
    topRisk,
    deliveryLate,
    cashSummary,
    cashState: sourceStates.cash,
    pulse,
    summaryLines,
    onFocusTable,
    onGoToCash,
    onGoToDelivery,
    onGoToFloor,
    onGoToKitchen,
  });

  const operationalFlow = [
    {
      id: "arrival",
      step: "01",
      label: t("overview.flow.people"),
      value: String(pulse.guests),
      detail: t("overview.flow.peopleDetail"),
      tone: pulse.guests > 0 ? "positive" : "neutral",
    },
    {
      id: "service",
      step: "02",
      label: t("overview.flow.service"),
      value: String(operationalHealth.openSessions),
      detail: t("overview.flow.serviceDetail"),
      tone: operationalHealth.tablesNeedingAction > 0 ? "attention" : "positive",
    },
    {
      id: "production",
      step: "03",
      label: t("overview.flow.production"),
      value: String(operationalHealth.activeProduction),
      detail: t("overview.flow.productionDetail"),
      tone: operationalHealth.activeProduction > 0 ? "attention" : "neutral",
    },
    {
      id: "completion",
      step: "04",
      label: t("overview.flow.completion"),
      value: String(closedBills ?? 0),
      detail: t("overview.flow.completionDetail"),
      tone: closedBills && closedBills > 0 ? "positive" : "neutral",
    },
  ] as const;

  return (
    <div
      className="ros-overview-root"
      aria-busy={Object.values(sourceStates).some((state) => state === "loading")}
    >
      <section className={`ros-overview-opening is-${stateTone}`} aria-labelledby="ros-overview-title">
        <div className="ros-overview-opening-copy">
          <div className="ros-overview-opening-topline">
            <span className="ros-overview-eyebrow">{t("overview.header.eyebrow")}</span>
            <span className="ros-overview-state-label">
              <i aria-hidden="true" />
              {stateLabel}
            </span>
          </div>
          <h2 id="ros-overview-title">{stateTitle}</h2>
          <p>{summaryLines[0]}</p>
          <div className="ros-overview-opening-actions">
            <button type="button" className="ros-overview-button is-primary" onClick={decisions[0]?.onAction ?? onGoToFloor}>
              {decisions[0]?.actionLabel ?? t("overview.header.openFloorMap")}
              <ArrowUpRight size={16} aria-hidden="true" />
            </button>
            <button type="button" className="ros-overview-button is-secondary" onClick={onGoToKitchen}>
              {t("overview.header.seeProduction")}
            </button>
          </div>
        </div>

        <aside className="ros-overview-shift-state" aria-label={t("overview.header.shiftState")}>
          <div className="ros-overview-shift-state-head">
            <span>{t("overview.header.shiftState")}</span>
            <strong>{overviewCashStateLabel(t, sourceStates.cash, cashSummary)}</strong>
          </div>
          <div className="ros-overview-occupancy">
            <strong>{pulse.occupancyPct}%</strong>
            <span>{t("overview.header.occupancyNow")}</span>
            <span
              className="ros-overview-progress"
              role="progressbar"
              aria-label={t("overview.header.occupancyAria")}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={pulse.occupancyPct}
            >
              <i style={{ width: `${pulse.occupancyPct}%` }} />
            </span>
          </div>
          <dl className="ros-overview-shift-signals">
            <div><dt>{t("overview.header.people")}</dt><dd>{pulse.guests}</dd></div>
            <div><dt>{t("overview.header.sessions")}</dt><dd>{operationalHealth.openSessions}</dd></div>
            <div><dt>{t("overview.header.delays")}</dt><dd>{deliveryLate}</dd></div>
          </dl>
        </aside>
      </section>

      <ul className="ros-overview-source-strip" aria-label={t("overview.sources.stripAria")}>
        <OverviewSourceBadge label={t("overview.sources.floor")} state={sourceStates.floor} />
        <OverviewSourceBadge label={t("overview.sources.production")} state={sourceStates.production} />
        <OverviewSourceBadge label={t("overview.sources.cash")} state={sourceStates.cash} />
        <OverviewSourceBadge label={t("overview.sources.delivery")} state={sourceStates.delivery} />
      </ul>

      {sourceStates.floor === "error" && (
        <OverviewErrorBanner onRetry={onRetry} />
      )}

      {sourceStates.floor === "ready" && tables.length === 0 && (
        <section className="ros-overview-empty" aria-live="polite">
          <div>
            <span>{t("overview.empty.title")}</span>
            <strong>{t("overview.empty.body")}</strong>
          </div>
          <button type="button" className="ros-overview-button is-secondary" onClick={onGoToFloor}>
            {t("overview.empty.action")}
          </button>
        </section>
      )}

      <section className="ros-overview-flow" aria-labelledby="ros-overview-flow-title">
        <header>
          <div>
            <span>{t("overview.flow.kicker")}</span>
            <h2 id="ros-overview-flow-title">{t("overview.flow.title")}</h2>
          </div>
          <p>{t("overview.flow.subtitle")}</p>
        </header>
        <ol>
          {operationalFlow.map((stage) => (
            <li key={stage.id} className={`is-${stage.tone}`}>
              <span className="ros-overview-flow-index" aria-hidden="true">{stage.step}</span>
              <div>
                <span>{stage.label}</span>
                <strong>{stage.value}</strong>
                <small>{stage.detail}</small>
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section className="ros-overview-section ros-overview-signal-band" aria-labelledby="ros-overview-facts-title">
        <header className="ros-overview-section-head">
          <div>
            <span>{t("overview.facts.kicker")}</span>
            <h2 id="ros-overview-facts-title">{t("overview.facts.title")}</h2>
          </div>
          <p>{t("overview.facts.subtitle")}</p>
        </header>
        <div className="ros-overview-facts-grid">
          {facts.map((fact) => (
            <OverviewFactCard key={fact.id} fact={fact} onRetry={onRetry} />
          ))}
        </div>
      </section>

      <div className="ros-overview-work-grid">
        <OverviewDecisionQueue decisions={decisions} />
        <OverviewRecommendationPanel recommendation={recommendation} />
      </div>

      <section className="ros-overview-section" aria-labelledby="ros-overview-horizons-title">
        <header className="ros-overview-section-head">
          <div>
            <span>{t("overview.horizons.kicker")}</span>
            <h2 id="ros-overview-horizons-title">{t("overview.horizons.title")}</h2>
          </div>
          <p>{t("overview.horizons.subtitle")}</p>
        </header>
        <div className="ros-overview-horizons">
          <OverviewNowPanel
            pulse={pulse}
            operationalHealth={operationalHealth}
            onGoToFloor={onGoToFloor}
          />
          <OverviewShiftPanel
            cashSummary={cashSummary}
            deliveryOverview={deliveryOverview}
            avgTicketCents={avgTicketCents}
            cashState={sourceStates.cash}
            deliveryState={sourceStates.delivery}
            onGoToBilling={onGoToBilling}
            onGoToCash={onGoToCash}
            onGoToDelivery={onGoToDelivery}
            onRetry={onRetry}
          />
          <OverviewTrendPanel
            topConsumption={topConsumption}
            lastCashDifferenceCents={operationalHealth.lastCashDifferenceCents}
            deliveryOverview={deliveryOverview}
          />
        </div>
      </section>
    </div>
  );
}

type OverviewSourceState = "loading" | "error" | "ready" | "unavailable";

type OverviewSourceStates = {
  floor: OverviewSourceState;
  production: OverviewSourceState;
  cash: OverviewSourceState;
  delivery: OverviewSourceState;
};

type OverviewTone = "critical" | "attention" | "positive" | "neutral";

type OverviewFact = {
  id: string;
  label: string;
  value: string;
  detail: string;
  source: string;
  timeframe: string;
  tone: OverviewTone;
  icon: ReactNode;
  status: OverviewSourceState;
  onClick: () => void;
};

type OverviewDecision = {
  id: string;
  title: string;
  detail: string;
  impact: string;
  source: string;
  actionLabel: string;
  severity: FloorAlert["severity"];
  kind: FloorAlert["kind"] | "cash" | "delivery";
  onAction: () => void;
};

type OverviewRecommendation = {
  title: string;
  explanation: string;
  confidence: string;
  source: string;
  evidence: string[];
  actionLabel: string;
  tone: OverviewTone;
  onAction: () => void;
};

const overviewDecisionSourceKey: Record<FloorAlert["kind"], string> = {
  service: "sourceService",
  payment: "sourcePayment",
  delay: "sourceDelay",
  ready: "sourceReady",
  dirty: "sourceDirty",
  bottleneck: "sourceBottleneck",
  integrity: "sourceIntegrity",
};

const overviewDecisionImpactKey: Record<FloorAlert["kind"], string> = {
  service: "impactService",
  payment: "impactPayment",
  delay: "impactDelay",
  ready: "impactReady",
  dirty: "impactDirty",
  bottleneck: "impactBottleneck",
  integrity: "impactIntegrity",
};

function mergeOverviewStates(
  ...states: OverviewSourceState[]
): OverviewSourceState {
  if (states.some((state) => state === "ready")) return "ready";
  if (states.some((state) => state === "loading")) return "loading";
  if (states.some((state) => state === "error")) return "error";
  if (states.every((state) => state === "unavailable")) return "unavailable";
  return "ready";
}

function overviewCashStateLabel(
  t: TFunction,
  state: OverviewSourceState,
  cashSummary: CashRegisterSummary | null,
) {
  if (state === "loading") return t("overview.cashState.loading");
  if (state === "error") return t("overview.cashState.error");
  if (state === "unavailable") return t("overview.cashState.unavailable");
  return cashSummary
    ? t("overview.cashState.open")
    : t("overview.cashState.closed");
}

function buildOverviewDecisions(t: TFunction, {
  alerts,
  cashSummary,
  deliveryOverview,
  cashState,
  onFocusTable,
  onGoToCash,
  onGoToDelivery,
}: {
  alerts: FloorAlert[];
  cashSummary: CashRegisterSummary | null;
  deliveryOverview: DeliveryOverview | null;
  cashState: OverviewSourceState;
  onFocusTable: (tableId: string) => void;
  onGoToCash: () => void;
  onGoToDelivery: () => void;
}) {
  const decisions: OverviewDecision[] = alerts.map((alert) => ({
    id: alert.id,
    title: alert.title,
    detail: alert.detail,
    impact: t(`overview.decisions.${overviewDecisionImpactKey[alert.kind]}`),
    source: t(`overview.decisions.${overviewDecisionSourceKey[alert.kind]}`),
    actionLabel: alert.action,
    severity: alert.severity,
    kind: alert.kind,
    onAction: () => {
      if (alert.kind === "payment") {
        onGoToCash();
        return;
      }
      if (alert.tableId) onFocusTable(alert.tableId);
    },
  }));

  const late = deliveryOverview?.intel.late.length ?? 0;
  if (late > 0) {
    decisions.push({
      id: "delivery-late",
      title: t("overview.decisions.deliveryLateTitle", { count: late }),
      detail: t("overview.decisions.deliveryLateDetail"),
      impact: t("overview.decisions.deliveryLateImpact"),
      source: t("overview.decisions.deliveryLateSource"),
      actionLabel: t("overview.decisions.reviewRoutes"),
      severity: "high",
      kind: "delivery",
      onAction: onGoToDelivery,
    });
  }

  if (!cashSummary && cashState === "ready") {
    decisions.push({
      id: "cash-closed",
      title: t("overview.decisions.cashClosedTitle"),
      detail: t("overview.decisions.cashClosedDetail"),
      impact: t("overview.decisions.cashClosedImpact"),
      source: t("overview.decisions.cashClosedSource"),
      actionLabel: t("overview.decisions.openCash"),
      severity: "warning",
      kind: "cash",
      onAction: onGoToCash,
    });
  }

  return decisions
    .sort(
      (a, b) =>
        overviewSeverityWeight(b.severity) - overviewSeverityWeight(a.severity),
    )
    // A dashboard e uma mesa de decisao, nao um segundo centro de alertas.
    // Mantemos somente as quatro frentes que cabem numa leitura de relance;
    // a central operacional continua sendo a fonte completa.
    .slice(0, 4);
}

function overviewSeverityWeight(severity: FloorAlert["severity"]) {
  if (severity === "critical") return 4;
  if (severity === "high") return 3;
  if (severity === "warning") return 2;
  return 1;
}

function buildOverviewRecommendation(t: TFunction, {
  topRisk,
  deliveryLate,
  cashSummary,
  cashState,
  pulse,
  summaryLines,
  onFocusTable,
  onGoToCash,
  onGoToDelivery,
  onGoToFloor,
  onGoToKitchen,
}: {
  topRisk: {
    table: RestaurantTable;
    meta: ReturnType<typeof tableMeta>;
    risk: ReturnType<typeof tableRisk>;
  } | null;
  deliveryLate: number;
  cashSummary: CashRegisterSummary | null;
  cashState: OverviewSourceState;
  pulse: ReturnType<typeof salonPulse>;
  summaryLines: string[];
  onFocusTable: (tableId: string) => void;
  onGoToCash: () => void;
  onGoToDelivery: () => void;
  onGoToFloor: () => void;
  onGoToKitchen: () => void;
}): OverviewRecommendation {
  if (topRisk) {
    const tableLabel =
      topRisk.table.name ??
      t("overview.common.tableFallback", { code: topRisk.table.code });
    return {
      title: t("overview.recommendation.prioritizeTable", { table: tableLabel }),
      explanation:
        topRisk.risk.reasons[0] ?? t("overview.recommendation.combinedSignals"),
      confidence: `${Math.round(topRisk.risk.confidence * 100)}%`,
      source: t("overview.recommendation.auditableSource"),
      evidence: [
        ...topRisk.risk.reasons.slice(0, 2),
        t("overview.recommendation.currentStatus", {
          status: tableStatusLabel(t, topRisk.table.status),
        }),
        t("overview.recommendation.deterministicScore", {
          score: topRisk.risk.score,
        }),
      ],
      actionLabel: t("overview.recommendation.openTable"),
      tone:
        topRisk.risk.level === "critical" || topRisk.risk.level === "high"
          ? "critical"
          : "attention",
      onAction: () => onFocusTable(topRisk.table.id),
    };
  }

  if (deliveryLate > 0) {
    return {
      title: t("overview.recommendation.reorderRoutes"),
      explanation: t("overview.recommendation.lateConfirmed", {
        count: deliveryLate,
      }),
      confidence: t("overview.recommendation.confidenceConfirmed"),
      source: t("overview.recommendation.deliverySource"),
      evidence: [
        t("overview.recommendation.lateRoutes", { count: deliveryLate }),
        t("overview.recommendation.noTrafficGuess"),
      ],
      actionLabel: t("overview.recommendation.openDelivery"),
      tone: "critical",
      onAction: onGoToDelivery,
    };
  }

  if (!cashSummary && cashState === "ready") {
    return {
      title: t("overview.recommendation.openCashTitle"),
      explanation: t("overview.recommendation.cashSuspended"),
      confidence: t("overview.recommendation.confidenceDirect"),
      source: t("overview.recommendation.cashSource"),
      evidence: [
        t("overview.recommendation.noCashReturned"),
        t("overview.recommendation.noInferredRevenue"),
      ],
      actionLabel: t("overview.recommendation.goToCash"),
      tone: "attention",
      onAction: onGoToCash,
    };
  }

  if (pulse.barReady > 0 || pulse.kitchenLoad > 0) {
    return {
      title:
        pulse.barReady > 0
          ? t("overview.recommendation.deliverReadyTitle")
          : t("overview.recommendation.keepPaceTitle"),
      explanation:
        summaryLines[1] ??
        t("overview.recommendation.prepAndReady", {
          prep: t("overview.recommendation.inPrep", {
            count: pulse.kitchenLoad,
          }),
          ready: t("overview.recommendation.readyCount", {
            count: pulse.barReady,
          }),
        }),
      confidence: t("overview.recommendation.confidenceCounts"),
      source: t("overview.recommendation.activeTicketsSource"),
      evidence: [
        t("overview.recommendation.inPrepEvidence", {
          count: pulse.kitchenLoad,
        }),
        t("overview.recommendation.readyEvidence", { count: pulse.barReady }),
      ],
      actionLabel: t("overview.recommendation.seeProduction"),
      tone: pulse.barReady > 0 ? "attention" : "positive",
      onAction: onGoToKitchen,
    };
  }

  return {
    title: t("overview.recommendation.keepWatchTitle"),
    explanation:
      summaryLines[1] ?? t("overview.recommendation.noIntervention"),
    confidence: t("overview.recommendation.confidenceCounts"),
    source: t("overview.recommendation.countsSource"),
    evidence: [
      t("overview.recommendation.noActionableAlert"),
      t("overview.recommendation.freeTables", { count: pulse.free }),
    ],
    actionLabel: t("overview.recommendation.openFloor"),
    tone: "positive",
    onAction: onGoToFloor,
  };
}

function OverviewSourceBadge({
  label,
  state,
}: {
  label: string;
  state: OverviewSourceState;
}) {
  const { t } = useTranslation();
  const copy: Record<OverviewSourceState, string> = {
    loading: t("overview.sources.state.loading"),
    error: t("overview.sources.state.error"),
    ready: t("overview.sources.state.ready"),
    unavailable: t("overview.sources.state.unavailable"),
  };

  return (
    <li className={`ros-overview-source is-${state}`}>
      <i aria-hidden="true" />
      <span>{label}</span>
      <strong>{copy[state]}</strong>
    </li>
  );
}

function OverviewErrorBanner({ onRetry }: { onRetry: () => void }) {
  const { t } = useTranslation();
  return (
    <section className="ros-overview-error" role="alert">
      <AlertCircle size={20} aria-hidden="true" />
      <div>
        <strong>{t("overview.errorBanner.title")}</strong>
        <span>{t("overview.errorBanner.body")}</span>
      </div>
      <button type="button" className="ros-overview-button is-secondary" onClick={onRetry}>
        {t("overview.common.retry")}
      </button>
    </section>
  );
}

function OverviewFactCard({
  fact,
  onRetry,
}: {
  fact: OverviewFact;
  onRetry: () => void;
}) {
  const { t } = useTranslation();
  const isLoading = fact.status === "loading";
  const isError = fact.status === "error";
  const isUnavailable = fact.status === "unavailable";
  const value = isLoading
    ? t("overview.facts.updating")
    : isError
      ? t("overview.facts.unavailable")
      : isUnavailable
        ? t("overview.facts.restricted")
        : fact.value;
  const detail = isLoading
    ? t("overview.facts.loadingDetail")
    : isError
      ? t("overview.facts.errorDetail")
      : isUnavailable
        ? t("overview.facts.restrictedDetail")
        : fact.detail;

  return (
    <article
      className={`ros-overview-fact is-${fact.tone} is-${fact.status}`}
      aria-busy={isLoading}
    >
      <header>
        <span className="ros-overview-fact-icon" aria-hidden="true">{fact.icon}</span>
        <span className="ros-overview-timeframe">{fact.timeframe}</span>
      </header>
      <strong className="ros-overview-fact-value">{value}</strong>
      <h3>{fact.label}</h3>
      <p>{detail}</p>
      <footer>
        <span>{isError ? t("overview.facts.errorSource") : fact.source}</span>
        {!isLoading && !isUnavailable && (
          <button type="button" onClick={isError ? onRetry : fact.onClick}>
            {isError ? t("overview.facts.updating") : t("overview.common.open")}
            <ArrowUpRight size={14} aria-hidden="true" />
          </button>
        )}
      </footer>
    </article>
  );
}

function OverviewDecisionQueue({ decisions }: { decisions: OverviewDecision[] }) {
  const { t } = useTranslation();
  return (
    <section className="ros-overview-decisions" aria-labelledby="ros-overview-decisions-title">
      <header className="ros-overview-card-head">
        <div>
          <span>{t("overview.decisions.kicker")}</span>
          <h2 id="ros-overview-decisions-title">{t("overview.decisions.title")}</h2>
        </div>
        <strong className="ros-overview-count">{decisions.length}</strong>
      </header>

      {decisions.length === 0 ? (
        <div className="ros-overview-calm" aria-live="polite">
          <PackageCheck size={22} aria-hidden="true" />
          <div>
            <strong>{t("overview.decisions.calmTitle")}</strong>
            <span>{t("overview.decisions.calmBody")}</span>
          </div>
        </div>
      ) : (
        <ol className="ros-overview-decision-list">
          {decisions.map((decision) => (
            <li key={decision.id} className={`is-${decision.severity}`}>
              <span className="ros-overview-decision-icon" aria-hidden="true">
                {overviewDecisionIcon(decision.kind)}
              </span>
              <div className="ros-overview-decision-copy">
                <div className="ros-overview-decision-title">
                  <span>{t(`overview.severity.${decision.severity}`)}</span>
                  <strong>{decision.title}</strong>
                </div>
                <p>{decision.detail}</p>
                <dl>
                  <div><dt>{t("overview.decisions.impact")}</dt><dd>{decision.impact}</dd></div>
                  <div><dt>{t("overview.decisions.origin")}</dt><dd>{decision.source}</dd></div>
                </dl>
              </div>
              <button type="button" onClick={decision.onAction}>
                {decision.actionLabel}
                <ArrowUpRight size={15} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function overviewDecisionIcon(kind: OverviewDecision["kind"]) {
  if (kind === "delivery") return <Truck size={17} />;
  if (kind === "cash") return <Landmark size={17} />;
  return alertIcon[kind];
}

function OverviewRecommendationPanel({
  recommendation,
}: {
  recommendation: OverviewRecommendation;
}) {
  const { t } = useTranslation();
  return (
    <aside className={`ros-overview-recommendation is-${recommendation.tone}`} aria-labelledby="ros-overview-ai-title">
      <header className="ros-overview-card-head">
        <div>
          <span>{t("overview.recommendation.kicker")}</span>
          <h2 id="ros-overview-ai-title">{t("overview.recommendation.title")}</h2>
        </div>
        <span className="ros-overview-ai-status">{t("overview.recommendation.aiBadge")}</span>
      </header>
      <div className="ros-overview-ai-copy">
        <strong>{recommendation.title}</strong>
        <p>{recommendation.explanation}</p>
      </div>
      <dl className="ros-overview-ai-meta">
        <div><dt>{t("overview.recommendation.confidence")}</dt><dd>{recommendation.confidence}</dd></div>
        <div><dt>{t("overview.recommendation.origin")}</dt><dd>{recommendation.source}</dd></div>
      </dl>
      <details className="ros-overview-evidence">
        <summary>{t("overview.recommendation.evidenceToggle")}</summary>
        <ul>
          {recommendation.evidence.map((item) => <li key={item}>{item}</li>)}
        </ul>
      </details>
      <button type="button" className="ros-overview-button is-primary" onClick={recommendation.onAction}>
        {recommendation.actionLabel}
        <ArrowUpRight size={16} aria-hidden="true" />
      </button>
      <small>{t("overview.recommendation.humanNote")}</small>
    </aside>
  );
}

function OverviewNowPanel({
  pulse,
  operationalHealth,
  onGoToFloor,
}: {
  pulse: ReturnType<typeof salonPulse>;
  operationalHealth: {
    activeProduction: number;
    tablesNeedingAction: number;
    openSessions: number;
  };
  onGoToFloor: () => void;
}) {
  const { t } = useTranslation();
  const segments = [
    { key: "free", label: t("overview.now.free"), value: pulse.free },
    { key: "occupied", label: t("overview.now.occupied"), value: pulse.occupied },
    { key: "service", label: t("overview.now.calling"), value: pulse.service },
    { key: "payment", label: t("overview.now.payment"), value: pulse.payment },
    { key: "dirty", label: t("overview.now.dirty"), value: pulse.dirty },
    { key: "blocked", label: t("overview.now.blocked"), value: pulse.blocked },
  ].filter((segment) => segment.value > 0);

  return (
    <article className="ros-overview-horizon is-now">
      <header>
        <span>{t("overview.now.kicker")}</span>
        <h3>{t("overview.now.title")}</h3>
      </header>
      <div
        className="ros-overview-distribution"
        role="img"
        aria-label={t("overview.now.distributionAria", { pct: pulse.occupancyPct })}
      >
        {segments.length === 0 ? (
          <i className="is-empty" style={{ flexGrow: 1 }} />
        ) : (
          segments.map((segment) => (
            <i
              key={segment.key}
              className={`is-${segment.key}`}
              style={{ flexGrow: segment.value }}
              title={`${segment.label}: ${segment.value}`}
            />
          ))
        )}
      </div>
      <ul className="ros-overview-distribution-legend">
        {segments.map((segment) => (
          <li key={segment.key} className={`is-${segment.key}`}>
            <i aria-hidden="true" />
            <span>{segment.label}</span>
            <strong>{segment.value}</strong>
          </li>
        ))}
      </ul>
      <dl className="ros-overview-horizon-stats">
        <div><dt>{t("overview.now.people")}</dt><dd>{pulse.guests}</dd></div>
        <div><dt>{t("overview.now.openSessions")}</dt><dd>{operationalHealth.openSessions}</dd></div>
        <div><dt>{t("overview.now.activeProduction")}</dt><dd>{operationalHealth.activeProduction}</dd></div>
        <div><dt>{t("overview.now.needAction")}</dt><dd>{operationalHealth.tablesNeedingAction}</dd></div>
      </dl>
      <button type="button" className="ros-overview-inline-action" onClick={onGoToFloor}>
        {t("overview.now.openFloorMap")} <ArrowUpRight size={14} aria-hidden="true" />
      </button>
    </article>
  );
}

function OverviewShiftPanel({
  cashSummary,
  deliveryOverview,
  avgTicketCents,
  cashState,
  deliveryState,
  onGoToBilling,
  onGoToCash,
  onGoToDelivery,
  onRetry,
}: {
  cashSummary: CashRegisterSummary | null;
  deliveryOverview: DeliveryOverview | null;
  avgTicketCents: number | null;
  cashState: OverviewSourceState;
  deliveryState: OverviewSourceState;
  onGoToBilling: () => void;
  onGoToCash: () => void;
  onGoToDelivery: () => void;
  onRetry: () => void;
}) {
  const { t } = useTranslation();
  const paymentRows = cashSummary
    ? (
        [
          ["CASH", t("overview.payments.cash")],
          ["CREDIT_MACHINE", t("overview.payments.credit")],
          ["DEBIT_MACHINE", t("overview.payments.debit")],
          ["PIX_EXTERNAL", t("overview.payments.pix")],
          ["VOUCHER", t("overview.payments.voucher")],
        ] as const
      )
        .map(([key, label]) => ({
          label,
          amount: cashSummary.payments[key]?.amountCents ?? 0,
          count: cashSummary.payments[key]?.count ?? 0,
        }))
        .filter((row) => row.amount > 0 || row.count > 0)
    : [];

  const deliveryActive =
    (deliveryOverview?.stats.pending ?? 0) +
    (deliveryOverview?.stats.assigned ?? 0) +
    (deliveryOverview?.stats.dispatched ?? 0);

  return (
    <article className="ros-overview-horizon is-shift">
      <header>
        <span>{t("overview.shiftPanel.kicker")}</span>
        <h3>{t("overview.shiftPanel.title")}</h3>
      </header>
      <div className="ros-overview-shift-block">
        <section>
          <div className="ros-overview-subhead">
            <span>{t("overview.shiftPanel.cash")}</span>
            <button type="button" onClick={onGoToCash}>{t("overview.shiftPanel.open")}</button>
          </div>
          {cashState !== "ready" ? (
            <OverviewInlineState state={cashState} onRetry={onRetry} />
          ) : cashSummary ? (
            <>
              <strong className="ros-overview-shift-value">{formatMoney(cashSummary.totals.grossPaymentsCents)}</strong>
              <dl className="ros-overview-mini-stats">
                <div><dt>{t("overview.shiftPanel.bills")}</dt><dd>{cashSummary.totals.closedBillsCount}</dd></div>
                <div><dt>{t("overview.shiftPanel.avgTicket")}</dt><dd>{avgTicketCents ? formatMoney(avgTicketCents) : "—"}</dd></div>
                <div><dt>{t("overview.shiftPanel.expectedCash")}</dt><dd>{formatMoney(cashSummary.cash.expectedCashCents)}</dd></div>
              </dl>
              {paymentRows.length > 0 && (
                <ul className="ros-overview-payment-list">
                  {paymentRows.map((row) => (
                    <li key={row.label}>
                      <span>{row.label} · {row.count}</span>
                      <strong>{formatMoney(row.amount)}</strong>
                    </li>
                  ))}
                </ul>
              )}
              <button type="button" className="ros-overview-inline-action" onClick={onGoToBilling}>
                {t("overview.shiftPanel.seeBills")} <ArrowUpRight size={14} aria-hidden="true" />
              </button>
            </>
          ) : (
            <div className="ros-overview-inline-empty">
              <strong>{t("overview.shiftPanel.cashClosedTitle")}</strong>
              <span>{t("overview.shiftPanel.cashClosedBody")}</span>
            </div>
          )}
        </section>

        <section>
          <div className="ros-overview-subhead">
            <span>{t("overview.shiftPanel.delivery")}</span>
            <button type="button" onClick={onGoToDelivery}>{t("overview.shiftPanel.open")}</button>
          </div>
          {deliveryState !== "ready" ? (
            <OverviewInlineState state={deliveryState} onRetry={onRetry} />
          ) : deliveryOverview ? (
            <>
              <strong className="ros-overview-shift-value">{t("overview.shiftPanel.inProgress", { count: deliveryActive })}</strong>
              <dl className="ros-overview-mini-stats">
                <div><dt>{t("overview.shiftPanel.waiting")}</dt><dd>{deliveryOverview.stats.pending}</dd></div>
                <div><dt>{t("overview.shiftPanel.enRoute")}</dt><dd>{deliveryOverview.stats.dispatched}</dd></div>
                <div><dt>{t("overview.shiftPanel.completed")}</dt><dd>{deliveryOverview.stats.deliveredToday}</dd></div>
              </dl>
              <p className={deliveryOverview.intel.late.length > 0 ? "ros-overview-risk-note" : "ros-overview-ok-note"}>
                {deliveryOverview.intel.late.length > 0
                  ? t("overview.shiftPanel.lateRoutes", { count: deliveryOverview.intel.late.length })
                  : t("overview.shiftPanel.onTime")}
              </p>
            </>
          ) : (
            <div className="ros-overview-inline-empty">
              <strong>{t("overview.shiftPanel.noDeliveriesTitle")}</strong>
              <span>{t("overview.shiftPanel.noDeliveriesBody")}</span>
            </div>
          )}
        </section>
      </div>
    </article>
  );
}

function OverviewInlineState({
  state,
  onRetry,
}: {
  state: Exclude<OverviewSourceState, "ready">;
  onRetry: () => void;
}) {
  const { t } = useTranslation();
  const message =
    state === "loading"
      ? t("overview.inlineState.loading")
      : state === "error"
        ? t("overview.inlineState.error")
        : t("overview.inlineState.unavailable");

  return (
    <div className={`ros-overview-inline-state is-${state}`} aria-live={state === "error" ? "assertive" : "polite"}>
      <span>{message}</span>
      {state === "error" && <button type="button" onClick={onRetry}>{t("overview.common.retry")}</button>}
    </div>
  );
}

function OverviewTrendPanel({
  topConsumption,
  lastCashDifferenceCents,
  deliveryOverview,
}: {
  topConsumption: {
    table: RestaurantTable;
    meta: ReturnType<typeof tableMeta>;
    risk: ReturnType<typeof tableRisk>;
  } | null;
  lastCashDifferenceCents: number | null;
  deliveryOverview: DeliveryOverview | null;
}) {
  const { t } = useTranslation();
  return (
    <article className="ros-overview-horizon is-trend">
      <header>
        <span>{t("overview.trend.kicker")}</span>
        <h3>{t("overview.trend.title")}</h3>
      </header>
      <div className="ros-overview-trend-primary">
        <span>{t("overview.trend.lastClose")}</span>
        <strong>
          {lastCashDifferenceCents === null
            ? t("overview.trend.baseForming")
            : formatSignedMoney(lastCashDifferenceCents)}
        </strong>
        <p>
          {lastCashDifferenceCents === null
            ? t("overview.trend.noComparableClose")
            : t("overview.trend.closeDifference")}
        </p>
      </div>
      <dl className="ros-overview-trend-context">
        <div>
          <dt>{t("overview.trend.currentReference")}</dt>
          <dd>
            {topConsumption
              ? `${topConsumption.table.name ?? t("overview.common.tableFallback", { code: topConsumption.table.code })} · ${formatMoney(topConsumption.meta.billCents)}`
              : t("overview.trend.noOpenConsumption")}
          </dd>
        </div>
        <div>
          <dt>{t("overview.trend.shiftVolume")}</dt>
          <dd>{t("overview.trend.deliveriesDone", { count: deliveryOverview?.stats.deliveredToday ?? 0 })}</dd>
        </div>
      </dl>
      <p className="ros-overview-honesty-note">
        {t("overview.trend.honestyNote")}
      </p>
    </article>
  );
}

const alertIcon: Record<FloorAlert["kind"], ReactNode> = {
  service: <Users size={16} />,
  payment: <ReceiptText size={16} />,
  delay: <Clock size={16} />,
  ready: <PackageCheck size={16} />,
  dirty: <Sparkles size={16} />,
  bottleneck: <Activity size={16} />,
  integrity: <AlertCircle size={16} />,
};

function FloorSection({
  tables,
  selectedTableId,
  token,
  canEditMap,
  onSelectTable,
  onOpenTable,
  onChangeStatus,
  onRefresh,
}: {
  tables: RestaurantTable[];
  selectedTableId: string | null;
  token: string | null;
  canEditMap: boolean;
  onSelectTable: (tableId: string | null) => void;
  onOpenTable: (tableId: string, ai?: { decisionId: string }) => void;
  onChangeStatus: (
    table: RestaurantTable,
    status: TableStatus,
  ) => Promise<void>;
  onRefresh: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const [editingMap, setEditingMap] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [seedError, setSeedError] = useState<string | null>(null);

  async function handleSeedDefault() {
    if (!token) return;
    setSeeding(true);
    setSeedError(null);
    try {
      await api.seedDefaultFloorMap(token);
      await onRefresh();
    } catch (err) {
      setSeedError(
        err instanceof ApiError
          ? err.message
          : t("overview.floor.seedError"),
      );
    } finally {
      setSeeding(false);
    }
  }

  if (tables.length === 0) {
    return (
      <div className="page-stack floor-operation-page">
        <section className="panel panel-large floor-page-panel">
          <PanelHeader
            icon={<Map />}
            title={t("overview.floor.emptyTitle")}
            subtitle={t("overview.floor.emptySubtitle")}
          />
          <div className="empty-state floor-empty-state">
            <p>{t("overview.floor.noTables")}</p>
            {canEditMap && (
              <button
                type="button"
                className="map-action-button is-primary"
                onClick={() => void handleSeedDefault()}
                disabled={seeding}
              >
                {seeding ? t("overview.floor.creating") : t("overview.floor.createDefault")}
              </button>
            )}
            {seedError && <span className="floor-empty-error">{seedError}</span>}
          </div>
        </section>
      </div>
    );
  }

  if (editingMap) {
    return (
      <div className="cc-floor-page is-editing">
        <FloorMapCanvas
          token={token}
          tables={tables}
          selectedTableId={selectedTableId}
          onSelectTable={onSelectTable}
          onOpenTable={onOpenTable}
          onChangeStatus={onChangeStatus}
          onRefresh={onRefresh}
          canEdit={canEditMap}
          defaultEditorMode
          onEditorModeChange={setEditingMap}
        />
      </div>
    );
  }

  return (
    <div className="cc-floor-page">
      <SalonView
        token={token}
        tables={tables}
        canEdit={canEditMap}
        onOpenTable={onOpenTable}
        onEditMap={() => setEditingMap(true)}
      />
    </div>
  );
}

function TablesSection({
  tables,
  permissions,
  selectedTableId,
  onSelectTable,
  onChangeStatus,
}: {
  tables: RestaurantTable[];
  permissions: string[];
  selectedTableId: string | null;
  onSelectTable: (tableId: string) => void;
  onChangeStatus: (
    table: RestaurantTable,
    status: TableStatus,
  ) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<
    TableStatus | "ALL" | "ATTENTION"
  >("ALL");
  const normalizedSearch = search.trim().toLocaleLowerCase();
  const visibleTables = tables.filter((table) => {
    if (
      filter === "ATTENTION" &&
      !["WAITING_SERVICE", "WAITING_PAYMENT", "DIRTY"].includes(table.status)
    ) {
      return false;
    }
    if (
      filter !== "ALL" &&
      filter !== "ATTENTION" &&
      table.status !== filter
    ) {
      return false;
    }
    if (!normalizedSearch) return true;

    return (
      table.code.toLocaleLowerCase().includes(normalizedSearch) ||
      table.name?.toLocaleLowerCase().includes(normalizedSearch) ||
      table.floorArea?.name?.toLocaleLowerCase().includes(normalizedSearch)
    );
  });
  const tableGroups = [...groupTablesByArea(visibleTables, t).entries()];
  const occupiedCount = tables.filter((table) =>
    ["OCCUPIED", "WAITING_SERVICE", "ORDER_IN_PROGRESS"].includes(table.status),
  ).length;
  const actionCount = tables.filter((table) =>
    ["WAITING_SERVICE", "WAITING_PAYMENT", "DIRTY"].includes(table.status),
  ).length;
  const readyCount = tables.reduce(
    (total, table) => total + getTableDirectoryMeta(table, t).readyCount,
    0,
  );
  const availableCount = tables.filter(
    (table) => table.status === "AVAILABLE",
  ).length;

  return (
    <div className="page-stack table-directory-page">
      <section className="panel table-directory-panel">
        <div className="table-directory-toolbar">
          <label className="table-directory-search">
            <Search size={17} />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={t("overview.tables.searchPlaceholder")}
            />
          </label>

          <div
            className="table-directory-filters"
            role="group"
            aria-label={t("overview.tables.filterAria")}
          >
            {[
              ["ALL", t("overview.tables.filters.all")],
              ["AVAILABLE", t("overview.tables.filters.available")],
              ["OCCUPIED", t("overview.tables.filters.occupied")],
              ["ORDER_IN_PROGRESS", t("overview.tables.filters.production")],
              ["WAITING_PAYMENT", t("overview.tables.filters.payment")],
              ["ATTENTION", t("overview.tables.filters.attention")],
            ].map(([value, label]) => (
              <button
                key={value}
                type="button"
                className={filter === value ? "is-active" : ""}
                onClick={() =>
                  setFilter(value as TableStatus | "ALL" | "ATTENTION")
                }
              >
                {label}
              </button>
            ))}
          </div>

          <span className="table-directory-count">
            {t("overview.tables.count", { count: visibleTables.length })}
          </span>
        </div>

        <div
          className="table-directory-mobile-summary"
          aria-label={t("overview.tables.summaryAria")}
        >
          <strong>{t("overview.tables.count", { count: tables.length })}</strong>
          <span>{t("overview.tables.occupiedCount", { count: occupiedCount })}</span>
          <span>{t("overview.tables.freeCount", { count: availableCount })}</span>
          <span className={actionCount > 0 ? "needs-action" : ""}>
            {t("overview.tables.attentionCount", { count: actionCount })}
          </span>
        </div>

        <div className="table-directory-overview">
          <div>
            <span>{t("overview.tables.inService")}</span>
            <strong>{occupiedCount}</strong>
            <small>{t("overview.tables.inServiceDetail")}</small>
          </div>
          <div>
            <span>{t("overview.tables.readyItems")}</span>
            <strong>{readyCount}</strong>
            <small>{t("overview.tables.readyItemsDetail")}</small>
          </div>
          <div className={actionCount > 0 ? "needs-action" : ""}>
            <span>{t("overview.tables.needAction")}</span>
            <strong>{actionCount}</strong>
            <small>{t("overview.tables.needActionDetail")}</small>
          </div>
          <div>
            <span>{t("overview.tables.availability")}</span>
            <strong>
              {availableCount}
            </strong>
            <small>{t("overview.tables.availabilityDetail")}</small>
          </div>
        </div>

        <div className="table-area-groups">
          {tableGroups.map(([area, areaTables]) => (
            <section key={area} className="table-area-group">
              <header>
                <div>
                  <span>{t("overview.tables.areaKicker")}</span>
                  <h3>{area}</h3>
                </div>
                <strong>{t("overview.tables.count", { count: areaTables.length })}</strong>
              </header>

              <div className="table-visual-grid">
                {areaTables.map((table) => {
                  const hasOpenSession = Boolean(table.currentSessionId);
                  const statusClass = getTableStatusClass(table.status);
                  const meta = getTableDirectoryMeta(table, t);

                  return (
                    <article
                      key={table.id}
                      className={
                        table.id === selectedTableId
                          ? `table-visual-card ${statusClass} is-selected`
                          : `table-visual-card ${statusClass}`
                      }
                    >
                      <header>
                        <div className="table-visual-number">
                          <span>{table.code}</span>
                        </div>
                        <div>
                          <small>{area}</small>
                          <h4>{table.name ?? t("overview.common.tableFallback", { code: table.code })}</h4>
                        </div>
                        <b>{tableStatusLabel(t, table.status)}</b>
                      </header>

                      <div className="table-visual-main">
                        <div>
                          <Users size={16} />
                          <span>{t("overview.tables.people")}</span>
                          <strong>{meta.partyValue}</strong>
                        </div>
                        <div>
                          <Clock size={16} />
                          <span>{t("overview.tables.time")}</span>
                          <strong>{meta.elapsed}</strong>
                        </div>
                        <div>
                          <ReceiptText size={16} />
                          <span>{t("overview.tables.orders")}</span>
                          <strong>{meta.orderCount}</strong>
                        </div>
                        <div>
                          <CircleDollarSign size={16} />
                          <span>{t("overview.tables.bill")}</span>
                          <strong>{meta.billLabel}</strong>
                        </div>
                      </div>

                      <div className="table-mobile-card-summary">
                        <span>
                          {meta.partyLabel} · {meta.orderLabel} · {meta.elapsed}
                        </span>
                        <strong>{meta.billLabel}</strong>
                      </div>

                      {(meta.preparingCount > 0 || meta.readyCount > 0) && (
                        <div className="table-production-flow">
                          <span>
                            <ChefHat size={14} />
                            {t("overview.tables.inPrep", { count: meta.preparingCount })}
                          </span>
                          <span
                            className={meta.readyCount > 0 ? "is-ready" : ""}
                          >
                            <PackageCheck size={14} />
                            {t("overview.tables.ready", { count: meta.readyCount })}
                          </span>
                        </div>
                      )}

                      <footer>
                        <span>
                          {tableStatusDescription(t, table.status)}
                        </span>
                        <div>
                          {table.status === "BLOCKED" && (
                            <button
                              className="is-secondary"
                              onClick={() =>
                                void onChangeStatus(table, "AVAILABLE")
                              }
                            >
                              {t("overview.tables.release")}
                            </button>
                          )}
                          {table.status === "DIRTY" && (
                            <button
                              className="is-secondary"
                              onClick={() =>
                                void onChangeStatus(table, "AVAILABLE")
                              }
                            >
                              {t("overview.tables.markClean")}
                            </button>
                          )}
                          <button
                            type="button"
                            className="is-primary"
                            onClick={() => onSelectTable(table.id)}
                          >
                            {getTablePrimaryActionLabel(
                              t,
                              table,
                              meta,
                              hasOpenSession,
                              canDeliverReadyItems(table, permissions),
                            )}
                          </button>
                        </div>
                      </footer>
                    </article>
                  );
                })}
              </div>
            </section>
          ))}
        </div>

        {visibleTables.length === 0 && (
          <div className="table-directory-empty">
            {t("overview.tables.emptyFilter")}
          </div>
        )}
      </section>
    </div>
  );
}

function ProductionSection({
  token,
  kind,
  title,
  tickets,
  permissions,
  realtimeActive,
  onRefresh,
  focusedTicketId,
}: {
  token: string | null;
  kind: "kitchen" | "bar";
  title: string;
  tickets: Awaited<ReturnType<typeof api.kitchenTickets>>;
  permissions: {
    canView: boolean;
    canStart: boolean;
    canReady: boolean;
    canDeliver: boolean;
  };
  realtimeActive: boolean;
  onRefresh: () => Promise<void>;
  focusedTicketId?: string | null;
}) {
  return (
    <div className="page-stack production-page-stack">
      {kind === "kitchen" && (
        <>
          <OperationalRiskBadge token={token} realtimeActive={realtimeActive} />
          <KitchenRankingStrip token={token} realtimeActive={realtimeActive} />
        </>
      )}
      <ProductionBoard
        token={token}
        kind={kind}
        title={title}
        tickets={tickets}
        permissions={permissions}
        realtimeActive={realtimeActive}
        onRefresh={onRefresh}
        focusedTicketId={focusedTicketId}
      />
    </div>
  );
}

function LoadingPanel({ label }: { label: string }) {
  return (
    <section className="panel loading-panel">
      <RefreshCcw size={22} />
      <strong>{label}</strong>
    </section>
  );
}

function PanelHeader({
  icon,
  title,
  subtitle,
}: {
  icon?: ReactNode;
  title: string;
  subtitle: string;
}) {
  return (
    <header className="panel-header">
      <div>
        <h2>
          {icon}
          {title}
        </h2>
        <p>{subtitle}</p>
      </div>
    </header>
  );
}

function getTableStatusClass(status: string) {
  const normalized = status.toLowerCase().replaceAll("_", "-");
  return `table-status-${normalized}`;
}

function getTableDirectoryMeta(table: RestaurantTable, t: TFunction) {
  const session = table.sessions?.[0];
  const orders = session?.orders ?? [];
  const activeOrders = orders.filter(
    (order) => !["DRAFT", "DELIVERED", "CANCELLED"].includes(order.status),
  );
  const readyTickets = orders
    .flatMap((order) => order.kitchenTickets ?? [])
    .filter((ticket) => ticket.status === "READY").length;
  const preparingTickets = orders
    .flatMap((order) => order.kitchenTickets ?? [])
    .filter((ticket) =>
      ["OPEN", "IN_PREPARATION"].includes(ticket.status),
    ).length;

  if (!session) {
    return {
      partyLabel: t("overview.tables.meta.seats", { count: table.capacity }),
      partyValue: `0/${table.capacity}`,
      elapsed: t("overview.tables.meta.free"),
      orderLabel: t("overview.tables.meta.noOrders"),
      orderCount: 0,
      billLabel: formatMoney(0),
      preparingCount: 0,
      readyCount: 0,
    };
  }

  const orderLabel =
    readyTickets > 0
      ? t("overview.tables.meta.ready", { count: readyTickets })
      : activeOrders.length > 0
        ? t("overview.tables.meta.inProduction", { count: activeOrders.length })
        : orders.length > 0
          ? t("overview.tables.meta.orders", { count: orders.length })
          : t("overview.tables.meta.noOrders");

  return {
    partyLabel: t("overview.tables.meta.people", {
      count: session.partySize ?? table.capacity,
    }),
    partyValue: `${session.partySize ?? table.capacity}/${table.capacity}`,
    elapsed: formatElapsed(session.openedAt),
    orderLabel,
    orderCount: orders.filter((order) => order.status !== "DRAFT").length,
    billLabel: formatMoney(session.bill?.totalCents ?? 0),
    preparingCount: preparingTickets,
    readyCount: readyTickets,
  };
}

function getTablePrimaryActionLabel(
  t: TFunction,
  table: RestaurantTable,
  meta: ReturnType<typeof getTableDirectoryMeta>,
  hasOpenSession: boolean,
  canDeliverReady: boolean,
) {
  if (meta.readyCount > 0 && canDeliverReady) {
    return t("overview.tables.action.deliverItems");
  }
  if (table.status === "WAITING_PAYMENT") {
    return t("overview.tables.action.receive");
  }
  if (table.status === "BLOCKED") return t("overview.tables.action.viewBlock");
  if (table.status === "DIRTY") return t("overview.tables.action.viewCleaning");
  return hasOpenSession
    ? t("overview.tables.action.serve")
    : t("overview.tables.action.openTable");
}

function canDeliverReadyItems(
  table: RestaurantTable,
  permissions: string[],
) {
  const readyTickets = (table.sessions?.[0]?.orders ?? [])
    .flatMap((order) => order.kitchenTickets ?? [])
    .filter((ticket) => ticket.status === "READY");

  return (
    readyTickets.length > 0 &&
    readyTickets.every((ticket) =>
      ticket.kitchenStation?.type === "BAR"
        ? permissions.includes("bar.item.ready")
        : permissions.includes("kitchen.item.ready"),
    )
  );
}

function groupTablesByArea(tables: RestaurantTable[], t: TFunction) {
  const groups = new globalThis.Map<string, RestaurantTable[]>();

  for (const table of tables) {
    const area = table.floorArea?.name ?? t("overview.tables.mainArea");
    groups.set(area, [...(groups.get(area) ?? []), table]);
  }

  return groups;
}

function formatElapsed(value: string) {
  const minutes = Math.max(
    0,
    Math.floor((Date.now() - new Date(value).getTime()) / 60_000),
  );
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}min`;
}

function getOperationalProfile(
  roles: string[],
  permissions: string[],
  t: TFunction,
): {
  label: string;
  defaultSection: AppSection;
  sections: AppSection[];
  focused: boolean;
} {
  if (roles.includes("owner") || roles.includes("manager")) {
    return {
      label: t("overview.profile.management"),
      defaultSection: "floor",
      sections: [
        "overview",
        "floor",
        "tables",
        "kitchen",
        "bar",
        "orders",
        "billing",
        "cash",
        "menu",
        "inventory",
        "customers",
        "reservations",
        "alerts",
        "reports",
        "integrations",
        "onboarding",
        "delivery",
        "ai",
        "settings",
      ],
      focused: false,
    };
  }

  if (roles.includes("kitchen")) {
    return {
      label: t("overview.profile.kitchen"),
      defaultSection: "kitchen",
      sections: ["kitchen"],
      focused: true,
    };
  }

  if (roles.includes("bar")) {
    return {
      label: t("overview.profile.bar"),
      defaultSection: "bar",
      sections: ["bar"],
      focused: true,
    };
  }

  if (roles.includes("cashier")) {
    return {
      label: t("overview.profile.cashier"),
      defaultSection: "billing",
      sections: ["billing", "cash"],
      focused: true,
    };
  }

  if (roles.includes("waiter")) {
    return {
      label: t("overview.profile.waiter"),
      defaultSection: "tables",
      sections: ["tables", "floor", "orders"],
      focused: true,
    };
  }

  if (roles.includes("stock")) {
    return {
      label: t("overview.profile.stock"),
      defaultSection: "inventory",
      sections: ["inventory", "menu"],
      focused: true,
    };
  }

  const sections: AppSection[] = [];
  if (permissions.includes("floor_map.view")) sections.push("floor");
  if (permissions.includes("table.view")) sections.push("tables");
  if (permissions.includes("order.view")) sections.push("orders");
  if (permissions.includes("bill.view")) sections.push("billing");
  if (permissions.includes("cash_register.view")) sections.push("cash");
  if (permissions.includes("inventory.view")) sections.push("inventory");
  if (permissions.includes("settings.manage")) {
    sections.push("integrations", "onboarding", "settings");
  }

  return {
    label: t("overview.profile.operation"),
    defaultSection: sections[0] ?? "overview",
    sections: sections.length > 0 ? sections : ["overview"],
    focused: true,
  };
}

function formatMoney(value: number) {
  return formatCurrency(value);
}

function formatSignedMoney(value: number) {
  const formatted = formatMoney(Math.abs(value));
  if (value > 0) return `+${formatted}`;
  if (value < 0) return `-${formatted}`;
  return formatted;
}
