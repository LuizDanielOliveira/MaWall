import type { TFunction } from "i18next";
import type { RestaurantTable, TableStatus } from "../../lib/api";
import type {
  FloorPriority,
  HeatMode,
  TableMeta,
  tableHeatBy,
  tableRisk,
  tableTurnPrediction,
} from "../../lib/floor-intel";
import type { SalonTableTelemetry } from "./SalonLiveScene";

/**
 * Modelo puro da tela do salao: modos, focos, filtros, rotulos e paletas por
 * estado. Saiu de `SalonView.tsx` em 06/09/2026 (divida da varredura de
 * 03/09: "um arquivo de 4.703 linhas segura o salao inteiro"), byte a byte,
 * sem React e sem comportamento novo — o componente continua dono do estado;
 * aqui so vive o que qualquer tela poderia reler.
 */

/** Uma linha do salao como `SalonView` a deriva de cada mesa. */
export type SalonRow = {
  table: RestaurantTable;
  meta: TableMeta;
  risk: ReturnType<typeof tableRisk>;
  heat: ReturnType<typeof tableHeatBy>;
  prediction: ReturnType<typeof tableTurnPrediction>;
};

/** Ordenacoes da visualizacao em lista (mesma uniao do `useState` da tela). */
export type SalonListSort = "default" | "wait" | "open" | "bill" | "payment";

export type SalonViewMode = "operation" | "xray" | "heatmap";
export type SalonSurfaceMode = "spatial" | "list";

export const SALON_VIEW_MODES: readonly SalonViewMode[] = [
  "operation",
  "xray",
  "heatmap",
];
export const SALON_HEAT_MODES: readonly HeatMode[] = [
  "consumo",
  "permanencia",
  "atraso",
  "movimento",
];

export type HeroItem = {
  id: string;
  text: string;
  cta: string | null;
  tableId: string | null;
  severity: "info" | "warning" | "critical";
  fromAi: boolean;
};

export function extractTableRef(evidenceRefs: string[]): string | null {
  const ref = evidenceRefs.find((item) => item.startsWith("table:"));
  return ref ? ref.slice("table:".length) : null;
}

const statusLabelKeys: Record<TableStatus, string> = {
  AVAILABLE: "available",
  OCCUPIED: "occupied",
  WAITING_SERVICE: "waitingService",
  ORDER_IN_PROGRESS: "orderInProgress",
  WAITING_PAYMENT: "waitingPayment",
  DIRTY: "dirty",
  BLOCKED: "blocked",
};

export function statusLabelOf(t: TFunction, status: TableStatus) {
  return t(`floor.status.${statusLabelKeys[status]}`);
}

export const statusToneVar: Record<TableStatus, string> = {
  AVAILABLE: "var(--status-free)",
  OCCUPIED: "var(--status-occupied)",
  WAITING_SERVICE: "var(--status-waiting)",
  ORDER_IN_PROGRESS: "var(--status-production)",
  WAITING_PAYMENT: "var(--status-payment)",
  DIRTY: "var(--status-cleaning)",
  BLOCKED: "var(--status-blocked)",
};

/**
 * Paleta OPERACIONAL por estado (spec): livre=verde, ocupada=azul,
 * aguardando=amarelo, producao=laranja, conta=roxo, limpeza=cinza-azulado,
 * atencao=vermelho. Nunca so cor: texto+icone acompanham.
 */
export const stateToneVar: Record<SalonTableTelemetry["stateKey"], string> = {
  free: "var(--status-free)",
  occupied: "var(--status-occupied)",
  waiting: "var(--status-waiting)",
  producing: "var(--status-production)",
  ready: "var(--ros-success)",
  payment: "var(--status-payment)",
  cleaning: "var(--status-cleaning)",
  blocked: "var(--status-blocked)",
  attention: "var(--status-attention)",
};

export const priorityDotColor: Record<FloorPriority, string> = {
  high: "var(--ros-danger)",
  medium: "var(--ros-warning)",
  low: "var(--ros-text-muted)",
};

export const INSIGHT_ROTATION_MS = 4800;
export type SalonFocus =
  | "all"
  | "free"
  | "occupied"
  | "service"
  | "producing"
  | "payment"
  | "cleaning"
  | "action";

/** Ordem da spec: Todas · Livres · Ocupadas · Aguardando · Producao · Conta · Limpeza · Atencao. */
export const SALON_FOCUSES: readonly SalonFocus[] = [
  "all",
  "free",
  "occupied",
  "service",
  "producing",
  "payment",
  "cleaning",
  "action",
];

export function tableHasProducingOrders(table: RestaurantTable): boolean {
  const orders =
    table.sessions?.find((session) => session.status === "OPEN")?.orders ?? [];
  return orders.some(
    (order) =>
      order.status === "SENT" ||
      order.status === "IN_PREPARATION" ||
      order.status === "PARTIALLY_READY",
  );
}

/** Spotlight dims tables that do not match the selected operational focus. */
export function tableMatchesFocus(
  focus: SalonFocus,
  table: RestaurantTable,
  meta: TableMeta,
  riskLevel: string,
): boolean {
  switch (focus) {
    case "service":
      return table.status === "WAITING_SERVICE";
    case "payment":
      return table.status === "WAITING_PAYMENT";
    case "free":
      return table.status === "AVAILABLE";
    case "occupied":
      return meta.occupied;
    case "producing":
      return meta.occupied && tableHasProducingOrders(table);
    case "cleaning":
      return table.status === "DIRTY";
    case "action":
      return (
        table.status === "WAITING_SERVICE" ||
        table.status === "WAITING_PAYMENT" ||
        table.status === "DIRTY" ||
        riskLevel === "high" ||
        riskLevel === "critical" ||
        (table.status === "OCCUPIED" &&
          meta.orders === 0 &&
          meta.elapsedMin > 7)
      );
    default:
      return true;
  }
}

/** "Proxima acao" sugerida por estado — coluna da visualizacao em lista. */
export function nextActionLabelOf(
  t: TFunction,
  table: RestaurantTable,
  meta: TableMeta,
): string {
  switch (table.status) {
    case "AVAILABLE":
      return t("floor.nextAction.open");
    case "WAITING_SERVICE":
      return t("floor.nextAction.attend");
    case "WAITING_PAYMENT":
      return t("floor.nextAction.closeBill");
    case "DIRTY":
      return t("floor.nextAction.clean");
    case "BLOCKED":
      return t("floor.nextAction.unblock");
    default: {
      const orders =
        table.sessions?.find((session) => session.status === "OPEN")?.orders ??
        [];
      if (orders.some((order) => order.status === "READY")) {
        return t("floor.nextAction.serve");
      }
      if (tableHasProducingOrders(table)) return t("floor.nextAction.follow");
      return meta.orders === 0
        ? t("floor.nextAction.takeOrder")
        : t("floor.nextAction.addOrder");
    }
  }
}

/** Filtros adicionais (Filtros · N): area, tempo aberto e faixa de consumo. */
export type SalonExtraFilters = {
  areaId: string;
  minOpenMin: number;
  minBillCents: number;
};

export const SALON_EXTRA_DEFAULTS: SalonExtraFilters = {
  areaId: "ALL",
  minOpenMin: 0,
  minBillCents: 0,
};
