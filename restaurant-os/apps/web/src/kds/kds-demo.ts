import type {
  KitchenStation,
  KitchenTicket,
  Order,
  OrderItem,
  Product,
  RankedKitchenItem,
} from "../lib/api";
import type { KdsKind } from "./kds-model";

/**
 * Demonstração operacional do KDS — dataset determinístico usado para avaliar
 * a interface em operação real (?demo=1 ou botão de demonstração). Cada fila
 * (cozinha/bar) espelha a composição pedida na especificação: 4 novos, 7 em
 * preparo, 3 prontos, 1 atrasado, 5 estações, 1 alergia, 1 alteração
 * pós-envio, 1 prioritário e 1 delivery — com um pedido multi-praça
 * (#128 cozinha / #228 bar) para a visão Passe.
 *
 * Somente leitura: as ações ficam desabilitadas em modo demo.
 */

const TENANT = "demo-tenant";
const BRANCH = "demo-branch";

type StationSeed = {
  id: string;
  name: string;
  type: KitchenStation["type"];
};

const KITCHEN_STATIONS: StationSeed[] = [
  { id: "st-grelha", name: "Grelha", type: "GRILL" },
  { id: "st-fritadeira", name: "Fritadeira", type: "KITCHEN" },
  { id: "st-bar", name: "Bar", type: "BAR" },
  { id: "st-montagem", name: "Montagem", type: "OTHER" },
  { id: "st-sobremesas", name: "Sobremesas", type: "DESSERT" },
];

const BAR_STATIONS: StationSeed[] = [
  { id: "st-b-chopeira", name: "Chopeira", type: "BAR" },
  { id: "st-b-coqueteis", name: "Coquetéis", type: "BAR" },
  { id: "st-b-cafe", name: "Café", type: "COFFEE" },
  { id: "st-b-vinhos", name: "Vinhos", type: "BAR" },
  { id: "st-b-semalcool", name: "Sem álcool", type: "OTHER" },
];

const ALL_STATIONS = [...KITCHEN_STATIONS, ...BAR_STATIONS];

function station(id: string): KitchenStation {
  const seed = ALL_STATIONS.find((entry) => entry.id === id) ?? ALL_STATIONS[0];
  return {
    id: seed.id,
    tenantId: TENANT,
    branchId: BRANCH,
    name: seed.name,
    type: seed.type,
    isActive: true,
    sortOrder: ALL_STATIONS.indexOf(seed),
    createdAt: new Date(0).toISOString(),
    updatedAt: new Date(0).toISOString(),
  };
}

function product(
  id: string,
  name: string,
  prepMinutes: number,
  stationId: string,
): Product {
  return {
    id,
    tenantId: TENANT,
    branchId: BRANCH,
    categoryId: null,
    kitchenStationId: stationId,
    type: "SIMPLE",
    sku: null,
    name,
    description: null,
    imageUrl: null,
    priceCents: 0,
    costCents: 0,
    preparationTimeMinutes: prepMinutes,
    isActive: true,
    isAvailable: true,
    // Ordem da vitrine: a demo da cozinha nao tem vitrine, entao o valor e o
    // default da coluna. Presente porque `Product` passou a exigi-lo.
    sortOrder: 0,
    createdAt: new Date(0).toISOString(),
    updatedAt: new Date(0).toISOString(),
  };
}

type ItemSeed = {
  id: string;
  name: string;
  quantity: number;
  prepMinutes: number;
  notes?: string;
  modifiers?: string[];
  cancelledAgoMs?: number;
  status?: OrderItem["status"];
};

type TicketSeed = {
  id: string;
  orderCode: string;
  stationId: string;
  status: KitchenTicket["status"];
  /** Idade do ticket (ms) e, para em-preparo, há quanto tempo começou. */
  createdAgoMs: number;
  startedAgoMs?: number;
  readyAgoMs?: number;
  priority?: number;
  channel?: Order["channel"];
  customerName?: string;
  tableName?: string;
  waiterName?: string;
  items: ItemSeed[];
};

