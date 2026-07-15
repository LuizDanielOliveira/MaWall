export const PLATFORM_TENANT_TABS = Object.freeze([
  "summary",
  "plan",
  "onboarding",
  "integrations",
  "data-health",
  "impact",
]);

const TABS = new Set(PLATFORM_TENANT_TABS);

function decodeSegment(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

export function parsePlatformTenantRoute(pathname) {
  const clean = pathname.split(/[?#]/, 1)[0].replace(/\/+$/, "") || "/";
  const segments = clean.split("/").filter(Boolean);
  if (segments.length !== 4 || segments[0] !== "platform" || segments[1] !== "tenants") {
    return null;
  }
  const tenantId = decodeSegment(segments[2]);
  const tab = decodeSegment(segments[3]);
  if (!tenantId || !tab || !TABS.has(tab)) return null;
  return { tenantId, tab };
}

export function platformTenantTabPath(tenantId, tab = "summary") {
  if (!tenantId || !TABS.has(tab)) return "/platform";
  return `/platform/tenants/${encodeURIComponent(tenantId)}/${tab}`;
}
