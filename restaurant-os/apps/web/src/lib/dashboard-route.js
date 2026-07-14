export const DASHBOARD_SECTION_IDS = Object.freeze([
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
]);

const DASHBOARD_SECTIONS = new Set(DASHBOARD_SECTION_IDS);

function decodePathSegment(value) {
  try {
    const decoded = decodeURIComponent(value).trim();
    return decoded.length > 0 ? decoded : null;
  } catch {
    return null;
  }
}

/**
 * Parses only authenticated dashboard routes. `/`, `/waiter` and `/platform`
 * deliberately return null so the app-level router keeps ownership of them.
 */
export function parseDashboardRoute(pathname) {
  const segments = pathname.split("/").filter(Boolean);
  if (segments[0] !== "app" || !DASHBOARD_SECTIONS.has(segments[1] ?? "")) {
    return null;
  }

  const section = segments[1];
  if (segments.length === 2) {
    return { section, entity: null };
  }

  if (
    segments.length === 4 &&
    segments[2] === "table" &&
    (section === "floor" || section === "tables")
  ) {
    const id = decodePathSegment(segments[3]);
    return id ? { section, entity: { type: "table", id } } : null;
  }

  return null;
}

export function dashboardSectionPath(section) {
  return `/app/${section}`;
}

export function dashboardTablePath(section, tableId) {
  return `${dashboardSectionPath(section)}/table/${encodeURIComponent(tableId)}`;
}

/**
 * Reconciles a table selection only when React Query has a settled, successful
 * response. Cached data must not invalidate a deep link while a refetch is in
 * flight or after that refetch failed.
 */
export function reconcileDashboardTableSelection({
  selectedTableId,
  availableTableIds,
  isQuerySuccess,
  isQueryFetching,
  isQueryRefetchError,
}) {
  const hasAuthoritativeResponse =
    isQuerySuccess && !isQueryFetching && !isQueryRefetchError;

  if (
    !hasAuthoritativeResponse ||
    (selectedTableId !== null && availableTableIds.includes(selectedTableId))
  ) {
    return { action: "preserve" };
  }

  return {
    action: "replace",
    selectedTableId: availableTableIds[0] ?? null,
  };
}
