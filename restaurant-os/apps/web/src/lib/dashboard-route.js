export const DASHBOARD_SECTION_IDS = Object.freeze([
  "overview",
  // Venda rapida: a tela de quem atende em pe, no celular, sem mesa. E a
  // primeira secao da visao STREET e nao aparece para quem esta em FULL sem
  // permissao de criar pedido.
  "sell",
  "floor",
  "tables",
  "kitchen",
  "bar",
  "orders",
  // Tela de Tudo (07/11/2026): pedidos, entregas e mesas numa tela so. A
  // posicao aqui so pesa na queda para a primeira secao permitida; quem decide
  // a tela inicial e `getOperationalProfile` (desde 17/11/2026, a Tela de Tudo
  // para quem gerencia) e a ordem do menu e `RAIL_NOW_ORDER` no AppShell.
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
]);

export const DASHBOARD_REPORT_IDS = Object.freeze([
  // "day" e a RAIZ de /app/reports desde 08/09/2026: quem abre Relatorios cai
  // no recado do dia, nao numa barra de dezesseis abas. "overview" continua
  // inteira, com URL propria; nada de relatorio saiu do produto.
  "day",
  // "ask" monta o relatorio a partir de perguntas — a pilha de respostas vira
  // o documento. Ver AskPanel.tsx.
  "ask",
  "overview",
  "full",
  "impact",
  "reconciliation",
  "consistency",
  "payments",
  // Extrato do gateway e dinheiro preso: a taxa retida, o liquido, a data do
  // repasse e as cobrancas que exigem um humano. URL propria porque o alerta
  // PAYMENT_CHARGE_STUCK aponta para ela.
  "gateway",
  "channels",
  "products",
  "cash",
  "tables",
  "production",
  "inventory",
  "customers",
  "reservations",
]);

// Paineis de Configuracoes com URL propria (`/app/settings/<id>`). Os onze
// primeiros sao os grupos de `settings.config.ts`; os demais sao os paineis
// que a casca monta fora do formulario generico.
export const DASHBOARD_SETTINGS_PANEL_IDS = Object.freeze([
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
  // Nota fiscal (passo F1): o cadastro fiscal da filial, painel por import().
  "fiscal",
  "users",
  "subscription",
]);
const DASHBOARD_SETTINGS_PANELS = new Set(DASHBOARD_SETTINGS_PANEL_IDS);

export const DASHBOARD_INTEGRATION_TABS = Object.freeze([
  "overview",
  "orders",
  "store",
  "catalog",
  "reviews",
  "finance",
  "activity",
  "health",
  "settings",
]);

const DASHBOARD_SECTIONS = new Set(DASHBOARD_SECTION_IDS);
const DASHBOARD_REPORTS = new Set(DASHBOARD_REPORT_IDS);
const DASHBOARD_INTEGRATIONS = new Set(DASHBOARD_INTEGRATION_TABS);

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

  if (segments.length === 3 && section === "reports") {
    const id = decodePathSegment(segments[2]);
    return id && DASHBOARD_REPORTS.has(id)
      ? { section, entity: { type: "report", id } }
      : null;
  }

  if (segments.length === 4 && section === "integrations") {
    const id = decodePathSegment(segments[2]);
    const tab = decodePathSegment(segments[3]);
    return id && tab && DASHBOARD_INTEGRATIONS.has(tab)
      ? { section, entity: { type: "integration", id, tab } }
      : null;
  }

  // Qualquer painel de Configuracoes e refresh-safe, nao so "subscription":
  // a aba escolhida ia para a URL apenas nesse caso, e recarregar em
  // "Estoque" voltava para "Geral" (o botao voltar do celular saia da tela).
  if (segments.length === 3 && section === "settings") {
    const id = decodePathSegment(segments[2]);
    return id && DASHBOARD_SETTINGS_PANELS.has(id)
      ? { section, entity: { type: "settings", id } }
      : null;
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
 * A raiz de /app/reports e o RECADO DO DIA, nao a Visao geral.
 *
 * Ate 08/09/2026 "overview" ocupava a raiz. Ela continua existindo inteira em
 * /app/reports/overview — o que mudou e qual leitura recebe quem chega sem
 * pedir nada.
 */
export function dashboardReportPath(reportId) {
  return reportId === "day"
    ? dashboardSectionPath("reports")
    : `${dashboardSectionPath("reports")}/${encodeURIComponent(reportId)}`;
}

export function dashboardSettingsPath(panelId) {
  return `${dashboardSectionPath("settings")}/${encodeURIComponent(panelId)}`;
}

export function dashboardIntegrationPath(publicId, tab = "overview") {
  return `${dashboardSectionPath("integrations")}/${encodeURIComponent(publicId)}/${encodeURIComponent(tab)}`;
}

/** A normal salon entry must not inherit a table selected by another section. */
export function resolveDashboardTableNavigationSelection({
  selectedTableId,
  currentSection,
  nextSection,
  tableId,
  fromHistory = false,
}) {
  if (tableId) return tableId;
  if (nextSection === "floor" && (fromHistory || currentSection !== "floor")) {
    return null;
  }
  return selectedTableId;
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
  autoSelectFirstTable = true,
}) {
  const hasAuthoritativeResponse =
    isQuerySuccess && !isQueryFetching && !isQueryRefetchError;

  if (
    !hasAuthoritativeResponse ||
    (selectedTableId === null && !autoSelectFirstTable) ||
    (selectedTableId !== null && availableTableIds.includes(selectedTableId))
  ) {
    return { action: "preserve" };
  }

  return {
    action: "replace",
    selectedTableId: autoSelectFirstTable ? (availableTableIds[0] ?? null) : null,
  };
}
