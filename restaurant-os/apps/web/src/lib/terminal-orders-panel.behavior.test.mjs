import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import {
  React,
  act,
  click,
  input,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";
const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
const { ApiError } = loadComponent("lib/api-error.ts");
const h = React.createElement;
const row = () => ({
  publicId: "terminal-1",
  deviceId: "SMART__123456",
  label: "Salao",
  family: "SMART",
  homeSurface: "FLOOR",
  printOnTerminal: false,
  active: true,
  inService: false,
  operatingMode: "STANDALONE",
  modeRequestedAt: null,
  modeCheckedAt: null,
  lastSeenAt: null,
  providerStoreId: "store",
  providerPosId: "pos",
  readiness: "NOT_PDV",
  setupInProgress: false,
  busy: null,
});
const button = (view, label) =>
  [...view.element.querySelectorAll("button")].find(
    (item) => item.textContent === label,
  );

async function open({
  canManage = true,
  branchReleased = true,
  terminals = [row()],
  failures = {},
  delayedSetup,
} = {}) {
  const user = { id: "user", tenantId: "tenant", branchId: "branch" };
  let panel = {
    accountLinked: true,
    environment: "sandbox",
    branchReleased,
    terminals,
  };
  const calls = [];
  const snapshot = () => structuredClone(panel);
  const api = {
    list: async () =>
      user.branchId === "other" ? { ...snapshot(), terminals: [] } : snapshot(),
    discover: async () => ({
      panel: snapshot(),
      devices: [
        {
          id: "PRO__777777",
          operatingMode: "PDV",
          storeId: "s",
          posId: "p",
          externalPosId: null,
        },
      ],
    }),
  };
  for (const name of ["setup", "verify", "update", "unpair", "pair"]) {
    api[name] = async (...args) => {
      calls.push([name, ...structuredClone(args)]);
      if (failures[name]?.length) throw failures[name].shift();
      if (name === "setup" && delayedSetup) return delayedSetup;
      if (name === "setup")
        panel.terminals[0] = {
          ...panel.terminals[0],
          modeRequestedAt: "2026-10-21T00:00:00Z",
          readiness: "NEEDS_RESTART",
        };
      if (name === "verify")
        panel.terminals[0] = {
          ...panel.terminals[0],
          inService: true,
          operatingMode: "PDV",
          readiness: "READY",
        };
      if (name === "unpair") panel.terminals = [];
      if (name === "update")
        panel.terminals[0] = { ...panel.terminals[0], ...args[2] };
      if (name === "pair")
        panel.terminals.push({
          ...row(),
          ...args[1],
          active: false,
          inService: false,
        });
      return snapshot();
    };
  }
  let serial = 0;
  const { OrdersTerminalPanel } = loadComponent(
    "components/settings/OrdersTerminalPanel.tsx",
    {
      "../../auth/permissions": {
        usePermissions: () => ({
          user,
        }),
      },
      "../../lib/api": { newIdempotencyKey: () => `gesture-${++serial}` },
      "../../lib/terminal-orders-api": { terminalOrdersApi: api },
      "../../lib/api-error": { ApiError },
      "../../lib/operator-error": {
        serverErrorCode: (err) => err.payload?.code ?? null,
        operatorErrorMessage: (_err, _t, fallback) => fallback,
      },
      "../../ui/formatters": { formatDateTime: (value) => value },
      "react-i18next": { useTranslation: () => ({ t: (key) => key }) },
    },
  );
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false },
    },
  });
  const view = await mount(
    OrdersTerminalPanel,
    { token: "test-session", canManage },
    (child) => h(QueryClientProvider, { client }, child),
  );
  await waitFor(() =>
    view.element.textContent.includes(
      terminals.length ? "Salao" : "settings.ordersTerminal.empty",
    ),
  );
  return {
    ...view,
    calls,
    client,
    changeBranch: async () => {
      user.branchId = "other";
      await view.render({ token: "test-session", canManage });
    },
    close: async () => {
      await view.unmount();
      client.clear();
    },
  };
}

test("readonly can inspect devices but cannot configure or remove them", async () => {
  const view = await open({ canManage: false });
  try {
    assert.equal(view.element.querySelectorAll("button").length, 0);
    assert.ok(
      view.element.textContent.includes(
        "settings.ordersTerminal.state.NOT_PDV",
      ),
    );
    assert.equal(view.calls.length, 0);
  } finally {
    await view.close();
  }
});

