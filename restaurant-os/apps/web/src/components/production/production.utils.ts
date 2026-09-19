import { operatorErrorMessage } from "../../lib/operator-error";
import { ApiError, type KitchenTicket } from "../../lib/api";
import i18n from "../../i18n";
import {
  passReleaseConcludes,
  ticketPassRelease,
} from "../../kds/kds-pass-release";
import type {
  ActiveProductionStatus,
  ProductionMetricsData,
  ProductionPressure,
  ProductionSortMode,
  ProductionStatusFilter,
  ProductionTicketAction,
  ProductionTicketGroup,
  ProductionViewMode,
  TicketAgeTone,
} from "./production.types";

/** Assinatura minima de traducao aceita pelos helpers (t do react-i18next). */
export type Translator = (
  key: string,
  options?: Record<string, unknown>,
) => string;

export const ACTIVE_PRODUCTION_STATUSES: ActiveProductionStatus[] = [
  "OPEN",
  "IN_PREPARATION",
  "READY",
];

const productionStatusKey: Record<string, string> = {
  OPEN: "kds.metrics.open",
  IN_PREPARATION: "kds.metrics.preparing",
  READY: "kds.metrics.ready",
  DELIVERED: "kds.panel.delivered",
};

export function productionStatusLabel(t: Translator, status: string): string {
  const key = productionStatusKey[status];
  return key ? t(key) : status;
}

export function getActiveTickets(
  tickets: KitchenTicket[],
  includeDelivered = false,
) {
  return tickets.filter(
    (ticket) =>
      ACTIVE_PRODUCTION_STATUSES.includes(
        ticket.status as ActiveProductionStatus,
      ) ||
      (includeDelivered && ticket.status === "DELIVERED"),
  );
}

export function getTicketElapsedMinutes(
  ticket: Pick<KitchenTicket, "createdAt">,
  now = Date.now(),
) {
  return Math.max(
    0,
    Math.floor((now - new Date(ticket.createdAt).getTime()) / 60000),
  );
}

/** Limiares (min) de atraso/critico — vem das Configuracoes → Producao. */
export const DEFAULT_LATE_MINUTES = 10;
export const DEFAULT_CRITICAL_MINUTES = 20;

export function getTicketAgeTone(
  ticket: Pick<KitchenTicket, "createdAt">,
  now = Date.now(),
  lateMinutes = DEFAULT_LATE_MINUTES,
  criticalMinutes = DEFAULT_CRITICAL_MINUTES,
): TicketAgeTone {
  const elapsed = getTicketElapsedMinutes(ticket, now);

  if (elapsed >= criticalMinutes) return "late";
  if (elapsed >= lateMinutes) return "attention";
  return "normal";
}

export function isTicketLate(
  ticket: Pick<KitchenTicket, "createdAt">,
  now = Date.now(),
  lateMinutes = DEFAULT_LATE_MINUTES,
) {
  return getTicketElapsedMinutes(ticket, now) >= lateMinutes;
}

/** Tempo de preparo esperado do ticket = maior prep time (cardapio) dos itens. */
export function getTicketPrepMinutes(
  ticket: KitchenTicket,
  fallback = DEFAULT_LATE_MINUTES,
): number {
  const times = (ticket.items ?? [])
    .map((item) => item.orderItem?.product?.preparationTimeMinutes)
    .filter((n): n is number => typeof n === "number" && n > 0);
  if (times.length === 0) return fallback;
  return Math.max(...times);
}

/** Inicio da contagem: quando o preparo comecou (ou criacao, como fallback). */
export function getTicketStartedAt(ticket: KitchenTicket): string {
  return ticket.startedAt ?? ticket.createdAt;
}

/** Segundos decorridos desde o inicio do preparo. */
export function getTicketElapsedSeconds(
  ticket: KitchenTicket,
  now = Date.now(),
): number {
  const started = new Date(getTicketStartedAt(ticket)).getTime();
  return Math.max(0, Math.floor((now - started) / 1000));
}

