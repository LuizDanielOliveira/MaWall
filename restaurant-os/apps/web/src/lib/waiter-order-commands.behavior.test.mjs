import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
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
const {
  QueryClient,
  QueryClientProvider,
  useQuery,
} = require("@tanstack/react-query");
const copy = (value) => structuredClone(value);

async function setup({
  blockStorage = false,
  delayedModifiers = false,
  allowNextRound = false,
  queueFirstSend = false,
} = {}) {
  const originalConfirm = window.confirm;
  window.confirm = () => true;
  const requests = [],
    addGates = [],
    quantityGates = [];
  let order = {
    id: "order-1",
    status: "DRAFT",
    items: [],
    kitchenTickets: [],
    tableSessionId: "session-1",
  };
  const session = {
    id: "session-1",
    status: "OPEN",
    tableId: "table-1",
    orders: [order],
  };
  const table = {
    id: "table-1",
    code: "01",
    name: "Mesa 01",
    status: "OCCUPIED",
    currentSessionId: session.id,
    sessions: [session],
  };
  const products = ["a", "b"].map((id) => ({
    id,
    name: `Product ${id}`,
    priceCents: 800,
    sortOrder: id === "a" ? 0 : 1,
    isAvailable: true,
    isActive: true,
    modifierGroups: delayedModifiers && id === "a" ? undefined : [],
  }));
  const modifierGate = deferred();
  const created = [];
  let detailReadGate = null;
  let queueNextSend = queueFirstSend;
  const user = {
    id: "waiter",
    permissions: [
      "order.create",
      "order.item.add",
      "order.item.cancel",
      "order.send_to_kitchen",
    ],
  };
  const offline = { pending: [], flushing: false };
  const originalStorage = Object.getOwnPropertyDescriptor(
    window,
    "localStorage",
  );
  if (blockStorage)
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      get() {
        throw new Error("SecurityError");
      },
    });
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: Infinity, gcTime: Infinity },
      mutations: { retry: false, gcTime: Infinity },
    },
  });
  const tables = () => [copy(table)];
  const detail = () =>
    detailReadGate
      ? detailReadGate.promise.then(() => copy(session))
      : copy(session);
  const { WaiterOrder } = loadComponent("waiter/routes/WaiterOrder.tsx", {
    "react-i18next": {
      useTranslation: () => ({
        t: (key, options) =>
          key + (options?.count !== undefined ? `:${options.count}` : ""),
      }),
    },
    "react-router-dom": {
      useNavigate: () => () => {},
      useParams: () => ({ tableId: table.id }),
    },
    "../../auth/use-auth": { useAuth: () => ({ user, token: "fixture" }) },
    "../../ui/formatters": { getActiveFormatting: () => ({ locale: "pt-BR" }) },
    "../../lib/haptics": { haptic() {} },
    "../waiter-demo-data": { useWaiterDemo: () => ({ demoMode: false }) },
    "../components/ModifierSheet": { ModifierSheet: () => null },
    "../waiter-data": {
      money: (value) => `R$ ${(value / 100).toFixed(2)}`,
      openSessionOf: (value) => value.sessions[0],
      useWaiterTables: () =>
        useQuery({
          queryKey: ["tables"],
          queryFn: tables,
          initialData: tables,
        }),
      useSessionDetail: () =>
        useQuery({
          queryKey: ["table-session-detail", session.id],
          queryFn: detail,
          initialData: detail,
        }),
    },
    "../../lib/api": {
      ApiError: class ApiError extends Error {},
      api: {
        categories: async () => [],
        products: async () => products,
        productModifierGroups: async () =>
          delayedModifiers ? modifierGate.promise : [],
        createOrder: async () => {
          if (!allowNextRound || order.status === "DRAFT")
            throw new Error("Existing draft must be reused");
          order = {
            ...order,
            id: `order-${created.length + 2}`,
            status: "DRAFT",
            items: [],
            kitchenTickets: [],
          };
          session.orders.push(order);
          created.push(order.id);
          return copy(order);
        },
      },
    },
    "../offline-queue": {
      offlineQueueScopeFor: () => "fixture",
      useOfflineQueue: () => offline,
      offlineQueueSnapshot: () => offline,
      isNetworkError: () => false,
      executeOfflineMutation: async (_token, _scope, _label, spec) => {
        requests.push(copy(spec));
        if (spec.method === "POST") {
          const gate = deferred();
          addGates.push(gate);
          await gate.promise;
          const product = products.find(
            (value) => value.id === spec.body.productId,
          );
          order.items.push({
            id: `item-${product.id}`,
            product,
            quantity: 1,
            unitPriceCents: 800,
            totalCents: 800,
            status: "DRAFT",
            modifiers: [],
          });
        } else if (spec.path.endsWith("/send")) {
          if (queueNextSend) {
            queueNextSend = false;
            const entry = {
              id: "queued-send-1",
              labelKey: "waiter.offline.sendOrder",
              idempotencyKey: "send-key-1",
              createdAt: "2026-09-13T12:00:00.000Z",
              attempts: 0,
              spec: copy(spec),
            };
            offline.pending = [...offline.pending, entry];
            return { queued: true, entry };
          }
          order.status = "IN_PREPARATION";
          order.items.forEach((item) => {
            item.status = "IN_PREPARATION";
          });
        } else if (spec.path.includes("/items/")) {
          const gate = deferred();
          quantityGates.push(gate);
          await gate.promise;
          const item = order.items.find((value) =>
            spec.path.endsWith(value.id),
          );
          item.quantity = spec.body.quantity;
          item.totalCents = 800 * item.quantity;
        }
        return { queued: false, value: copy(order) };
      },
    },
  });
  const view = await mount(WaiterOrder, {}, (child) =>
    React.createElement(QueryClientProvider, { client }, child),
  );
  await waitFor(
    () => view.element.querySelectorAll(".wt-product").length === 2,
  );
  let mountedUnmount = view.unmount;
  view.unmount = async () => {
    await mountedUnmount();
    client.clear();
    window.confirm = originalConfirm;
    if (originalStorage)
      Object.defineProperty(window, "localStorage", originalStorage);
  };
  let publishedAt = Date.now();
  const publish = async () => {
    publishedAt += 1;
    client.setQueryData(["tables"], tables(), { updatedAt: publishedAt });
    client.setQueryData(["table-session-detail", session.id], copy(session), {
      updatedAt: publishedAt,
    });
    await view.render({});
  };
  return {
    view,
    requests,
    addGates,
    quantityGates,
    modifierGate,
    created,
    offline,
    async remount() {
      await mountedUnmount();
      client.clear();
      const replacement = await mount(WaiterOrder, {}, (child) =>
        React.createElement(QueryClientProvider, { client }, child),
      );
      mountedUnmount = replacement.unmount;
      view.element = replacement.element;
      view.render = replacement.render;
      await waitFor(
        () => view.element.querySelectorAll(".wt-product").length === 2,
      );
    },
    beginCanonicalRead() {
      detailReadGate = deferred();
    },
    async failCanonicalRead() {
      const gate = detailReadGate;
      detailReadGate = null;
      await act(async () => gate?.reject(new Error("canonical read failed")));
    },
    async setOfflinePending(pending) {
      offline.pending = copy(pending);
      await view.render({});
    },
    async publishNextRound() {
      const previous = order;
      previous.status = "IN_PREPARATION";
      previous.items.forEach((item) => {
        item.status = "IN_PREPARATION";
      });
      order = {
        id: "order-2",
        status: "DRAFT",
        items: [],
        kitchenTickets: [],
        tableSessionId: session.id,
      };
      session.orders = [previous, order];
      await publish();
    },
    publishCanonical: publish,
    get order() {
      return order;
    },
  };
}

