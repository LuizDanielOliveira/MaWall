/* -------------------------------------------------------------------------- */
/* Cerebro Imersivo — camada de dados.                                         */
/* Traduz entidades reais (mesas, pedidos, producao, caixa, estoque, reservas) */
/* em "hubs" 3D + arestas de relacao, sem nenhum dado ficticio. Cada hub carrega*/
/* o id real da entidade que representa, entao nada aqui e encenado.          */
/* -------------------------------------------------------------------------- */

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "../../auth/auth-context";
import {
  api,
  type AiRecommendationAction,
  type AssistantBriefing,
  type BrainOccupancyForecast,
  type BrainState,
  type DailySummary,
  type AutonomyLadder,
  type EconomicsImpact,
  type HypothesisSet,
  type KitchenTicket,
  type LearningArm,
  type MenuMatrix,
  type RankedEpisode,
  type RestaurantTable,
  type SelfAssessment,
  type StockForecast,
} from "../../lib/api";
import { formatCurrency, formatTime } from "../../ui/formatters";
import i18n from "../../i18n";
import { salonPulse, tableMeta, tableRisk } from "../../lib/floor-intel";
import { getTicketElapsedSeconds } from "../production/production.utils";

export type HubTone = "danger" | "warn" | "ok" | "neutral" | "bar";
export type RegionKey =
  | "salao"
  | "cozinha"
  | "bar"
  | "caixa"
  | "estoque"
  | "reservas"
  | "previsao"
  | "cardapio";

export type Hub = {
  id: string;
  name: string;
  region: RegionKey;
  message: string;
  tone: HubTone;
  progress: number;
};

export type Edge = { from: string; to: string };

export type Region = {
  key: RegionKey;
  name: string;
  color: string;
  center: [number, number, number];
};

export type ImmersiveOrb = {
  key: string;
  label: string;
  value: number;
  unit: string;
  color: string;
};

/** Regioes sem texto acentuado em tempo de import: o nome vem de i18n na hora
 *  do uso (buildRegions), nunca no top-level do modulo. */
const REGION_DEFS: Array<Omit<Region, "name"> & { nameKey: string }> = [
  { key: "salao", nameKey: "brainImmersive.regions.salao", color: "#7fb2ff", center: [-1.7, 0.55, 0.5] },
  { key: "cozinha", nameKey: "brainImmersive.regions.cozinha", color: "#ffcf72", center: [1.55, 0.35, -0.15] },
  { key: "bar", nameKey: "brainImmersive.regions.bar", color: "#b79cff", center: [0.35, 1.35, 0.7] },
  { key: "caixa", nameKey: "brainImmersive.regions.caixa", color: "#5fe6a6", center: [0.1, -1.25, 0.55] },
  { key: "estoque", nameKey: "brainImmersive.regions.estoque", color: "#f0a35a", center: [1.4, -0.55, -1.45] },
  { key: "reservas", nameKey: "brainImmersive.regions.reservas", color: "#8f9dff", center: [-1.35, -0.7, -1.15] },
  // Fase 8-A dentro do cerebro: o FUTURO como regiao — a linha do tempo da
  // ocupacao prevista (perfil aprendido + reservas + giro atual).
  { key: "previsao", nameKey: "brainImmersive.regions.previsao", color: "#6fd8e6", center: [-0.35, 1.9, -0.95] },
  // Degrau 4: o CARDAPIO como regiao — a engenharia de menu (estrelas/abacaxis)
  // vive no organismo, nao so numa tela.
  { key: "cardapio", nameKey: "brainImmersive.regions.cardapio", color: "#ff9db0", center: [1.85, 1.15, 0.95] },
];

function buildRegions(): Region[] {
  return REGION_DEFS.map(({ nameKey, ...rest }) => ({
    ...rest,
    name: i18n.t(nameKey),
  }));
}

function localDate(date: Date): string {
  const offset = date.getTimezoneOffset() * 60000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 10);
}

function shortId(id: string): string {
  return id.slice(-4).toUpperCase();
}

/** Hubs de mesas (salao): so mesas com sessao viva, priorizadas por risco. */
function buildTableHubs(tables: RestaurantTable[]) {
  const hubs: Hub[] = [];
  const edges: Edge[] = [];
  const tableHubId = new Map<string, string>();

  const withMeta = tables
    .filter((t) => t.sessions?.[0])
    .map((t) => ({ table: t, meta: tableMeta(t), risk: tableRisk(t, tableMeta(t)) }))
    .sort((a, b) => b.risk.score - a.risk.score)
    .slice(0, 12);

  for (const { table, meta } of withMeta) {
    const id = `table:${table.id}`;
    tableHubId.set(table.id, id);
    const name =
      table.name || i18n.t("floorIntel.common.table", { code: table.code });

    let message = i18n.t("brainImmersive.hub.occupied");
    let tone: HubTone = "neutral";
    if (table.status === "WAITING_SERVICE") {
      message = i18n.t("brainImmersive.hub.calling");
      tone = "danger";
    } else if (table.status === "WAITING_PAYMENT") {
      message = i18n.t("brainImmersive.hub.bill");
      tone = "ok";
    } else if (meta.ready > 0) {
      message = i18n.t("brainImmersive.hub.readyToServe");
      tone = "ok";
    } else if (meta.preparing > 0) {
      message = i18n.t("brainImmersive.hub.preparing");
      tone = "warn";
    } else if (meta.orders > 0) {
      message = i18n.t("brainImmersive.hub.orderSent");
      tone = "neutral";
    }

    hubs.push({
      id,
      name,
      region: "salao",
      message,
      tone,
      progress: Math.min(1, meta.elapsedMin / 60),
    });
  }

  return { hubs, edges, tableHubId };
}

