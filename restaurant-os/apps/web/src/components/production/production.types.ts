import type { KitchenTicket, KitchenTicketStatus } from "../../lib/api";

export type ProductionKind = "kitchen" | "bar";

export type ActiveProductionStatus = Extract<
  KitchenTicketStatus,
  "OPEN" | "IN_PREPARATION" | "READY"
>;

export type ProductionStatusFilter = "ALL" | ActiveProductionStatus;
export type ProductionViewMode = "status" | "station";
export type ProductionSortMode = "priority" | "oldest" | "table";
export type ProductionTicketAction = "start" | "ready" | "deliver";
export type TicketAgeTone = "normal" | "attention" | "late";

export type ProductionPermissions = {
  canView: boolean;
  canStart: boolean;
  canReady: boolean;
  canDeliver: boolean;
};

export type ProductionMetricsData = {
  open: number;
  preparing: number;
  ready: number;
  late: number;
  averageMinutes: number;
};

export type ProductionTicketGroup = {
  id: string;
  title: string;
  status?: ActiveProductionStatus;
  tickets: KitchenTicket[];
};
