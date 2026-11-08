export const DASHBOARD_SECTION_IDS: readonly [
  "overview",
  "sell",
  "floor",
  "tables",
  "kitchen",
  "bar",
  "orders",
  "tudo",
  "billing",
  "cash",
  "menu",
  "inventory",
  "customers",
  "marketing",
  "reservations",
  "alerts",
  "reports",
  "integrations",
  "onboarding",
  "delivery",
  "ai",
  "settings",
  "help",
];

export type DashboardSection = (typeof DASHBOARD_SECTION_IDS)[number];

export const DASHBOARD_REPORT_IDS: readonly [
  "day",
  "ask",
  "overview",
  "full",
  "impact",
  "reconciliation",
  "consistency",
  "payments",
  "gateway",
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

export const DASHBOARD_INTEGRATION_TABS: readonly [
  "overview",
  "orders",
  "store",
  "catalog",
  "reviews",
  "finance",
  "activity",
  "health",
  "settings",
];

export type IntegrationTab = (typeof DASHBOARD_INTEGRATION_TABS)[number];

export const DASHBOARD_SETTINGS_PANEL_IDS: readonly [
  "general",
  "financial",
  "cash",
  "stock",
  "orders",
  "production",
  "reservations",
  "tables",
  "map",
  "print",
  "security",
  "personal-security",
  "personalization",
  "alert-delivery",
  "storefront",
  "payment-account",
  "sinapse-arrival",
  "fiscal",
  "users",
  "subscription",
];

export type DashboardSettingsPanel =
  (typeof DASHBOARD_SETTINGS_PANEL_IDS)[number];

export type DashboardRoute = {
  section: DashboardSection;
  entity:
    | { type: "table"; id: string }
    | { type: "report"; id: DashboardReport }
    | { type: "settings"; id: DashboardSettingsPanel }
    | { type: "integration"; id: string; tab: IntegrationTab }
    | null;
};

export function parseDashboardRoute(pathname: string): DashboardRoute | null;
export function dashboardSectionPath(section: DashboardSection): string;
export function dashboardTablePath(
  section: DashboardSection,
  tableId: string,
): string;
export function dashboardReportPath(reportId: DashboardReport): string;
export function dashboardSettingsPath(panelId: string): string;
export function dashboardIntegrationPath(
  publicId: string,
  tab?: IntegrationTab,
): string;

export function resolveDashboardTableNavigationSelection(input: {
  selectedTableId: string | null;
  currentSection: DashboardSection;
  nextSection: DashboardSection;
  /** An explicit focus action or a table deep link. */
  tableId?: string;
  fromHistory?: boolean;
}): string | null;

export type DashboardTableSelectionReconciliation =
  | { action: "preserve" }
  | { action: "replace"; selectedTableId: string | null };

export function reconcileDashboardTableSelection(input: {
  selectedTableId: string | null;
  availableTableIds: readonly string[];
  isQuerySuccess: boolean;
  isQueryFetching: boolean;
  isQueryRefetchError: boolean;
  /** Spatial maps keep an intentional empty selection after closing the inspector. */
  autoSelectFirstTable?: boolean;
}): DashboardTableSelectionReconciliation;
