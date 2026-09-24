import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { registerTsxHooks } from "./mount-tsx.mjs";

registerTsxHooks({ stubs: {
  "/i18n/index.ts": "export default { t: key => key };",
  "/lib/api.ts": "export const api = new Proxy({}, { get: (_, name) => (...args) => globalThis.__reportsBehaviorApi[name](...args) });",
  "/auth/permissions.ts": "export const usePermissions = () => ({ can: () => true });",
  "/reports/GatewayPanel.tsx": "export const GatewayPanel = () => null; export const GatewayStatementSection = () => null;",
  "/integrations/ChannelReviewsPanel.tsx": "export const ChannelReviewsPanel = () => null;",
  "/impact/ImpactCockpit.tsx": "export const ImpactCockpit = () => null;",
  "/documents/PrintButton.tsx": 'import React from "react"; export const PrintButton = ({ enabled, label }) => React.createElement("button", { disabled: !enabled, "data-testid": "daily-report-print" }, label);',
  "/remote-data/use-online-status.ts": "export const useOnlineStatus = () => globalThis.__reportsBehaviorOnline !== false;",
} });
// React Query decides its browser polling policy when the module loads.
const oldWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
Object.defineProperty(globalThis, "window", { value: {}, configurable: true });
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
if (oldWindow) Object.defineProperty(globalThis, "window", oldWindow);
else delete globalThis.window;
const React = await import("react");
const { default: i18next } = await import("i18next");
const { initReactI18next } = await import("react-i18next");
const { configureFormatting, currentBranchDateKey, addCalendarDays } = await import("../../ui/formatters.ts");
const { ReportsCenter } = await import("../../components/reports/ReportsCenter.tsx");
await i18next.use(initReactI18next).init({ lng: "pt-BR", fallbackLng: "pt-BR", resources: {} });
configureFormatting({ locale: "pt-BR", currency: "BRL", timeZone: "America/Sao_Paulo" });
const h = React.createElement;

export function overview(range, cents = 12000) {
  return {
    period: range,
    sales: { netSalesCents: cents, grossSalesCents: cents, billsClosed: 2, averageTicketCents: cents / 2, itemsSold: 3, serviceFeeCents: 0, discountCents: 0 },
    payments: { totalCents: cents, cashCents: 0, creditMachineCents: 0, debitMachineCents: 0, cardTerminalCreditCents: 0, cardTerminalDebitCents: 0, cardOnlineCents: 0, pixExternalCents: 0, pixOnlineCents: cents, courtesyCents: 0, channelPrepaidCents: 0, voucherCents: 0, pendingCents: 0 },
    inventory: { cmvCents: 100, cmvPercent: 1, marginCents: cents - 100, wasteCostCents: 0, lowStockCount: 0, purchasesCents: 0 },
    operations: { sessionsCount: 2, noShowCount: 0, reservationsCount: 0 },
    indicators: { receiptsVsClosedBillsDeltaCents: 0, grossMarginPercent: 99, paymentCoveragePercent: 100, reversedPaymentsCents: 0, reversedPaymentsCount: 0 },
    diagnostics: { status: "OK", title: "Conferido", message: "Dados confirmados", items: [] },
  };
}
export function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

export async function mountReportsCenter(t, { canExport = true, methods = {}, path = "/app/reports/ask" } = {}) {
  const dom = new JSDOM('<div id="root"></div>', { url: "https://mawall.test" + path, pretendToBeVisual: true });
  const calls = [];
  const api = { reportOverview: async (_token, range) => overview(range), reportProducts: async () => ({ products: [] }), ...methods };
  const globals = { window: dom.window, document: dom.window.document, navigator: dom.window.navigator, HTMLElement: dom.window.HTMLElement, Node: dom.window.Node, IS_REACT_ACT_ENVIRONMENT: true, __reportsBehaviorOnline: true,
    __reportsBehaviorApi: new Proxy(api, { get(target, key) { return (...args) => { calls.push({ method: key, args }); return target[key](...args); }; } }),
  };
  const previous = new Map(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  const { createRoot } = await import("react-dom/client");
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const container = dom.window.document.getElementById("root");
  const root = createRoot(container);
  const downloads = [];
  const anchorClick = dom.window.HTMLAnchorElement.prototype.click;
  t.mock.method(dom.window.HTMLAnchorElement.prototype, "click", function () { if (this.download) downloads.push(this.download); else anchorClick.call(this); });
  t.mock.method(URL, "createObjectURL", () => "blob:report-test");
  t.mock.method(URL, "revokeObjectURL", () => {});
  t.mock.method(dom.window, "print", () => {});
  await React.act(async () => root.render(h(QueryClientProvider, { client }, h(ReportsCenter, { token: "local-test-token", canView: true, canExport }))));
  t.after(async () => {
    await React.act(async () => root.unmount());
    client.clear();
    dom.window.close();
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  return {
    container, calls, api, downloads, dom, client,
    setOnline: async online => { globalThis.__reportsBehaviorOnline = online; await React.act(async () => root.render(h(QueryClientProvider, { client }, h(ReportsCenter, { token: "local-test-token", canView: true, canExport })))); },
    button: key => [...container.querySelectorAll("button")].find(button => button.textContent.trim() === key),
    click: async element => { assert.ok(element, "button exists"); await React.act(async () => element.click()); },
    input: async (selector, value) => {
      const input = container.querySelector(selector);
      assert.ok(input, selector);
      const set = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value").set;
      await React.act(async () => { set.call(input, value); input.dispatchEvent(new dom.window.Event("input", { bubbles: true })); input.dispatchEvent(new dom.window.Event("change", { bubbles: true })); });
    },
    settle: async condition => {
      for (let attempt = 0; attempt < 30 && !condition(); attempt++) await React.act(async () => new Promise(resolve => setTimeout(resolve, 10)));
      assert.ok(condition(), "expected UI settled");
    },
  };
}

export { React, currentBranchDateKey, addCalendarDays };
