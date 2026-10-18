import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import {
  React,
  act,
  click,
  deferred,
  flush,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";

const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
const h = React.createElement;
const t = (key, values) =>
  values ? `${key} ${Object.values(values).join(" ")}` : key;
const bill = (overrides = {}) => ({
  id: "bill-1",
  status: "PAID",
  totalCents: 1000,
  paidCents: 1000,
  payments: [
    { id: "pay-1", amountCents: 400, method: "CASH" },
    { id: "pay-2", amountCents: 600, method: "DEBIT_MACHINE" },
  ],
  ...overrides,
});

async function setup(context, options = {}) {
  const calls = [];
  const busy = [];
  const printed = [];
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  let server = options.bill ?? bill();
  let closeAttempts = 0;
  let readAttempts = 0;
  const api = {
    closeBill: async (...args) => {
      calls.push(["close", ...args]);
      closeAttempts++;
      if (options.close) return options.close(closeAttempts, server);
      return { ...server, status: "CLOSED", closedAt: "2026-10-17T21:00:00Z" };
    },
    bill: async (...args) => {
      calls.push(["read", ...args]);
      readAttempts++;
      return options.read ? options.read(readAttempts, server) : server;
    },
    registerBillPayment: async () => {
      calls.push(["payment"]);
      throw Error("Closing must never record payment");
    },
    documents: {
      finalBill: async (_token, id) => {
        calls.push(["final-bill", id]);
        return {
          data: {
            billCode: id,
            items: [{ quantity: 2, name: "Coffee", totalCents: 1000 }],
            payments: server.payments,
            paidCents: server.paidCents,
          },
        };
      },
      paymentReceipt: async (_token, id) => {
        calls.push(["payment-receipt", id]);
        return { data: server.payments.find((payment) => payment.id === id) };
      },
    },
  };
  const permissions = options.permissions ?? [
    "bill.close",
    "bill.view",
    "bill.payment.register",
    "document.print_bill",
  ];
  function PrintButton(props) {
    return h(
      "div",
      {
        "data-print": props.reference.id,
        "data-path": props.escposPath,
        "data-auto": String(Boolean(props.autoOpen)),
      },
      h(
        "button",
        { onClick: async () => printed.push(await props.load("fixture")) },
        props.label,
      ),
      h(
        "button",
        {
          "data-paper": "yes",
          onClick: () => props.onClosed?.({ impresso: true }),
        },
        "paper-confirmed",
      ),
      h(
        "button",
        {
          "data-paper": "no",
          onClick: () => props.onClosed?.({ impresso: false }),
        },
        "paper-not-confirmed",
      ),
    );
  }
  const { default: Panel } = loadComponent(
    "components/sell/SellCompletionPanel.tsx",
    {
      "../../lib/api": { api },
      "../../auth/permissions": {
        usePermissions: () => ({ can: (key) => permissions.includes(key) }),
      },
      "../../app/use-branch-settings-context": {
        useBranchSettingsContext: () => ({
          settings:
            options.settingsKnown === false
              ? null
              : { printCustomerBill: options.printCustomerBill ?? true },
        }),
      },
      "../../ui/formatters": { formatCurrency: (value) => String(value) },
      "react-i18next": { useTranslation: () => ({ t }) },
      "../documents/PrintButton": { PrintButton },
      "../settings/fiscal/fiscal-bill-entry": {
        loadFiscalBillStrip: async () => ({
          default: (props) =>
            options.fiscal === false
              ? null
              : h(
                  "div",
                  { "data-fiscal-status": props.billStatus },
                  "fiscal",
                  h(
                    "button",
                    { onClick: () => props.onRecipientDraftChange?.(true) },
                    "edit-recipient",
                  ),
                  h(
                    "button",
                    { onClick: () => props.onRecipientDraftChange?.(false) },
                    "save-recipient",
                  ),
                ),
        }),
      },
    },
  );
  function Wrapper() {
    const [current, setCurrent] = React.useState(server);
    return h(Panel, {
      token: "fixture",
      bill: current,
      onBillChange: (next) => {
        server = next;
        setCurrent(next);
      },
      onBusyChange: React.useCallback((value) => busy.push(value), []),
    });
  }
  const view = await mount(Wrapper, {}, (child) =>
    h(QueryClientProvider, { client }, child),
  );
  context.after(async () => {
    await view.unmount();
    client.clear();
  });
  await flush();
  const button = (key) =>
    [...view.element.querySelectorAll("button")].find(
      (node) => node.textContent === key,
    );
  return { ...view, calls, printed, busy, button };
}

test("partial payment never offers close or final receipt; individual receipt remains available", async (context) => {
  const view = await setup(context, {
    bill: bill({
      status: "PARTIALLY_PAID",
      paidCents: 400,
      payments: [{ id: "pay-1", amountCents: 400 }],
    }),
  });
  assert.equal(Boolean(view.button("sell.finish.action")), false);
  assert.equal(
    Boolean(view.element.querySelector('[data-path$="final-bill"]')),
    false,
  );
  await click(view.button("sell.finish.paymentReceipt 400"));
  assert.equal(view.printed[0].data.amountCents, 400);
  assert.deepEqual(view.calls, [["payment-receipt", "pay-1"]]);
});

test("paid sale waits for an explicit finish; success opens itemized receipt and uses real payment records", async (context) => {
  const view = await setup(context);
  assert.deepEqual(view.calls, []);
  assert.equal(
    view.element.querySelector("[data-fiscal-status]").dataset.fiscalStatus,
    "PAID",
  );
  await click(view.button("sell.finish.action"));
  await waitFor(() =>
    view.element.querySelector('[data-path$="final-bill"][data-auto="true"]'),
  );
  assert.deepEqual(view.calls, [["close", "fixture", "bill-1"]]);
  assert.equal(
    view.element.querySelector("[data-fiscal-status]").dataset.fiscalStatus,
    "CLOSED",
  );
  await click(view.button("sell.finish.print"));
  assert.equal(view.printed[0].data.items[0].quantity, 2);
  assert.deepEqual(
    view.printed[0].data.payments.map((payment) => payment.amountCents),
    [400, 600],
  );
  assert.equal(view.printed[0].data.paidCents, 1000);
});

test("failed close keeps paid sale and retries only closing, never payment", async (context) => {
  const view = await setup(context, {
    close: (attempt, current) => {
      if (attempt === 1) throw Error("Connection refused");
      return { ...current, status: "CLOSED" };
    },
  });
  await click(view.button("sell.finish.action"));
  await waitFor(() => view.button("sell.finish.retry"));
  assert.equal(
    Boolean(view.element.querySelector('[data-path$="final-bill"]')),
    false,
  );
  await click(view.button("sell.finish.retry"));
  await waitFor(() =>
    view.element.querySelector('[data-path$="final-bill"][data-auto="true"]'),
  );
  assert.deepEqual(
    view.calls.map((call) => call[0]),
    ["close", "read", "close"],
  );
});

test("lost close response reconciles CLOSED and prints without a second close or payment", async (context) => {
  const view = await setup(context, {
    close: () => {
      throw Error("Response lost");
    },
    read: (_attempt, current) => ({ ...current, status: "CLOSED" }),
  });
  await click(view.button("sell.finish.action"));
  await waitFor(() =>
    view.element.querySelector('[data-path$="final-bill"][data-auto="true"]'),
  );
  assert.deepEqual(
    view.calls.map((call) => call[0]),
    ["close", "read"],
  );
});

test("unknown close outcome offers read-only reconciliation before another closing attempt", async (context) => {
  const view = await setup(context, {
    close: () => {
      throw Error("lost");
    },
    read: (attempt, current) => {
      if (attempt === 1) throw Error("offline");
      return { ...current, status: "CLOSED" };
    },
  });
  await click(view.button("sell.finish.action"));
  await waitFor(() => view.button("sell.finish.checkStatus"));
  await click(view.button("sell.finish.checkStatus"));
  await waitFor(() => view.element.querySelector('[data-path$="final-bill"]'));
  assert.deepEqual(
    view.calls.map((call) => call[0]),
    ["close", "read", "read"],
  );
});

test("double click during closing sends one command", async (context) => {
  const pending = deferred();
  const view = await setup(context, { close: () => pending.promise });
  await click(view.button("sell.finish.action"));
  await click(view.button("sell.finish.finishing"));
  assert.equal(view.calls.length, 1);
  await act(async () => pending.resolve(bill({ status: "CLOSED" })));
  await waitFor(() => view.element.querySelector('[data-path$="final-bill"]'));
});

test("fiscal disabled still finishes sale and opens ordinary receipt", async (context) => {
  const view = await setup(context, { fiscal: false });
  await click(view.button("sell.finish.action"));
  await waitFor(() =>
    view.element.querySelector('[data-path$="final-bill"][data-auto="true"]'),
  );
  assert.equal(
    Boolean(view.element.querySelector("[data-fiscal-status]")),
    false,
  );
});

test("ordinary printing disabled does not suppress fiscal status", async (context) => {
  const view = await setup(context, { printCustomerBill: false });
  await click(view.button("sell.finish.action"));
  await waitFor(() =>
    view.element.querySelector('[data-fiscal-status="CLOSED"]'),
  );
  assert.equal(Boolean(view.element.querySelector("[data-print]")), false);
  assert.match(view.element.textContent, /sell\.finish\.printDisabled/);
  assert.equal(view.busy.at(-1), false);
});

test("confirmed receipt can be reprinted without closing or charging again; canceled preview remains actionable", async (context) => {
  const view = await setup(context);
  await click(view.button("sell.finish.action"));
  await waitFor(() => view.element.querySelector('[data-path$="final-bill"]'));
  const receipt = view.element.querySelector('[data-path$="final-bill"]');
  await click(receipt.querySelector('[data-paper="no"]'));
  assert.match(view.element.textContent, /sell\.finish\.paperPending/);
  assert.equal(view.busy.at(-1), false);
  await click(view.button("sell.finish.print"));
  await click(receipt.querySelector('[data-paper="yes"]'));
  await click(view.button("sell.finish.reprint"));
  assert.deepEqual(
    view.calls.map((call) => call[0]),
    ["close", "final-bill", "final-bill"],
  );
});

test("no close permission shows who can finish and never offers the write action", async (context) => {
  const view = await setup(context, {
    permissions: ["document.print_bill", "bill.payment.register"],
  });
  assert.equal(Boolean(view.button("sell.finish.action")), false);
  assert.match(view.element.textContent, /sell\.finish\.noPermission/);
  assert.deepEqual(view.calls, []);
});

test("unsaved recipient prevents closing until saved or cleared", async (context) => {
  const view = await setup(context);
  await click(view.button("edit-recipient"));
  assert.equal(view.button("sell.finish.action").disabled, true);
  await click(view.button("sell.finish.action"));
  assert.deepEqual(view.calls, []);
  assert.match(view.element.textContent, /sell\.finish\.saveRecipient/);
  await click(view.button("save-recipient"));
  assert.equal(view.button("sell.finish.action").disabled, false);
  await click(view.button("sell.finish.action"));
  await waitFor(() => view.element.querySelector('[data-path$="final-bill"]'));
});

test("unknown printing setting never defaults to automatic ordinary receipt", async (context) => {
  const view = await setup(context, { settingsKnown: false });
  await click(view.button("sell.finish.action"));
  await waitFor(() =>
    view.element.querySelector('[data-fiscal-status="CLOSED"]'),
  );
  assert.equal(Boolean(view.element.querySelector("[data-print]")), false);
  assert.match(
    view.element.textContent,
    /sell\.finish\.printSettingsUnavailable/,
  );
  assert.equal(view.busy.at(-1), false);
});