/** "mm:ss" a partir de segundos. */
export function formatClock(totalSeconds: number): string {
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function getPrimaryTicketAction(
  t: Translator,
  ticket: KitchenTicket,
): { id: ProductionTicketAction; label: string } | null {
  if (ticket.status === "OPEN") {
    return { id: "start", label: t("kds.actions.start") };
  }

  if (ticket.status === "IN_PREPARATION") {
    return { id: "ready", label: t("kds.actions.ready") };
  }

  if (ticket.status === "READY") {
    // Pedido de canal para em PRONTO no passe (homologacao do iFood,
    // 11/09/2026): a mesma regra do KDS, em `kds-pass-release.ts`.
    return passReleaseConcludes(ticketPassRelease(ticket))
      ? { id: "deliver", label: t("kds.actions.deliver") }
      : null;
  }

  return null;
}

export function filterProductionTickets(
  tickets: KitchenTicket[],
  selectedStatus: ProductionStatusFilter,
  selectedStationId: string,
  now = Date.now(),
  lateMinutes = DEFAULT_LATE_MINUTES,
  includeDelivered = false,
) {
  return getActiveTickets(tickets, includeDelivered).filter((ticket) => {
    if (selectedStatus === "LATE") {
      if (!isTicketOverdue(ticket, now, lateMinutes)) return false;
    } else if (selectedStatus !== "ALL" && ticket.status !== selectedStatus) {
      return false;
    }

    if (
      selectedStationId !== "ALL" &&
      ticket.kitchenStationId !== selectedStationId
    ) {
      return false;
    }

    return true;
  });
}

export function sortProductionTickets(
  tickets: KitchenTicket[],
  sortMode: ProductionSortMode,
  locale: string,
) {
  return [...tickets].sort((a, b) => {
    if (sortMode === "priority") {
      const priorityDiff = b.priority - a.priority;
      if (priorityDiff !== 0) return priorityDiff;
    }

    if (sortMode === "table") {
      const tableDiff = getTableLabel(a).localeCompare(
        getTableLabel(b),
        locale,
        {
          numeric: true,
        },
      );
      if (tableDiff !== 0) return tableDiff;
    }

    return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
  });
}

export function getProductionGroups(
  t: Translator,
  tickets: KitchenTicket[],
  viewMode: ProductionViewMode,
  selectedStatus: ProductionStatusFilter,
  locale: string,
): ProductionTicketGroup[] {
  if (viewMode === "station") {
    const grouped = new Map<string, ProductionTicketGroup>();

    for (const ticket of tickets) {
      const id = ticket.kitchenStationId || "without-station";
      const current = grouped.get(id) ?? {
        id,
        title: ticket.kitchenStation?.name ?? t("kds.ticket.noStation"),
        tickets: [],
      };

      current.tickets.push(ticket);
      grouped.set(id, current);
    }

    return [...grouped.values()].sort((a, b) =>
      a.title.localeCompare(b.title, locale),
    );
  }

  // "LATE" nao e um status real: mostra as colunas normais (ja filtradas).
  const statuses =
    selectedStatus === "ALL" || selectedStatus === "LATE"
      ? ACTIVE_PRODUCTION_STATUSES
      : [selectedStatus];

  return statuses.map((status) => ({
    id: status,
    title: productionStatusLabel(t, status),
    status,
    tickets: tickets.filter((ticket) => ticket.status === status),
  }));
}

export function getProductionMetrics(
  tickets: KitchenTicket[],
  now = Date.now(),
  lateMinutes = DEFAULT_LATE_MINUTES,
  includeDelivered = false,
): ProductionMetricsData {
  const active = getActiveTickets(tickets, includeDelivered);
  const totalMinutes = active.reduce(
    (total, ticket) => total + getTicketElapsedMinutes(ticket, now),
    0,
  );
  const late = active.filter((ticket) =>
    isTicketOverdue(ticket, now, lateMinutes),
  ).length;
  const averageMinutes =
    active.length > 0 ? Math.round(totalMinutes / active.length) : 0;

  // Pressao operacional: combina fila ativa, atrasados e tempo medio (0..1).
  const queueLoad = Math.min(active.length / 12, 1);
  const lateLoad = Math.min(late / 4, 1);
  const timeLoad = Math.min(averageMinutes / 25, 1);
  const pressureScore = Math.min(
    1,
    queueLoad * 0.4 + lateLoad * 0.4 + timeLoad * 0.2,
  );
  const pressure: ProductionPressure =
    late >= 3 || active.length >= 12
      ? "critical"
      : late >= 1 || active.length >= 8
        ? "high"
        : active.length >= 3
          ? "medium"
          : "low";

  return {
    open: active.filter((ticket) => ticket.status === "OPEN").length,
    preparing: active.filter((ticket) => ticket.status === "IN_PREPARATION")
      .length,
    ready: active.filter((ticket) => ticket.status === "READY").length,
    late,
    averageMinutes,
    active: active.length,
    pressure,
    pressureScore,
  };
}

/** Ticket passou do tempo de preparo do cardapio (e ainda nao esta pronto). */
export function isTicketOverdue(
  ticket: KitchenTicket,
  now = Date.now(),
  lateMinutes = DEFAULT_LATE_MINUTES,
): boolean {
  if (ticket.status !== "OPEN" && ticket.status !== "IN_PREPARATION") {
    return false;
  }
  return (
    getTicketElapsedSeconds(ticket, now) >=
    getTicketPrepMinutes(ticket, lateMinutes) * 60
  );
}

// Usa i18n.t internamente: ha chamadores fora de components/production
// (ex.: components/brain) que dependem desta assinatura sem `t`.
export function getTableLabel(ticket: KitchenTicket) {
  const table = ticket.order?.session?.table;
  const order = ticket.order;

  if (order?.channel === "DELIVERY") {
    const label = i18n.t("kds.table.delivery");
    return order.customerName ? `${label} · ${order.customerName}` : label;
  }
  if (order?.channel === "TAKEAWAY") {
    const label = i18n.t("kds.table.takeaway");
    return order.customerName ? `${label} · ${order.customerName}` : label;
  }
  if (order?.channel === "COUNTER") {
    const label = i18n.t("kds.table.counter");
    return order.customerName ? `${label} · ${order.customerName}` : label;
  }

  return (
    table?.name ||
    (table?.code
      ? i18n.t("kds.table.code", { code: table.code })
      : i18n.t("kds.table.none"))
  );
}

export function getProductionStations(
  t: Translator,
  tickets: KitchenTicket[],
  locale: string,
) {
  const stations = new Map<string, string>();

  for (const ticket of tickets) {
    if (ticket.kitchenStationId) {
      stations.set(
        ticket.kitchenStationId,
        ticket.kitchenStation?.name ?? t("kds.ticket.noStation"),
      );
    }
  }

  return [...stations.entries()]
    .map(([id, name]) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name, locale));
}

