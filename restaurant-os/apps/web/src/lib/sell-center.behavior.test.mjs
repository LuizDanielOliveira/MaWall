import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import {
  React,
  act,
  click,
  deferred,
  flush,
  input,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";

const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
const translate = (key, values) =>
  values ? `${key} ${Object.values(values).join(" ")}` : key;
const available = {
  id: "water",
  name: "Water",
  priceCents: 1000,
  isActive: true,
  isAvailable: true,
};
const unavailable = {
  id: "juice",
  name: "Juice",
  priceCents: 2000,
  isActive: true,
  isAvailable: false,
};

function withChoice(required) {
  const id = required ? "burger" : "coffee";
  const modifier = {
    id: `${id}-extra`,
    name: `${id} option`,
    priceCents: 200,
    isActive: true,
  };
  const group = {
    id: `${id}-group`,
    name: `${id} options`,
    isActive: true,
    isRequired: required,
    minSelected: required ? 1 : 0,
    maxSelected: 1,
    modifiers: [modifier],
  };
  return {
    ...available,
    id,
    name: id,
    modifierGroups: [{ modifierGroup: group }],
  };
}

async function setup(t, products = [available, unavailable]) {
  const requests = [];
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
      mutations: { retry: false, gcTime: Infinity },
    },
  });
  const { SellCenter } = loadComponent("components/sell/SellCenter.tsx", {
    "../../lib/api": {
      api: {
        products: async () => products,
        product: async (_token, id) =>
          products.find((product) => product.id === id),
        /*
         * O DUBLE PASSA A GUARDAR A CHAVE DE IDEMPOTENCIA.
         *
         * Ate 17/09/2026 ele engolia o terceiro argumento, e por isso o teste
         * logo abaixo — "retry resends the same intent" — passava sem nunca
         * olhar a unica coisa que decide se a retentativa cria um pedido novo.
         * Ele provava que o CORPO era o mesmo; o corpo sempre foi. O que
         * mudava a cada tentativa era a chave, sorteada por `apiFetch`.
         */
        createDirectOrder: (_token, body, options = {}) => {
          const request = {
            body: structuredClone(body),
            idempotencyKey: options.idempotencyKey,
            ...deferred(),
          };
          requests.push(request);
          return request.promise;
        },
      },
    },
    "react-i18next": { useTranslation: () => ({ t: translate }) },
    "../../i18n": { __esModule: true, default: { t: translate } },
    "../../ui/formatters": {
      formatCurrency: (cents) => (cents / 100).toFixed(2),
    },
    "../menu/menu.utils": {
      formatMenuMoney: (cents) => (cents / 100).toFixed(2),
    },
    "../remote-data/RemoteDataBoundary": {
      RemoteDataBoundary: ({ children }) => children,
    },
    "../../ui/components": {
      Modal: ({ children, footer, title }) =>
        React.createElement(
          "div",
          { role: "dialog", "aria-label": title },
          children,
          footer,
        ),
    },
  });
  const ui = await mount(SellCenter, { token: "fixture" }, (child) =>
    React.createElement(QueryClientProvider, { client }, child),
  );
  t.after(async () => {
    await ui.unmount();
    client.clear();
  });
  await waitFor(() => ui.element.querySelector(".sell-product"));
  const product = (id) =>
    [...ui.element.querySelectorAll(".sell-product")].find((button) =>
      button.textContent.includes(
        products.find((item) => item.id === id)?.name,
      ),
    );
  const cart = () => ui.element.querySelector(".sell-cart");
  const register = () => ui.element.querySelector(".sell-confirm");
  async function refresh(next) {
    products = next;
    await act(async () => {
      await client.refetchQueries({ queryKey: ["sell", "products"] });
    });
    await flush();
  }
  return { ...ui, requests, client, product, cart, register, refresh };
}

