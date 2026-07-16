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

const statusLabel: Record<string, string> = {
  AVAILABLE: "Disponível",
  OCCUPIED: "Ocupada",
  WAITING_SERVICE: "Chamando atendimento",
  ORDER_IN_PROGRESS: "Pedido em preparo",
  WAITING_PAYMENT: "Aguardando pagamento",
  DIRTY: "Suja",
  BLOCKED: "Bloqueada",
};

const statusDescription: Record<string, string> = {
  AVAILABLE: "Livre para abrir atendimento.",
  OCCUPIED: "Mesa em atendimento.",
  WAITING_SERVICE: "Mesa chamou atendimento.",
  ORDER_IN_PROGRESS: "Há pedido em produção.",
  WAITING_PAYMENT: "Conta solicitada ou pagamento pendente.",
  DIRTY: "Mesa precisa ser limpa antes de liberar.",
  BLOCKED: "Mesa indisponível para operação.",
};

// Permissões que liberam cada seção da sidebar (qualquer uma basta).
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
    () => getOperationalProfile(user?.roles ?? [], permissions),
    [permissions, user?.roles],
  );
  const initialRoute = useMemo(
    () => parseDashboardRoute(window.location.pathname),
    [],
  );

  // Gating visual: cada seção só aparece se o usuário tiver alguma das permissões.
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
  // Recomendação da IA que originou a abertura do modal (feedback implícito).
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
      return <LoadingPanel label="Carregando operação da filial..." />;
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
            title="Cozinha"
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
            title="Bar"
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
        userName={user?.name ?? "Administrador"}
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
        <Suspense fallback={<LoadingPanel label="Preparando esta área..." />}>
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
              label: topRisk.table.name ?? `Mesa ${topRisk.table.code}`,
              risk: topRisk.risk,
            }
          : null,
        topConsumptionTable: topConsumption
          ? {
              label:
                topConsumption.table.name ??
                `Mesa ${topConsumption.table.code}`,
              billCents: topConsumption.meta.billCents,
            }
          : null,
        grossCents,
        closedBills,
        avgTicketCents,
      }),
    [pulse, topRisk, topConsumption, grossCents, closedBills, avgTicketCents],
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

  const decisions = buildOverviewDecisions({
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
  const stateLabel =
    stateTone === "critical"
      ? "Intervenção necessária"
      : stateTone === "attention"
        ? "Acompanhamento ativo"
        : stateTone === "positive"
          ? "Operação estável"
          : "Operação em preparação";
  const stateTitle =
    stateTone === "critical"
      ? `${urgentFronts} frente${urgentFronts === 1 ? " pede" : "s pedem"} ação agora.`
      : stateTone === "attention"
        ? "O turno está ativo, com decisões na fila."
        : stateTone === "positive"
          ? "O turno está fluindo com estabilidade."
          : "Prepare a operação antes de abrir o salão.";

  const facts: OverviewFact[] = [
    {
      id: "attention",
      label: "Decisões agora",
      value: String(decisions.length),
      detail:
        criticalAlerts > 0
          ? `${criticalAlerts} de alta prioridade`
          : decisions.length > 0
            ? "Fila operacional priorizada"
            : "Nenhuma intervenção pendente",
      source: "Mesas, tickets, caixa e rotas",
      timeframe: "Agora",
      tone: criticalAlerts > 0 ? "critical" : decisions.length > 0 ? "attention" : "positive",
      icon: <AlertCircle size={18} />,
      status: mergeOverviewStates(sourceStates.floor, sourceStates.delivery),
      onClick: decisions[0]?.onAction ?? onGoToFloor,
    },
    {
      id: "occupancy",
      label: "Ocupação",
      value: `${pulse.occupancyPct}%`,
      detail: `${pulse.total - pulse.free} de ${pulse.total} mesas em uso`,
      source: "Status das mesas",
      timeframe: "Agora",
      tone: pulse.occupancyPct >= 85 ? "attention" : "neutral",
      icon: <Table2 size={18} />,
      status: sourceStates.floor,
      onClick: onGoToFloor,
    },
    {
      id: "production",
      label: "Produção ativa",
      value: String(operationalHealth.activeProduction),
      detail:
        pulse.barReady > 0
          ? `${pulse.barReady} pronto${pulse.barReady === 1 ? "" : "s"} para entregar`
          : "Cozinha e bar sincronizados",
      source: "Tickets de cozinha e bar",
      timeframe: "Agora",
      tone: pulse.barReady > 0 ? "attention" : "neutral",
      icon: <ChefHat size={18} />,
      status: sourceStates.production,
      onClick: onGoToKitchen,
    },
    {
      id: "revenue",
      label: "Faturamento",
      value: cashSummary
        ? formatMoney(cashSummary.totals.grossPaymentsCents)
        : "Caixa fechado",
      detail: cashSummary
        ? `${cashSummary.totals.closedBillsCount} conta${cashSummary.totals.closedBillsCount === 1 ? "" : "s"} fechada${cashSummary.totals.closedBillsCount === 1 ? "" : "s"}`
        : "Abra o caixa para iniciar a leitura",
      source: "Caixa e pagamentos",
      timeframe: "Turno",
      tone: cashSummary ? "positive" : "attention",
      icon: <CircleDollarSign size={18} />,
      status: sourceStates.cash,
      onClick: onGoToCash,
    },
    {
      id: "delivery",
      label: "Entregas em curso",
      value: String(deliveryActive),
      detail:
        deliveryLate > 0
          ? `${deliveryLate} atrasada${deliveryLate === 1 ? "" : "s"}`
          : `${deliveryOverview?.stats.deliveredToday ?? 0} concluída${deliveryOverview?.stats.deliveredToday === 1 ? "" : "s"} hoje`,
      source: "Malha de delivery",
      timeframe: "Agora",
      tone: deliveryLate > 0 ? "critical" : "neutral",
      icon: <Truck size={18} />,
      status: sourceStates.delivery,
      onClick: onGoToDelivery,
    },
  ];

  const recommendation = buildOverviewRecommendation({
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
      label: "Pessoas",
      value: String(pulse.guests),
      detail: "no salão agora",
      tone: pulse.guests > 0 ? "positive" : "neutral",
    },
    {
      id: "service",
      step: "02",
      label: "Atendimento",
      value: String(operationalHealth.openSessions),
      detail: "sessões ativas",
      tone: operationalHealth.tablesNeedingAction > 0 ? "attention" : "positive",
    },
    {
      id: "production",
      step: "03",
      label: "Produção",
      value: String(operationalHealth.activeProduction),
      detail: "itens em preparo",
      tone: operationalHealth.activeProduction > 0 ? "attention" : "neutral",
    },
    {
      id: "completion",
      step: "04",
      label: "Conclusão",
      value: String(closedBills ?? 0),
      detail: "contas fechadas",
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
            <span className="ros-overview-eyebrow">Central operacional</span>
            <span className="ros-overview-state-label">
              <i aria-hidden="true" />
              {stateLabel}
            </span>
          </div>
          <h2 id="ros-overview-title">{stateTitle}</h2>
          <p>{summaryLines[0]}</p>
          <div className="ros-overview-opening-actions">
            <button type="button" className="ros-overview-button is-primary" onClick={decisions[0]?.onAction ?? onGoToFloor}>
              {decisions[0]?.actionLabel ?? "Abrir mapa do salão"}
              <ArrowUpRight size={16} aria-hidden="true" />
            </button>
            <button type="button" className="ros-overview-button is-secondary" onClick={onGoToKitchen}>
              Ver produção
            </button>
          </div>
        </div>

        <aside className="ros-overview-shift-state" aria-label="Estado do turno">
          <div className="ros-overview-shift-state-head">
            <span>Estado do turno</span>
            <strong>{overviewCashStateLabel(sourceStates.cash, cashSummary)}</strong>
          </div>
          <div className="ros-overview-occupancy">
            <strong>{pulse.occupancyPct}%</strong>
            <span>ocupação agora</span>
            <span
              className="ros-overview-progress"
              role="progressbar"
              aria-label="Ocupação do salão"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={pulse.occupancyPct}
            >
              <i style={{ width: `${pulse.occupancyPct}%` }} />
            </span>
          </div>
          <dl className="ros-overview-shift-signals">
            <div><dt>Pessoas</dt><dd>{pulse.guests}</dd></div>
            <div><dt>Sessões</dt><dd>{operationalHealth.openSessions}</dd></div>
            <div><dt>Atrasos</dt><dd>{deliveryLate}</dd></div>
          </dl>
        </aside>
      </section>

      <ul className="ros-overview-source-strip" aria-label="Disponibilidade das fontes">
        <OverviewSourceBadge label="Salão" state={sourceStates.floor} />
        <OverviewSourceBadge label="Produção" state={sourceStates.production} />
        <OverviewSourceBadge label="Caixa" state={sourceStates.cash} />
        <OverviewSourceBadge label="Delivery" state={sourceStates.delivery} />
      </ul>

      {sourceStates.floor === "error" && (
        <OverviewErrorBanner onRetry={onRetry} />
      )}

      {sourceStates.floor === "ready" && tables.length === 0 && (
        <section className="ros-overview-empty" aria-live="polite">
          <div>
            <span>Operação sem mesas</span>
            <strong>Cadastre ou importe o salão para ativar a leitura operacional.</strong>
          </div>
          <button type="button" className="ros-overview-button is-secondary" onClick={onGoToFloor}>
            Configurar salão
          </button>
        </section>
      )}

      <section className="ros-overview-flow" aria-labelledby="ros-overview-flow-title">
        <header>
          <div>
            <span>Ritmo do turno</span>
            <h2 id="ros-overview-flow-title">A operação, de ponta a ponta</h2>
          </div>
          <p>Volumes ao vivo por etapa. Uma leitura de ritmo, não um funil de conversão.</p>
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
            <span>Leitura essencial</span>
            <h2 id="ros-overview-facts-title">Sinais que mudam a próxima decisão</h2>
          </div>
          <p>Sem projeções artificiais: cada número aponta período e origem.</p>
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
            <span>Horizontes separados</span>
            <h2 id="ros-overview-horizons-title">Agora, turno e tendência não são a mesma leitura</h2>
          </div>
          <p>A interface mantém dados vivos, acumulados e comparáveis em contextos distintos.</p>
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
  timeframe: "Agora" | "Turno";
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

const overviewSeverityLabel: Record<FloorAlert["severity"], string> = {
  critical: "Crítica",
  high: "Alta",
  warning: "Média",
  info: "Baixa",
};

const overviewDecisionSource: Record<FloorAlert["kind"], string> = {
  service: "Salão · status e tempo da mesa",
  payment: "Contas · solicitação de pagamento",
  delay: "Produção · tempo do ticket",
  ready: "Produção · item marcado como pronto",
  dirty: "Salão · status de limpeza",
  bottleneck: "Produção · fila ativa",
  integrity: "Sessões · duração do atendimento",
};

const overviewDecisionImpact: Record<FloorAlert["kind"], string> = {
  service: "Experiência do cliente e tempo de atendimento",
  payment: "Recebimento e giro da mesa",
  delay: "Prazo de produção e satisfação",
  ready: "Temperatura do prato e tempo de entrega",
  dirty: "Capacidade disponível do salão",
  bottleneck: "Vazão da cozinha e tempo de espera",
  integrity: "Confiabilidade do giro e dos indicadores",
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
  state: OverviewSourceState,
  cashSummary: CashRegisterSummary | null,
) {
  if (state === "loading") return "Atualizando caixa";
  if (state === "error") return "Caixa indisponível";
  if (state === "unavailable") return "Caixa restrito";
  return cashSummary ? "Em andamento" : "Caixa fechado";
}

function buildOverviewDecisions({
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
    impact: overviewDecisionImpact[alert.kind],
    source: overviewDecisionSource[alert.kind],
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
      title: `${late} entrega${late === 1 ? " está" : "s estão"} fora do prazo`,
      detail: "A malha de delivery confirmou atraso e precisa de replanejamento.",
      impact: "Prazo prometido, retenção e custo da rota",
      source: "Delivery · rotas marcadas como atrasadas",
      actionLabel: "Revisar rotas",
      severity: "high",
      kind: "delivery",
      onAction: onGoToDelivery,
    });
  }

  if (!cashSummary && cashState === "ready") {
    decisions.push({
      id: "cash-closed",
      title: "Abra o caixa para consolidar o turno",
      detail: "Sem um caixa aberto, faturamento e recebimentos não têm leitura corrente.",
      impact: "Conciliação financeira e fechamento do turno",
      source: "Caixa · nenhuma sessão atual",
      actionLabel: "Abrir caixa",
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

function buildOverviewRecommendation({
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
    const tableLabel = topRisk.table.name ?? `Mesa ${topRisk.table.code}`;
    return {
      title: `Priorize ${tableLabel} antes do próximo giro.`,
      explanation:
        topRisk.risk.reasons[0] ??
        "Sinais operacionais combinados colocaram esta mesa no topo da fila.",
      confidence: `${Math.round(topRisk.risk.confidence * 100)}%`,
      source: "Mesas, sessões e tickets · regras auditáveis",
      evidence: [
        ...topRisk.risk.reasons.slice(0, 2),
        `Status atual: ${statusLabel[topRisk.table.status] ?? topRisk.table.status}.`,
        `Score determinístico: ${topRisk.risk.score}/100.`,
      ],
      actionLabel: "Abrir mesa",
      tone:
        topRisk.risk.level === "critical" || topRisk.risk.level === "high"
          ? "critical"
          : "attention",
      onAction: () => onFocusTable(topRisk.table.id),
    };
  }

  if (deliveryLate > 0) {
    return {
      title: "Reordene as rotas com atraso confirmado.",
      explanation: `${deliveryLate} entrega${deliveryLate === 1 ? " foi marcada" : "s foram marcadas"} como atrasada${deliveryLate === 1 ? "" : "s"} pela leitura operacional.`,
      confidence: "Alta · sinal confirmado",
      source: "Delivery · inteligência de rotas",
      evidence: [
        `${deliveryLate} rota${deliveryLate === 1 ? "" : "s"} fora do prazo.`,
        "A recomendação não estima tráfego sem uma fonte válida.",
      ],
      actionLabel: "Abrir delivery",
      tone: "critical",
      onAction: onGoToDelivery,
    };
  }

  if (!cashSummary && cashState === "ready") {
    return {
      title: "Abra o caixa antes de confiar no acumulado do turno.",
      explanation:
        "A leitura financeira está intencionalmente suspensa enquanto não existe caixa atual.",
      confidence: "Alta · estado direto",
      source: "Caixa · sessão atual",
      evidence: [
        "Nenhum caixa aberto foi retornado.",
        "Faturamento e ticket médio não são inferidos sem pagamentos válidos.",
      ],
      actionLabel: "Ir para o caixa",
      tone: "attention",
      onAction: onGoToCash,
    };
  }

  if (pulse.barReady > 0 || pulse.kitchenLoad > 0) {
    return {
      title:
        pulse.barReady > 0
          ? "Entregue os itens prontos antes de abrir nova frente."
          : "Mantenha a produção no ritmo atual.",
      explanation:
        summaryLines[1] ??
        `${pulse.kitchenLoad} item${pulse.kitchenLoad === 1 ? "" : "s"} em preparo e ${pulse.barReady} pronto${pulse.barReady === 1 ? "" : "s"}.`,
      confidence: "Alta · contagens diretas",
      source: "Tickets ativos de cozinha e bar",
      evidence: [
        `${pulse.kitchenLoad} em preparo.`,
        `${pulse.barReady} pronto${pulse.barReady === 1 ? "" : "s"} para entrega.`,
      ],
      actionLabel: "Ver produção",
      tone: pulse.barReady > 0 ? "attention" : "positive",
      onAction: onGoToKitchen,
    };
  }

  return {
    title: "Mantenha o ritmo e acompanhe o salão.",
    explanation:
      summaryLines[1] ?? "Nenhum sinal operacional exige intervenção neste momento.",
    confidence: "Alta · contagens diretas",
    source: "Mesas, sessões e tickets",
    evidence: [
      "Nenhum alerta acionável foi identificado.",
      `${pulse.free} mesa${pulse.free === 1 ? "" : "s"} livre${pulse.free === 1 ? "" : "s"} agora.`,
    ],
    actionLabel: "Abrir salão",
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
  const copy: Record<OverviewSourceState, string> = {
    loading: "Atualizando",
    error: "Com falha",
    ready: "Ao vivo",
    unavailable: "Restrita",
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
  return (
    <section className="ros-overview-error" role="alert">
      <AlertCircle size={20} aria-hidden="true" />
      <div>
        <strong>A leitura do salão está temporariamente indisponível.</strong>
        <span>Os demais blocos continuam visíveis e identificam a origem dos dados.</span>
      </div>
      <button type="button" className="ros-overview-button is-secondary" onClick={onRetry}>
        Tentar novamente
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
  const isLoading = fact.status === "loading";
  const isError = fact.status === "error";
  const isUnavailable = fact.status === "unavailable";
  const value = isLoading
    ? "Atualizando"
    : isError
      ? "Indisponível"
      : isUnavailable
        ? "Restrito"
        : fact.value;
  const detail = isLoading
    ? "Buscando a fonte desta leitura"
    : isError
      ? "A fonte não respondeu"
      : isUnavailable
        ? "Seu perfil não acessa esta fonte"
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
        <span>{isError ? "Fonte temporariamente indisponível" : fact.source}</span>
        {!isLoading && !isUnavailable && (
          <button type="button" onClick={isError ? onRetry : fact.onClick}>
            {isError ? "Atualizar" : "Abrir"}
            <ArrowUpRight size={14} aria-hidden="true" />
          </button>
        )}
      </footer>
    </article>
  );
}

function OverviewDecisionQueue({ decisions }: { decisions: OverviewDecision[] }) {
  return (
    <section className="ros-overview-decisions" aria-labelledby="ros-overview-decisions-title">
      <header className="ros-overview-card-head">
        <div>
          <span>Prioridade verificada · agora</span>
          <h2 id="ros-overview-decisions-title">Próximas decisões</h2>
        </div>
        <strong className="ros-overview-count">{decisions.length}</strong>
      </header>

      {decisions.length === 0 ? (
        <div className="ros-overview-calm" aria-live="polite">
          <PackageCheck size={22} aria-hidden="true" />
          <div>
            <strong>Nenhuma decisão urgente.</strong>
            <span>A fila volta a aparecer quando uma fonte confirmar uma ação.</span>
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
                  <span>{overviewSeverityLabel[decision.severity]}</span>
                  <strong>{decision.title}</strong>
                </div>
                <p>{decision.detail}</p>
                <dl>
                  <div><dt>Impacto</dt><dd>{decision.impact}</dd></div>
                  <div><dt>Origem</dt><dd>{decision.source}</dd></div>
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
  return (
    <aside className={`ros-overview-recommendation is-${recommendation.tone}`} aria-labelledby="ros-overview-ai-title">
      <header className="ros-overview-card-head">
        <div>
          <span>Sinapse · síntese auditável</span>
          <h2 id="ros-overview-ai-title">Recomendação operacional</h2>
        </div>
        <span className="ros-overview-ai-status">IA assistiva</span>
      </header>
      <div className="ros-overview-ai-copy">
        <strong>{recommendation.title}</strong>
        <p>{recommendation.explanation}</p>
      </div>
      <dl className="ros-overview-ai-meta">
        <div><dt>Confiança</dt><dd>{recommendation.confidence}</dd></div>
        <div><dt>Origem</dt><dd>{recommendation.source}</dd></div>
      </dl>
      <details className="ros-overview-evidence">
        <summary>Ver evidências usadas</summary>
        <ul>
          {recommendation.evidence.map((item) => <li key={item}>{item}</li>)}
        </ul>
      </details>
      <button type="button" className="ros-overview-button is-primary" onClick={recommendation.onAction}>
        {recommendation.actionLabel}
        <ArrowUpRight size={16} aria-hidden="true" />
      </button>
      <small>A Sinapse recomenda; a decisão e a execução continuam sob controle humano.</small>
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
  const segments = [
    { key: "free", label: "Livres", value: pulse.free },
    { key: "occupied", label: "Ocupadas", value: pulse.occupied },
    { key: "service", label: "Chamando", value: pulse.service },
    { key: "payment", label: "Pagamento", value: pulse.payment },
    { key: "dirty", label: "Sujas", value: pulse.dirty },
    { key: "blocked", label: "Bloqueadas", value: pulse.blocked },
  ].filter((segment) => segment.value > 0);

  return (
    <article className="ros-overview-horizon is-now">
      <header>
        <span>Agora · estado vivo</span>
        <h3>Salão e produção</h3>
      </header>
      <div
        className="ros-overview-distribution"
        role="img"
        aria-label={`${pulse.occupancyPct}% do salão ocupado`}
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
        <div><dt>Pessoas</dt><dd>{pulse.guests}</dd></div>
        <div><dt>Sessões abertas</dt><dd>{operationalHealth.openSessions}</dd></div>
        <div><dt>Produção ativa</dt><dd>{operationalHealth.activeProduction}</dd></div>
        <div><dt>Precisam de ação</dt><dd>{operationalHealth.tablesNeedingAction}</dd></div>
      </dl>
      <button type="button" className="ros-overview-inline-action" onClick={onGoToFloor}>
        Abrir mapa do salão <ArrowUpRight size={14} aria-hidden="true" />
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
  const paymentRows = cashSummary
    ? (
        [
          ["CASH", "Dinheiro"],
          ["CREDIT_MACHINE", "Crédito"],
          ["DEBIT_MACHINE", "Débito"],
          ["PIX_EXTERNAL", "Pix"],
          ["VOUCHER", "Voucher"],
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
        <span>Turno · acumulado</span>
        <h3>Financeiro e entregas</h3>
      </header>
      <div className="ros-overview-shift-block">
        <section>
          <div className="ros-overview-subhead">
            <span>Caixa</span>
            <button type="button" onClick={onGoToCash}>Abrir</button>
          </div>
          {cashState !== "ready" ? (
            <OverviewInlineState state={cashState} onRetry={onRetry} />
          ) : cashSummary ? (
            <>
              <strong className="ros-overview-shift-value">{formatMoney(cashSummary.totals.grossPaymentsCents)}</strong>
              <dl className="ros-overview-mini-stats">
                <div><dt>Contas</dt><dd>{cashSummary.totals.closedBillsCount}</dd></div>
                <div><dt>Ticket médio</dt><dd>{avgTicketCents ? formatMoney(avgTicketCents) : "—"}</dd></div>
                <div><dt>Dinheiro esperado</dt><dd>{formatMoney(cashSummary.cash.expectedCashCents)}</dd></div>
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
                Ver contas <ArrowUpRight size={14} aria-hidden="true" />
              </button>
            </>
          ) : (
            <div className="ros-overview-inline-empty">
              <strong>Caixa fechado</strong>
              <span>O acumulado começa quando um caixa for aberto.</span>
            </div>
          )}
        </section>

        <section>
          <div className="ros-overview-subhead">
            <span>Delivery</span>
            <button type="button" onClick={onGoToDelivery}>Abrir</button>
          </div>
          {deliveryState !== "ready" ? (
            <OverviewInlineState state={deliveryState} onRetry={onRetry} />
          ) : deliveryOverview ? (
            <>
              <strong className="ros-overview-shift-value">{deliveryActive} em curso</strong>
              <dl className="ros-overview-mini-stats">
                <div><dt>Aguardando</dt><dd>{deliveryOverview.stats.pending}</dd></div>
                <div><dt>Em rota</dt><dd>{deliveryOverview.stats.dispatched}</dd></div>
                <div><dt>Concluídas</dt><dd>{deliveryOverview.stats.deliveredToday}</dd></div>
              </dl>
              <p className={deliveryOverview.intel.late.length > 0 ? "ros-overview-risk-note" : "ros-overview-ok-note"}>
                {deliveryOverview.intel.late.length > 0
                  ? `${deliveryOverview.intel.late.length} rota${deliveryOverview.intel.late.length === 1 ? "" : "s"} com atraso confirmado.`
                  : "Rotas no prazo nesta leitura."}
              </p>
            </>
          ) : (
            <div className="ros-overview-inline-empty">
              <strong>Sem entregas no turno</strong>
              <span>A malha aparece aqui quando houver atividade.</span>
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
  const message =
    state === "loading"
      ? "Atualizando a fonte..."
      : state === "error"
        ? "A fonte não respondeu."
        : "Fonte não disponível para este perfil.";

  return (
    <div className={`ros-overview-inline-state is-${state}`} aria-live={state === "error" ? "assertive" : "polite"}>
      <span>{message}</span>
      {state === "error" && <button type="button" onClick={onRetry}>Tentar novamente</button>}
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
  return (
    <article className="ros-overview-horizon is-trend">
      <header>
        <span>Tendência · comparável</span>
        <h3>Histórico sem adivinhação</h3>
      </header>
      <div className="ros-overview-trend-primary">
        <span>Último fechamento</span>
        <strong>
          {lastCashDifferenceCents === null
            ? "Base em formação"
            : formatSignedMoney(lastCashDifferenceCents)}
        </strong>
        <p>
          {lastCashDifferenceCents === null
            ? "Ainda não há um fechamento comparável válido."
            : "Diferença entre o caixa esperado e o realizado no último fechamento."}
        </p>
      </div>
      <dl className="ros-overview-trend-context">
        <div>
          <dt>Referência atual, fora da tendência</dt>
          <dd>
            {topConsumption
              ? `${topConsumption.table.name ?? `Mesa ${topConsumption.table.code}`} · ${formatMoney(topConsumption.meta.billCents)}`
              : "Nenhum consumo aberto"}
          </dd>
        </div>
        <div>
          <dt>Volume do turno, fora da tendência</dt>
          <dd>{deliveryOverview?.stats.deliveredToday ?? 0} entregas concluídas</dd>
        </div>
      </dl>
      <p className="ros-overview-honesty-note">
        A central só mostrará uma curva quando existir série histórica suficiente; até lá, não fabrica direção.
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
          : "Não foi possível criar o mapa padrão.",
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
            title="Seu salão começa aqui"
            subtitle="Monte o espaço para ativar a operação em tempo real."
          />
          <div className="empty-state floor-empty-state">
            <p>Nenhuma mesa cadastrada para esta filial.</p>
            {canEditMap && (
              <button
                type="button"
                className="map-action-button is-primary"
                onClick={() => void handleSeedDefault()}
                disabled={seeding}
              >
                {seeding ? "Criando salão..." : "Criar salão padrão (8 mesas)"}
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
  const tableGroups = [...groupTablesByArea(visibleTables).entries()];
  const occupiedCount = tables.filter((table) =>
    ["OCCUPIED", "WAITING_SERVICE", "ORDER_IN_PROGRESS"].includes(table.status),
  ).length;
  const actionCount = tables.filter((table) =>
    ["WAITING_SERVICE", "WAITING_PAYMENT", "DIRTY"].includes(table.status),
  ).length;
  const readyCount = tables.reduce(
    (total, table) => total + getTableDirectoryMeta(table).readyCount,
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
              placeholder="Buscar mesa ou área"
            />
          </label>

          <div
            className="table-directory-filters"
            role="group"
            aria-label="Filtrar mesas"
          >
            {[
              ["ALL", "Todas"],
              ["AVAILABLE", "Livres"],
              ["OCCUPIED", "Ocupadas"],
              ["ORDER_IN_PROGRESS", "Produção"],
              ["WAITING_PAYMENT", "Conta"],
              ["ATTENTION", "Atenção"],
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
            {visibleTables.length} mesa{visibleTables.length === 1 ? "" : "s"}
          </span>
        </div>

        <div
          className="table-directory-mobile-summary"
          aria-label="Resumo das mesas"
        >
          <strong>{tables.length} mesas</strong>
          <span>{occupiedCount} ocupada{occupiedCount === 1 ? "" : "s"}</span>
          <span>{availableCount} livre{availableCount === 1 ? "" : "s"}</span>
          <span className={actionCount > 0 ? "needs-action" : ""}>
            {actionCount} atenção
          </span>
        </div>

        <div className="table-directory-overview">
          <div>
            <span>Em atendimento</span>
            <strong>{occupiedCount}</strong>
            <small>mesas com sessão ativa</small>
          </div>
          <div>
            <span>Itens prontos</span>
            <strong>{readyCount}</strong>
            <small>aguardando entrega</small>
          </div>
          <div className={actionCount > 0 ? "needs-action" : ""}>
            <span>Precisam de ação</span>
            <strong>{actionCount}</strong>
            <small>atendimento, conta ou limpeza</small>
          </div>
          <div>
            <span>Disponibilidade</span>
            <strong>
              {availableCount}
            </strong>
            <small>mesas livres agora</small>
          </div>
        </div>

        <div className="table-area-groups">
          {tableGroups.map(([area, areaTables]) => (
            <section key={area} className="table-area-group">
              <header>
                <div>
                  <span>Área do salão</span>
                  <h3>{area}</h3>
                </div>
                <strong>{areaTables.length} mesas</strong>
              </header>

              <div className="table-visual-grid">
                {areaTables.map((table) => {
                  const hasOpenSession = Boolean(table.currentSessionId);
                  const statusClass = getTableStatusClass(table.status);
                  const meta = getTableDirectoryMeta(table);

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
                          <h4>{table.name ?? `Mesa ${table.code}`}</h4>
                        </div>
                        <b>{statusLabel[table.status] ?? table.status}</b>
                      </header>

                      <div className="table-visual-main">
                        <div>
                          <Users size={16} />
                          <span>Pessoas</span>
                          <strong>{meta.partyValue}</strong>
                        </div>
                        <div>
                          <Clock size={16} />
                          <span>Tempo</span>
                          <strong>{meta.elapsed}</strong>
                        </div>
                        <div>
                          <ReceiptText size={16} />
                          <span>Pedidos</span>
                          <strong>{meta.orderCount}</strong>
                        </div>
                        <div>
                          <CircleDollarSign size={16} />
                          <span>Conta</span>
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
                            {meta.preparingCount} em preparo
                          </span>
                          <span
                            className={meta.readyCount > 0 ? "is-ready" : ""}
                          >
                            <PackageCheck size={14} />
                            {meta.readyCount} pronto
                          </span>
                        </div>
                      )}

                      <footer>
                        <span>
                          {statusDescription[table.status] ?? table.status}
                        </span>
                        <div>
                          {table.status === "BLOCKED" && (
                            <button
                              className="is-secondary"
                              onClick={() =>
                                void onChangeStatus(table, "AVAILABLE")
                              }
                            >
                              Liberar
                            </button>
                          )}
                          {table.status === "DIRTY" && (
                            <button
                              className="is-secondary"
                              onClick={() =>
                                void onChangeStatus(table, "AVAILABLE")
                              }
                            >
                              Marcar limpa
                            </button>
                          )}
                          <button
                            type="button"
                            className="is-primary"
                            onClick={() => onSelectTable(table.id)}
                          >
                            {getTablePrimaryActionLabel(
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
            Nenhuma mesa corresponde ao filtro atual.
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

function getTableDirectoryMeta(table: RestaurantTable) {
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
      partyLabel: `${table.capacity} lugares`,
      partyValue: `0/${table.capacity}`,
      elapsed: "Livre",
      orderLabel: "Sem pedidos",
      orderCount: 0,
      billLabel: "R$ 0,00",
      preparingCount: 0,
      readyCount: 0,
    };
  }

  const orderLabel =
    readyTickets > 0
      ? `${readyTickets} pronto${readyTickets === 1 ? "" : "s"}`
      : activeOrders.length > 0
        ? `${activeOrders.length} em produção`
        : orders.length > 0
          ? `${orders.length} pedido${orders.length === 1 ? "" : "s"}`
          : "Sem pedidos";

  return {
    partyLabel: `${session.partySize ?? table.capacity} pessoas`,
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
  table: RestaurantTable,
  meta: ReturnType<typeof getTableDirectoryMeta>,
  hasOpenSession: boolean,
  canDeliverReady: boolean,
) {
  if (meta.readyCount > 0 && canDeliverReady) return "Entregar itens";
  if (table.status === "WAITING_PAYMENT") return "Receber";
  if (table.status === "BLOCKED") return "Ver bloqueio";
  if (table.status === "DIRTY") return "Ver limpeza";
  return hasOpenSession ? "Atender" : "Abrir mesa";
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

function groupTablesByArea(tables: RestaurantTable[]) {
  const groups = new globalThis.Map<string, RestaurantTable[]>();

  for (const table of tables) {
    const area = table.floorArea?.name ?? "Salão principal";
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
): {
  label: string;
  defaultSection: AppSection;
  sections: AppSection[];
  focused: boolean;
} {
  if (roles.includes("owner") || roles.includes("manager")) {
    return {
      label: "Gestão e operação",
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
      label: "Estação de cozinha",
      defaultSection: "kitchen",
      sections: ["kitchen"],
      focused: true,
    };
  }

  if (roles.includes("bar")) {
    return {
      label: "Estação de bar",
      defaultSection: "bar",
      sections: ["bar"],
      focused: true,
    };
  }

  if (roles.includes("cashier")) {
    return {
      label: "Frente de caixa",
      defaultSection: "billing",
      sections: ["billing", "cash"],
      focused: true,
    };
  }

  if (roles.includes("waiter")) {
    return {
      label: "Atendimento de salão",
      defaultSection: "tables",
      sections: ["tables", "floor", "orders"],
      focused: true,
    };
  }

  if (roles.includes("stock")) {
    return {
      label: "Estoque e compras",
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
    label: "Operação",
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
