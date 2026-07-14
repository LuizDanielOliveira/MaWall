export const DASHBOARD_SECTION_IDS: readonly [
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
  "delivery",
  "ai",
  "settings",
];

export type DashboardSection = (typeof DASHBOARD_SECTION_IDS)[number];

export type DashboardRoute = {
  section: DashboardSection;
  entity: { type: "table"; id: string } | null;
};

export function parseDashboardRoute(pathname: string): DashboardRoute | null;
export function dashboardSectionPath(section: DashboardSection): string;
export function dashboardTablePath(
  section: DashboardSection,
  tableId: string,
): string;

export type DashboardTableSelectionReconciliation =
  | { action: "preserve" }
  | { action: "replace"; selectedTableId: string | null };

export function reconcileDashboardTableSelection(input: {
  selectedTableId: string | null;
  availableTableIds: readonly string[];
  isQuerySuccess: boolean;
  isQueryFetching: boolean;
  isQueryRefetchError: boolean;
}): DashboardTableSelectionReconciliation;