type EmbeddedSession = NonNullable<RestaurantTable["sessions"]>[number];
type EmbeddedOrder = NonNullable<EmbeddedSession["orders"]>[number];

/** Hubs de pedidos ativos (ligados a mesa de origem). */
function buildOrderHubs(tables: RestaurantTable[], tableHubId: Map<string, string>) {
  const hubs: Hub[] = [];
  const edges: Edge[] = [];
  const orderHubId = new Map<string, string>();

  const activeOrders: Array<{ tableId: string; order: EmbeddedOrder }> = [];
  for (const table of tables) {
    const session = table.sessions?.[0];
    if (!session) continue;
    for (const order of session.orders ?? []) {
      if (order.status === "DRAFT" || order.status === "CANCELLED" || order.status === "DELIVERED") continue;
      activeOrders.push({ tableId: table.id, order });
    }
  }
  activeOrders.sort((a, b) => (a.order.createdAt < b.order.createdAt ? 1 : -1));

  for (const { tableId, order } of activeOrders.slice(0, 10)) {
    const id = `order:${order.id}`;
    orderHubId.set(order.id, id);
    const items = order.items ?? [];
    const readyItems = items.filter((i) => i.status === "READY" || i.status === "DELIVERED").length;

    let message = i18n.t("brainImmersive.hub.received");
    let tone: HubTone = "neutral";
    if (order.status === "READY") {
      message = i18n.t("brainImmersive.hub.ready");
      tone = "ok";
    } else if (order.status === "PARTIALLY_READY") {
      message = i18n.t("brainImmersive.hub.partiallyReady");
      tone = "warn";
    } else if (order.status === "IN_PREPARATION") {
      message = i18n.t("brainImmersive.hub.preparing");
      tone = "warn";
    }

    hubs.push({
      id,
      name: i18n.t("brainImmersive.hub.order", { id: shortId(order.id) }),
      region: "salao",
      message,
      tone,
      progress: items.length ? readyItems / items.length : 0,
    });

    const tableHub = tableHubId.get(tableId);
    if (tableHub) edges.push({ from: tableHub, to: id });
  }

  return { hubs, edges, orderHubId };
}

/** Hubs de producao (cozinha ou bar) a partir de tickets ativos. */
function buildProductionHubs(
  tickets: KitchenTicket[],
  region: "cozinha" | "bar",
  orderHubId: Map<string, string>,
  tableHubId: Map<string, string>,
) {
  const hubs: Hub[] = [];
  const edges: Edge[] = [];

  const rows: Array<{ ticket: KitchenTicket; name: string; qty: number; elapsedMin: number; targetMin: number }> = [];
  for (const ticket of tickets) {
    if (ticket.status === "DELIVERED" || ticket.status === "CANCELLED") continue;
    const elapsedMin = Math.round(getTicketElapsedSeconds(ticket) / 60);
    for (const item of ticket.items ?? []) {
      const product = item.orderItem?.product;
      if (!product) continue;
      rows.push({
        ticket,
        name: product.name,
        qty: item.orderItem?.quantity ?? 1,
        elapsedMin,
        targetMin: product.preparationTimeMinutes ?? 12,
      });
    }
  }
  rows.sort((a, b) => b.elapsedMin - a.elapsedMin);

  for (const row of rows.slice(0, region === "cozinha" ? 10 : 8)) {
    const { ticket, name, qty, elapsedMin, targetMin } = row;
    const id = `prod:${ticket.id}:${name}`;

    let message = i18n.t("brainImmersive.hub.preparingFor", {
      minutes: elapsedMin,
    });
    let tone: HubTone = region === "bar" ? "bar" : "warn";
    if (ticket.status === "READY") {
      message = i18n.t("brainImmersive.hub.ready");
      tone = "ok";
    } else if (ticket.status === "OPEN") {
      message = i18n.t("brainImmersive.hub.queued");
      tone = "neutral";
    } else if (elapsedMin > targetMin) {
      tone = "danger";
    }

    hubs.push({
      id,
      name: qty > 1 ? `${name} x${qty}` : name,
      region,
      message,
      tone,
      progress: Math.min(1, elapsedMin / Math.max(1, targetMin)),
    });

    const tableId = ticket.order?.session?.table?.id;
    const orderHub = ticket.orderId ? orderHubId.get(ticket.orderId) : undefined;
    const tableHub = tableId ? tableHubId.get(tableId) : undefined;
    if (orderHub) edges.push({ from: orderHub, to: id });
    else if (tableHub) edges.push({ from: tableHub, to: id });
  }

  return { hubs, edges };
}

