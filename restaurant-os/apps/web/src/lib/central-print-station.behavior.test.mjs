import assert from "node:assert/strict";
import test from "node:test";
import {
  act,
  click,
  deferred,
  input,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";

let state;
const page = (items = []) => ({
  items,
  asOf: "2026-10-17T12:00:00Z",
  nextCursor: null,
});
const target = {
  id: "dispatch-1",
  ticketId: "ticket-1",
  orderId: "order-1",
  referenceCode: "P-123",
  documentType: "KITCHEN_TICKET",
  printerName: "WiFi kitchen",
  deviceId: "other-terminal",
  state: "UNCERTAIN",
  attempt: 2,
  claimedAt: "2026-10-17T10:00:00Z",
};
const claim = () => ({
  claimed: true,
  claimToken: "claim-token",
  payload: { base64: "QQ==" },
  dispatch: { ...target, state: "RESERVED" },
});
const { default: CentralPrintStation } = loadComponent(
  "components/documents/CentralPrintStation.tsx",
  {
    "react-i18next": {
      useTranslation: () => ({
        t: (key, values) => (values?.id ? `${key} ${values.id}` : key),
      }),
    },
    "../../lib/desktop-bridge": {
      getDesktopBridge: () => state.bridge,
      centralPrintingSupported: (bridge) =>
        typeof bridge?.printing.printEscPosTo === "function",
    },
    "../../lib/api": {
      api: {
        orderAutoPrintCandidates: async (_token, query) => {
          state.queries.push(query);
          return page(state.candidates);
        },
        orderAutoPrintReceipts: async () => page(),
        printFeedHeartbeat: async () => ({}),
        documents: {
          activateProductionPrint: async () => ({
            watchingSince: "1970-01-01T00:00:01.000Z",
          }),
          productionPrintDispatches: async (_token, filter) => ({
            items:
              filter === "SUBMITTED" ? (state.history ?? []) : state.pending,
          }),
          claimProductionPrint: async (...args) => {
            state.claims.push(args);
            return state.claim ? state.claim() : claim();
          },
          productionPrintResult: async (...args) => {
            state.results.push(args);
            return { ...target, state: args[3].outcome };
          },
          reprintProductionPrint: async (...args) => {
            state.reprints.push(args);
            return state.reprint ? state.reprint() : claim();
          },
          confirmProductionPrint: async (...args) => {
            state.confirms.push(args);
            return { ...target, state: "CONFIRMED" };
          },
        },
      },
    },
  },
);

const props = {
  token: "fixture",
  scope: "tenant:branch",
  canKitchen: true,
  canBar: true,
  canCashier: true,
  canReprint: true,
};
const findButton = (ui, text) =>
  [...ui.element.querySelectorAll("button")].find(
    (button) => button.textContent === text,
  );
async function setup(context, overrides = {}) {
  state = {
    candidates: [],
    pending: [],
    queries: [],
    claims: [],
    results: [],
    sends: [],
    reprints: [],
    confirms: [],
    ...overrides,
  };
  const current = state;
  state.bridge = {
    version: "1",
    platform: "win32",
    printing: {
      getRoutes: async () => ({
        kitchen: "WiFi kitchen",
        bar: "Bluetooth bar",
        cashier: "USB cashier",
      }),
      listPrinters: async () =>
        ["WiFi kitchen", "Bluetooth bar", "USB cashier"].map((name) => ({
          name,
        })),
      printEscPos: async () => assert.fail("legacy unbound printing"),
      printEscPosTo: async (...args) => {
        current.sends.push(args.slice(0, 2));
        assert.equal(args[2], "WiFi kitchen");
        return { status: "submitted" };
      },
      openSettings: async () => {},
    },
  };
  if (overrides.legacy) delete state.bridge.printing.printEscPosTo;
  window.localStorage.clear();
  window.localStorage.setItem("mawall.orders.channel-auto-print", "1");
  window.localStorage.setItem(
    "mawall.production-print.since:tenant:branch",
    "1000",
  );
  const ui = await mount(CentralPrintStation, { ...props, ...overrides.props });
  if (overrides.pending?.length && !overrides.props) {
    await act(async () => {
      const details = ui.element.querySelector("details");
      details.open = true;
      details.dispatchEvent(new Event("toggle"));
    });
  }
  context.after(async () => {
    await ui.unmount();
    window.localStorage.clear();
  });
  return { ui, state: current };
}

test("real central consumes the fixed cursor and submits without a print dialog", async (context) => {
  const { ui, state } = await setup(context, {
    candidates: [
      {
        ticketId: "ticket-1",
        candidateAt: "2026-10-15T10:00:00Z",
        order: {
          id: "order-1",
          origin: "INTERNAL",
          status: "SENT",
          kitchenTickets: [
            { id: "ticket-1", kitchenStation: { type: "KITCHEN" } },
          ],
        },
      },
    ],
  });
  await waitFor(() => state.results.length === 1);
  assert.equal(state.queries[0].since, "1970-01-01T00:00:01.000Z");
  assert.equal(state.queries[0].scope, "central");
  assert.deepEqual(state.sends, [["QQ==", "kitchen"]]);
  assert.equal(state.results[0][3].outcome, "SUBMITTED");
  assert.equal(ui.element.querySelector('[role="dialog"]'), null);
  await click(findButton(ui, "centralPrint.pause"));
  assert.equal(
    window.localStorage.getItem("mawall.orders.channel-auto-print"),
    "0",
  );
  assert.equal(
    window.localStorage.getItem("mawall.production-print.since:tenant:branch"),
    "1000",
  );
});

test("revoking permission while a claim is pending never reaches the printer", async (context) => {
  const waiting = deferred();
  const { ui, state } = await setup(context, {
    claim: () => waiting.promise,
    candidates: [
      {
        ticketId: "ticket-1",
        order: {
          id: "order-1",
          origin: "INTERNAL",
          status: "SENT",
          kitchenTickets: [
            { id: "ticket-1", kitchenStation: { type: "KITCHEN" } },
          ],
        },
      },
    ],
  });
  await waitFor(() => state.claims.length === 1);
  await ui.render({
    ...props,
    canKitchen: false,
    canBar: false,
    canCashier: false,
  });
  await act(async () => waiting.resolve(claim()));
  await waitFor(() => state.results.length === 1);
  assert.deepEqual(state.sends, []);
  assert.equal(state.results[0][3].outcome, "FAILED");
});

test("uncertain jobs require a human reason and duplicate acknowledgement before reprint", async (context) => {
  const { ui, state } = await setup(context, { pending: [target] });
  await waitFor(
    () =>
      Boolean(findButton(ui, "centralPrint.reprint")) &&
      !findButton(ui, "centralPrint.reprint").disabled,
  );
  assert.equal(state.sends.length, 0);
  assert.match(ui.element.textContent, /P-123/);
  await click(findButton(ui, "centralPrint.reprint"));
  const send = findButton(ui, "centralPrint.sendAgain");
  assert.equal(send.disabled, true);
  await input(
    ui.element.querySelector('input:not([type="checkbox"])'),
    "Papel acabou; fila conferida",
  );
  assert.equal(send.disabled, true);
  await click(ui.element.querySelector('input[type="checkbox"]'));
  assert.equal(send.disabled, false);
  await click(send);
  await waitFor(() => state.results.length === 1);
  assert.equal(state.reprints[0][3].acknowledgeDuplicateRisk, true);
  assert.equal(state.reprints[0][3].expectedAttempt, 2);
  assert.match(state.reprints[0][3].requestId, /^[0-9a-f-]{36}$/);
  assert.equal(state.sends.length, 1);
  assert.equal(
    state.confirms.length,
    0,
    "submission is not human paper confirmation",
  );
});

test("explicit paper confirmation carries the viewed attempt and never prints", async (context) => {
  const { ui, state } = await setup(context, { pending: [target] });
  await waitFor(
    () =>
      Boolean(findButton(ui, "centralPrint.confirmPaper")) &&
      !findButton(ui, "centralPrint.confirmPaper").disabled,
  );
  await click(findButton(ui, "centralPrint.confirmPaper"));
  assert.deepEqual(state.confirms, [
    ["fixture", "kitchen-ticket", "ticket-1", 2],
  ]);
  assert.deepEqual(state.sends, []);
});

test("a montagem global, sem controles, mostra a pendencia: comanda incerta nao trava a fila em silencio", async (context) => {
  const { ui, state } = await setup(context, {
    pending: [target],
    props: { showControls: false },
  });
  await waitFor(() => Boolean(ui.element.querySelector("details summary")));
  assert.match(
    ui.element.querySelector("details summary").textContent,
    /centralPrint\.review/,
  );
  await act(async () => {
    const details = ui.element.querySelector("details");
    details.open = true;
    details.dispatchEvent(new Event("toggle"));
  });
  await waitFor(
    () =>
      Boolean(findButton(ui, "centralPrint.confirmPaper")) &&
      !findButton(ui, "centralPrint.confirmPaper").disabled,
  );
  await click(findButton(ui, "centralPrint.confirmPaper"));
  assert.deepEqual(state.confirms, [
    ["fixture", "kitchen-ticket", "ticket-1", 2],
  ]);
  assert.deepEqual(state.sends, []);
});

test("a montagem global, sem controles e sem pendencia, nao desenha nada", async (context) => {
  const { ui } = await setup(context, { props: { showControls: false } });
  await act(async () => new Promise((resolve) => setTimeout(resolve, 50)));
  assert.equal(ui.element.querySelector("section"), null);
});

test("a destination operator without reprint permission can confirm paper but cannot request another copy", async (context) => {
  const { ui, state } = await setup(context, { pending: [target] });
  await ui.render({ ...props, canReprint: false });
  await waitFor(
    () =>
      Boolean(findButton(ui, "centralPrint.confirmPaper")) &&
      !findButton(ui, "centralPrint.confirmPaper").disabled,
  );
  assert.equal(findButton(ui, "centralPrint.reprint"), undefined);
  assert.equal(ui.element.querySelector("form"), null);
  await click(findButton(ui, "centralPrint.confirmPaper"));
  assert.equal(state.confirms.length, 1);
  assert.deepEqual(state.reprints, []);
  assert.deepEqual(state.sends, []);
});

test("revoking reprint permission during reservation blocks the native submission", async (context) => {
  const waiting = deferred();
  const { ui, state } = await setup(context, {
    pending: [target],
    reprint: () => waiting.promise,
  });
  await waitFor(
    () =>
      Boolean(findButton(ui, "centralPrint.reprint")) &&
      !findButton(ui, "centralPrint.reprint").disabled,
  );
  await click(findButton(ui, "centralPrint.reprint"));
  await input(
    ui.element.querySelector('input:not([type="checkbox"])'),
    "Fila conferida; papel ausente",
  );
  await click(ui.element.querySelector('input[type="checkbox"]'));
  await click(findButton(ui, "centralPrint.sendAgain"));
  await waitFor(() => state.reprints.length === 1);
  await ui.render({ ...props, canReprint: false });
  await act(async () => waiting.resolve(claim()));
  await waitFor(() => state.results.length === 1);
  assert.equal(state.results[0][3].outcome, "FAILED");
  assert.deepEqual(state.sends, []);
  assert.equal(findButton(ui, "centralPrint.reprint"), undefined);
  assert.equal(ui.element.querySelector("form"), null);
});

test("older desktop sees update guidance and never acquires an automatic claim", async (context) => {
  const { ui, state } = await setup(context, { legacy: true });
  assert.match(ui.element.textContent, /centralPrint.updateRequired/);
  assert.deepEqual(state.queries, []);
  assert.deepEqual(state.claims, []);
  assert.deepEqual(state.sends, []);
});

test("submitted history remains reviewable after queue acceptance without claiming paper output", async (context) => {
  const { ui, state } = await setup(context, {
    history: [{ ...target, state: "SUBMITTED" }],
  });
  const details = [...ui.element.querySelectorAll("details")].find(
    (element) =>
      element.querySelector("summary").textContent === "centralPrint.history",
  );
  await act(async () => {
    details.open = true;
    details.dispatchEvent(new Event("toggle"));
  });
  await waitFor(
    () =>
      Boolean(findButton(ui, "centralPrint.confirmPaper")) &&
      !findButton(ui, "centralPrint.confirmPaper").disabled,
  );
  assert.match(details.textContent, /centralPrint.submittedState/);
  assert.match(details.textContent, /P-123/);
  await click(findButton(ui, "centralPrint.confirmPaper"));
  assert.equal(state.confirms[0][3], 2);
  assert.deepEqual(state.sends, []);
});
