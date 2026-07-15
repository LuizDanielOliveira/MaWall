import { useQuery, useQueryClient } from "@tanstack/react-query";
import { formatCurrency } from "../ui/formatters";
import {
  Activity,
  AlertCircle,
  ArrowUpRight,
  BarChart3,
  Bot,
  BrainCircuit,
  ChefHat,
  CircleDollarSign,
  Clock,
  CreditCard,
  Landmark,
  Map,
  PackageCheck,
  ReceiptText,
  Route,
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

  return (
    <div className="cc-overview">
      <AiSummaryHero
        lines={summaryLines}
        onGoToFloor={onGoToFloor}
        onGoToKitchen={onGoToKitchen}
        onGoToBilling={onGoToBilling}
        onGoToCash={onGoToCash}
        onGoToDelivery={onGoToDelivery}
      />

      <CommandOverviewMetrics
        pulse={pulse}
        cashSummary={cashSummary}
        avgTicketCents={avgTicketCents}
        onGoToCash={onGoToCash}
        onGoToBilling={onGoToBilling}
        onGoToFloor={onGoToFloor}
        onGoToKitchen={onGoToKitchen}
        deliveryOverview={deliveryOverview}
        onGoToDelivery={onGoToDelivery}
      />

      <div className="cc-command-grid">
        <AlertsPanel
          alerts={alerts}
          onFocusTable={onFocusTable}
          onGoToCash={onGoToCash}
        />

        <PulsePanel pulse={pulse} onGoToFloor={onGoToFloor} />
        <FinancePanel
          cashSummary={cashSummary}
          operationalHealth={operationalHealth}
          avgTicketCents={avgTicketCents}
          onGoToCash={onGoToCash}
        />
        <DeliveryPulsePanel overview={deliveryOverview} onGoToDelivery={onGoToDelivery} />
      </div>
    </div>
  );
}

function CommandOverviewMetrics({
  pulse,
  cashSummary,
  avgTicketCents,
  onGoToCash,
  onGoToBilling,
  onGoToFloor,
  onGoToKitchen,
  deliveryOverview,
  onGoToDelivery,
}: {
  pulse: ReturnType<typeof salonPulse>;
  cashSummary: CashRegisterSummary | null;
  avgTicketCents: number | null;
  onGoToCash: () => void;
  onGoToBilling: () => void;
  onGoToFloor: () => void;
  onGoToKitchen: () => void;
  deliveryOverview: DeliveryOverview | null;
  onGoToDelivery: () => void;
}) {
  const inUse = pulse.total - pulse.free;
  const deliveryActive = (deliveryOverview?.stats.pending ?? 0) + (deliveryOverview?.stats.assigned ?? 0) + (deliveryOverview?.stats.dispatched ?? 0);
  return (
    <div className="cc-metrics">
      <CommandMetric label="Financeiro do dia" value={cashSummary ? formatMoney(cashSummary.totals.grossPaymentsCents) : "Caixa fechado"} sub={cashSummary ? `${cashSummary.totals.closedBillsCount} conta(s) fechada(s)` : "Abra o caixa para acompanhar"} icon={<CircleDollarSign size={16} />} tone="money" signal={cashSummary ? "ao vivo" : "ação necessária"} bars={[34, 52, 46, 72, 61, 84, 78]} onClick={onGoToCash} hint="Ir para o Caixa" />
      <CommandMetric label="Ticket médio" value={avgTicketCents ? formatMoney(avgTicketCents) : "—"} sub="por conta fechada" icon={<BarChart3 size={16} />} tone="ticket" signal="média do turno" bars={[42, 38, 55, 48, 66, 62, 74]} onClick={onGoToBilling} hint="Ver as contas" />
      <CommandMetric label="Ocupação" value={`${pulse.occupancyPct}%`} sub={`${inUse} / ${pulse.total} mesas em uso`} icon={<Table2 size={16} />} tone="floor" signal={`${pulse.free} livres`} progress={pulse.occupancyPct} onClick={onGoToFloor} hint="Abrir o mapa do salão" />
      <CommandMetric label="Em preparo" value={String(pulse.kitchenLoad)} sub={pulse.barReady > 0 ? `${pulse.barReady} pronto(s) para entrega` : "nenhum pronto agora"} icon={<ChefHat size={16} />} tone="kitchen" signal={pulse.kitchenLoad ? "produção ativa" : "fila livre"} bars={[22, 31, 26, 44, 38, 58, Math.min(90, 28 + pulse.kitchenLoad * 8)]} onClick={onGoToKitchen} hint="Ver a Cozinha" />
      <CommandMetric label="Entregas agora" value={String(deliveryActive)} sub={deliveryOverview?.intel.late.length ? `${deliveryOverview.intel.late.length} atrasada(s) · agir agora` : `${deliveryOverview?.stats.deliveredToday ?? 0} concluída(s) hoje`} icon={<Truck size={16} />} tone="delivery" signal={deliveryOverview?.intel.late.length ? "atenção na rota" : "malha saudável"} progress={deliveryActive ? Math.min(100, (deliveryOverview?.stats.dispatched ?? 0) / deliveryActive * 100) : 0} onClick={onGoToDelivery} hint="Abrir rotas e entregas" />
    </div>
  );
}