/** Hubs de caixa: contas aguardando pagamento + caixas abertos. */
function buildCaixaHubs(
  tables: RestaurantTable[],
  registers: Awaited<ReturnType<typeof api.cashRegisters>>["data"] | undefined,
  tableHubId: Map<string, string>,
) {
  const hubs: Hub[] = [];
  const edges: Edge[] = [];

  const waiting = tables
    .filter((t) => {
      const bill = t.sessions?.[0]?.bill;
      return t.status === "WAITING_PAYMENT" || bill?.status === "PAYMENT_REQUESTED" || bill?.status === "PARTIALLY_PAID";
    })
    .slice(0, 8);

  for (const table of waiting) {
    const bill = table.sessions?.[0]?.bill;
    const remaining = Math.max(0, (bill?.totalCents ?? 0) - (bill?.paidCents ?? 0));
    const elapsedMin = tableMeta(table).elapsedMin;
    const id = `bill:${table.id}`;
    hubs.push({
      id,
      name: formatCurrency(remaining),
      region: "caixa",
      message: i18n.t("brainImmersive.hub.awaitingFor", { minutes: elapsedMin }),
      tone: elapsedMin > 10 ? "danger" : "warn",
      progress: Math.min(1, elapsedMin / 20),
    });
    const tableHub = tableHubId.get(table.id);
    if (tableHub) edges.push({ from: tableHub, to: id });
  }

  for (const summary of (registers ?? []).slice(0, 3)) {
    const reg = summary.cashRegister;
    hubs.push({
      id: `register:${reg.id}`,
      name: reg.name || i18n.t("brainImmersive.hub.register"),
      region: "caixa",
      message: formatCurrency(summary.cash.expectedCashCents),
      tone: "neutral",
      progress: 0.6,
    });
  }

  return { hubs, edges };
}

/** Hubs de estoque: ingredientes em baixa ou zerados. */
function buildEstoqueHubs(ingredients: Awaited<ReturnType<typeof api.ingredients>>["data"] | undefined) {
  const hubs: Hub[] = [];
  for (const ingredient of (ingredients ?? []).slice(0, 8)) {
    hubs.push({
      id: `stock:${ingredient.id}`,
      name: ingredient.name,
      region: "estoque",
      message:
        ingredient.stockStatus === "OUT"
          ? i18n.t("brainImmersive.hub.outOfStock")
          : i18n.t("brainImmersive.hub.lowStock", {
              stock: `${ingredient.currentStock}${ingredient.unit.toLowerCase()}`,
            }),
      tone: ingredient.stockStatus === "OUT" ? "danger" : "warn",
      progress: ingredient.minimumStock > 0 ? Math.min(1, ingredient.currentStock / ingredient.minimumStock) : 0,
    });
  }
  return { hubs };
}

/** Hubs de reservas proximas (ligadas a mesa quando ja atribuida). */
function buildReservasHubs(
  reservations: Awaited<ReturnType<typeof api.reservations>> | undefined,
  tableHubId: Map<string, string>,
) {
  const hubs: Hub[] = [];
  const edges: Edge[] = [];
  const now = Date.now();
  const upcoming = (reservations ?? [])
    .filter((r) => r.status === "PENDING" || r.status === "CONFIRMED" || r.status === "SEATED")
    .filter((r) => {
      const startsAt = new Date(r.startsAt).getTime();
      return startsAt > now - 30 * 60000 && startsAt < now + 4 * 3600000;
    })
    .sort((a, b) => (a.startsAt < b.startsAt ? -1 : 1))
    .slice(0, 8);

  for (const r of upcoming) {
    const id = `reservation:${r.id}`;
    hubs.push({
      id,
      name: r.name || i18n.t("brainImmersive.hub.reservation"),
      region: "reservas",
      message: `${formatTime(r.startsAt)} · ${i18n.t("brainImmersive.hub.seats", { count: r.partySize })}`,
      tone: r.status === "SEATED" ? "ok" : r.status === "CONFIRMED" ? "neutral" : "warn",
      progress: 0.5,
    });
    const tableHub = r.tableId ? tableHubId.get(r.tableId) : undefined;
    if (tableHub) edges.push({ from: id, to: tableHub });
  }

  return { hubs, edges };
}

/**
 * Hubs da regiao PREVISAO (Fase 8-A): a linha do tempo da ocupacao prevista.
 * Cada janela vira uma ilha encadeada (+30 → +60 → +90 → +120); quando a
 * previsao diz que o salao lota, nasce um hub de alerta no fim da linha.
 */
