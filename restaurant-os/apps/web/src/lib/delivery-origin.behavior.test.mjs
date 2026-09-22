import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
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
const translate = { useTranslation: () => ({ t: (key) => key }) };
const pointA = { lat: -23.501, lng: -47.401 };
const pointB = { lat: -23.502, lng: -47.402 };

async function origin(options = {}) {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
      mutations: { retry: false, gcTime: Infinity },
    },
  });
  const writes = [],
    invalidated = [];
  const invalidate = client.invalidateQueries.bind(client);
  client.invalidateQueries = (filters) => {
    invalidated.push(filters.queryKey);
    return invalidate(filters);
  };
  let mapProps;
  const location = {
    name: "Filial",
    addressLabel: "Rua Antiga, 10, Sorocaba",
    lat: -23.5,
    lng: -47.4,
    mapboxToken: options.noToken ? null : "pk.fixture",
    deliveryConfig: { zones: [], maxKm: 10 },
  };
  const { DeliveryLocationCard } = loadComponent(
    "components/delivery/DeliveryLocationCard.tsx",
    {
      "react-i18next": translate,
      "../../lib/api": {
        api: {
          deliveryLocation: async () => location,
          deliveryConfig: async () => ({ zones: [], maxKm: 10 }),
          deliveryQuote:
            options.quote ??
            (async () => ({
              ...pointA,
              label: "Provider can omit 111",
              precisionMeters: 800,
            })),
          deliverySetLocation: async (...args) => {
            writes.push(args);
            if (options.save) return options.save(...args);
            return { ...args[2], addressLabel: args[1] };
          },
        },
      },
      "../../lib/operator-error": {
        operatorErrorMessage: (_error, _t, fallback) => fallback,
      },
      "../../ui/formatters": {
        formatCurrency: String,
        MAX_PUBLIC_ORDER_CENTS: 999999,
        parseMoneyInput: () => ({ ok: true, cents: 0 }),
      },
      "./AddressMiniMap": {
        AddressMiniMap: (props) => {
          mapProps = props;
          return React.createElement("div", { "data-map": "fixture" });
        },
      },
    },
  );
  const app = await mount(
    DeliveryLocationCard,
    { token: "session", canManage: options.canManage ?? true },
    (child) => React.createElement(QueryClientProvider, { client }, child),
  );
  await waitFor(() => app.element.textContent.includes("Rua Antiga"));
  if (!options.noToken && !options.notReady && mapProps) {
    await act(async () => mapProps.onReadyChange(true));
  }
  return {
    ...app,
    writes,
    invalidated,
    point: () => mapProps.point,
    address: () => app.element.querySelector(".dloc-form input"),
    preview: () => app.element.querySelector(".dloc-form button"),
    save: () =>
      [...app.element.querySelectorAll("button")].find(
        (button) =>
          /confirmAndSave|\.saved|savingZones/.test(button.textContent) &&
          !button.closest(".dloc-zones"),
      ),
    move: (value) =>
      act(async () => {
        mapProps.onPinMove(value);
      }),
    ready: (value) =>
      act(async () => {
        mapProps.onReadyChange(value);
      }),
    close: async () => {
      await app.unmount();
      client.clear();
    },
  };
}

test("origin preview cannot write until a real-map point is confirmed, preserving the entered house and pin", async () => {
  const app = await origin();
  try {
    assert.equal(
      app.save().disabled,
      true,
      "an existing origin is not freshly confirmed",
    );
    await input(app.address(), "Rua das Flores, 111B, Sorocaba");
    await click(app.preview());
    assert.deepEqual(app.point(), pointA);
    assert.equal(
      app.save().disabled,
      true,
      "an 800m geocoder suggestion is only a preview",
    );
    assert.equal(app.writes.length, 0);
    await app.move(pointB);
    assert.equal(app.save().disabled, false);
    await click(app.save());
    await waitFor(() => app.writes.length === 1);
    assert.deepEqual(app.writes[0], [
      "session",
      "Rua das Flores, 111B, Sorocaba",
      pointB,
    ]);
    assert.ok(
      app.invalidated.some((key) => JSON.stringify(key) === '["delivery"]'),
    );
    assert.ok(
      app.invalidated.some(
        (key) => JSON.stringify(key) === '["delivery-location"]',
      ),
    );
  } finally {
    await app.close();
  }
});

test("editing the address invalidates its pin and stale preview cannot replace a later manual entrance", async () => {
  const pending = deferred();
  const app = await origin({ quote: () => pending.promise });
  try {
    await app.move(pointA);
    assert.equal(app.save().disabled, false);
    await click(app.preview());
    await input(app.address(), "Rua Nova, nº 321C, Sorocaba");
    assert.equal(app.point(), null);
    assert.equal(app.save().disabled, true);
    await app.move(pointB);
    await act(async () => pending.resolve({ ...pointA }));
    await flush();
    assert.deepEqual(app.point(), pointB);
    assert.equal(app.save().disabled, false);
    await click(app.save());
    assert.deepEqual(app.writes[0], [
      "session",
      "Rua Nova, nº 321C, Sorocaba",
      pointB,
    ]);
  } finally {
    await app.close();
  }
});

