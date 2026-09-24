import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";
import { DASHBOARD_REPORT_IDS, dashboardReportPath, parseDashboardRoute } from "./dashboard-route.js";

// Preserve the old route/function inventory while exercising the replacement
// navigator. No assertion requires the retired two-tabs-and-hidden-drawer UI.
registerTsxHooks({ stubs: {
  "/i18n/index.ts": "export default { t: key => key };",
  "/lib/api.ts": "export const api = {};",
  "/auth/permissions.ts": "export const usePermissions = () => ({ can: () => true });",
  "/reports/GatewayPanel.tsx": "export const GatewayPanel = () => null; export const GatewayStatementSection = () => null;",
  "/integrations/ChannelReviewsPanel.tsx": "export const ChannelReviewsPanel = () => null;",
  "/impact/ImpactCockpit.tsx": "export const ImpactCockpit = () => null;",
  "/documents/PrintButton.tsx": "export const PrintButton = () => null;",
  "/remote-data/use-online-status.ts": "export const useOnlineStatus = () => true;",
} });
const React = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { default: i18next } = await import("i18next");
const { initReactI18next } = await import("react-i18next");
const { configureFormatting } = await import("../ui/formatters.ts");
const { ReportsCenter } = await import("../components/reports/ReportsCenter.tsx");
await i18next.use(initReactI18next).init({ lng: "pt-BR", fallbackLng: "pt-BR", resources: {} });
configureFormatting({ locale: "pt-BR", currency: "BRL", timeZone: "America/Sao_Paulo" });

const expected = ["day", "ask", "overview", "full", "impact", "reconciliation", "consistency", "payments", "gateway", "channels", "products", "cash", "tables", "production", "inventory", "customers", "reservations"];
function renderReport(id) {
  const browser = new JSDOM("", { url: "https://mawall.test" + dashboardReportPath(id) + "?from=2026-09-01&to=2026-09-23&preset=custom" });
  const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { value: browser.window, configurable: true });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  try {
    const html = renderToStaticMarkup(React.createElement(QueryClientProvider, { client }, React.createElement(ReportsCenter, { token: null, canView: true, canExport: true })));
    return new JSDOM(html);
  } finally {
    client.clear();
    browser.window.close();
    if (previous) Object.defineProperty(globalThis, "window", previous);
    else delete globalThis.window;
  }
}

test("all seventeen reports retain their canonical refresh-safe URLs", () => {
  assert.deepEqual([...DASHBOARD_REPORT_IDS].sort(), [...expected].sort());
  assert.equal(dashboardReportPath("day"), "/app/reports");
  for (const id of expected) {
    const parsed = parseDashboardRoute(dashboardReportPath(id));
    assert.equal(parsed.section, "reports");
    assert.equal(parsed.entity?.id ?? "day", id);
  }
});

test("desktop navigation and grouped mobile selector expose every report once and preserve the period", () => {
  const dom = renderReport("day");
  try {
    const doc = dom.window.document;
    const links = [...doc.querySelectorAll(".rep-desktop-navigator nav a")];
    const options = [...doc.querySelectorAll(".rep-mobile-navigator select option")];
    assert.equal(links.length, 17);
    assert.equal(options.length, 17);
    assert.deepEqual(options.map(option => option.value).sort(), [...expected].sort());
    assert.ok(doc.querySelectorAll(".rep-mobile-navigator optgroup").length > 1);
    assert.ok(doc.querySelector(".rep-mobile-navigator label, label.rep-mobile-navigator"));
    assert.equal(doc.querySelectorAll('[role="tab"]').length, 0, "navigation does not duplicate an invisible tab list");
    for (const link of links) {
      const url = new URL(link.getAttribute("href"), "https://mawall.test");
      assert.equal(url.searchParams.get("from"), "2026-09-01");
      assert.equal(url.searchParams.get("to"), "2026-09-23");
      assert.equal(url.searchParams.get("preset"), "custom");
    }
  } finally { dom.window.close(); }
});

test("every deep-linked report has one current destination and a named content heading", () => {
  for (const id of expected) {
    const dom = renderReport(id);
    try {
      const doc = dom.window.document;
      const current = doc.querySelectorAll('.rep-desktop-navigator a[aria-current="page"]');
      assert.equal(current.length, 1, id);
      assert.equal(new URL(current[0].href, "https://mawall.test").pathname, dashboardReportPath(id));
      assert.equal(doc.querySelector(".rep-mobile-navigator select").value, id);
      assert.equal(doc.getElementById("report-view-title").textContent, "reports.tabs." + id);
      assert.equal(doc.querySelector(".rep-content").getAttribute("aria-labelledby"), "report-view-title");
    } finally { dom.window.close(); }
  }
});