export function shortProductionId(value: string) {
  return value.slice(-6).toUpperCase();
}

/** `code` do corpo da recusa do servidor, quando ele mandou um. */
function serverErrorCode(error: ApiError): unknown {
  const payload = error.payload;
  return payload && typeof payload === "object" && !Array.isArray(payload)
    ? (payload as Record<string, unknown>).code
    : undefined;
}

export function getProductionErrorMessage(t: Translator, error: unknown) {
  // Por status e transporte, nao por substring da frase do servidor.
  if (error instanceof ApiError) {
    if (error.status === 401) return t("kds.board.sessionExpired");
    // NEM TODO 403 E CARGO. O `CsrfOriginGuard` (global, antes do
    // `JwtAuthGuard`) recusa por TRANSPORTE — cookie CSRF velho, Origin
    // ausente, contexto cross-site — e usa o mesmo 403. Em 19/09/2026 isso
    // parou a cozinha: remover o segundo fator deixou o cookie CSRF para tras,
    // a fila (GET) seguiu pintando, todo "Marcar pronto" (PATCH) morreu em 403,
    // e esta linha jurou que era permissao. A caca foi para `RolePermission`
    // enquanto a saida era sair e entrar de novo.
    //
    // Recusa com `code` estruturado vai para o tradutor geral, que tem a frase
    // certa e o que fazer; 403 SEM codigo continua sendo falta de autoridade,
    // que e o unico caso em que "voce nao tem permissao" e verdade.
    if (error.status === 403) {
      return serverErrorCode(error) !== undefined
        ? operatorErrorMessage(error, t, t("kds.errors.permission"))
        : t("kds.errors.permission");
    }
    if (error.status === 404) return t("kds.errors.notFound");
    // O passe tentou concluir pedido de canal (toque de antes da regra, fila
    // offline): o motivo proprio, e nao o generico "o ticket mudou".
    if (
      error.status === 409 &&
      serverErrorCode(error) === "KITCHEN_DELIVER_CHANNEL_ORDER"
    ) {
      return t("kds.errors.channelOrder");
    }
    if (error.status === 409) return t("kds.errors.stateChanged");
  }
  return operatorErrorMessage(error, t, t("kds.errors.update"));
}