test("street digits and postcode never supply a house number; explicit S/N remains supported", async () => {
  const app = await origin();
  try {
    for (const address of [
      "Rua 7 de Setembro, Sorocaba, 18070-230",
      "Rua 7 de Setembro, Sorocaba, 18070230",
    ]) {
      await input(app.address(), address);
      await app.move(pointB);
      assert.equal(app.save().disabled, true, address);
    }
    await click(app.element.querySelector('input[type="checkbox"]'));
    assert.equal(
      app.save().disabled,
      true,
      "changing number status requires checking the point again",
    );
    await app.move(pointB);
    assert.equal(app.save().disabled, false);
    await click(app.save());
    assert.equal(
      app.writes[0][1],
      "Rua 7 de Setembro, Sorocaba, 18070230, S/N",
    );
  } finally {
    await app.close();
  }
});

test("number and S/N cannot contradict each other; text with explicit S/N is accepted", async () => {
  const app = await origin();
  try {
    await click(app.element.querySelector('input[type="checkbox"]'));
    await app.move(pointB);
    assert.equal(
      app.save().disabled,
      true,
      "old address still includes number 10",
    );
    await click(app.element.querySelector('input[type="checkbox"]'));
    await input(app.address(), "Estrada da Fazenda, S/N, Sorocaba");
    await app.move(pointB);
    assert.equal(app.save().disabled, false);
    await click(app.save());
    assert.equal(app.writes[0][1], "Estrada da Fazenda, S/N, Sorocaba");
  } finally {
    await app.close();
  }
});

test("no map token cannot confirm an origin, and read-only users get no location mutations", async () => {
  const unavailable = await origin({ noToken: true });
  try {
    await unavailable.move(pointB);
    assert.equal(unavailable.save().disabled, true);
    assert.match(
      unavailable.element.textContent,
      /delivery.location.mapRequired/,
    );
    assert.equal(unavailable.writes.length, 0);
  } finally {
    await unavailable.close();
  }
  const readonly = await origin({ canManage: false });
  try {
    assert.equal(readonly.address(), null);
    assert.equal(readonly.element.querySelector("[data-map]"), null);
    assert.equal(readonly.writes.length, 0);
  } finally {
    await readonly.close();
  }
});

test("a failed or invalid preview cannot become a confirmed origin", async () => {
  for (const quote of [
    async () => {
      throw new Error("offline");
    },
    async () => ({ lat: NaN, lng: 999 }),
  ]) {
    const app = await origin({ quote });
    try {
      await click(app.preview());
      await waitFor(() => app.element.querySelector('[role="alert"]'));
      assert.equal(app.save().disabled, true);
      assert.equal(app.writes.length, 0);
      await app.move(pointB);
      assert.equal(
        app.save().disabled,
        false,
        "an explicit manual map point still works when geocoding fails",
      );
    } finally {
      await app.close();
    }
  }
});

test("saving freezes the address and map, so a previous acknowledgement cannot certify an edited point", async () => {
  const pending = deferred();
  const app = await origin({ save: () => pending.promise });
  try {
    await input(app.address(), "Rua Nova #111C, Sorocaba");
    await app.move(pointA);
    await click(app.save());
    await waitFor(() => app.address().disabled);
    assert.equal(
      app.element.querySelector('input[type="checkbox"]').disabled,
      true,
    );
    assert.ok(
      app.element
        .querySelector("[data-map]")
        .parentElement.hasAttribute("inert"),
    );
    await app.move(pointB);
    assert.deepEqual(app.point(), pointA);
    assert.deepEqual(app.writes[0], [
      "session",
      "Rua Nova #111C, Sorocaba",
      pointA,
    ]);
    await act(async () =>
      pending.resolve({ ...pointA, addressLabel: "Rua Nova #111C, Sorocaba" }),
    );
    await waitFor(() => !app.address().disabled);
  } finally {
    await app.close();
  }
});

test("keyboard users can confirm a displayed point only after the real map is ready", async () => {
  const app = await origin({ notReady: true });
  const confirm = () =>
    [...app.element.querySelectorAll("button")].find(
      (button) => button.textContent === "delivery.location.confirmPoint",
    );
  try {
    await click(app.preview());
    assert.equal(
      confirm().disabled,
      true,
      "an unloaded map cannot be confirmed",
    );
    await app.move(pointB);
    assert.equal(
      app.save().disabled,
      true,
      "a click on an unloaded or failed map cannot certify coordinates",
    );
    await app.ready(true);
    assert.equal(confirm().disabled, false);
    await click(confirm());
    assert.equal(app.save().disabled, false);
    await click(app.save());
    assert.deepEqual(app.writes[0], [
      "session",
      "Rua Antiga, 10, Sorocaba",
      pointA,
    ]);
  } finally {
    await app.close();
  }
});