test("Sell hides inactive and unavailable products and re-enables after a real query refresh", async (t) => {
  const inactive = {
    ...available,
    id: "inactive",
    name: "Inactive",
    isActive: false,
  };
  const ui = await setup(t, [available, unavailable, inactive]);
  assert.equal(ui.element.querySelectorAll(".sell-product").length, 1);
  assert.equal(ui.product("juice"), undefined);
  assert.equal(ui.product("inactive"), undefined);
  await ui.refresh([
    available,
    { ...unavailable, isAvailable: true },
    inactive,
  ]);
  assert.equal(ui.product("juice").disabled, false);
  await click(ui.product("juice"));
  assert.match(ui.cart().textContent, /Juice/);
  assert.equal(ui.register().disabled, false);
});

test("pending submission freezes the exact customer and cart snapshot until success", async (t) => {
  const ui = await setup(t);
  await click(ui.product("water"));
  await input(ui.element.querySelector(".sell-customer input"), "Customer A");
  await click(ui.register());
  await waitFor(() => ui.requests.length === 1 && ui.product("water").disabled);
  assert.deepEqual(ui.requests[0].body, {
    channel: "COUNTER",
    customerName: "Customer A",
    items: [{ productId: "water", quantity: 1 }],
  });
  assert.equal(
    ui.element.querySelector(".sell-page").getAttribute("aria-busy"),
    "true",
  );
  assert.match(ui.register().textContent, /sell.registering/);
  const customer = ui.element.querySelector(".sell-customer input");
  assert.equal(customer.disabled, true);
  for (const button of ui.element.querySelectorAll(
    ".sell-cart-controls button",
  )) {
    assert.equal(button.disabled, true);
    await click(button);
  }
  await click(ui.product("water"));
  await click(ui.register());
  // Programmatic input also exercises the synchronous handler guard.
  await input(customer, "Unsent customer");
  assert.equal(customer.value, "Customer A");
  assert.equal(
    ui.element.querySelector(".sell-cart-controls b").textContent,
    "1",
  );
  assert.equal(ui.requests.length, 1);
  await act(async () => {
    ui.requests[0].resolve({ order: { id: "saved", code: "A-101" } });
  });
  await waitFor(() => ui.cart() === null);
  assert.match(
    ui.element.querySelector('[role="status"]').textContent,
    /A-101/,
  );
  await click(ui.product("water"));
  assert.equal(ui.element.querySelector(".sell-customer input").value, "");
});

for (const failure of ["HTTP rejection", "lost response"]) {
  test(`${failure} preserves the full draft and retry resends the same intent`, async (t) => {
    const configured = withChoice(true);
    const ui = await setup(t, [available, configured]);
    await click(ui.product(configured.id));
    await waitFor(() => ui.element.querySelector('[role="dialog"] input'));
    await click(ui.element.querySelector('[role="dialog"] input'));
    await click(ui.element.querySelector('[role="dialog"] .is-primary'));
    await input(
      ui.element.querySelector(".sell-customer input"),
      "Retry customer",
    );
    await click(
      ui.element.querySelector(".sell-cart-controls button:last-child"),
    );
    await click(ui.register());
    await waitFor(() => ui.requests.length === 1);
    const snapshot = ui.requests[0].body;
    const error =
      failure === "HTTP rejection"
        ? Object.assign(new Error("Rejected"), { status: 400 })
        : new TypeError("Failed to fetch");
    await act(async () => {
      ui.requests[0].reject(error);
    });
    await waitFor(
      () =>
        !ui.register().disabled && ui.element.querySelector('[role="alert"]'),
    );
    assert.equal(
      ui.element.querySelector(".sell-customer input").value,
      "Retry customer",
    );
    assert.equal(
      ui.element.querySelector(".sell-cart-controls b").textContent,
      "2",
    );
    assert.match(
      ui.element.querySelector(".sell-cart-choice").textContent,
      /burger option/,
    );
    assert.equal(ui.element.querySelector('[role="status"]'), null);
    await click(ui.register());
    await waitFor(() => ui.requests.length === 2);
    assert.deepEqual(ui.requests[1].body, snapshot);
    /*
     * A METADE QUE FALTAVA. Mesmo corpo com chave nova e um pedido NOVO para o
     * servidor: `POST /orders/direct` deduplica por (escopo, chave) mais a
     * impressao digital, entao a retentativa depois de resposta perdida
     * cobrava duas vezes.
     */
    assert.ok(
      ui.requests[0].idempotencyKey,
      "a primeira tentativa tem de levar chave; sem ela `apiFetch` sorteia um UUID",
    );
    assert.equal(
      ui.requests[1].idempotencyKey,
      ui.requests[0].idempotencyKey,
      "a retentativa do MESMO rascunho tem de reusar a chave",
    );
    assert.deepEqual(snapshot.items, [
      {
        productId: "burger",
        quantity: 2,
        modifiers: [{ modifierId: "burger-extra", quantity: 1 }],
      },
    ]);
    await act(async () => {
      ui.requests[1].resolve({ order: { id: "retry", code: "A-102" } });
    });
    await waitFor(() => ui.cart() === null);
  });
}

