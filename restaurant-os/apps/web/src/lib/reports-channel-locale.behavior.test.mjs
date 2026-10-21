import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import { JSDOM } from "jsdom";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

registerTsxHooks({
  stubs: {
    "/lib/api.ts":
      "export class ApiError extends Error {} export const api = {};",
    "/auth/permissions.ts":
      'export const usePermissions = () => ({ can: permission => permission === "report.view" });',
    "/reports/GatewayPanel.tsx":
      "export const GatewayPanel = () => null; export const GatewayStatementSection = () => null;",
    "/impact/ImpactCockpit.tsx": "export const ImpactCockpit = () => null;",
    "/documents/PrintButton.tsx": "export const PrintButton = () => null;",
    "/remote-data/use-online-status.ts":
      "export const useOnlineStatus = () => true;",
  },
});
const React = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { QueryClient, QueryClientProvider } =
  await import("@tanstack/react-query");
const {
  default: i18n,
  initI18n,
  withLocalePart,
  setAppLanguage,
} = await import("../i18n/index.ts");
const { configureFormatting } = await import("../ui/formatters.ts");
configureFormatting({
  locale: "pt-BR",
  currency: "BRL",
  timeZone: "America/Sao_Paulo",
});

// Read the actual route's locale declaration, rather than loading integrations
// unconditionally in the test: removing it from the route must reproduce the bug.
function configuredReportParts() {
  const path = new URL("../pages/OperationalDashboard.tsx", import.meta.url);
  const source = ts.createSourceFile(
    path.pathname,
    readFileSync(path, "utf8"),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  let parts;
  const find = (node) => {
    if (
      ts.isVariableDeclaration(node) &&
      node.name.getText(source) === "ReportsCenter"
    ) {
      const lazy = node.initializer;
      assert.ok(lazy && ts.isCallExpression(lazy));
      const localized = lazy.arguments[0];
      assert.ok(ts.isCallExpression(localized));
      assert.equal(localized.expression.getText(source), "withLocalePart");
      const declaration = localized.arguments[0];
      const entries = ts.isArrayLiteralExpression(declaration)
        ? declaration.elements
        : [declaration];
      parts = entries.map((entry) => {
        assert.ok(ts.isStringLiteral(entry));
        return entry.text;
      });
    }
    ts.forEachChild(node, find);
  };
  find(source);
  assert.ok(parts, "ReportsCenter has a lazy locale boundary");
  return parts;
}

function renderChannels(Component, canView = true) {
  const browser = new JSDOM("", {
    url: "https://mawall.test/app/reports/channels?from=2026-09-23&to=2026-09-23&preset=custom",
  });
  const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", {
    value: browser.window,
    configurable: true,
  });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  client.setQueryData(["report", "channels", "2026-09-23", "2026-09-23"], {
    channels: [],
  });
  client.setQueryData(["channel-reviews", "test-token", "unanswered", 0, 1], {
    items: [],
    total: 0,
    size: 20,
    summary: null,
    mirror: { ok: false, reason: "DISABLED" },
  });
  try {
    return new JSDOM(
      renderToStaticMarkup(
        React.createElement(
          QueryClientProvider,
          { client },
          React.createElement(Component, {
            token: "test-token",
            canView,
            canExport: false,
          }),
        ),
      ),
    );
  } finally {
    client.clear();
    browser.window.close();
    if (previous) Object.defineProperty(globalThis, "window", previous);
    else delete globalThis.window;
  }
}

test("a direct Reports > Channels visit loads real review translations before render and preserves permission gates", async () => {
  await initI18n();
  assert.equal(
    i18n.exists("integrations.center.reviews.title"),
    false,
    "fresh boot has never visited Integrations",
  );
  const load = withLocalePart(
    configuredReportParts(),
    () => import("../components/reports/ReportsCenter.tsx"),
  );
  const { ReportsCenter } = await load();
  for (const [locale, title, filter] of [
    ["pt-BR", "Avaliações da loja", "Não respondidas"],
    ["en-US", "Store reviews", "Unanswered"],
  ]) {
    await setAppLanguage(locale);
    const dom = renderChannels(ReportsCenter);
    try {
      const doc = dom.window.document;
      assert.equal(
        doc.getElementById("channel-reviews-title")?.textContent,
        title,
      );
      assert.equal(
        doc.querySelector(".channel-review-filter.is-primary")?.textContent,
        filter,
      );
      assert.doesNotMatch(doc.body.textContent, /integrations\.center\./);
      assert.ok(
        doc.querySelector(".channel-review-error"),
        "a disabled mirror still displays its warning",
      );
      assert.equal(
        doc.querySelector(".channel-review-form"),
        null,
        "read-only profile receives no write form",
      );
    } finally {
      dom.window.close();
    }
  }
  const restricted = renderChannels(ReportsCenter, false);
  try {
    assert.equal(
      restricted.window.document.querySelector(".channel-reviews"),
      null,
    );
  } finally {
    restricted.window.close();
  }
});
