export const PLATFORM_TENANT_TABS = Object.freeze([
  "summary",
  "plan",
  // "billing" nasceu em 30/08/2026: a rota do extrato de mensalidade existia
  // desde sempre e nunca teve tela. Fica ao lado de "plan" porque e a outra
  // metade da mesma pergunta — o plano diz o que o cliente contratou, o extrato
  // diz se ele pagou.
  "billing",
  "onboarding",
  "integrations",
  "data-health",
  // "ifood-orders" nasceu em 25/09/2026: o grant de pedidos do iFood por loja
  // (emitir, renovar, revogar, validade), que so existia como rota.
  "ifood-orders",
  "impact",
  "people",
  "account",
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
  if (
    segments.length !== 4 ||
    segments[0] !== "platform" ||
    segments[1] !== "tenants"
  ) {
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

export const PLATFORM_GLOBAL_PATHS = Object.freeze({
  operation: "/platform",
  clients: "/platform/clients",
  activity: "/platform/activity",
  new: "/platform/new",
  outbox: "/platform/review/outbox",
  queue: "/platform/review/queue",
});

export function parsePlatformRoute(pathname) {
  const clean = pathname.split(/[?#]/, 1)[0].replace(/\/+$/, "") || "/";
  const tenant = parsePlatformTenantRoute(clean);
  if (tenant) return { kind: "tenant", ...tenant };
  for (const [kind, path] of Object.entries(PLATFORM_GLOBAL_PATHS)) {
    if (clean === path) return { kind };
  }
  return { kind: "not-found" };
}

export function parsePlatformClientFilters(search = "") {
  const query = new URLSearchParams(search);
  const conditions = ["all", "review", "blocked", "unconfirmed"];
  return {
    q: query.get("q") ?? "",
    condition: conditions.includes(query.get("condition"))
      ? query.get("condition")
      : "all",
    sort: query.get("sort") === "za" ? "za" : "az",
  };
}

export function platformClientsPath(filters) {
  const query = new URLSearchParams();
  if (filters.q) query.set("q", filters.q);
  if (filters.condition !== "all") query.set("condition", filters.condition);
  if (filters.sort !== "az") query.set("sort", filters.sort);
  return `/platform/clients${query.size ? `?${query}` : ""}`;
}
