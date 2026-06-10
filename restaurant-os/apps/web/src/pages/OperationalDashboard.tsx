import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  AlertCircle,
  Bot,
  CalendarDays,
  ChefHat,
  CircleDollarSign,
  Clock,
  CreditCard,
  LayoutDashboard,
  Map,
  PackageCheck,
  ReceiptText,
  RefreshCcw,
  Sparkles,
  Table2,
  Users,
  Wine,
} from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { io, type Socket } from "socket.io-client";
import { useAuth } from "../auth/auth-context";
import { BillingCenter } from "../components/billing/BillingCenter";
import { ComingSoonPanel } from "../components/common/ComingSoonPanel";
import { FloorMapCanvas } from "../components/floor-map/FloorMapCanvas";
import { AppShell, type AppSection } from "../components/layout/AppShell";
import { InventoryCenter } from "../components/inventory/InventoryCenter";
import { MenuCenter } from "../components/menu/MenuCenter";
import { OrdersCenter } from "../components/orders/OrdersCenter";
import { ProductionBoard } from "../components/production/ProductionBoard";
import { TableActionDrawer } from "../components/table-action/TableActionDrawer";
import { api, type RestaurantTable, type TableStatus } from "../lib/api";
import { config } from "../lib/config";

type RealtimeEvent = {
  event: string;
  emittedAt?: string;
  data?: unknown;
};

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

const productionStatuses = new Set([
  "SENT",
  "IN_PREPARATION",
  "PARTIALLY_READY",
  "READY",
]);