function buildTicket(seed: TicketSeed, now: number): KitchenTicket {
  const createdAt = new Date(now - seed.createdAgoMs).toISOString();
  const startedAt = seed.startedAgoMs
    ? new Date(now - seed.startedAgoMs).toISOString()
    : null;
  const readyAt = seed.readyAgoMs
    ? new Date(now - seed.readyAgoMs).toISOString()
    : null;
  const orderId = `demo-order-${seed.orderCode}`;

  const items = seed.items.map((item, index) => {
    const productRef = product(
      `demo-prod-${item.id}`,
      item.name,
      item.prepMinutes,
      seed.stationId,
    );
    const cancelled = item.cancelledAgoMs !== undefined;
    const orderItem: OrderItem = {
      id: `demo-oi-${seed.id}-${index}`,
      orderId,
      productId: productRef.id,
      quantity: item.quantity,
      unitPriceCents: 0,
      status: cancelled ? "CANCELLED" : (item.status ?? "SENT"),
      notes: item.notes ?? null,
      sentAt: createdAt,
      createdAt,
      updatedAt: cancelled
        ? new Date(now - (item.cancelledAgoMs ?? 0)).toISOString()
        : createdAt,
      cancelledAt: cancelled
        ? new Date(now - (item.cancelledAgoMs ?? 0)).toISOString()
        : null,
      product: productRef,
      modifiers: (item.modifiers ?? []).map((label, modIndex) => ({
        id: `demo-mod-${seed.id}-${index}-${modIndex}`,
        groupNameSnapshot: "Preparo",
        nameSnapshot: label,
        priceCents: 0,
        quantity: 1,
      })),
    };

    return {
      id: `demo-kti-${seed.id}-${index}`,
      kitchenTicketId: seed.id,
      orderItemId: orderItem.id,
      status: orderItem.status,
      orderItem,
    };
  });

  const isTableChannel = !seed.channel || seed.channel === "DINE_IN";
  const order = {
    id: orderId,
    tenantId: TENANT,
    branchId: BRANCH,
    tableSessionId: isTableChannel ? `demo-session-${seed.orderCode}` : null,
    channel: seed.channel ?? "DINE_IN",
    code: seed.orderCode,
    customerName: seed.customerName ?? null,
    status: "SENT",
    sentAt: createdAt,
    createdAt,
    session: isTableChannel
      ? {
          id: `demo-session-${seed.orderCode}`,
          tenantId: TENANT,
          branchId: BRANCH,
          tableId: `demo-table-${seed.orderCode}`,
          status: "OPEN",
          partySize: null,
          openedBy: "demo",
          closedBy: null,
          waiterName: seed.waiterName ?? null,
          openedAt: createdAt,
          closedAt: null,
          table: {
            id: `demo-table-${seed.orderCode}`,
            name: seed.tableName ?? null,
            code: seed.tableName ?? seed.orderCode,
          },
        }
      : null,
  } as unknown as Order;

  return {
    id: seed.id,
    tenantId: TENANT,
    branchId: BRANCH,
    orderId,
    kitchenStationId: seed.stationId,
    status: seed.status,
    priority: seed.priority ?? 0,
    startedAt,
    readyAt,
    deliveredAt: null,
    createdAt,
    kitchenStation: station(seed.stationId),
    order,
    items,
  };
}

const MIN = 60_000;