test("availability changes flag affected cart lines, block increases and submit, retain choices, and permit removal", async (t) => {
  const ui = await setup(t, [available]);
  await click(ui.product("water"));
  await click(ui.product("water"));
  await ui.refresh([{ ...available, isAvailable: false }]);
  assert.match(
    ui.cart().querySelector('[role="alert"]').textContent,
    /sell.unavailableCart Water/,
  );
  assert.equal(
    ui.element.querySelector(".sell-cart-controls b").textContent,
    "2",
  );
  assert.equal(
    ui.element.querySelector(".sell-cart-controls button:last-child").disabled,
    true,
  );
  assert.equal(ui.register().disabled, true);
  await click(ui.register());
  assert.equal(ui.requests.length, 0);
  await ui.refresh([available]);
  assert.equal(ui.cart().querySelector('[role="alert"]'), null);
  assert.equal(ui.register().disabled, false);
  assert.equal(
    ui.element.querySelector(".sell-cart-controls b").textContent,
    "2",
  );
  // An inactive product disappears from the isActive query entirely.
  await ui.refresh([]);
  assert.match(ui.cart().querySelector('[role="alert"]').textContent, /Water/);
  const remove = ui.element.querySelector(
    ".sell-cart-controls button:first-child",
  );
  assert.equal(remove.getAttribute("aria-label"), "sell.remove Water");
  assert.equal(remove.disabled, false);
  await click(remove);
  assert.equal(
    ui.cart(),
    null,
    "remove discards the entire unavailable line, including quantity two",
  );
});

for (const required of [false, true]) {
  test(`${required ? "required" : "optional"} modifiers remain sellable; submit waits for the modifier dialog`, async (t) => {
    const configured = withChoice(required);
    const ui = await setup(t, [available, configured]);
    await click(ui.product("water"));
    await click(ui.product(configured.id));
    await waitFor(() => ui.element.querySelector('[role="dialog"] input'));
    assert.equal(ui.register().disabled, true);
    await click(ui.register());
    assert.equal(ui.requests.length, 0);
    if (required) {
      await click(ui.element.querySelector('[role="dialog"] .is-primary'));
      assert.ok(
        ui.element.querySelector('[role="dialog"]'),
        "required selection cannot be bypassed",
      );
    }
    await click(ui.element.querySelector('[role="dialog"] input'));
    await click(ui.element.querySelector('[role="dialog"] .is-primary'));
    assert.equal(ui.element.querySelector('[role="dialog"]'), null);
    assert.equal(ui.register().disabled, false);
    await click(ui.register());
    await waitFor(
      () => ui.requests.length === 1 && ui.product(configured.id).disabled,
    );
    await click(ui.product(configured.id));
    assert.equal(ui.element.querySelector('[role="dialog"]'), null);
    assert.deepEqual(ui.requests[0].body.items[1], {
      productId: configured.id,
      quantity: 1,
      modifiers: [{ modifierId: `${configured.id}-extra`, quantity: 1 }],
    });
    await act(async () => {
      ui.requests[0].resolve({ order: { id: "configured" } });
    });
    await waitFor(() => ui.cart() === null);
  });
}