export function OperationalDashboard() {
  const { token, user, logout } = useAuth();
  const queryClient = useQueryClient();

  const [activeSection, setActiveSection] = useState<AppSection>("floor");
  const [connected, setConnected] = useState(false);
  const [events, setEvents] = useState<RealtimeEvent[]>([]);
  const [selectedTableId, setSelectedTableId] = useState<string | null>(null);
  const permissions = user?.permissions ?? [];

  const tablesQuery = useQuery({
    queryKey: ["tables"],
    queryFn: () => api.tables(token as string),
    enabled: Boolean(token),
  });

  const productsQuery = useQuery({
    queryKey: ["products"],
    queryFn: () => api.products(token as string),
    enabled: Boolean(token),
  });

  const sessionsQuery = useQuery({
    queryKey: ["table-sessions", "open"],
    queryFn: () => api.openSessions(token as string),
    enabled: Boolean(token),
  });

  const kitchenQuery = useQuery({
    queryKey: ["kitchen", "tickets"],
    queryFn: () => api.kitchenTickets(token as string),
    enabled: Boolean(token && permissions.includes("kitchen.queue.view")),
    refetchInterval: connected ? false : 15_000,
  });

  const barQuery = useQuery({
    queryKey: ["bar", "tickets"],
    queryFn: () => api.barTickets(token as string),
    enabled: Boolean(token && permissions.includes("bar.queue.view")),
    refetchInterval: connected ? false : 15_000,
  });

  useEffect(() => {
    if (!token) return;

    const socket: Socket = io(config.realtimeUrl, {
      auth: { token },
    });

    socket.on("connect", () => setConnected(true));
    socket.on("disconnect", () => setConnected(false));

    socket.onAny((event, payload: RealtimeEvent) => {
      setEvents((current) => [
        {
          event,
          emittedAt: payload?.emittedAt ?? new Date().toISOString(),
          data: payload?.data,
        },
        ...current.slice(0, 39),
      ]);

      if (
        event.startsWith("table.") ||
        event.startsWith("table_session.") ||
        event.startsWith("order.") ||
        event.startsWith("bill.")
      ) {
        void queryClient.invalidateQueries({ queryKey: ["tables"] });
        void queryClient.invalidateQueries({ queryKey: ["table-sessions"] });
        void queryClient.invalidateQueries({
          queryKey: ["table-session-detail"],
        });
      }

      if (
        event.startsWith("bill.") ||
        event.startsWith("table_session.") ||
        event.startsWith("table.") ||
        event.startsWith("order.") ||
        event.startsWith("kitchen.") ||
        event.startsWith("bar.")
      ) {
        void queryClient.invalidateQueries({ queryKey: ["bills"] });
      }

      if (
        event.startsWith("order.") ||
        event.startsWith("kitchen.") ||
        event.startsWith("bar.") ||
        event.startsWith("bill.")
      ) {
        void queryClient.invalidateQueries({ queryKey: ["orders"] });
      }

      if (event.startsWith("kitchen.") || event === "kitchen.queue_updated") {
        void queryClient.invalidateQueries({ queryKey: ["kitchen"] });
      }

      if (event.startsWith("bar.") || event === "bar.queue_updated") {
        void queryClient.invalidateQueries({ queryKey: ["bar"] });
      }

      if (
        event.startsWith("product.") ||
        event.startsWith("category.") ||
        event.startsWith("modifier.") ||
        event.startsWith("modifier_group.") ||
        event.startsWith("recipe.") ||
        event === "menu.updated"
      ) {
        void queryClient.invalidateQueries({ queryKey: ["products"] });
        void queryClient.invalidateQueries({ queryKey: ["categories"] });
        void queryClient.invalidateQueries({ queryKey: ["modifier-groups"] });
        void queryClient.invalidateQueries({
          queryKey: ["product-modifier-groups"],
        });
        void queryClient.invalidateQueries({ queryKey: ["product-detail"] });
        void queryClient.invalidateQueries({ queryKey: ["product-recipe"] });
      }

      if (
        event.startsWith("ingredient.") ||
        event.startsWith("stock.") ||
        event.startsWith("waste.") ||
        event.startsWith("supplier.") ||
        event.startsWith("purchase_order.")
      ) {
        void queryClient.invalidateQueries({ queryKey: ["ingredients"] });
        void queryClient.invalidateQueries({ queryKey: ["ingredient-detail"] });
        void queryClient.invalidateQueries({ queryKey: ["stock-movements"] });
        void queryClient.invalidateQueries({ queryKey: ["suppliers"] });
        void queryClient.invalidateQueries({ queryKey: ["purchase-orders"] });
        void queryClient.invalidateQueries({ queryKey: ["product-recipe"] });
      }
    });

    return () => {
      socket.disconnect();
    };
  }, [token, queryClient]);

  const tables = tablesQuery.data ?? [];
  const products = productsQuery.data ?? [];
  const sessions = sessionsQuery.data ?? [];
  const kitchenTickets = kitchenQuery.data ?? [];
  const barTickets = barQuery.data ?? [];

  useEffect(() => {
    if (tables.length === 0) {
      setSelectedTableId(null);
      return;
    }

    if (
      !selectedTableId ||
      !tables.some((table) => table.id === selectedTableId)
    ) {
      setSelectedTableId(tables[0].id);
    }
  }, [selectedTableId, tables]);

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
    };
  }, [
    barTickets,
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

  function renderActiveSection() {
    if (tablesQuery.isLoading) {
      return <LoadingPanel label="Carregando operação da filial..." />;
    }

    switch (activeSection) {
      case "overview":
        return (
          <OverviewSection
            tableStats={tableStats}
            operationalHealth={operationalHealth}
            sessions={sessions}
            events={events}
            onGoToFloor={() => setActiveSection("floor")}
            onGoToKitchen={() => setActiveSection("kitchen")}
            onGoToBilling={() => setActiveSection("billing")}
          />
        );

      case "floor":
        return (
          <FloorSection
            tables={tables}
            selectedTableId={selectedTableId}
            selectedTable={selectedTable}
            products={products}
            token={token}
            events={events}
            onSelectTable={setSelectedTableId}
            onChangeStatus={changeTableStatus}
            onRefresh={refreshOperationalData}
          />
        );

      case "tables":
        return (
          <TablesSection
            tables={tables}
            selectedTableId={selectedTableId}
            onSelectTable={(tableId) => {
              setSelectedTableId(tableId);
              setActiveSection("floor");
            }}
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
          />
        );

      case "orders":
        return (
          <OrdersCenter
            token={token}
            tables={tables}
            canView={permissions.includes("order.view")}
            canCancel={permissions.includes("order.item.cancel")}
            realtimeActive={connected}
            onOpenTable={(tableId) => {
              setSelectedTableId(tableId);
              setActiveSection("floor");
            }}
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
          />
        );

      case "customers":
        return (
          <ComingSoonPanel
            icon={<Users size={22} />}
            title="Clientes e histórico"
            description="Base para registrar preferências, observações e histórico de atendimento sem atrapalhar a operação principal."
            items={[
              "Histórico por cliente",
              "Preferências e restrições alimentares",
              "Notas internas de atendimento",
              "Base futura para recomendações com IA",
            ]}
          />
        );

      case "reservations":
        return (
          <ComingSoonPanel
            icon={<CalendarDays size={22} />}
            title="Reservas e espera"
            description="Controle simples e claro para reservas, fila de espera, previsão de disponibilidade e ocupação do salão."
            items={[
              "Agenda por dia e horário",
              "Fila de espera",
              "Estimativa de liberação de mesa",
              "Sugestão de melhor mesa conforme grupo",
            ]}
          />
        );

      case "ai":
        return (
          <ComingSoonPanel
            icon={<Bot size={22} />}
            title="IA operacional"
            description="A IA entrará como assistente de decisão, não como enfeite. Ela deve prever atrasos, sugerir ações e destacar problemas antes que virem reclamação."
            items={[
              "Previsão de atraso por estação",
              "Sugestão de remanejamento de mesa",
              "Alertas de pedido parado",
              "Insights de produto, margem e desperdício",
            ]}
          />
        );

      case "settings":
        return (
          <ComingSoonPanel
            icon={<Sparkles size={22} />}
            title="Configurações da filial"
            description="Área para configurar salão, estações, permissões, cardápio, horários e preferências visuais do sistema."
            items={[
              "Configurar mesas e áreas",
              "Configurar estações de preparo",
              "Permissões por função",
              "Preferências de operação e aparência",
            ]}
          />
        );

      default:
        return null;
    }
  }

  return (
    <AppShell
      activeSection={activeSection}
      onSectionChange={setActiveSection}
      userName={user?.name ?? "Administrador"}
      userEmail={user?.email ?? "admin@demo.com"}
      realtimeActive={connected}
      onRefresh={() => {
        void refreshOperationalData();
      }}
      onLogout={logout}
    >
      {renderActiveSection()}
    </AppShell>
  );
}

