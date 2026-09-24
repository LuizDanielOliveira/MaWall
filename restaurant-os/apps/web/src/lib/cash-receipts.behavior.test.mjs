import assert from "node:assert/strict";
import test from "node:test";
import { loadComponent, mount } from "./test-support/component-harness.mjs";

const translate = (key, values) =>
  values ? `${key} ${Object.values(values).join(" | ")}` : key;
const formatting = loadComponent("ui/formatters.ts", {
  "../i18n": { __esModule: true, default: { t: translate } },
});
formatting.configureFormatting({
  locale: "en-US",
  currency: "USD",
  timeZone: "UTC",
});
const stubs = {
  "react-i18next": { useTranslation: () => ({ t: translate }) },
  "../../i18n": { __esModule: true, default: { t: translate } },
  "../../ui/formatters": formatting,
};
const { CashReceiptsSummary } = loadComponent(
  "components/cash/CashReceiptsSummary.tsx",
  stubs,
);
const { cashSummaryText, cashPaymentOrder, cardReceiptsCents } = loadComponent(
  "components/cash/cash-receipts.ts",
  stubs,
);
const { CashSummaryDocument } = loadComponent(
  "components/documents/CashSummaryDocument.tsx",
  stubs,
);
const { DailyReportDocument } = loadComponent(
  "components/documents/DailyReportDocument.tsx",
  stubs,
);
const money = formatting.formatCurrency;

test("card total includes machine, system terminal and online card receipts exactly once", () => {
  const payments = fixture().payments;
  const amounts = {
    CREDIT_MACHINE: 101,
    DEBIT_MACHINE: 203,
    CARD_TERMINAL_CREDIT: 307,
    CARD_TERMINAL_DEBIT: 409,
    CARD_ONLINE: 70500,
  };
  for (const [method, amountCents] of Object.entries(amounts)) {
    payments[method] = {
      count: 1,
      amountCents,
      grossCents: amountCents + 500,
      reversedCents: 500,
    };
  }
  for (const method of [
    "CASH",
    "PIX_EXTERNAL",
    "PIX_ONLINE",
    "CHANNEL_PREPAID",
    "VOUCHER",
    "COURTESY",
    "PENDING",
  ]) {
    payments[method] = { count: 1, amountCents: 99999 };
  }
  assert.equal(cardReceiptsCents(payments), 71520);
});

test("card total preserves net refunds and zero-valued fully refunded methods", () => {
  const payments = fixture().payments;
  payments.CARD_ONLINE = {
    count: 0,
    amountCents: -1507,
    grossCents: 0,
    reversedCents: 1507,
  };
  payments.CARD_TERMINAL_CREDIT = {
    count: 1,
    amountCents: 0,
    grossCents: 8900,
    reversedCents: 8900,
  };
  assert.equal(cardReceiptsCents(payments), -1507);
  assert.equal(cardReceiptsCents(fixture().payments), 0);
});

function fixture(overrides = {}) {
  return {
    cashRegister: { id: "register-current", status: "OPEN" },
    period: { openedAt: "2026-09-23T12:00:00Z", closedAt: null },
    payments: Object.fromEntries(
      cashPaymentOrder.map((method) => [
        method,
        { count: 0, amountCents: 0, grossCents: 0, reversedCents: 0 },
      ]),
    ),
    cash: {
      openingAmountCents: 1200,
      cashPaymentsCents: 0,
      expectedCashCents: 1200,
      countedCashCents: null,
      differenceCents: null,
    },
    totals: {
      grossPaymentsCents: 8000,
      receivedPaymentsCents: 10000,
      reversedPaymentsCents: 2000,
      netPaymentsCents: 8000,
    },
    refunds: {
      count: 2,
      totalCents: 3500,
      cashCents: 0,
      electronicCents: 3500,
      cashFromOtherRegistersCents: 0,
      items: [],
      truncated: false,
    },
    ...overrides,
  };
}
function value(element, key) {
  const dt = [...element.querySelectorAll("dt")].find(
    (node) =>
      node.textContent === key || node.textContent.startsWith(`${key} `),
  );
  assert.ok(dt, `Missing label ${key}`);
  return dt.nextElementSibling.textContent;
}
async function render(t, component, props) {
  const ui = await mount(component, props);
  t.after(() => ui.unmount());
  return ui;
}

