import type { OrderStatus } from "../../lib/api";

export type OrdersPeriod = "today" | "24h" | "7d";
export type OrdersSortMode = "recent" | "oldest" | "late" | "table" | "status";

export type OrdersFilters = {
  status: "ALL" | OrderStatus;
  tableId: string;
  period: OrdersPeriod;
  lateOnly: boolean;
  search: string;
  sort: OrdersSortMode;
};

export type OrderTimelineEntry = {
  id: string;
  at: string;
  label: string;
  tone?: "neutral" | "info" | "warning" | "success" | "danger";
};