function OverviewSection({
  tableStats,
  operationalHealth,
  sessions,
  events,
  onGoToFloor,
  onGoToKitchen,
  onGoToBilling,
}: {
  tableStats: {
    total: number;
    available: number;
    occupied: number;
    waitingService: number;
    progress: number;
    payment: number;
    dirty: number;
    blocked: number;
  };
  operationalHealth: {
    activeProduction: number;
    tablesNeedingAction: number;
    openSessions: number;
    menuItems: number;
  };
  sessions: Array<{
    id: string;
    status: string;
    table?: { name?: string | null } | null;
    tableId: string;
  }>;
  events: RealtimeEvent[];
  onGoToFloor: () => void;
  onGoToKitchen: () => void;
  onGoToBilling: () => void;
}) {
  return (
    <div className="page-stack">
      <section className="metrics-grid">
        <MetricCard
          label="Mesas"
          value={tableStats.total}
          icon={<Activity />}
        />
        <MetricCard label="Disponíveis" value={tableStats.available} />
        <MetricCard label="Ocupadas" value={tableStats.occupied} />
        <MetricCard label="Em preparo" value={tableStats.progress} />
        <MetricCard label="Pagamento" value={tableStats.payment} />
        <MetricCard
          label="Atenção"
          value={operationalHealth.tablesNeedingAction}
        />
      </section>

      <section className="overview-grid">
        <article className="panel overview-hero-panel">
          <span className="panel-kicker">Agora na operação</span>
          <h2>Salão, produção e conta em uma linha operacional clara.</h2>
          <p>
            Esta tela resume o que precisa de atenção. O mapa continua sendo o
            centro do uso diário; cozinha, bar e conta entram como painéis
            especializados.
          </p>

          <div className="overview-actions">
            <button onClick={onGoToFloor}>
              <Map size={16} />
              Abrir mapa
            </button>
            <button onClick={onGoToKitchen}>
              <ChefHat size={16} />
              Ver produção
            </button>
            <button onClick={onGoToBilling}>
              <CreditCard size={16} />
              Ver contas
            </button>
          </div>
        </article>

        <article className="panel operation-summary-panel">
          <PanelHeader
            icon={<PackageCheck />}
            title="Saúde operacional"
            subtitle="Indicadores simples para tomada de decisão rápida."
          />

          <div className="summary-list">
            <SummaryRow
              label="Sessões abertas"
              value={operationalHealth.openSessions}
            />
            <SummaryRow
              label="Tickets ativos"
              value={operationalHealth.activeProduction}
            />
            <SummaryRow
              label="Itens no cardápio"
              value={operationalHealth.menuItems}
            />
            <SummaryRow label="Mesas bloqueadas" value={tableStats.blocked} />
            <SummaryRow label="Mesas sujas" value={tableStats.dirty} />
            <SummaryRow
              label="Chamando atendimento"
              value={tableStats.waitingService}
            />
          </div>
        </article>
      </section>

      <section className="workspace-grid compact-workspace-grid">
        <OpenSessionsPanel sessions={sessions} />
        <EventsPanel events={events} compact />
      </section>
    </div>
  );
}