test("different products remain usable while writes serialize; send waits for every acknowledged edit", async () => {
  const env = await setup();
  try {
    const products = () => env.view.element.querySelectorAll(".wt-product");
    await click(products()[0]);
    assert.equal(products()[0].disabled, true);
    assert.equal(
      products()[1].disabled,
      false,
      "unrelated product is still usable during latency",
    );
    await click(products()[1]);
    assert.equal(
      env.requests.length,
      1,
      "second item waits without overlapping server writes",
    );
    await act(async () => env.addGates[0].resolve());
    await waitFor(() => env.addGates.length === 2);
    await waitFor(() => env.view.element.querySelector(".wt-cartbar .wt-btn"));
    assert.equal(
      env.view.element.querySelector(".wt-cartbar .wt-btn").disabled,
      true,
    );
    await act(async () => env.addGates[1].resolve());
    await waitFor(
      () =>
        env.order.items.length === 2 &&
        !env.view.element.querySelector(".wt-cartbar .wt-btn").disabled,
    );
    await click(env.view.element.querySelector(".wt-cart-review summary"));
    await click(
      env.view.element.querySelector(".wt-cart-quantity button:nth-of-type(2)"),
    );
    await waitFor(() => env.quantityGates.length === 1);
    assert.equal(
      env.view.element.querySelector(".wt-cartbar .wt-btn").disabled,
      true,
      "send is blocked until quantity is accepted",
    );
    await act(async () => env.quantityGates[0].resolve());
    await waitFor(
      () => !env.view.element.querySelector(".wt-cartbar .wt-btn").disabled,
    );
    await click(env.view.element.querySelector(".wt-cartbar .wt-btn"));
    await waitFor(() => env.order.status === "IN_PREPARATION");
    assert.equal(env.order.items[0].quantity, 2);
    assert.deepEqual(
      env.requests.map((value) => value.method),
      ["POST", "POST", "PATCH", "PATCH"],
    );
    assert.ok(env.requests.at(-1).path.endsWith("/send"));
  } finally {
    await env.view.unmount();
  }
});