test("linked receipts and reversal-date totals stay separate, with no double subtraction or drawer changes", async (t) => {
  const summary = fixture();
  summary.payments.CARD_ONLINE = {
    count: 1,
    grossCents: 10000,
    reversedCents: 2000,
    amountCents: 8000,
  };
  const before = structuredClone(summary);
  const { element } = await render(t, CashReceiptsSummary, { summary });
  assert.equal(value(element, "cash.receipts.gross"), money(10000));
  assert.equal(value(element, "cash.receipts.refunded"), money(2000));
  assert.equal(value(element, "cash.receipts.net"), money(8000));
  assert.equal(value(element, "cash.receipts.periodTotal"), money(3500));
  assert.equal(value(element, "cash.receipts.cashRefunds"), money(0));
  assert.match(element.textContent, /cash.receipts.linkedBasis/);
  assert.match(element.textContent, /cash.receipts.periodBasis/);
  assert.deepEqual(
    summary,
    before,
    "display must not mutate canonical cash values",
  );
});

test("fully refunded and prepaid/terminal methods remain visible even with zero net", async (t) => {
  const summary = fixture();
  summary.payments.CARD_TERMINAL_CREDIT = {
    count: 1,
    grossCents: 9901,
    reversedCents: 9901,
    amountCents: 0,
  };
  summary.payments.CHANNEL_PREPAID = {
    count: 1,
    grossCents: 4357,
    reversedCents: 0,
    amountCents: 4357,
  };
  const { element } = await render(t, CashReceiptsSummary, { summary });
  const rows = [...element.querySelectorAll(".cash-receipts-method")];
  assert.equal(rows.length, 2);
  assert.match(rows[0].textContent, /cash.paymentMethod.cardTerminalCredit/);
  assert.equal(value(rows[0], "cash.receipts.refunded"), money(9901));
  assert.equal(value(rows[0], "cash.receipts.netShort"), money(0));
  assert.match(rows[1].textContent, /cash.paymentMethod.channelPrepaid/);
});

test("an older server response does not become a false zero-refund claim", async (t) => {
  const summary = fixture({
    totals: { grossPaymentsCents: 4300 },
    refunds: undefined,
  });
  const { element } = await render(t, CashReceiptsSummary, { summary });
  assert.equal(value(element, "cash.receipts.gross"), "—");
  assert.equal(value(element, "cash.receipts.refunded"), "—");
  assert.equal(value(element, "cash.receipts.net"), money(4300));
  assert.match(element.textContent, /cash.receipts.breakdownUnavailable/);
  assert.doesNotMatch(element.textContent, /cash.receipts.noRefunds/);
});

test("pending records are not presented or copied as money received", async (t) => {
  const summary = fixture();
  summary.payments.PENDING = {
    count: 1,
    grossCents: 99887,
    reversedCents: 0,
    amountCents: 99887,
  };
  const { element } = await render(t, CashReceiptsSummary, { summary });
  assert.doesNotMatch(element.textContent, /cash.paymentMethod.pending/);
  assert.equal(element.querySelectorAll(".cash-receipts-method").length, 0);
  assert.ok(!cashSummaryText(translate, summary).includes(money(99887)));
});

test("refunds from an earlier cash drawer show origin, kind, reason and bounded-list warning", async (t) => {
  const summary = fixture();
  summary.refunds = {
    count: 103,
    totalCents: 7900,
    cashCents: 1900,
    electronicCents: 6000,
    cashFromOtherRegistersCents: 1900,
    truncated: true,
    items: [
      {
        id: "reversal",
        method: "CASH",
        kind: "VOID",
        amountCents: 1900,
        reason: "Registro duplicado",
        createdAt: "2026-09-23T13:00:00Z",
        originalCashRegisterId: "register-old",
      },
    ],
  };
  const { element } = await render(t, CashReceiptsSummary, { summary });
  assert.match(element.textContent, /cash.receipts.otherDrawer/);
  const details = element.querySelector("details");
  assert.equal(details.open, false);
  assert.match(details.textContent, /cash.receipts.void/);
  assert.match(details.textContent, /Registro duplicado/);
  assert.match(details.textContent, /cash.receipts.otherRegister/);
  assert.match(details.textContent, /cash.receipts.truncated/);
  assert.equal(
    element.querySelectorAll("button").length,
    0,
    "read-only summary must not offer financial actions",
  );
});