function buildForecastHubs(forecast: BrainOccupancyForecast | null | undefined) {
  const hubs: Hub[] = [];
  const edges: Edge[] = [];
  if (!forecast || forecast.totalTables === 0) return { hubs, edges };

  let previous: string | null = null;
  for (const window of forecast.windows) {
    const id = `forecast:${window.atMin}`;
    const free = window.expectedFree;
    hubs.push({
      id,
      name: `+${window.atMin}min`,
      region: "previsao",
      message: `${i18n.t("brainImmersive.hub.windowOccupancy", { active: window.expectedActive, total: forecast.totalTables })} · ${i18n.t("brainImmersive.hub.freeTables", { count: free })}`,
      tone: free <= 1 ? "danger" : free <= 3 ? "warn" : "neutral",
      progress: Math.min(1, window.expectedActive / forecast.totalTables),
    });
    if (previous) edges.push({ from: previous, to: id });
    previous = id;
  }

  if (forecast.fillsInMin !== null) {
    const id = "forecast:fill";
    hubs.push({
      id,
      name: i18n.t("brainImmersive.hub.fillsIn", {
        minutes: forecast.fillsInMin,
      }),
      region: "previsao",
      message: `${i18n.t("brainImmersive.hub.tablesFreeBefore", { count: forecast.freeingBeforeFill })} · ${i18n.t("brainImmersive.hub.confidencePct", { pct: Math.round(forecast.confidence * 100) })}`,
      tone: "danger",
      progress: 1,
    });
    if (previous) edges.push({ from: previous, to: id });
  }

  return { hubs, edges };
}

/** Hubs de CARDAPIO (Degrau 4): os pratos que a engenharia de menu destaca.
 *  Mapa guarda so chaves i18n (nada acentado avaliado em tempo de import). */
const MENU_CLASS_KEY: Record<string, string> = {
  star: "brainImmersive.menuClass.star",
  plowhorse: "brainImmersive.menuClass.plowhorse",
  puzzle: "brainImmersive.menuClass.puzzle",
  dog: "brainImmersive.menuClass.dog",
  unknown: "brainImmersive.menuClass.unknown",
};
function buildMenuHubs(matrix: MenuMatrix | null | undefined) {
  const hubs: Hub[] = [];
  if (!matrix || matrix.itemsSampled === 0) return { hubs };
  const toneOf = (c: string): HubTone =>
    c === "star" ? "ok" : c === "plowhorse" ? "warn" : c === "dog" ? "danger" : "neutral";

  const notable = matrix.items.filter(
    (i) =>
      i.hasCost &&
      (i.classification === "dog" || i.classification === "plowhorse" || i.classification === "puzzle"),
  );
  const stars = matrix.items.filter((i) => i.classification === "star");
  const seen = new Set<string>();
  for (const i of [...stars.slice(0, 3), ...notable.slice(0, 5)]) {
    if (seen.has(i.productId)) continue;
    seen.add(i.productId);
    hubs.push({
      id: `menu:${i.productId}`,
      name: i.name,
      region: "cardapio",
      message:
        i18n.t(MENU_CLASS_KEY[i.classification] ?? "brainImmersive.menuClass.unknown") +
        (i.hasCost && i.marginPct != null
          ? ` · ${i18n.t("brainImmersive.hub.marginPct", { pct: Math.round(i.marginPct * 100) })}`
          : ""),
      tone: toneOf(i.classification),
      progress: Math.min(1, i.popularityShare * 5),
    });
  }
  return { hubs };
}

/** Hubs de ESTOQUE — o veredito de RUPTURA da IA (Degrau 4), no organismo. */
function buildStockRiskHubs(forecast: StockForecast | null | undefined) {
  const hubs: Hub[] = [];
  if (!forecast) return { hubs };
  for (const i of forecast.items.filter((x) => x.risk !== "ok").slice(0, 6)) {
    hubs.push({
      id: `srisk:${i.ingredientId}`,
      name: i.name,
      region: "estoque",
      message:
        i.risk === "rupture"
          ? i.daysOfStock != null
            ? i18n.t("brainImmersive.hub.rupture", {
                days: i.daysOfStock.toFixed(1),
              })
            : i18n.t("brainImmersive.hub.belowMinimum")
          : i18n.t("brainImmersive.hub.watch"),
      tone: i.risk === "rupture" ? "danger" : "warn",
      progress: i.daysOfStock != null ? Math.min(1, i.daysOfStock / 7) : 0.3,
    });
  }
  return { hubs };
}

/** Leitura viva da INTELIGENCIA da Sinapse (tudo o que ela aprendeu/mediu) —
 *  o HUD de dados dentro do "Entrar no Cerebro". */
export type ImmersiveIntel = {
  impact: {
    realizedMinutes: number;
    realizedCents: number;
    hitRate: number | null;
    resolved: number;
    observed: number;
    windowDays: number;
  } | null;
  arms: Array<{ label: string; bucket: string; rate: number; sample: number }>;
  confidence: number | null;
  hypotheses: number;
  nudges: number;
  memorySize: number | null;
  fillsInMin: number | null;
  acceptanceRate: number | null;
  autonomy: Array<{
    label: string;
    level: string;
    levelLabel: string;
    merit: number;
    direction: "up" | "down" | "hold";
    stepIndex: number;
  }>;
  delivery: {
    pending: number;
    dispatched: number;
    routeKm: number;
    optimizedStops: number;
  } | null;
};