function FloorSection({
  tables,
  selectedTableId,
  selectedTable,
  products,
  token,
  events,
  onSelectTable,
  onChangeStatus,
  onRefresh,
}: {
  tables: RestaurantTable[];
  selectedTableId: string | null;
  selectedTable: RestaurantTable | null;
  products: Awaited<ReturnType<typeof api.products>>;
  token: string | null;
  events: RealtimeEvent[];
  onSelectTable: (tableId: string | null) => void;
  onChangeStatus: (
    table: RestaurantTable,
    status: TableStatus,
  ) => Promise<void>;
  onRefresh: () => Promise<void>;
}) {
  return (
    <div className="page-stack">
      <section className="panel panel-large floor-page-panel">
        <PanelHeader
          icon={<Map />}
          title="Mapa do salão"
          subtitle="Mesas posicionadas por coordenadas reais. Operação visual limpa, rápida e em tempo real."
        />

        {tables.length === 0 ? (
          <div className="empty-state">
            Nenhuma mesa cadastrada para esta filial.
          </div>
        ) : (
          <>
            <FloorMapCanvas
              token={token}
              tables={tables}
              selectedTableId={selectedTableId}
              onSelectTable={onSelectTable}
              onChangeStatus={onChangeStatus}
              onRefresh={onRefresh}
            />

            <TableActionDrawer
              token={token}
              table={selectedTable}
              products={products}
              onRefresh={onRefresh}
            />
          </>
        )}
      </section>
    </div>
  );
}