test("copied summary preserves cents, unknown counts and both refund bases", () => {
  const summary = fixture();
  summary.payments.PIX_ONLINE = {
    count: 1,
    grossCents: 1057,
    reversedCents: 57,
    amountCents: 1000,
  };
  const text = cashSummaryText(translate, summary);
  assert.ok(text.includes(`cash.receipts.net: ${money(8000)}`));
  assert.ok(text.includes(`cash.receipts.periodTitle: ${money(3500)}`));
  assert.ok(text.includes(`cash.copy.counted —`));
  assert.ok(text.includes(`cash.copy.difference —`));
  assert.ok(text.includes(money(57)));
  summary.cash.countedCashCents = 0;
  summary.cash.differenceCents = -1200;
  const counted = cashSummaryText(translate, summary);
  assert.ok(counted.includes(`cash.copy.counted ${money(0)}`));
  assert.ok(counted.includes(`cash.copy.difference ${money(-1200)}`));
});

const envelope = (data) => ({
  data,
  branch: { currency: "USD", timezone: "UTC" },
});
test("cash print preserves linked and period reversals without subtracting electronic amounts from drawer", async (t) => {
  const data = {
    name: "Caixa",
    registerCode: "C-1",
    partial: true,
    openedAt: null,
    closedAt: null,
    openedBy: null,
    closedBy: null,
    drawer: {
      opening: 1200,
      cashReceived: 0,
      entradas: 0,
      saidas: 0,
      sangrias: 0,
      ajustes: 0,
      expected: 1200,
      counted: null,
      difference: null,
    },
    totals: {
      receivedPaymentsCents: 10000,
      reversedPaymentsCents: 10000,
      netPaymentsCents: 0,
    },
    refunds: fixture().refunds,
    payments: [
      {
        method: "CARD_ONLINE",
        grossCents: 10000,
        reversedCents: 10000,
        amountCents: 0,
      },
    ],
    note: null,
  };
  const { element } = await render(t, CashSummaryDocument, {
    envelope: envelope(data),
  });
  assert.equal(value(element, "documents.cash.expected"), money(1200));
  assert.equal(value(element, "documents.cash.netReceived"), money(0));
  assert.equal(
    value(element, "documents.cash.confirmedReversals"),
    money(10000),
  );
  assert.equal(value(element, "documents.cash.reversalsCount"), money(3500));
  assert.match(element.textContent, /documents.cash.methodBreakdown/);
});

test("daily print shows a refund-only day with negative net and no new receipts", async (t) => {
  const data = {
    overview: {
      period: { from: "2026-09-23T00:00:00Z", to: "2026-09-23T23:59:59Z" },
      sales: {
        grossSalesCents: 0,
        serviceFeeCents: 0,
        discountCents: 0,
        netSalesCents: 0,
        billsClosed: 0,
        itemsSold: 0,
        averageTicketCents: 0,
      },
      operations: {
        sessionsCount: 0,
        averageSessionMinutes: 0,
        ticketsDelivered: 0,
        reservationsCount: 0,
      },
      inventory: { cmvCents: 0, cmvPercent: 0, wasteCostCents: 0 },
    },
    payments: {
      grossCents: 0,
      reversedCents: 1507,
      reversedCount: 1,
      totalCents: -1507,
      methods: [],
    },
    topProducts: [],
  };
  const { element } = await render(t, DailyReportDocument, {
    envelope: envelope(data),
  });
  assert.equal(value(element, "documents.report.grossReceived"), money(0));
  assert.equal(
    value(element, "documents.report.confirmedReversals"),
    money(1507),
  );
  assert.equal(value(element, "documents.report.netReceived"), money(-1507));
  assert.match(element.textContent, /documents.report.paymentBasis/);
});