function CommandMetric({ label, value, sub, icon, tone, signal, bars, progress, onClick, hint }: { label: string; value: string; sub: string; icon: ReactNode; tone: "money" | "ticket" | "floor" | "kitchen" | "delivery"; signal: string; bars?: number[]; progress?: number; onClick: () => void; hint: string }) {
  return (
    <button type="button" className={`cc-command-metric tone-${tone}`} onClick={onClick} aria-label={`${hint}: ${value}`}>
      <span className="cc-command-metric-top"><i>{icon}</i><em>{signal}</em><ArrowUpRight size={14} /></span>
      <span className="cc-command-metric-value">{value}</span>
      <span className="cc-command-metric-label">{label}</span>
      <span className="cc-command-metric-sub">{sub}</span>
      {bars && <span className="cc-command-spark" aria-hidden="true">{bars.map((height, index) => <i key={index} style={{ height: `${height}%` }} />)}</span>}
      {progress !== undefined && <span className="cc-command-progress" aria-hidden="true"><i style={{ width: `${Math.max(3, progress)}%` }} /></span>}
    </button>
  );
}

function AiSummaryHero({
  lines,
  onGoToFloor,
  onGoToKitchen,
  onGoToBilling,
  onGoToCash,
  onGoToDelivery,
}: {
  lines: string[];
  onGoToFloor: () => void;
  onGoToKitchen: () => void;
  onGoToBilling: () => void;
  onGoToCash: () => void;
  onGoToDelivery: () => void;
}) {
  return (
    <article className="cc-ai-hero">
      <div className="cc-ai-glow" aria-hidden="true" />
      <div className="cc-ai-main">
      <div className="cc-ai-head">
        <span className="cc-ai-badge">
          <Bot size={16} />
          Sinapse operacional
        </span>
        <span className="cc-ai-live">
          <i />
          Lendo a operação agora
        </span>
      </div>

      <div className="cc-ai-lines">
        {lines.map((line, index) => (
          <p key={index} className={index === 0 ? "is-lead" : ""}>
            {line}
          </p>
        ))}
      </div>

      <div className="cc-ai-actions">
        <button className="is-primary" onClick={onGoToFloor}>
          <Map size={16} />
          Abrir mapa do salão
        </button>
        <button onClick={onGoToKitchen}>
          <ChefHat size={16} />
          Produção
        </button>
        <button onClick={onGoToBilling}>
          <CreditCard size={16} />
          Contas
        </button>
        <button onClick={onGoToCash}>
          <Landmark size={16} />
          Caixa
        </button>
        <button onClick={onGoToDelivery}>
          <Truck size={16} />
          Entregas
        </button>
      </div>
      </div>

      <div className="cc-ai-radar" role="img" aria-label="Sinapse conectando salão, produção, caixa e entregas em tempo real">
        <div className="cc-neural-sky" aria-hidden="true"><i /><i /><i /><i /><i /><i /></div>
        <svg className="cc-neural-links" viewBox="0 0 310 286" preserveAspectRatio="none" aria-hidden="true">
          <path d="M155 143 C112 116 88 84 51 62" />
          <path d="M155 143 C198 112 224 88 263 68" />
          <path d="M155 143 C110 170 84 204 52 225" />
          <path d="M155 143 C198 172 222 204 260 220" />
          <circle className="packet packet-one" r="3"><animateMotion dur="2.4s" repeatCount="indefinite" path="M155 143 C112 116 88 84 51 62" /></circle>
          <circle className="packet packet-two" r="3"><animateMotion dur="2.8s" begin="-.9s" repeatCount="indefinite" path="M263 68 C224 88 198 112 155 143" /></circle>
          <circle className="packet packet-three" r="3"><animateMotion dur="2.6s" begin="-1.3s" repeatCount="indefinite" path="M52 225 C84 204 110 170 155 143" /></circle>
          <circle className="packet packet-four" r="3"><animateMotion dur="3s" begin="-.5s" repeatCount="indefinite" path="M155 143 C198 172 222 204 260 220" /></circle>
        </svg>
        <span className="cc-radar-orbit orbit-one"><i /><i /></span>
        <span className="cc-radar-orbit orbit-two"><i /><i /><i /></span>
        <span className="cc-radar-pulse pulse-one" />
        <span className="cc-radar-pulse pulse-two" />
        <span className="cc-radar-ring ring-one" />
        <span className="cc-radar-ring ring-two" />
        <span className="cc-radar-sweep" />
        <span className="cc-radar-core"><BrainCircuit size={24} /><i /><small>IA AO VIVO</small></span>
        <span className="cc-radar-node node-floor"><Table2 size={13} /><b>Salão</b></span>
        <span className="cc-radar-node node-kitchen"><ChefHat size={13} /><b>Produção</b></span>
        <span className="cc-radar-node node-cash"><CircleDollarSign size={13} /><b>Caixa</b></span>
        <span className="cc-radar-node node-route"><Route size={13} /><b>Rotas</b></span>
      </div>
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

function AlertsPanel({
  alerts,
  onFocusTable,
  onGoToCash,
}: {
  alerts: FloorAlert[];
  onFocusTable: (tableId: string) => void;
  onGoToCash: () => void;
}) {
  return (
    <article className="panel cc-panel cc-alerts">
      <header className="cc-panel-head">
        <div>
          <span className="cc-kicker">
            <AlertCircle size={13} />
            Precisam de você
          </span>
          <h2>Alertas acionáveis</h2>
        </div>
        <span className="cc-count">{alerts.length}</span>
      </header>

      {alerts.length === 0 ? (
        <div className="cc-calm">
          <Sparkles size={26} />
          <strong>Tudo sob controle</strong>
          <span>
            Nenhuma mesa pedindo atenção agora. A IA avisa aqui assim que algo
            mudar.
          </span>
        </div>
      ) : (
        <ul className="cc-alert-list">
          {alerts.map((alert) => (
            <li key={alert.id} className={`cc-alert sev-${alert.severity}`}>
              <span className="cc-alert-icon">{alertIcon[alert.kind]}</span>
              <div className="cc-alert-copy">
                <strong>{alert.title}</strong>
                <span>{alert.detail}</span>
              </div>
              <button
                type="button"
                onClick={() =>
                  alert.kind === "payment"
                    ? onGoToCash()
                    : alert.tableId
                      ? onFocusTable(alert.tableId)
                      : undefined
                }
              >
                {alert.action}
              </button>
            </li>
          ))}
        </ul>
      )}
    </article>
  );
}

function PulsePanel({
  pulse,
  onGoToFloor,
}: {
  pulse: ReturnType<typeof salonPulse>;
  onGoToFloor: () => void;
}) {
  const segments = [
    { key: "free", label: "Livres", value: pulse.free, tone: "free" },
    { key: "occupied", label: "Ocupadas", value: pulse.occupied, tone: "occupied" },
    { key: "service", label: "Chamando", value: pulse.service, tone: "service" },
    { key: "payment", label: "Pagamento", value: pulse.payment, tone: "payment" },
    { key: "dirty", label: "Sujas", value: pulse.dirty, tone: "dirty" },
    { key: "blocked", label: "Bloqueadas", value: pulse.blocked, tone: "blocked" },
  ].filter((segment) => segment.value > 0);

  return (
    <article className="panel cc-panel cc-pulse">
      <header className="cc-panel-head">
        <div>
          <span className="cc-kicker">
            <Activity size={13} />
            Pulso do salão
          </span>
          <h2>{pulse.occupancyPct}% ocupado</h2>
        </div>
        <button type="button" className="cc-ghost-btn" onClick={onGoToFloor}>
          Ver mapa
        </button>
      </header>

      <div className="cc-pulse-bar" role="img" aria-label={`${pulse.occupancyPct}% do salão ocupado`}>
        {pulse.total === 0 ? (
          <i className="tone-empty" style={{ flex: 1 }} />
        ) : (
          segments.map((segment) => (
            <i
              key={segment.key}
              className={`tone-${segment.tone}`}
              style={{ flex: segment.value }}
              title={`${segment.label}: ${segment.value}`}
            />
          ))
        )}
      </div>

      <div className="cc-pulse-legend">
        {segments.map((segment) => (
          <span key={segment.key}>
            <i className={`tone-${segment.tone}`} />
            {segment.label}
            <b>{segment.value}</b>
          </span>
        ))}
      </div>

      <div className="cc-pulse-foot">
        <div>
          <span>Pessoas no salão</span>
          <strong>{pulse.guests}</strong>
        </div>
        <div>
          <span>Em preparo</span>
          <strong>{pulse.kitchenLoad}</strong>
        </div>
        <div>
          <span>Prontos</span>
          <strong>{pulse.barReady}</strong>
        </div>
      </div>
    </article>
  );
}

function DeliveryPulsePanel({
  overview,
  onGoToDelivery,
}: {
  overview: DeliveryOverview | null;
  onGoToDelivery: () => void;
}) {
  const active = (overview?.stats.pending ?? 0) + (overview?.stats.assigned ?? 0) + (overview?.stats.dispatched ?? 0);
  const available = overview?.couriers.filter((courier) => courier.status === "AVAILABLE").length ?? 0;
  const late = overview?.intel.late.length ?? 0;

  return (
    <article className={`panel cc-panel cc-delivery-pulse${late ? " has-risk" : ""}`}>
      <header className="cc-panel-head">
        <div>
          <span className="cc-kicker"><Truck size={13} /> Delivery</span>
          <h2>{overview ? `${active} em operação` : "Sem leitura agora"}</h2>
        </div>
        <button type="button" className="cc-ghost-btn" onClick={onGoToDelivery}>Abrir mapa</button>
      </header>
      {overview && (
        <>
          <div className="cc-delivery-flow">
            <div><span>Aguardando</span><strong>{overview.stats.pending}</strong></div>
            <i />
            <div><span>Atribuídas</span><strong>{overview.stats.assigned}</strong></div>
            <i />
            <div><span>Em rota</span><strong>{overview.stats.dispatched}</strong></div>
            <i />
            <div><span>Concluídas</span><strong>{overview.stats.deliveredToday}</strong></div>
          </div>
          <div className="cc-delivery-foot">
            <span>{available} entregador(es) disponível(is)</span>
            <strong className={late ? "is-risk" : ""}>{late ? `${late} atrasada(s)` : "Rotas no prazo"}</strong>
          </div>
        </>
      )}
    </article>
  );
}

function FinancePanel({
  cashSummary,
  operationalHealth,
  avgTicketCents,
  onGoToCash,
}: {
  cashSummary: CashRegisterSummary | null;
  operationalHealth: { lastCashDifferenceCents: number | null };
  avgTicketCents: number | null;
  onGoToCash: () => void;
}) {
  if (!cashSummary) {
    return (
      <article className="panel cc-panel cc-finance is-closed">
        <header className="cc-panel-head">
          <div>
            <span className="cc-kicker">
              <CircleDollarSign size={13} />
              Financeiro do dia
            </span>
            <h2>Caixa fechado</h2>
          </div>
        </header>
        <div className="cc-calm">
          <Landmark size={24} />
          <strong>Nenhum caixa aberto</strong>
          <span>Abra o caixa para acompanhar faturamento e formas de pagamento em tempo real.</span>
          <button type="button" className="cc-ghost-btn" onClick={onGoToCash}>
            Abrir caixa
          </button>
        </div>
      </article>
    );
  }

  const methods = cashSummary.payments;
  const paymentRows = (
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
      amount: methods[key]?.amountCents ?? 0,
      count: methods[key]?.count ?? 0,
    }))
    .filter((row) => row.amount > 0 || row.count > 0);

  return (
    <article className="panel cc-panel cc-finance">
      <header className="cc-panel-head">
        <div>
          <span className="cc-kicker">
            <CircleDollarSign size={13} />
            Financeiro do dia
          </span>
          <h2>{formatMoney(cashSummary.totals.grossPaymentsCents)}</h2>
        </div>
        <button type="button" className="cc-ghost-btn" onClick={onGoToCash}>
          Ver caixa
        </button>
      </header>

      <div className="cc-finance-tiles">
        <div>
          <span>Contas fechadas</span>
          <strong>{cashSummary.totals.closedBillsCount}</strong>
        </div>
        <div>
          <span>Ticket médio</span>
          <strong>{avgTicketCents ? formatMoney(avgTicketCents) : "—"}</strong>
        </div>
        <div>
          <span>Em caixa (esperado)</span>
          <strong>{formatMoney(cashSummary.cash.expectedCashCents)}</strong>
        </div>
      </div>

      {paymentRows.length > 0 && (
        <div className="cc-finance-methods">
          {paymentRows.map((row) => (
            <div key={row.label}>
              <span>{row.label}</span>
              <strong>{formatMoney(row.amount)}</strong>
            </div>
          ))}
        </div>
      )}

      {operationalHealth.lastCashDifferenceCents !== null && (
        <p className="cc-finance-note">
          Último fechamento:{" "}
          <b>{formatSignedMoney(operationalHealth.lastCashDifferenceCents)}</b> de
          diferença.
        </p>
      )}
    </article>
  );
}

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
            title="Mapa do salão"
            subtitle="Monte o salão para começar a operar em tempo real."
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
        <PanelHeader
          icon={<Table2 />}
          title="Mesas"
          subtitle="Encontre a mesa, entenda o momento do atendimento e aja sem ruído."
        />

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