test("a modifier lookup blocks send/cancel until the accepted product intent becomes a saved item", async () => {
  const env = await setup({ delayedModifiers: true });
  try {
    await click(env.view.element.querySelectorAll(".wt-product")[1]);
    await act(async () => env.addGates[0].resolve());
    await waitFor(
      () =>
        env.view.element.querySelector(".wt-cartbar .wt-btn") &&
        !env.view.element.querySelector(".wt-cartbar .wt-btn").disabled,
    );
    await click(env.view.element.querySelectorAll(".wt-product")[0]);
    assert.equal(
      env.view.element.querySelector(".wt-cartbar .wt-btn").disabled,
      true,
    );
    assert.equal(
      env.view.element.querySelector(".wt-link-danger").disabled,
      true,
    );
    await act(async () => env.modifierGate.resolve([]));
    await waitFor(() => env.addGates.length === 2);
    assert.equal(
      env.view.element.querySelector(".wt-cartbar .wt-btn").disabled,
      true,
      "write is now pending after lookup",
    );
    await act(async () => env.addGates[1].resolve());
    await waitFor(
      () => !env.view.element.querySelector(".wt-cartbar .wt-btn").disabled,
    );
    await click(env.view.element.querySelector(".wt-cartbar .wt-btn"));
    await waitFor(() => env.order.status === "IN_PREPARATION");
    assert.equal(env.order.items.length, 2);
    assert.deepEqual(
      env.requests.map((request) => request.path),
      [
        "/orders/order-1/items",
        "/orders/order-1/items",
        "/orders/order-1/send",
      ],
    );
  } finally {
    await env.view.unmount();
  }
});

for (const target of ["send", "cancel"])
  test(`modifier lookup rejects ${target} even before disabled state is painted`, async () => {
    const env = await setup({ delayedModifiers: true });
    try {
      await click(env.view.element.querySelectorAll(".wt-product")[1]);
      await act(async () => env.addGates[0].resolve());
      await waitFor(
        () =>
          env.view.element.querySelector(".wt-cartbar .wt-btn") &&
          !env.view.element.querySelector(".wt-cartbar .wt-btn").disabled,
      );
      await act(async () => {
        env.view.element.querySelectorAll(".wt-product")[0].click();
        env.view.element
          .querySelector(
            target === "send" ? ".wt-cartbar .wt-btn" : ".wt-link-danger",
          )
          .click();
      });
      await flush();
      assert.equal(
        env.requests.length,
        1,
        "no finish command may overtake the lookup",
      );
      await act(async () => env.modifierGate.resolve([]));
      await waitFor(() => env.addGates.length === 2);
      await act(async () => env.addGates[1].resolve());
      await waitFor(() => env.order.items.length === 2);
    } finally {
      await env.view.unmount();
    }
  });