test("changing branch clears device state and discards an older setup response", async () => {
  let resolve;
  const delayedSetup = new Promise((done) => {
    resolve = done;
  });
  const view = await open({ delayedSetup });
  try {
    await click(button(view, "settings.ordersTerminal.setup"));
    await view.changeBranch();
    await waitFor(() =>
      view.element.textContent.includes("settings.ordersTerminal.empty"),
    );
    view.client.removeQueries({
      queryKey: ["payment-terminals-orders", "user:tenant:branch:direct"],
    });
    await act(async () =>
      resolve({
        accountLinked: true,
        environment: "sandbox",
        branchReleased: true,
        terminals: [
          {
            ...row(),
            label: "Late old branch",
            readiness: "READY",
            inService: true,
          },
        ],
      }),
    );
    assert.equal(view.element.textContent.includes("Late old branch"), false);
    assert.equal(view.element.textContent.includes("Salao"), false);
    assert.equal(
      view.client.getQueryData([
        "payment-terminals-orders",
        "user:tenant:branch:direct",
      ]),
      undefined,
    );
  } finally {
    await view.close();
  }
});

test("closed release preserves the exit and failed unpair preserves the device", async () => {
  const view = await open({
    branchReleased: false,
    failures: { unpair: [new Error("network")] },
  });
  try {
    assert.equal(button(view, "settings.ordersTerminal.setup"), undefined);
    assert.equal(
      button(view, "settings.pointTerminal.actions.discover"),
      undefined,
    );
    await click(button(view, "settings.pointTerminal.actions.unpair"));
    await click(button(view, "settings.pointTerminal.unpair.confirm"));
    await waitFor(() => view.element.querySelector('[role="alert"]'));
    assert.ok(view.element.textContent.includes("Salao"));
    assert.ok(button(view, "settings.pointTerminal.unpair.confirm"));
  } finally {
    await view.close();
  }
});

test("setup does not imply ready: restart and a fresh verify are separate actions", async () => {
  const view = await open();
  try {
    await click(button(view, "settings.ordersTerminal.setup"));
    await waitFor(() =>
      view.element.textContent.includes(
        "settings.ordersTerminal.state.NEEDS_RESTART",
      ),
    );
    assert.equal(
      view.element.textContent.includes("settings.ordersTerminal.state.READY"),
      false,
    );
    await click(button(view, "settings.ordersTerminal.verify"));
    await waitFor(() =>
      view.element.textContent.includes("settings.ordersTerminal.state.READY"),
    );
    assert.deepEqual(
      view.calls.map((entry) => entry[0]),
      ["setup", "verify"],
    );
  } finally {
    await view.close();
  }
});

test("uncertain setup retry reuses the gesture; a completed setup starts a new gesture", async () => {
  const view = await open({
    failures: { setup: [new ApiError("timeout", 0, null)] },
  });
  try {
    await click(button(view, "settings.ordersTerminal.setup"));
    await waitFor(() => view.element.querySelector('[role="alert"]'));
    await click(button(view, "settings.ordersTerminal.setup"));
    await waitFor(
      () =>
        view.calls.length === 2 &&
        !button(view, "settings.ordersTerminal.setup").disabled,
    );
    assert.equal(view.calls[0][3], view.calls[1][3]);
    await click(button(view, "settings.ordersTerminal.setup"));
    assert.notEqual(view.calls[1][3], view.calls[2][3]);
  } finally {
    await view.close();
  }
});

test("pair requires an explicit physical model and never marks the device ready", async () => {
  const view = await open({ terminals: [] });
  try {
    await click(button(view, "settings.pointTerminal.actions.discover"));
    await waitFor(() => view.element.querySelector("form"));
    const form = view.element.querySelector("form");
    const fields = form.querySelectorAll("select");
    assert.equal(fields[1].value, "");
    await input(form.querySelector('input:not([type="checkbox"])'), "Balcao");
    assert.equal(form.querySelector('button[type="submit"]').disabled, true);
    await input(fields[1], "PRO");
    await click(form.querySelector('button[type="submit"]'));
    await waitFor(() => view.calls.some((entry) => entry[0] === "pair"));
    const sent = view.calls.find((entry) => entry[0] === "pair")[2];
    assert.deepEqual(sent, {
      deviceId: "PRO__777777",
      label: "Balcao",
      family: "PRO",
      homeSurface: null,
      printOnTerminal: false,
    });
    assert.equal(
      view.element.textContent.includes("settings.ordersTerminal.state.READY"),
      false,
    );
  } finally {
    await view.close();
  }
});

test("busy or configuring device cannot be changed", async () => {
  for (const terminal of [
    { ...row(), busy: { chargeId: "charge" } },
    { ...row(), setupInProgress: true },
  ]) {
    const view = await open({ terminals: [terminal] });
    try {
      assert.equal(
        button(view, "settings.ordersTerminal.setup").disabled,
        true,
      );
      assert.equal(button(view, "settings.ordersTerminal.edit").disabled, true);
      assert.equal(
        button(view, "settings.pointTerminal.actions.unpair").disabled,
        true,
      );
    } finally {
      await view.close();
    }
  }
});
