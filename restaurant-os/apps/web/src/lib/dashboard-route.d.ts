export const DASHBOARD_SECTION_IDS: readonly [
  "overview",
  "sell",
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
  "integrations",
  "onboarding",
  "delivery",
  "ai",
  "settings",
];

export type DashboardSection = (typeof DASHBOARD_SECTION_IDS)[number];

export const DASHBOARD_REPORT_IDS: readonly [
  "overview",
  "full",
  "impact",
  "reconciliation",
  "consistency",
  "payments",
  "channels",
  "products",
  "cash",
  "tables",
  "production",
  "inventory",
  "customers",
  "reservations",
];

export type DashboardReport = (typeof DASHBOARD_REPORT_IDS)[number];

export type DashboardRoute = {
  section: DashboardSection;
  entity:
    | { type: "table"; id: string }
    | { type: "report"; id: DashboardReport }
    | { type: "settings"; id: "subscription" }
    | null;
};

export function parseDashboardRoute(pathname: string): DashboardRoute | null;
export function dashboardSectionPath(section: DashboardSection): string;
export function dashboardTablePath(
  section: DashboardSection,
  tableId: string,
): string;
export function dashboardReportPath(reportId: DashboardReport): string;
export function dashboardSettingsPath(panelId: "subscription"): string;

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