const KITCHEN_SEEDS: TicketSeed[] = [
  // ---- Pedido #128 · Mesa 12 · multi-praça · alergia -----------------------
  {
    id: "demo-t128-grelha",
    orderCode: "128",
    stationId: "st-grelha",
    status: "IN_PREPARATION",
    createdAgoMs: 6.7 * MIN,
    startedAgoMs: 6.7 * MIN,
    tableName: "Mesa 12",
    waiterName: "Rafa",
    items: [
      {
        id: "burger",
        name: "Burger da Casa",
        quantity: 2,
        prepMinutes: 12,
        notes: "Alergia a amendoim — sem molho da casa",
        modifiers: ["Sem cebola", "Ponto da carne: ao ponto"],
      },
    ],
  },
  {
    id: "demo-t128-fritadeira",
    orderCode: "128",
    stationId: "st-fritadeira",
    status: "IN_PREPARATION",
    createdAgoMs: 6.7 * MIN,
    startedAgoMs: 3 * MIN,
    tableName: "Mesa 12",
    waiterName: "Rafa",
    items: [
      {
        id: "fritas",
        name: "Fritas Rústicas",
        quantity: 1,
        prepMinutes: 8,
        modifiers: ["Sem sal"],
      },
    ],
  },
  {
    id: "demo-t128-bar",
    orderCode: "128",
    stationId: "st-bar",
    status: "READY",
    createdAgoMs: 6.7 * MIN,
    startedAgoMs: 5 * MIN,
    readyAgoMs: 1 * MIN,
    tableName: "Mesa 12",
    waiterName: "Rafa",
    items: [
      {
        id: "limonada",
        name: "Limonada Suíça",
        quantity: 2,
        prepMinutes: 5,
        status: "READY",
      },
    ],
  },

  // ---- Novos (Entrada) -----------------------------------------------------
  {
    id: "demo-t129",
    orderCode: "129",
    stationId: "st-grelha",
    status: "OPEN",
    createdAgoMs: 1 * MIN,
    tableName: "Mesa 3",
    waiterName: "Ana",
    items: [
      {
        id: "ancho",
        name: "Bife Ancho",
        quantity: 1,
        prepMinutes: 15,
        modifiers: ["Ponto da carne: mal passado"],
      },
    ],
  },
  {
    id: "demo-t130",
    orderCode: "130",
    stationId: "st-montagem",
    status: "OPEN",
    createdAgoMs: 2.5 * MIN,
    channel: "COUNTER",
    customerName: "Marcos",
    items: [
      { id: "bowl", name: "Bowl Vegano", quantity: 2, prepMinutes: 10 },
    ],
  },
  {
    id: "demo-t131",
    orderCode: "131",
    stationId: "st-sobremesas",
    status: "OPEN",
    createdAgoMs: 0.7 * MIN,
    tableName: "Mesa 7",
    waiterName: "Rafa",
    items: [
      { id: "gateau", name: "Petit Gâteau", quantity: 1, prepMinutes: 12 },
    ],
  },
  {
    id: "demo-t132",
    orderCode: "132",
    stationId: "st-fritadeira",
    status: "OPEN",
    createdAgoMs: 4 * MIN,
    channel: "DELIVERY",
    customerName: "Júlia Prado",
    items: [
      {
        id: "combo-frango",
        name: "Combo Frango Crocante",
        quantity: 1,
        prepMinutes: 14,
        notes: "Enviar molho extra à parte",
      },
    ],
  },

  // ---- Em preparo ----------------------------------------------------------
  {
    id: "demo-t125",
    orderCode: "125",
    stationId: "st-grelha",
    status: "IN_PREPARATION",
    createdAgoMs: 21 * MIN,
    startedAgoMs: 21 * MIN,
    tableName: "Mesa 9",
    waiterName: "Carla",
    items: [
      { id: "costela", name: "Costela BBQ", quantity: 1, prepMinutes: 18 },
    ],
  },
  {
    id: "demo-t126",
    orderCode: "126",
    stationId: "st-montagem",
    status: "IN_PREPARATION",
    createdAgoMs: 7 * MIN,
    startedAgoMs: 7 * MIN,
    tableName: "Mesa 5",
    waiterName: "Ana",
    items: [
      { id: "tabua", name: "Tábua de Frios", quantity: 3, prepMinutes: 9 },
    ],
  },
  {
    id: "demo-t127",
    orderCode: "127",
    stationId: "st-grelha",
    status: "IN_PREPARATION",
    createdAgoMs: 5 * MIN,
    startedAgoMs: 5 * MIN,
    priority: 2,
    tableName: "Mesa 15",
    waiterName: "Bruno",
    items: [
      {
        id: "picanha",
        name: "Picanha ao Alho",
        quantity: 2,
        prepMinutes: 16,
        modifiers: ["Ponto da carne: ao ponto"],
      },
    ],
  },
  {
    id: "demo-t133",
    orderCode: "133",
    stationId: "st-sobremesas",
    status: "IN_PREPARATION",
    createdAgoMs: 4 * MIN,
    startedAgoMs: 4 * MIN,
    tableName: "Mesa 2",
    waiterName: "Carla",
    items: [
      { id: "brownie", name: "Brownie com Sorvete", quantity: 2, prepMinutes: 10 },
      {
        id: "milkshake",
        name: "Milkshake Ovomaltine",
        quantity: 1,
        prepMinutes: 6,
        cancelledAgoMs: 1.5 * MIN,
      },
    ],
  },
  {
    id: "demo-t134",
    orderCode: "134",
    stationId: "st-fritadeira",
    status: "IN_PREPARATION",
    createdAgoMs: 8 * MIN,
    startedAgoMs: 8 * MIN,
    channel: "TAKEAWAY",
    customerName: "Sr. Otávio",
    items: [
      { id: "porcao", name: "Porção Mista", quantity: 2, prepMinutes: 11 },
    ],
  },

  // ---- Prontos (Expedição) -------------------------------------------------
  {
    id: "demo-t122",
    orderCode: "122",
    stationId: "st-grelha",
    status: "READY",
    createdAgoMs: 14 * MIN,
    startedAgoMs: 12 * MIN,
    readyAgoMs: 2 * MIN,
    tableName: "Mesa 8",
    waiterName: "Bruno",
    items: [
      { id: "salmao", name: "Salmão Grelhado", quantity: 1, prepMinutes: 13 },
    ],
  },
  {
    id: "demo-t123",
    orderCode: "123",
    stationId: "st-bar",
    status: "READY",
    createdAgoMs: 6 * MIN,
    startedAgoMs: 5 * MIN,
    readyAgoMs: 0.5 * MIN,
    channel: "COUNTER",
    customerName: "Nina",
    items: [
      { id: "spritz", name: "Spritz de Laranja", quantity: 2, prepMinutes: 4 },
    ],
  },
];

