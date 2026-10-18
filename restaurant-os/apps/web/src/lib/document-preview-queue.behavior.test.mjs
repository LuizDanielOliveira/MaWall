import assert from "node:assert/strict";
import test from "node:test";
import {
  React,
  act,
  click,
  deferred,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";

const h = React.createElement;

function setup() {
  const state = {
    token: "cookie",
    sessionVersion: 1,
    authorizationIdentity: 1,
    branchId: "branch-a",
    allowed: true,
    loads: [],
    closed: [],
    audit: [],
    thermal: false,
    sends: [],
    payload: async () => ({ base64: "QQ==" }),
    transport: async () => {},
  };
  const { PrintButton } = loadComponent(
    "components/documents/PrintButton.tsx",
    {
      "react-i18next": { useTranslation: () => ({ t: (key) => key }) },
      "../../auth/use-auth": {
        useAuth: () => ({
          token: state.token,
          sessionVersion: state.sessionVersion,
          authorizationIdentity: state.authorizationIdentity,
          user: {
            id: "operator",
            tenantId: "tenant-a",
            branchId: state.branchId,
          },
        }),
      },
      "../../auth/permissions": {
        usePermissions: () => ({ can: () => state.allowed }),
      },
      "../../lib/operator-error": {
        operatorErrorMessage: (_error, _t, fallback) => fallback,
      },
      "../../lib/api": {
        api: {
          documents: {
            logPrint: async (_token, entry) => state.audit.push(entry.action),
            escpos: () => state.payload(),
          },
        },
      },
      "../../lib/desktop-bridge": { getDesktopBridge: () => null },
      "../../lib/thermal-printer": {
        forgetPrinterRoute() {},
        printEscPosBase64: async (...args) => {
          state.sends.push(args);
          return state.transport();
        },
        printerRoleForDocument: () => "cashier",
        thermalPrintingSupported: () => state.thermal,
      },
      "./DocumentPreviewModal": {
        DocumentPreviewModal: ({
          envelope,
          error,
          onClose,
          onPrint,
          onPrintThermal,
        }) =>
          h(
            "article",
            { "data-preview": envelope?.title ?? "error" },
            error,
            h("button", { "data-close": true, onClick: onClose }, "Close"),
            h("button", { "data-print": true, onClick: onPrint }, "Print"),
            onPrintThermal
              ? h(
                  "button",
                  { "data-thermal": true, onClick: onPrintThermal },
                  "Thermal",
                )
              : null,
          ),
      },
    },
  );
  function Fixture({ ids = ["bill", "fiscal"], waiting, manual = false, stable = false }) {
    return h(
      React.Fragment,
      null,
      ...ids.map((id) =>
        h(PrintButton, {
          key: stable ? "slot" : id,
          label: id,
          autoOpen: !manual,
          permission: "document.print_bill",
          reference: { type: "bill", id },
          escposPath: `bills/${id}/final-bill`,
          load: async () => {
            state.loads.push(id);
            if (waiting?.id === id) return waiting.promise;
            return {
              title: id,
              type: "final_bill",
              layout: "thermal80",
              data: {},
            };
          },
          onClosed: (result) => state.closed.push({ id, ...result }),
        }),
      ),
    );
  }
  return { Fixture, state };
}

test("counter receipt and fiscal preview serialize through the actual exit, without claiming paper", async (t) => {
  const { Fixture, state } = setup();
  const ui = await mount(Fixture);
  t.after(() => ui.unmount());
  assert.deepEqual(state.loads, ["bill"]);
  assert.equal(document.querySelectorAll("[data-preview]").length, 1);
  await click(document.querySelector("[data-close]"));
  assert.deepEqual(state.closed, [{ id: "bill", impresso: false }]);
  assert.deepEqual(
    state.loads,
    ["bill"],
    "next document waits until the old print DOM leaves",
  );
  await waitFor(() => document.querySelector('[data-preview="fiscal"]'));
  assert.deepEqual(state.loads, ["bill", "fiscal"]);
  assert.equal(document.querySelectorAll("[data-preview]").length, 1);
  assert.deepEqual(state.audit, ["document.previewed", "document.previewed"]);
});

test("leaving the counter cancels queued receipts and ignores a late document response", async (t) => {
  const { Fixture, state } = setup();
  const first = deferred();
  const ui = await mount(Fixture, {
    waiting: { id: "bill", promise: first.promise },
  });
  t.after(() => ui.unmount());
  assert.deepEqual(state.loads, ["bill"]);
  await ui.render({ ids: ["next"] });
  await waitFor(() => document.querySelector('[data-preview="next"]'));
  await act(async () =>
    first.resolve({ title: "stale", type: "final_bill", data: {} }),
  );
  assert.deepEqual(state.loads, ["bill", "next"]);
  assert.equal(document.querySelector('[data-preview="stale"]'), null);
  assert.equal(document.querySelectorAll("[data-preview]").length, 1);
});

test("failed receipt stays reviewable and dismissing it releases the fiscal preview", async (t) => {
  const { Fixture, state } = setup();
  const pending = deferred();
  const ui = await mount(Fixture, {
    waiting: { id: "bill", promise: pending.promise },
  });
  t.after(() => ui.unmount());
  await act(async () => pending.reject(new Error("network")));
  assert.ok(document.querySelector('[data-preview="error"]'));
  assert.deepEqual(state.loads, ["bill"]);
  await click(document.querySelector("[data-close]"));
  await waitFor(() => document.querySelector('[data-preview="fiscal"]'));
  assert.deepEqual(state.audit, ["document.previewed"]);
});

test("StrictMode does not release a visible preview or duplicate its load", async (t) => {
  const { Fixture, state } = setup();
  const ui = await mount(Fixture, {}, (child) =>
    h(React.StrictMode, null, child),
  );
  t.after(() => ui.unmount());
  assert.deepEqual(state.loads, ["bill"]);
  assert.equal(document.querySelectorAll("[data-preview]").length, 1);
  await click(document.querySelector("[data-close]"));
  await waitFor(() => document.querySelector('[data-preview="fiscal"]'));
  assert.deepEqual(state.loads, ["bill", "fiscal"]);
});

test("session change removes the old printable document and queued work", async (t) => {
  const { Fixture, state } = setup();
  const ui = await mount(Fixture);
  t.after(() => ui.unmount());
  state.sessionVersion++;
  await ui.render({});
  assert.equal(document.querySelectorAll("[data-preview]").length, 0);
  assert.deepEqual(state.loads, ["bill"]);
});

test("branch changes cancel print work although the cookie session marker stays the same", async (t) => {
  const { Fixture, state } = setup();
  const ui = await mount(Fixture);
  t.after(() => ui.unmount());
  state.branchId = "branch-b";
  await ui.render({});
  assert.equal(document.querySelectorAll("[data-preview]").length, 0);
  assert.deepEqual(state.loads, ["bill"]);
});

test("late ESC/POS response after departure cannot submit to a printer", async (t) => {
  const { Fixture, state } = setup();
  state.thermal = true;
  const payload = deferred();
  state.payload = () => payload.promise;
  const ui = await mount(Fixture, { ids: ["bill"] });
  t.after(() => ui.unmount());
  await click(document.querySelector("[data-thermal]"));
  await ui.render({ ids: ["next"] });
  await act(async () => payload.resolve({ base64: "QQ==" }));
  assert.deepEqual(state.sends, []);
  assert.deepEqual(state.loads, ["bill", "next"]);
  assert.ok(document.querySelector('[data-preview="next"]'));
});

test("an already submitted thermal write settles before the next document can print", async (t) => {
  const { Fixture, state } = setup();
  state.thermal = true;
  const submitted = deferred();
  state.transport = () => submitted.promise;
  const ui = await mount(Fixture, { ids: ["bill"] });
  t.after(() => ui.unmount());
  await click(document.querySelector("[data-thermal]"));
  assert.equal(state.sends.length, 1);
  await ui.render({ ids: ["next"] });
  assert.deepEqual(state.loads, ["bill"]);
  await act(async () => submitted.resolve());
  await waitFor(() => document.querySelector('[data-preview="next"]'));
  assert.deepEqual(state.loads, ["bill", "next"]);
  assert.equal(state.audit.includes("document.printed"), false);
});

test("leaving before the browser print timer cancels it and cannot print a replacement preview", async (t) => {
  const { Fixture, state } = setup();
  const ui = await mount(Fixture, { ids: ["bill"] });
  t.after(() => ui.unmount());
  const timeout = window.setTimeout.bind(window);
  const clear = window.clearTimeout.bind(window);
  const scheduled = [];
  const cleared = [];
  t.mock.method(window, "setTimeout", (callback, delay, ...args) => {
    if (delay !== 60) return timeout(callback, delay, ...args);
    scheduled.push(callback);
    return 98765;
  });
  t.mock.method(window, "clearTimeout", (id) => {
    cleared.push(id);
    clear(id);
  });
  const print = t.mock.method(window, "print", () => {});
  await click(document.querySelector("[data-print]"));
  await ui.render({ ids: ["next"] });
  assert.ok(cleared.includes(98765));
  await act(async () => scheduled.forEach((callback) => callback()));
  assert.equal(print.mock.callCount(), 0);
  assert.equal(document.body.classList.contains("printing-document"), false);
  assert.deepEqual(state.loads, ["bill", "next"]);
});

test("manual double click enqueues one request and permissions cancel pending work", async (t) => {
  const { Fixture, state } = setup();
  const ui = await mount(Fixture, { manual: true });
  t.after(() => ui.unmount());
  const buttons = ui.element.querySelectorAll(".doc-print-btn");
  await click(buttons[0]);
  await click(buttons[1]);
  await click(buttons[1]);
  assert.deepEqual(state.loads, ["bill"]);
  state.allowed = false;
  await ui.render({ manual: true });
  assert.equal(document.querySelectorAll("[data-preview]").length, 0);
  assert.deepEqual(state.loads, ["bill"]);
});

test("a departing document cannot cancel a replacement auto preview in the same button", async (t) => {
  const { Fixture, state } = setup();
  const ui = await mount(Fixture, { ids: ["first"], manual: true, stable: true });
  t.after(() => ui.unmount());
  await click(ui.element.querySelector(".doc-print-btn"));
  assert.ok(document.querySelector('[data-preview="first"]'));
  await ui.render({ ids: ["next"], manual: false, stable: true });
  await waitFor(() => document.querySelector('[data-preview="next"]'));
  assert.deepEqual(state.loads, ["first", "next"]);
  assert.equal(document.querySelectorAll("[data-preview]").length, 1);
});