function TablesSection({
  tables,
  selectedTableId,
  onSelectTable,
  onChangeStatus,
}: {
  tables: RestaurantTable[];
  selectedTableId: string | null;
  onSelectTable: (tableId: string) => void;
  onChangeStatus: (
    table: RestaurantTable,
    status: TableStatus,
  ) => Promise<void>;
}) {
  return (
    <div className="page-stack">
      <section className="panel">
        <PanelHeader
          icon={<Table2 />}
          title="Mesas"
          subtitle="Diretório operacional das mesas. Use o mapa para o fluxo completo de atendimento."
        />

        <div className="table-directory-grid">
          {tables.map((table) => {
            const hasOpenSession = Boolean(table.currentSessionId);
            const statusClass = getTableStatusClass(table.status);

            return (
              <article
                key={table.id}
                className={
                  table.id === selectedTableId
                    ? `table-directory-card ${statusClass} is-selected`
                    : `table-directory-card ${statusClass}`
                }
              >
                <div>
                  <span className="table-code">{table.code}</span>
                  <h3>{table.name ?? `Mesa ${table.code}`}</h3>
                  <p>{statusDescription[table.status] ?? table.status}</p>
                </div>

                <div className="table-directory-meta">
                  <span>{table.capacity} lugares</span>
                  <span>{statusLabel[table.status] ?? table.status}</span>
                </div>

                <div className="table-directory-actions">
                  <button onClick={() => onSelectTable(table.id)}>
                    Ver no mapa
                  </button>

                  {table.status === "BLOCKED" && (
                    <button
                      onClick={() => void onChangeStatus(table, "AVAILABLE")}
                    >
                      Liberar
                    </button>
                  )}

                  {table.status === "DIRTY" && (
                    <button
                      onClick={() => void onChangeStatus(table, "AVAILABLE")}
                    >
                      Limpar
                    </button>
                  )}

                  {table.status === "AVAILABLE" && !hasOpenSession && (
                    <button
                      onClick={() => void onChangeStatus(table, "BLOCKED")}
                    >
                      Bloquear
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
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
}) {
  return (
    <div className="page-stack production-page-stack">
      <ProductionBoard
        token={token}
        kind={kind}
        title={title}
        tickets={tickets}
        permissions={permissions}
        realtimeActive={realtimeActive}
        onRefresh={onRefresh}
      />
    </div>
  );
}

function OpenSessionsPanel({
  sessions,
}: {
  sessions: Array<{
    id: string;
    status: string;
    table?: { name?: string | null } | null;
    tableId: string;
  }>;
}) {
  return (
    <section className="panel">
      <PanelHeader
        icon={<CircleDollarSign />}
        title="Sessões abertas"
        subtitle={`${sessions.length} mesa(s) em atendimento`}
      />

      <div className="compact-list">
        {sessions.map((session) => (
          <div key={session.id} className="compact-row">
            <strong>{session.table?.name ?? session.tableId}</strong>
            <span>{session.status}</span>
          </div>
        ))}

        {sessions.length === 0 && (
          <div className="empty-state">Nenhuma sessão aberta.</div>
        )}
      </div>
    </section>
  );
}

function EventsPanel({
  events,
  compact = false,
}: {
  events: RealtimeEvent[];
  compact?: boolean;
}) {
  const visibleEvents = compact ? events.slice(0, 8) : events;

  return (
    <section className="panel">
      <PanelHeader
        icon={<Clock />}
        title="Eventos em tempo real"
        subtitle="Tudo que chega pelo Socket.IO aparece aqui."
      />

      <div className={compact ? "events-list is-compact" : "events-list"}>
        {visibleEvents.map((item, index) => (
          <div key={`${item.event}-${index}`} className="event-row">
            <strong>{item.event}</strong>
            <span>{formatDateTime(item.emittedAt)}</span>
          </div>
        ))}

        {visibleEvents.length === 0 && (
          <div className="empty-state">
            Altere uma mesa ou envie um pedido para ver eventos aqui.
          </div>
        )}
      </div>
    </section>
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

function MetricCard({
  label,
  value,
  icon,
}: {
  label: string;
  value: number;
  icon?: ReactNode;
}) {
  return (
    <article className="metric-card">
      <div>
        <span>{label}</span>
        <strong>{value}</strong>
      </div>
      {icon && <div className="metric-icon">{icon}</div>}
    </article>
  );
}

function SummaryRow({
  label,
  value,
}: {
  label: string;
  value: number | string;
}) {
  return (
    <div className="summary-row">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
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

function formatDateTime(value?: string) {
  if (!value) return "agora";

  return new Date(value).toLocaleTimeString("pt-BR", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}
