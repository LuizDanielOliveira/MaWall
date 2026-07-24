import type { RestaurantTable } from "../../lib/api";

/**
 * Estado realista de demonstração do Mapa do salão (?demo=1), conforme a
 * spec: 8 mesas — 5 ocupadas (1 aguardando atendimento, 2 com produção,
 * 1 com pedido pronto, 1 conta solicitada), 2 livres, 1 em limpeza;
 * 18 pessoas; 3 garçons. Sem mutações: as ações ficam desabilitadas.
 *
 * As mesas não têm objetos de planta persistidos de propósito — a cena
 * projeta o layout automaticamente, como faria com mesas recém-criadas.
 */

const TENANT = "demo-tenant";
const BRANCH = "demo-branch";
const AREA_SALON = { id: "demo-area-salao", name: "Salão" };
const AREA_DECK = { id: "demo-area-varanda", name: "Varanda" };

const WAITERS = ["demo-w-rafa", "demo-w-ana", "demo-w-bruno"];

type DemoSeed = {
  code: string;
  capacity: number;
  status: RestaurantTable["status"];
  area?: { id: string; name: string };
  session?: {
    partySize: number;
    waiter: number;
    openedAgoMin: number;
    billCents?: number;
    customer?: string;
    orders?: Array<"SENT" | "IN_PREPARATION" | "READY" | "DELIVERED">;
  };
};

const SEEDS: DemoSeed[] = [
  // 1 mesa aguardando atendimento (âmbar, cronômetro correndo)
  {
    code: "03",
    capacity: 4,
    status: "WAITING_SERVICE",
    session: { partySize: 2, waiter: 0, openedAgoMin: 5 },
  },
  // 2 pedidos em produção
  {
    code: "05",
    capacity: 4,
    status: "OCCUPIED",
    session: {
      partySize: 4,
      waiter: 1,
      openedAgoMin: 35,
      billCents: 15_200,
      orders: ["IN_PREPARATION"],
    },
  },
  {
    code: "07",
    capacity: 4,
    status: "OCCUPIED",
    session: {
      partySize: 3,
      waiter: 0,
      openedAgoMin: 42,
      billCents: 18_600,
      customer: "Helena M.",
      // 1 pedido pronto para servir + 1 ainda em produção
      orders: ["READY", "IN_PREPARATION"],
    },
  },
  // 1 conta solicitada
  {
    code: "08",
    capacity: 6,
    status: "WAITING_PAYMENT",
    area: AREA_DECK,
    session: {
      partySize: 5,
      waiter: 2,
      openedAgoMin: 78,
      billCents: 21_400,
      orders: ["DELIVERED"],
    },
  },
  // servida, comendo tranquila
  {
    code: "06",
    capacity: 4,
    status: "OCCUPIED",
    area: AREA_DECK,
    session: {
      partySize: 4,
      waiter: 1,
      openedAgoMin: 25,
      billCents: 9_800,
      orders: ["DELIVERED"],
    },
  },
  // 2 livres
  { code: "12", capacity: 4, status: "AVAILABLE" },
  { code: "09", capacity: 2, status: "AVAILABLE", area: AREA_DECK },
  // 1 em limpeza
  { code: "02", capacity: 4, status: "DIRTY" },
];

export function buildSalonDemoTables(now = Date.now()): RestaurantTable[] {
  return SEEDS.map((seed, index) => {
    const area = seed.area ?? AREA_SALON;
    const sessionId = seed.session ? `demo-fs-${seed.code}` : null;
    const openedAt = seed.session
      ? new Date(now - seed.session.openedAgoMin * 60_000).toISOString()
      : null;

    return {
      id: `demo-ftable-${seed.code}`,
      tenantId: TENANT,
      branchId: BRANCH,
      floorAreaId: area.id,
      code: seed.code,
      name: `Mesa ${Number(seed.code)}`,
      capacity: seed.capacity,
      minCapacity: null,
      status: seed.status,
      currentSessionId: sessionId,
      sortOrder: index,
      floorArea: { id: area.id, name: area.name },
      sessions: seed.session
        ? [
            {
              id: sessionId as string,
              partySize: seed.session.partySize,
              waiterId: WAITERS[seed.session.waiter],
              openedAt: openedAt as string,
              status: "OPEN" as const,
              customer: seed.session.customer
                ? { id: `demo-fc-${seed.code}`, name: seed.session.customer }
                : null,
              bill: seed.session.billCents
                ? {
                    id: `demo-fbill-${seed.code}`,
                    status: "OPEN" as never,
                    totalCents: seed.session.billCents,
                    paidCents: 0,
                  }
                : null,
              orders: (seed.session.orders ?? []).map((status, orderIndex) => ({
                id: `demo-forder-${seed.code}-${orderIndex}`,
                status: status as never,
                createdAt: new Date(
                  now - (seed.session!.openedAgoMin - 4) * 60_000,
                ).toISOString(),
              })),
            },
          ]
        : [],
    } as RestaurantTable;
  });
}

export function isSalonDemoTable(tableId: string): boolean {
  return tableId.startsWith("demo-ftable-");
}