// ---- Bar (fila gêmea): mesma composição, bebidas e praças do bar ----------
const BAR_SEEDS: TicketSeed[] = [
  // ---- Pedido #228 · Mesa 6 · multi-praça ---------------------------------
  {
    id: "demo-t228-coqueteis",
    orderCode: "228",
    stationId: "st-b-coqueteis",
    status: "IN_PREPARATION",
    createdAgoMs: 5 * MIN,
    startedAgoMs: 3 * MIN,
    tableName: "Mesa 6",
    waiterName: "Rafa",
    items: [
      {
        id: "caipirinha",
        name: "Caipirinha de Limão",
        quantity: 2,
        prepMinutes: 7,
        modifiers: ["Pouco açúcar"],
      },
    ],
  },
  {
    id: "demo-t228-cafe",
    orderCode: "228",
    stationId: "st-b-cafe",
    status: "IN_PREPARATION",
    createdAgoMs: 5 * MIN,
    startedAgoMs: 1 * MIN,
    tableName: "Mesa 6",
    waiterName: "Rafa",
    items: [
      { id: "espresso", name: "Espresso Duplo", quantity: 1, prepMinutes: 4 },
    ],
  },
  {
    id: "demo-t228-chopeira",
    orderCode: "228",
    stationId: "st-b-chopeira",
    status: "READY",
    createdAgoMs: 5 * MIN,
    startedAgoMs: 4 * MIN,
    readyAgoMs: 1 * MIN,
    tableName: "Mesa 6",
    waiterName: "Rafa",
    items: [
      {
        id: "chopp-pilsen-228",
        name: "Chopp Pilsen",
        quantity: 2,
        prepMinutes: 3,
        status: "READY",
      },
    ],
  },

  // ---- Novos (Entrada) -----------------------------------------------------
  {
    id: "demo-t229",
    orderCode: "229",
    stationId: "st-b-coqueteis",
    status: "OPEN",
    createdAgoMs: 1 * MIN,
    tableName: "Mesa 1",
    waiterName: "Ana",
    items: [
      {
        id: "gin",
        name: "Gin Tônica",
        quantity: 2,
        prepMinutes: 6,
        modifiers: ["Zimbro extra"],
      },
    ],
  },
  {
    id: "demo-t230",
    orderCode: "230",
    stationId: "st-b-chopeira",
    status: "OPEN",
    createdAgoMs: 2 * MIN,
    channel: "COUNTER",
    customerName: "Léo",
    items: [
      { id: "chopp-3", name: "Chopp Pilsen", quantity: 3, prepMinutes: 4 },
    ],
  },
  {
    id: "demo-t231",
    orderCode: "231",
    stationId: "st-b-cafe",
    status: "OPEN",
    createdAgoMs: 0.6 * MIN,
    tableName: "Mesa 10",
    waiterName: "Bruno",
    items: [
      {
        id: "cappuccino",
        name: "Cappuccino",
        quantity: 1,
        prepMinutes: 5,
        notes: "Alergia: lactose — usar bebida vegetal",
      },
    ],
  },
  {
    id: "demo-t232",
    orderCode: "232",
    stationId: "st-b-semalcool",
    status: "OPEN",
    createdAgoMs: 3.4 * MIN,
    channel: "DELIVERY",
    customerName: "Paula Reis",
    items: [
      {
        id: "suco-verde",
        name: "Suco Verde",
        quantity: 2,
        prepMinutes: 6,
        notes: "Gelo à parte",
      },
    ],
  },

  // ---- Em preparo ----------------------------------------------------------
  {
    id: "demo-t225",
    orderCode: "225",
    stationId: "st-b-vinhos",
    status: "IN_PREPARATION",
    createdAgoMs: 8 * MIN,
    startedAgoMs: 8 * MIN,
    tableName: "Mesa 14",
    waiterName: "Carla",
    items: [
      { id: "malbec", name: "Taça Malbec", quantity: 1, prepMinutes: 3 },
    ],
  },
  {
    id: "demo-t226",
    orderCode: "226",
    stationId: "st-b-coqueteis",
    status: "IN_PREPARATION",
    createdAgoMs: 4 * MIN,
    startedAgoMs: 4 * MIN,
    priority: 2,
    tableName: "Mesa 2",
    waiterName: "Bruno",
    items: [
      {
        id: "old-fashioned",
        name: "Old Fashioned",
        quantity: 2,
        prepMinutes: 9,
        modifiers: ["Bourbon premium"],
      },
    ],
  },
  {
    id: "demo-t227",
    orderCode: "227",
    stationId: "st-b-chopeira",
    status: "IN_PREPARATION",
    createdAgoMs: 2 * MIN,
    startedAgoMs: 2 * MIN,
    tableName: "Mesa 8",
    waiterName: "Ana",
    items: [
      { id: "chopp-ipa", name: "Chopp IPA", quantity: 2, prepMinutes: 4 },
    ],
  },
  {
    id: "demo-t233",
    orderCode: "233",
    stationId: "st-b-semalcool",
    status: "IN_PREPARATION",
    createdAgoMs: 3 * MIN,
    startedAgoMs: 3 * MIN,
    tableName: "Mesa 5",
    waiterName: "Carla",
    items: [
      { id: "limonada-2", name: "Limonada Suíça", quantity: 2, prepMinutes: 5 },
      {
        id: "refri",
        name: "Refrigerante Lata",
        quantity: 1,
        prepMinutes: 1,
        cancelledAgoMs: 1 * MIN,
      },
    ],
  },
  {
    id: "demo-t234",
    orderCode: "234",
    stationId: "st-b-cafe",
    status: "IN_PREPARATION",
    createdAgoMs: 4 * MIN,
    startedAgoMs: 4 * MIN,
    channel: "TAKEAWAY",
    customerName: "Davi",
    items: [
      { id: "latte", name: "Latte Baunilha", quantity: 2, prepMinutes: 6 },
    ],
  },

  // ---- Prontos (Expedição) -------------------------------------------------
  {
    id: "demo-t222",
    orderCode: "222",
    stationId: "st-b-coqueteis",
    status: "READY",
    createdAgoMs: 9 * MIN,
    startedAgoMs: 8 * MIN,
    readyAgoMs: 2 * MIN,
    tableName: "Mesa 9",
    waiterName: "Bruno",
    items: [{ id: "mojito", name: "Mojito", quantity: 1, prepMinutes: 7 }],
  },
  {
    id: "demo-t223",
    orderCode: "223",
    stationId: "st-b-vinhos",
    status: "READY",
    createdAgoMs: 4 * MIN,
    startedAgoMs: 3 * MIN,
    readyAgoMs: 0.5 * MIN,
    channel: "COUNTER",
    customerName: "Bia",
    items: [
      { id: "espumante", name: "Taça de Espumante", quantity: 2, prepMinutes: 2 },
    ],
  },
];

export function buildDemoTickets(
  kind: KdsKind,
  now = Date.now(),
): KitchenTicket[] {
  const seeds = kind === "bar" ? BAR_SEEDS : KITCHEN_SEEDS;
  return seeds.map((seed) => buildTicket(seed, now));
}

/**
 * Ranking demo alinhado ao dataset (alimenta a faixa da Sinapse). O ranking
 * do spine existe apenas para a cozinha; no bar as sugestões são locais.
 */
export function buildDemoRanking(kind: KdsKind): RankedKitchenItem[] {
  if (kind === "bar") return [];
  return [
    {
      orderItemId: "demo-oi-demo-t125-0",
      orderId: "demo-order-125",
      productName: "Costela BBQ",
      score: 92,
      waitedMinutes: 21,
      targetMinutes: 18,
      overdueMinutes: 3,
      factors: [
        {
          factor: "breach",
          points: 60,
          detail: "3 min além do prazo do cardápio",
        },
        { factor: "wait", points: 32, detail: "esperando há 21 min" },
      ],
    },
  ];
}

export function isDemoTicket(ticketId: string): boolean {
  return ticketId.startsWith("demo-t");
}
