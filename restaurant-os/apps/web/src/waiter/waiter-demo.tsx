import {
  createContext,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type {
  Bill,
  Order,
  OrderItemStatus,
  RestaurantTable,
  TableSession,
  TableStatus,
} from "../lib/api";

const DEMO_STORAGE_KEY = "ros-waiter-demo";

type WaiterDemoContextValue = {
  demoMode: boolean;
  tables: RestaurantTable[];
  enterDemo: () => void;
  exitDemo: () => void;
};

const WaiterDemoContext = createContext<WaiterDemoContextValue | null>(null);

function initialDemoMode(): boolean {
  if (typeof window === "undefined") return false;
  const requested = new URLSearchParams(window.location.search).get("demo");
  if (requested === "1" || requested === "waiter") {
    window.sessionStorage.setItem(DEMO_STORAGE_KEY, "1");
    return true;
  }
  return window.sessionStorage.getItem(DEMO_STORAGE_KEY) === "1";
}

export function WaiterDemoProvider({ children }: { children: ReactNode }) {
  const [demoMode, setDemoMode] = useState(initialDemoMode);
  const tables = useMemo(() => buildWaiterDemoTables(), []);

  const value = useMemo<WaiterDemoContextValue>(
    () => ({
      demoMode,
      tables,
      enterDemo: () => {
        window.sessionStorage.setItem(DEMO_STORAGE_KEY, "1");
        setDemoMode(true);
      },
      exitDemo: () => {
        window.sessionStorage.removeItem(DEMO_STORAGE_KEY);
        setDemoMode(false);
      },
    }),
    [demoMode, tables],
  );

  return (
    <WaiterDemoContext.Provider value={value}>
      {children}
    </WaiterDemoContext.Provider>
  );
}

export function useWaiterDemo(): WaiterDemoContextValue {
  const context = useContext(WaiterDemoContext);
  if (!context) {
    throw new Error("useWaiterDemo precisa estar dentro de WaiterDemoProvider");
  }
  return context;
}

export function demoSessionById(
  tables: RestaurantTable[],
  sessionId?: string | null,
): TableSession | null {
  if (!sessionId) return null;
  const table = tables.find((candidate) =>
    candidate.sessions?.some((session) => session.id === sessionId),
  );
  const compact = table?.sessions?.find((session) => session.id === sessionId);
  if (!table || !compact) return null;

  return {
    id: compact.id,
    tenantId: compact.id.split("-")[0] || "demo",
    branchId: "demo-branch",
    tableId: table.id,
    status: compact.status,
    partySize: compact.partySize,
    openedBy: "demo-waiter",
    closedBy: null,
    waiterId: compact.waiterId,
    waiterName: "Waiter Demo",
    openedAt: compact.openedAt,
    closedAt: null,
    table,
    customer: compact.customer
      ? {
          id: compact.customer.id,
          tenantId: "demo",
          name: compact.customer.name,
          branchId: "demo-branch",
          phone: null,
          email: null,
          status: "ACTIVE",
          birthDate: null,
          notes: [],
          createdAt: compact.openedAt,
          updatedAt: compact.openedAt,
        }
      : null,
    bill: compact.bill ? demoBill(compact.bill, compact.id) : null,
    orders: (compact.orders ?? []).map((order) => demoOrder(order, compact.id)),
    events: [],
  };
}

const MINUTE = 60_000;
const nowMinus = (minutes: number) =>
  new Date(Date.now() - minutes * MINUTE).toISOString();

type DemoTableInput = {
  code: string;
  status: TableStatus;
  capacity?: number;
  minutes?: number;
  partySize?: number;
  bill?: {
    status: Bill["status"];
    totalCents: number;
    paidCents: number;
  };
  order?: {
    status: Order["status"];
    itemStatus: OrderItemStatus;
    ticketStatus?: "OPEN" | "IN_PREPARATION" | "READY" | "DELIVERED";
  };
};

function buildWaiterDemoTables(): RestaurantTable[] {
  const rows: DemoTableInput[] = [
    { code: "01", status: "DIRTY", capacity: 2 },
    { code: "02", status: "AVAILABLE", capacity: 4 },
    {
      code: "03",
      status: "OCCUPIED",
      capacity: 4,
      minutes: 8,
      partySize: 3,
      bill: { status: "OPEN", totalCents: 0, paidCents: 0 },
    },
    {
      code: "04",
      status: "ORDER_IN_PROGRESS",
      capacity: 4,
      minutes: 24,
      partySize: 2,
      bill: { status: "OPEN", totalCents: 7860, paidCents: 0 },
      order: {
        status: "IN_PREPARATION",
        itemStatus: "IN_PREPARATION",
        ticketStatus: "IN_PREPARATION",
      },
    },
    {
      code: "05",
      status: "ORDER_IN_PROGRESS",
      capacity: 6,
      minutes: 31,
      partySize: 5,
      bill: { status: "OPEN", totalCents: 15440, paidCents: 0 },
      order: {
        status: "READY",
        itemStatus: "READY",
        ticketStatus: "READY",
      },
    },
    {
      code: "06",
      status: "WAITING_PAYMENT",
      capacity: 4,
      minutes: 66,
      partySize: 4,
      bill: {
        status: "PAYMENT_REQUESTED",
        totalCents: 13200,
        paidCents: 0,
      },
      order: {
        status: "DELIVERED",
        itemStatus: "DELIVERED",
        ticketStatus: "DELIVERED",
      },
    },
    {
      code: "07",
      status: "WAITING_PAYMENT",
      capacity: 4,
      minutes: 58,
      partySize: 3,
      bill: {
        status: "PARTIALLY_PAID",
        totalCents: 13200,
        paidCents: 5200,
      },
      order: {
        status: "DELIVERED",
        itemStatus: "DELIVERED",
        ticketStatus: "DELIVERED",
      },
    },
    {
      code: "08",
      status: "WAITING_SERVICE",
      capacity: 2,
      minutes: 17,
      partySize: 2,
      bill: { status: "OPEN", totalCents: 4800, paidCents: 0 },
      order: {
        status: "DELIVERED",
        itemStatus: "DELIVERED",
        ticketStatus: "DELIVERED",
      },
    },
  ];

  return rows.map((row, index) => {
    const tableId = `demo-table-${row.code}`;
    const sessionId = `demo-session-${row.code}`;
    const openedAt = nowMinus(row.minutes ?? 0);
    const orderId = `demo-order-${row.code}`;
    const bill = row.bill
      ? {
          id: `demo-bill-${row.code}`,
          status: row.bill.status,
          totalCents: row.bill.totalCents,
          paidCents: row.bill.paidCents,
        }
      : null;
    const orders = row.order
      ? [
          {
            id: orderId,
            status: row.order.status,
            createdAt: nowMinus(Math.max(2, (row.minutes ?? 4) - 2)),
            items: [
              {
                id: `demo-item-${row.code}`,
                quantity: row.code === "05" ? 3 : 2,
                status: row.order.itemStatus,
              },
            ],
            kitchenTickets: row.order.ticketStatus
              ? [
                  {
                    id: `demo-ticket-${row.code}`,
                    status: row.order.ticketStatus,
                    kitchenStation: { type: "KITCHEN" as const },
                  },
                ]
              : [],
          },
        ]
      : [];

    return {
      id: tableId,
      tenantId: "demo-tenant",
      branchId: "demo-branch",
      floorAreaId: null,
      code: row.code,
      name: `Mesa ${row.code}`,
      capacity: row.capacity ?? 4,
      minCapacity: 1,
      status: row.status,
      currentSessionId: row.minutes === undefined ? null : sessionId,
      sortOrder: index,
      createdAt: nowMinus(180),
      updatedAt: nowMinus(1),
      sessions:
        row.minutes === undefined
          ? []
          : [
              {
                id: sessionId,
                partySize: row.partySize ?? 2,
                waiterId: "demo-waiter",
                openedAt,
                status: "OPEN",
                customer: null,
                bill,
                orders,
              },
            ],
    };
  });
}

function demoBill(
  bill: NonNullable<NonNullable<RestaurantTable["sessions"]>[number]["bill"]>,
  sessionId: string,
): Bill {
  return {
    id: bill.id,
    tenantId: "demo-tenant",
    branchId: "demo-branch",
    tableSessionId: sessionId,
    orderId: null,
    channel: "DINE_IN",
    status: bill.status,
    subtotalCents: bill.totalCents,
    serviceFeeCents: 0,
    discountCents: 0,
    totalCents: bill.totalCents,
    paidCents: bill.paidCents,
    createdAt: nowMinus(40),
    updatedAt: nowMinus(1),
    items: [],
    payments: [],
    splits: [],
  };
}

function demoOrder(
  order: NonNullable<
    NonNullable<RestaurantTable["sessions"]>[number]["orders"]
  >[number],
  sessionId: string,
): Order {
  return {
    id: order.id,
    tenantId: "demo-tenant",
    branchId: "demo-branch",
    tableSessionId: sessionId,
    channel: "DINE_IN",
    status: order.status,
    sentAt: order.status === "DRAFT" ? null : order.createdAt,
    createdAt: order.createdAt,
    items: (order.items ?? []).map((item) => ({
      id: item.id,
      orderId: order.id,
      productId: `demo-product-${item.id}`,
      quantity: item.quantity,
      unitPriceCents: 2400,
      totalCents: item.quantity * 2400,
      status: item.status,
      notes: null,
      createdAt: order.createdAt,
      product: {
        id: `demo-product-${item.id}`,
        tenantId: "demo-tenant",
        branchId: "demo-branch",
        categoryId: null,
        kitchenStationId: null,
        type: "SIMPLE",
        sku: null,
        name: "Prato da casa",
        description: null,
        imageUrl: null,
        priceCents: 2400,
        costCents: 0,
        preparationTimeMinutes: 18,
        isActive: true,
        isAvailable: true,
        // Default da coluna: a demo do garcom nao exercita a ordem da vitrine.
        sortOrder: 0,
        createdAt: order.createdAt,
        updatedAt: order.createdAt,
      },
      modifiers: [],
      kitchenTicketItems: [],
    })),
    kitchenTickets: (order.kitchenTickets ?? []).map((ticket) => ({
      id: ticket.id,
      tenantId: "demo-tenant",
      branchId: "demo-branch",
      orderId: order.id,
      kitchenStationId: `demo-station-${ticket.id}`,
      status: ticket.status,
      priority: 0,
      createdAt: order.createdAt,
      kitchenStation: {
        id: `demo-station-${ticket.id}`,
        tenantId: "demo-tenant",
        branchId: "demo-branch",
        name: "Cozinha",
        type: ticket.kitchenStation?.type ?? "KITCHEN",
        isActive: true,
        sortOrder: 0,
        createdAt: order.createdAt,
        updatedAt: order.createdAt,
      },
      items: [],
    })),
  };
}