test("a failed modifier lookup restores product and send controls without submitting any add", async () => {
  const env = await setup({ delayedModifiers: true });
  try {
    await click(env.view.element.querySelectorAll(".wt-product")[1]);
    await act(async () => env.addGates[0].resolve());
    await waitFor(
      () =>
        env.view.element.querySelector(".wt-cartbar .wt-btn") &&
        !env.view.element.querySelector(".wt-cartbar .wt-btn").disabled,
    );
    await click(env.view.element.querySelectorAll(".wt-product")[0]);
    await act(async () => env.modifierGate.reject(new Error("lookup failed")));
    await waitFor(
      () => !env.view.element.querySelectorAll(".wt-product")[0].disabled,
    );
    assert.equal(env.requests.length, 1);
    assert.equal(
      env.view.element.querySelector(".wt-cartbar .wt-btn").disabled,
      false,
    );
    assert.ok(env.view.element.querySelector(".wt-toast-error"));
  } finally {
    await env.view.unmount();
  }
});

test("the second round in the same mounted screen targets a new draft and remains sendable", async () => {
  const env = await setup({ allowNextRound: true });
  try {
    for (let round = 0; round < 2; round += 1) {
      await click(env.view.element.querySelectorAll(".wt-product")[round]);
      await waitFor(() => env.addGates.length === round + 1);
      await act(async () => env.addGates[round].resolve());
      await waitFor(
        () =>
          env.view.element.querySelector(".wt-cartbar .wt-btn") &&
          !env.view.element.querySelector(".wt-cartbar .wt-btn").disabled,
      );
      assert.equal(env.order.id, `order-${round + 1}`);
      assert.equal(env.order.items.length, 1);
      await click(env.view.element.querySelector(".wt-cartbar .wt-btn"));
      await waitFor(() => env.order.status === "IN_PREPARATION");
    }
    assert.deepEqual(env.created, ["order-2"]);
    assert.deepEqual(
      env.requests.map((request) => request.path),
      [
        "/orders/order-1/items",
        "/orders/order-1/send",
        "/orders/order-2/items",
        "/orders/order-2/send",
      ],
    );
  } finally {
    await env.view.unmount();
  }
});