export type ImmersiveUniverse = {
  regions: Region[];
  hubs: Hub[];
  edges: Edge[];
  orbs: ImmersiveOrb[];
  thoughts: string[];
  intel: ImmersiveIntel;
  isLoading: boolean;
};

const AUTONOMY_ORDER = ["observe", "suggest", "assist", "confirm", "auto"];

// Mapas guardam so chaves i18n (nada acentado avaliado em tempo de import).
const CREDIT_KIND_KEY: Record<string, string> = {
  table: "brainImmersive.creditKind.table",
  stock: "brainImmersive.creditKind.stock",
  menu: "brainImmersive.creditKind.menu",
  forecast: "brainImmersive.creditKind.forecast",
  pattern: "brainImmersive.creditKind.pattern",
  load: "brainImmersive.creditKind.load",
  deadline: "brainImmersive.creditKind.deadline",
  rank: "brainImmersive.creditKind.rank",
  salon: "brainImmersive.creditKind.salon",
  customer: "brainImmersive.creditKind.customer",
};
const CREDIT_BUCKET_KEY: Record<string, string> = {
  manha: "brainImmersive.creditBucket.manha",
  almoco: "brainImmersive.creditBucket.almoco",
  tarde: "brainImmersive.creditBucket.tarde",
  jantar: "brainImmersive.creditBucket.jantar",
  noite: "brainImmersive.creditBucket.noite",
};

