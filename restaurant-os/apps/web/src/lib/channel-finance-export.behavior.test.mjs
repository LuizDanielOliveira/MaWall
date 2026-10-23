import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import {
  React,
  act,
  click,
  deferred,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";

const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
const label = "integrations.center.finance.sales.exportCsv";
const exportButton = (view) =>
  [...view.element.querySelectorAll("button")].find((button) =>
    button.textContent.includes(label),
  );

async function open({
  permissions = ["report.view", "report.export"],
  download,
  partnerFiles = false,
} = {}) {
  let currentPermissions = permissions;
  const calls = [];
  const downloads = [];
  const originalCreate = URL.createObjectURL;
  const originalRevoke = URL.revokeObjectURL;
  const originalClick = window.HTMLAnchorElement.prototype.click;
  URL.createObjectURL = () => "blob:financial-export";
  URL.revokeObjectURL = () => {};
  window.HTMLAnchorElement.prototype.click = function () {
    downloads.push(this.download);
  };
  const unavailable = async () => ({
    unavailable: true,
    reason: "not enabled",
  });
  const file = () => ({
    downloadPath: currentPermissions.includes("report.export")
      ? "https://files.example.test/finance.csv"
      : null,
    downloadAvailable: true,
  });
  const requestRow = () => ({
    id: "request-row",
    requestId: "request",
    beginDate: "2026-10-01",
    endDate: "2026-10-02",
    status: "ready",
    createdAt: "2026-10-21",
    ...file(),
  });
  const api = {
    channelFinanceSales: async () => ({
      fetchedAt: null,
      pages: { truncated: false },
      summary: { count: 1 },
      rows: [
        {
          sale: {
            id: "sale",
            shortId: "1",
            createdAt: null,
            currentStatus: "CONCLUDED",
            gross: { bagCents: 100 },
            delivery: { logisticProvider: "MERCHANT" },
            payments: [],
            billing: { entries: [] },
          },
          partner: {
            commissionCents: -1,
            paymentFeeCents: 0,
            balanceCents: 99,
          },
          local: null,
        },
      ],
    }),
    channelFinanceEvents: unavailable,
    channelFinanceSettlements: unavailable,
    channelFinanceAnticipations: unavailable,
    channelFinanceReconciliation: partnerFiles
      ? async () => ({ file: file(), summary: null })
      : unavailable,
    channelFinanceOnDemandList: async () => ({
      items: partnerFiles ? [requestRow()] : [],
    }),
    channelFinanceOnDemandStatus: async () => {
      calls.push(["status"]);
      return { ...requestRow(), summary: null };
    },
    channelFinanceSalesCsv: async (...args) => {
      calls.push(args);
      return download ? download(...args) : "pedido;valor\r\n1;-0.01";
    },
  };
  const { ChannelFinancePanel } = loadComponent(
    "components/integrations/ChannelFinancePanel.tsx",
    {
      "../../lib/api": { api },
      "../../auth/permissions": {
        usePermissions: () => ({
          canAll: (wanted) =>
            wanted.every((permission) =>
              currentPermissions.includes(permission),
            ),
        }),
      },
      "react-i18next": { useTranslation: () => ({ t: (key) => key }) },
      "../../ui/formatters": {
        currentBranchDateKey: () => "2026-10-21",
        addCalendarDays: (value) => value,
        formatCurrency: String,
        formatDate: String,
        formatDateTime: String,
        formatPercent: String,
        formatTime: String,
      },
      "../../lib/operator-error": {
        operatorErrorMessage: (_error, t, fallback) => t(fallback),
      },
    },
  );
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false, gcTime: 0 },
    },
  });
  const props = {
    token: "session",
    connection: { publicId: "connection" },
    canManage: false,
  };
  const view = await mount(ChannelFinancePanel, props, (child) =>
    React.createElement(
      React.StrictMode,
      null,
      React.createElement(QueryClientProvider, { client }, child),
    ),
  );
  await waitFor(() => view.element.textContent.includes("CONCLUDED"));
  return {
    view,
    calls,
    downloads,
    async permissions(next) {
      currentPermissions = next;
      await view.render(props);
    },
    async close() {
      await view.unmount();
      client.clear();
      URL.createObjectURL = originalCreate;
      URL.revokeObjectURL = originalRevoke;
      window.HTMLAnchorElement.prototype.click = originalClick;
    },
  };
}

test("read-only users still see sales, without export action or export request", async () => {
  const h = await open({ permissions: ["report.view"] });
  try {
    assert.equal(exportButton(h.view), undefined);
    assert.equal(h.calls.length, 0);
  } finally {
    await h.close();
  }
});

test("an authorized exporter downloads the CSV after a successful server response", async () => {
  const h = await open();
  try {
    await click(exportButton(h.view));
    await waitFor(() => h.downloads.length === 1);
    assert.equal(h.calls.length, 1);
    assert.match(h.downloads[0], /^ifood-vendas-/);
  } finally {
    await h.close();
  }
});

test("revocation during a request prevents a stale download, even after regrant", async () => {
  const pending = deferred();
  const h = await open({ download: () => pending.promise });
  try {
    await click(exportButton(h.view));
    await h.permissions(["report.view"]);
    assert.equal(exportButton(h.view), undefined);
    await h.permissions(["report.view", "report.export"]);
    await act(async () => pending.resolve("pedido;valor\r\n1;1"));
    assert.equal(h.downloads.length, 0);
  } finally {
    await h.close();
  }
});

test("a server rejection is visible and never produces a CSV download", async () => {
  const h = await open({
    download: async () => {
      throw new Error("403");
    },
  });
  try {
    await click(exportButton(h.view));
    await waitFor(() => h.view.element.querySelector('[role="alert"]'));
    assert.equal(h.downloads.length, 0);
    assert.equal(
      h.view.element.querySelector('[role="alert"]').textContent,
      "reports.explorer.exportDenied",
    );
  } finally {
    await h.close();
  }
});

test("partner reports remain readable without export links or endless polling of a ready file", async () => {
  const h = await open({ permissions: ["report.view"], partnerFiles: true });
  try {
    const viewButton = () =>
      [...h.view.element.querySelectorAll("button")].find(
        (button) =>
          button.textContent === "integrations.center.finance.onDemand.view",
      );
    await waitFor(() => viewButton());
    assert.equal(
      h.view.element.querySelectorAll('a[href^="https://files.example.test"]')
        .length,
      0,
    );
    assert.equal(
      h.calls.length,
      0,
      "ready files must not be polled for their redacted URL",
    );
    await click(viewButton());
    await waitFor(() => h.calls.length === 1);
    assert.equal(
      h.view.element.querySelectorAll('a[href^="https://files.example.test"]')
        .length,
      0,
    );
    await h.permissions(["report.view", "report.export"]);
    await waitFor(
      () =>
        h.view.element.querySelectorAll('a[href^="https://files.example.test"]')
          .length === 3,
    );
    await h.permissions(["report.view"]);
    assert.equal(
      h.view.element.querySelectorAll('a[href^="https://files.example.test"]')
        .length,
      0,
    );
  } finally {
    await h.close();
  }
});