test("a queued send fences every draft edit across stale DOM, remount and canonical reconciliation", async () => {
  const env = await setup({ queueFirstSend: true });
  try {
    await click(env.view.element.querySelectorAll(".wt-product")[0]);
    await act(async () => env.addGates[0].resolve());
    await waitFor(
      () =>
        env.view.element.querySelector(".wt-cartbar .wt-btn") &&
        !env.view.element.querySelector(".wt-cartbar .wt-btn").disabled,
    );
    await click(env.view.element.querySelector(".wt-cart-review summary"));
    await click(env.view.element.querySelector(".wt-cartbar .wt-btn"));
    await waitFor(
      () =>
        env.offline.pending.length === 1 &&
        env.view.element.querySelector(".wt-order-receipt.is-queued"),
    );

    const guardedControls = () => [
      ...env.view.element.querySelectorAll(".wt-product"),
      ...env.view.element.querySelectorAll(".wt-cart-quantity button"),
      env.view.element.querySelector(".wt-link-danger"),
    ];
    assert.ok(guardedControls().every((control) => control?.disabled));

    const requestCount = env.requests.length;
    await act(async () => {
      for (const control of guardedControls()) {
        // Simula o store ja atualizado antes de React pintar `disabled`.
        control.disabled = false;
        control.click();
      }
    });
    await flush();
    assert.equal(env.requests.length, requestCount);
    assert.deepEqual(
      env.offline.pending.map((entry) => entry.spec.path),
      ["/orders/order-1/send"],
    );

    await env.remount();
    assert.equal(env.view.element.querySelector(".wt-order-receipt"), null);
    await click(env.view.element.querySelector(".wt-cart-review summary"));
    assert.ok(
      guardedControls().every((control) => control?.disabled),
      "persisted queue restores the fence without a receipt",
    );

    env.beginCanonicalRead();
    await env.setOfflinePending([]);
    assert.ok(
      guardedControls().every((control) => control?.disabled),
      "queue removal cannot unlock stale draft data",
    );

    await env.publishNextRound();
    assert.equal(env.order.id, "order-2");
    assert.equal(
      env.view.element.querySelectorAll(".wt-product")[0].disabled,
      true,
      "new draft waits for old send verification",
    );
    assert.equal(
      env.view.element.querySelector(".wt-link-danger").disabled,
      true,
    );

    await env.failCanonicalRead();
    await flush();
    assert.equal(
      env.view.element.querySelectorAll(".wt-product")[0].disabled,
      true,
      "transient read failure keeps the fence",
    );

    await env.publishCanonical();
    await waitFor(
      () => !env.view.element.querySelectorAll(".wt-product")[0].disabled,
      "later canonical refresh must recover",
    );
    await click(env.view.element.querySelectorAll(".wt-product")[1]);
    await waitFor(() => env.addGates.length === 2);
    await act(async () => env.addGates[1].resolve());
    await waitFor(
      () =>
        env.view.element.querySelector(".wt-cartbar .wt-btn") &&
        !env.view.element.querySelector(".wt-cartbar .wt-btn").disabled,
    );
    await click(env.view.element.querySelector(".wt-cartbar .wt-btn"));
    await waitFor(() => env.order.status === "IN_PREPARATION");
    assert.deepEqual(
      env.requests.slice(-2).map((request) => request.path),
      ["/orders/order-2/items", "/orders/order-2/send"],
    );
  } finally {
    await env.view.unmount();
  }
});

test("two taps in the same render add once and a blocked shortcuts store does not report a failed order", async () => {
  const env = await setup({ blockStorage: true });
  try {
    const button = env.view.element.querySelector(".wt-product");
    await act(async () => {
      button.click();
      button.click();
    });
    await waitFor(() => env.addGates.length === 1);
    await act(async () => env.addGates[0].resolve());
    await waitFor(
      () =>
        env.order.items.length === 1 &&
        !env.view.element.querySelector(".wt-product").disabled,
    );
    await flush();
    assert.equal(env.requests.length, 1);
    assert.equal(env.view.element.querySelector(".wt-toast-error"), null);
    assert.match(
      env.view.element.querySelector(".wt-cart-review summary").textContent,
      /:1/,
    );
    assert.equal(
      env.view.element.querySelector(".wt-cart-review").open,
      false,
      "adding does not expand the check and shift the menu",
    );
  } finally {
    await env.view.unmount();
  }
});

test("one failed product stays identified when the next queued product succeeds, and retry remains usable", async () => {
  const env = await setup();
  try {
    const products = () => env.view.element.querySelectorAll(".wt-product");
    await click(products()[0]);
    await click(products()[1]);
    await act(async () =>
      env.addGates[0].reject(new Error("temporarily unavailable")),
    );
    await waitFor(() => env.addGates.length === 2);
    await act(async () => env.addGates[1].resolve());
    await waitFor(
      () => env.order.items.length === 1 && !products()[1].disabled,
    );
    assert.match(
      products()[0].querySelector(".wt-product-error").textContent,
      /waiter.order.errors.add/,
    );
    assert.equal(products()[0].disabled, false);
    assert.equal(env.order.items[0].product.id, "b");
    await click(products()[0]);
    await waitFor(() => env.addGates.length === 3);
    await act(async () => env.addGates[2].resolve());
    await waitFor(
      () => env.order.items.length === 2 && !products()[0].disabled,
    );
    assert.equal(products()[0].querySelector(".wt-product-error"), null);
  } finally {
    await env.view.unmount();
  }
});