export function useImmersiveUniverse(
  token: string | null,
  enabled: boolean,
  brain: BrainState | null,
  briefing: AssistantBriefing | null,
  realtimeActive = false,
): ImmersiveUniverse {
  const { user } = useAuth();
  const permissions = user?.permissions ?? [];
  const has = (perm: string) => permissions.includes(perm);

  // Com socket ativo, a invalidacao por evento manda; polling e so fallback.
  const poll = (ms: number) => (enabled ? (realtimeActive ? false : ms) : false);

  const tablesQuery = useQuery({
    queryKey: ["tables"],
    queryFn: () => api.tables(token as string),
    enabled: Boolean(token && enabled && has("table.view")),
    refetchInterval: poll(4_000),
  });
  const kitchenQuery = useQuery({
    queryKey: ["kitchen", "tickets"],
    queryFn: () => api.kitchenTickets(token as string),
    enabled: Boolean(token && enabled && has("kitchen.queue.view")),
    refetchInterval: poll(4_000),
  });
  const barQuery = useQuery({
    queryKey: ["bar", "tickets"],
    queryFn: () => api.barTickets(token as string),
    enabled: Boolean(token && enabled && has("bar.queue.view")),
    refetchInterval: poll(4_000),
  });
  const registersQuery = useQuery({
    queryKey: ["cash-registers", "open"],
    queryFn: () => api.cashRegisters(token as string, { status: "OPEN", limit: 5 }),
    enabled: Boolean(token && enabled && has("cash_register.view")),
    refetchInterval: poll(8_000),
  });
  const ingredientsQuery = useQuery({
    queryKey: ["ingredients", "low-stock"],
    queryFn: () => api.ingredients(token as string, { lowStock: true, sort: "low-stock", limit: 5 }),
    enabled: Boolean(token && enabled && has("inventory.view")),
    refetchInterval: poll(15_000),
  });
  const reservationsQuery = useQuery({
    queryKey: ["reservations", "immersive"],
    queryFn: () => api.reservations(token as string),
    enabled: Boolean(token && enabled && (has("reservation.view") || has("reservation.manage"))),
    refetchInterval: poll(15_000),
  });
  const revenueQuery = useQuery({
    queryKey: ["report", "overview", "today-immersive"],
    queryFn: () => api.reportOverview(token as string, { from: localDate(new Date()), to: localDate(new Date()) }),
    enabled: Boolean(token && enabled && has("report.view")),
    refetchInterval: enabled ? 30_000 : false,
  });
  // Fase 8: previsao de ocupacao + acoes executaveis dentro do cerebro.
  const forecastQuery = useQuery({
    queryKey: ["brain", "forecast"],
    queryFn: () => api.brainForecast(token as string),
    enabled: Boolean(token && enabled && has("report.view")),
    refetchInterval: poll(60_000),
    staleTime: 60_000,
  });
  const actionRecsQuery = useQuery({
    queryKey: ["assistant", "recommendations"],
    queryFn: () => api.assistantRecommendations(token as string),
    enabled: Boolean(token && enabled && has("report.view")),
    refetchInterval: poll(30_000),
    staleTime: 20_000,
  });
  // Degrau 4/5 dentro do cerebro: cardapio, estoque (ruptura) e o resumo do dia.
  const menuQuery = useQuery({
    queryKey: ["brain", "menu"],
    queryFn: () => api.brainMenu(token as string),
    enabled: Boolean(token && enabled && has("report.view")),
    staleTime: 10 * 60_000,
  });
  const stockRiskQuery = useQuery({
    queryKey: ["brain", "stock"],
    queryFn: () => api.brainStock(token as string),
    enabled: Boolean(token && enabled && has("report.view")),
    staleTime: 10 * 60_000,
  });
  const dailyQuery = useQuery({
    queryKey: ["brain", "daily"],
    queryFn: () => api.brainDaily(token as string),
    enabled: Boolean(token && enabled && has("report.view")),
    staleTime: 15 * 60_000,
  });
  // Fase 9: o que a memoria recorda agora (entra no raciocinio do organismo).
  const recallQuery = useQuery({
    queryKey: ["brain", "recall"],
    queryFn: () => api.brainRecall(token as string),
    enabled: Boolean(token && enabled && has("report.view")),
    staleTime: 60_000,
  });
  // Fase 9 (Salto 4): a autoavaliacao (o cerebro sabendo o que nao sabe).
  const metacognitionQuery = useQuery({
    queryKey: ["brain", "metacognition"],
    queryFn: () => api.brainMetacognition(token as string),
    enabled: Boolean(token && enabled && has("report.view")),
    staleTime: 5 * 60_000,
  });
  // Padroes observacionais encontrados durante a consolidacao.
  const hypothesesQuery = useQuery({
    queryKey: ["brain", "hypotheses"],
    queryFn: () => api.brainHypotheses(token as string),
    enabled: Boolean(token && enabled && has("report.view")),
    staleTime: 5 * 60_000,
  });
  // Fase 9 (Salto 3): a iniciativa — quando a IA resolve te chamar.
  const initiativeQuery = useQuery({
    queryKey: ["brain", "initiative"],
    queryFn: () => api.brainInitiative(token as string),
    enabled: Boolean(token && enabled && has("report.view")),
    staleTime: 30_000,
  });
  // Passo 3: impacto economico medido (quanto a Sinapse poupou).
  const economicsQuery = useQuery({
    queryKey: ["brain", "economics"],
    queryFn: () => api.brainEconomics(token as string),
    enabled: Boolean(token && enabled && has("report.view")),
    staleTime: 5 * 60_000,
  });
  // Passo 2: credito aprendido por tipo × contexto (o que funciona).
  const learningQuery = useQuery({
    queryKey: ["brain", "learning"],
    queryFn: () => api.brainLearning(token as string),
    enabled: Boolean(token && enabled && has("report.view")),
    staleTime: 5 * 60_000,
  });
  // Escada de autonomia por merito (a IA sobe/desce sozinha).
  const autonomyQuery = useQuery({
    queryKey: ["brain", "autonomy"],
    queryFn: () => api.brainAutonomy(token as string),
    enabled: Boolean(token && enabled && has("report.view")),
    staleTime: 5 * 60_000,
  });
  // Rotas & Entregas: a IA roteiriza o delivery no mundo real.
  const deliveryQuery = useQuery({
    queryKey: ["delivery", "overview"],
    queryFn: () => api.deliveryOverview(token as string),
    enabled: Boolean(token && enabled && has("report.view")),
    staleTime: 60_000,
  });

  return useMemo(() => {
    const tables = tablesQuery.data ?? [];
    const { hubs: tableHubs, tableHubId } = buildTableHubs(tables);
    const { hubs: orderHubs, edges: orderEdges, orderHubId } = buildOrderHubs(tables, tableHubId);
    const { hubs: kitchenHubs, edges: kitchenEdges } = buildProductionHubs(
      kitchenQuery.data ?? [],
      "cozinha",
      orderHubId,
      tableHubId,
    );
    const { hubs: barHubs, edges: barEdges } = buildProductionHubs(
      barQuery.data ?? [],
      "bar",
      orderHubId,
      tableHubId,
    );
    const { hubs: caixaHubs, edges: caixaEdges } = buildCaixaHubs(
      tables,
      registersQuery.data?.data,
      tableHubId,
    );
    const { hubs: estoqueHubs } = buildEstoqueHubs(ingredientsQuery.data?.data);
    const { hubs: reservasHubs, edges: reservasEdges } = buildReservasHubs(
      reservationsQuery.data,
      tableHubId,
    );
    const { hubs: forecastHubs, edges: forecastEdges } = buildForecastHubs(
      forecastQuery.data,
    );
    const { hubs: menuHubs } = buildMenuHubs(menuQuery.data);
    const { hubs: stockRiskHubs } = buildStockRiskHubs(stockRiskQuery.data);

    const hubs = [
      ...tableHubs,
      ...orderHubs,
      ...kitchenHubs,
      ...barHubs,
      ...caixaHubs,
      ...estoqueHubs,
      ...stockRiskHubs,
      ...reservasHubs,
      ...forecastHubs,
      ...menuHubs,
    ];
    const edges = [...orderEdges, ...kitchenEdges, ...barEdges, ...caixaEdges, ...reservasEdges, ...forecastEdges];

    const stageCount = (id: string) => brain?.stages.find((s) => s.id === id)?.count ?? 0;
    const pulse = salonPulse(tables);
    const grossCents = revenueQuery.data?.sales.grossSalesCents ?? 0;

    const pendingActions: AiRecommendationAction[] = actionRecsQuery.data ?? [];
    const forecast = forecastQuery.data ?? null;
    const daily: DailySummary | null = dailyQuery.data ?? null;
    const menu: MenuMatrix | null = menuQuery.data ?? null;
    const stockRisk: StockForecast | null = stockRiskQuery.data ?? null;

    const orbs: ImmersiveOrb[] = [
      { key: "mesas", label: i18n.t("brainImmersive.orbs.tables"), value: stageCount("mesas") || pulse.occupied + pulse.service + pulse.payment, unit: "", color: "#9fb0c4" },
      { key: "pedidos", label: i18n.t("brainImmersive.orbs.orders"), value: stageCount("pedidos"), unit: "", color: "#9fb0c4" },
      { key: "carga", label: i18n.t("brainImmersive.orbs.kitchen"), value: Math.min(100, stageCount("cozinha") * 12 + stageCount("prontos") * 6), unit: "%", color: "#ffcf72" },
      { key: "pag", label: i18n.t("brainImmersive.orbs.payment"), value: stageCount("contas"), unit: "", color: "#9fb0c4" },
      { key: "fat", label: i18n.t("brainImmersive.orbs.revenue"), value: Math.round(grossCents / 100) / 10, unit: "k", color: "#5fe6a6" },
      // Fase 8-C: quantas acoes executaveis o cerebro tem prontas agora.
      { key: "acoes", label: i18n.t("brainImmersive.orbs.oneClickActions"), value: pendingActions.length, unit: "", color: "#8f9dff" },
      // Fase 8-A: livres previstas em +60min (o futuro no HUD).
      ...(forecast && forecast.windows.length >= 2
        ? [{
            key: "prev60",
            label: i18n.t("brainImmersive.orbs.freeIn60"),
            value: forecast.windows[1].expectedFree,
            unit: "",
            color: "#6fd8e6",
          }]
        : []),
      // Degrau 5: o cerebro medindo a si mesmo — decisoes que tomou hoje.
      ...(daily
        ? [{ key: "ia-dia", label: i18n.t("brainImmersive.orbs.aiDecisionsToday"), value: daily.ai.decisions, unit: "", color: "#8f9dff" }]
        : []),
      // Degrau 4: pratos em risco no cardapio (cavalo/abacaxi).
      ...(menu && menu.itemsSampled > 0
        ? [{
            key: "menu-risco",
            label: i18n.t("brainImmersive.orbs.dishesToReview"),
            value: menu.byClass.plowhorse + menu.byClass.dog,
            unit: "",
            color: "#ff9db0",
          }]
        : []),
    ];

    const actionThoughts = pendingActions.map((action) =>
      i18n.t("brainImmersive.thoughts.actionReady", {
        title: action.title,
        description: action.description,
      }),
    );
    const forecastThought =
      forecast && forecast.fillsInMin !== null
        ? [
            i18n.t("brainImmersive.thoughts.forecastFill", {
              minutes: forecast.fillsInMin,
              count: forecast.freeingBeforeFill,
            }),
          ]
        : [];
    const baseThoughts =
      briefing?.recommendations.length
        ? briefing.recommendations.map((r) => r.text)
        : [
            pulse.total > 0
              ? i18n.t("brainImmersive.thoughts.occupancy", {
                  pct: pulse.occupancyPct,
                  guests: pulse.guests,
                })
              : i18n.t("brainImmersive.thoughts.noTables"),
            pulse.kitchenLoad > 0 || pulse.barReady > 0
              ? i18n.t("brainImmersive.thoughts.production", {
                  preparing: i18n.t("brainImmersive.thoughts.productionPreparing", { count: pulse.kitchenLoad }),
                  ready: i18n.t("brainImmersive.thoughts.productionReady", { count: pulse.barReady }),
                })
              : i18n.t("brainImmersive.thoughts.idleProduction"),
          ];
    // Degrau 4/5: a inteligencia estrategica tambem "pensa" no organismo.
    const stockThought =
      stockRisk && stockRisk.atRisk > 0
        ? [i18n.t("brainImmersive.thoughts.stockRisk", { count: stockRisk.atRisk })]
        : [];
    const menuThought =
      menu && menu.itemsSampled > 0 && menu.byClass.plowhorse + menu.byClass.dog > 0
        ? [
            i18n.t("brainImmersive.thoughts.menuSummary", {
              stars: i18n.t("brainImmersive.thoughts.menuStars", { count: menu.byClass.star }),
              plowhorses: i18n.t("brainImmersive.thoughts.menuPlowhorses", { count: menu.byClass.plowhorse }),
              dogs: i18n.t("brainImmersive.thoughts.menuDogs", { count: menu.byClass.dog }),
            }),
          ]
        : [];
    const dailyThought =
      daily && daily.narrative
        ? [i18n.t("brainImmersive.thoughts.dailySummary", { narrative: daily.narrative })]
        : [];

    // Fase 9: a memoria "acende" — o caso passado que a situacao atual evoca.
    const recalled: RankedEpisode[] = recallQuery.data ?? [];
    const recallThought = recalled.length
      ? [
          i18n.t("brainImmersive.thoughts.recall", {
            date: new Date(recalled[0].episode.at).toLocaleDateString("pt-BR"),
            similarity: Math.round(recalled[0].similarity * 100),
            note: recalled[0].episode.context.note,
          }),
        ]
      : [];

    // Fase 9 (Salto 4): a IA admitindo o que sabe e o que nao sabe.
    const meta: SelfAssessment | null = metacognitionQuery.data ?? null;
    const metaThought = meta?.headline
      ? [i18n.t("brainImmersive.thoughts.selfAssessment", { headline: meta.headline })]
      : [];

    // Padrao observacional recorrente detectado durante a consolidacao.
    const hypotheses: HypothesisSet | null = hypothesesQuery.data ?? null;
    const topHypothesis = (hypotheses?.items ?? [])
      .filter((h) => h.status === "recurring")
      .sort((a, b) => b.signalStrength - a.signalStrength)[0];
    const hypothesisThought = topHypothesis
      ? [i18n.t("brainImmersive.thoughts.sleepDiscovery", { statement: topHypothesis.statement })]
      : [];

    // Fase 9 (Salto 3): a IA tomando a iniciativa — vem antes de tudo (ela te chama).
    const topNudge = initiativeQuery.data?.nudges?.[0];
    const initiativeThought = topNudge
      ? [
          i18n.t("brainImmersive.thoughts.initiative", {
            title: topNudge.title,
            message: topNudge.message,
          }),
        ]
      : [];

    const thoughts = [
      ...initiativeThought,
      ...recallThought,
      ...metaThought,
      ...hypothesisThought,
      ...actionThoughts,
      ...forecastThought,
      ...stockThought,
      ...menuThought,
      ...baseThoughts,
      ...dailyThought,
    ];

    // HUD de inteligencia: TUDO que a Sinapse aprendeu/mediu, com dado real.
    const eco: EconomicsImpact | null = economicsQuery.data ?? null;
    const learnedArms: LearningArm[] = learningQuery.data ?? [];
    const intel: ImmersiveIntel = {
      impact:
        eco && eco.observed > 0
          ? {
              realizedMinutes: eco.realizedMinutes,
              realizedCents: eco.realizedCents,
              hitRate: eco.hitRate,
              resolved: eco.resolved,
              observed: eco.observed,
              windowDays: eco.windowDays,
            }
          : null,
      arms: [...learnedArms]
        .sort((a, b) => b.sample - a.sample || b.rate - a.rate)
        .slice(0, 4)
        .map((a) => ({
          label: CREDIT_KIND_KEY[a.kind] ? i18n.t(CREDIT_KIND_KEY[a.kind]) : a.kind,
          bucket: CREDIT_BUCKET_KEY[a.bucket] ? i18n.t(CREDIT_BUCKET_KEY[a.bucket]) : a.bucket,
          rate: a.rate,
          sample: a.sample,
        })),
      confidence: meta?.overallConfidence ?? null,
      hypotheses: (hypotheses?.items ?? []).filter((h) => h.status === "recurring").length,
      nudges: initiativeQuery.data?.nudges?.length ?? 0,
      memorySize: null,
      fillsInMin: forecast && forecast.fillsInMin !== null ? forecast.fillsInMin : null,
      acceptanceRate: null,
      autonomy: (((autonomyQuery.data as AutonomyLadder | undefined)?.rungs) ?? []).map((r) => ({
        label: r.label,
        level: r.level,
        levelLabel: r.levelLabel,
        merit: r.merit,
        direction: r.direction,
        stepIndex: Math.max(0, AUTONOMY_ORDER.indexOf(r.level)),
      })),
      delivery: deliveryQuery.data
        ? {
            pending: deliveryQuery.data.stats.pending,
            dispatched: deliveryQuery.data.stats.dispatched,
            routeKm:
              Math.round(
                (deliveryQuery.data.intel.routes.reduce((s, r) => s + r.totalMeters, 0) / 1000) * 10,
              ) / 10,
            optimizedStops: deliveryQuery.data.intel.routes.reduce((s, r) => s + r.order.length, 0),
          }
        : null,
    };

    const isLoading =
      enabled &&
      (tablesQuery.isLoading || kitchenQuery.isLoading || barQuery.isLoading);

    return { regions: buildRegions(), hubs, edges, orbs, thoughts, intel, isLoading };
  }, [
    tablesQuery.data,
    tablesQuery.isLoading,
    kitchenQuery.data,
    kitchenQuery.isLoading,
    barQuery.data,
    barQuery.isLoading,
    registersQuery.data,
    ingredientsQuery.data,
    reservationsQuery.data,
    revenueQuery.data,
    forecastQuery.data,
    actionRecsQuery.data,
    menuQuery.data,
    stockRiskQuery.data,
    dailyQuery.data,
    recallQuery.data,
    metacognitionQuery.data,
    hypothesesQuery.data,
    initiativeQuery.data,
    economicsQuery.data,
    learningQuery.data,
    autonomyQuery.data,
    deliveryQuery.data,
    brain,
    briefing,
    enabled,
  ]);
}