async function quantitySetup() {
  const env = await setup();
  await click(env.view.element.querySelectorAll(".wt-product")[0]);
  await act(async () => env.addGates[0].resolve());
  await waitFor(
    () =>
      env.view.element.querySelector(".wt-cartbar .wt-btn") &&
      !env.view.element.querySelector(".wt-cartbar .wt-btn").disabled,
  );
  return env;
}

test("two rejected absolute quantity writes restore the server quantity, not a failed local intention", async () => {
  const env = await quantitySetup();
  try {
    await act(async () => {
      const plus = env.view.element.querySelector(
        ".wt-cart-quantity button:nth-of-type(2)",
      );
      plus.click();
      plus.click();
    });
    await waitFor(() => env.quantityGates.length === 1);
    await act(async () =>
      env.quantityGates[0].reject(new Error("first rejected")),
    );
    await waitFor(() => env.quantityGates.length === 2);
    await act(async () =>
      env.quantityGates[1].reject(new Error("second rejected")),
    );
    await waitFor(
      () => !env.view.element.querySelector(".wt-cartbar .wt-btn").disabled,
    );
    assert.equal(env.order.items[0].quantity, 1);
    assert.equal(
      env.view.element.querySelector(".wt-cart-quantity strong").textContent,
      "1",
    );
  } finally {
    await env.view.unmount();
  }
});

test("an acknowledged quantity followed by rejection keeps the acknowledged value", async () => {
  const env = await quantitySetup();
  try {
    await act(async () => {
      const plus = env.view.element.querySelector(
        ".wt-cart-quantity button:nth-of-type(2)",
      );
      plus.click();
      plus.click();
    });
    await waitFor(() => env.quantityGates.length === 1);
    await act(async () => env.quantityGates[0].resolve());
    await waitFor(() => env.quantityGates.length === 2);
    assert.equal(env.order.items[0].quantity, 2);
    assert.equal(
      env.view.element.querySelector(".wt-cart-quantity strong").textContent,
      "3",
    );
    await act(async () =>
      env.quantityGates[1].reject(new Error("second rejected")),
    );
    await waitFor(
      () => !env.view.element.querySelector(".wt-cartbar .wt-btn").disabled,
    );
    assert.equal(
      env.view.element.querySelector(".wt-cart-quantity strong").textContent,
      "2",
    );
  } finally {
    await env.view.unmount();
  }
});

test("ABA quantity intentions use request identity: old rejected 2 must not erase the newer 2", async () => {
  const env = await quantitySetup();
  try {
    await act(async () => {
      const minus = env.view.element.querySelector(
        ".wt-cart-quantity button:nth-of-type(1)",
      );
      const plus = env.view.element.querySelector(
        ".wt-cart-quantity button:nth-of-type(2)",
      );
      plus.click();
      minus.click();
      plus.click();
    });
    await waitFor(() => env.quantityGates.length === 1);
    assert.equal(
      env.view.element.querySelector(".wt-cart-quantity strong").textContent,
      "2",
    );
    await act(async () =>
      env.quantityGates[0].reject(new Error("old 2 rejected")),
    );
    await waitFor(() => env.quantityGates.length === 2);
    assert.equal(
      env.view.element.querySelector(".wt-cart-quantity strong").textContent,
      "2",
    );
    await act(async () => env.quantityGates[1].resolve());
    await waitFor(() => env.quantityGates.length === 3);
    assert.equal(env.order.items[0].quantity, 1);
    assert.equal(
      env.view.element.querySelector(".wt-cart-quantity strong").textContent,
      "2",
    );
    await act(async () => env.quantityGates[2].resolve());
    await waitFor(
      () => !env.view.element.querySelector(".wt-cartbar .wt-btn").disabled,
    );
    assert.equal(env.order.items[0].quantity, 2);
    assert.equal(
      env.view.element.querySelector(".wt-cart-quantity strong").textContent,
      "2",
    );
  } finally {
    await env.view.unmount();
  }
});
