import assert from "node:assert/strict";
import test from "node:test";
import {
  act,
  loadComponent,
  mount,
} from "./test-support/component-harness.mjs";
import {
  deliveryThemeToken,
  materializeDeliveryThemeTokens,
} from "./testing/delivery-theme-tokens.mjs";

test("courier colours retain identity across GPS/profile updates but follow ordered IDs and theme", async (t) => {
  document.documentElement.dataset.theme = "light";
  const restore = materializeDeliveryThemeTokens(window);
  t.after(() => {
    restore();
    delete document.documentElement.dataset.theme;
  });
  const { useCourierColors } = loadComponent(
    "components/delivery/use-courier-colors.ts",
  );
  let colors;
  function Probe({ couriers, theme }) {
    colors = useCourierColors(couriers, theme);
    return null;
  }
  const couriers = [{ id: "a", name: "Ana", vehicle: "MOTO" }, { id: "b" }];
  const app = await mount(Probe, { couriers, theme: "light" });
  t.after(() => app.unmount());
  const initial = colors;
  assert.equal(colors.get("a"), deliveryThemeToken("light", "--ros-info"));
  assert.equal(colors.get("b"), deliveryThemeToken("light", "--ros-danger"));
  for (let round = 1; round <= 10; round++) {
    await app.render({
      couriers: couriers.map((courier) => ({
        ...courier,
        name: `Updated ${round}`,
        vehicle: "BIKE",
        status: "ON_ROUTE",
        position: { lat: -23.5 + round * 0.00001, lng: -46.6 },
        lastPositionAt: new Date(1_000 * round).toISOString(),
      })),
      theme: "light",
    });
    assert.equal(colors, initial);
  }
  await app.render({ couriers: [...couriers].reverse(), theme: "light" });
  assert.notEqual(colors, initial);
  assert.equal(colors.get("b"), initial.get("a"));
  assert.equal(colors.get("a"), initial.get("b"));
  await app.render({ couriers: [{ id: "b" }, { id: "c" }], theme: "light" });
  assert.deepEqual([...colors.keys()], ["b", "c"]);
  const light = colors;
  await act(async () => {
    document.documentElement.dataset.theme = "dark";
  });
  await app.render({ couriers: [{ id: "b" }, { id: "c" }], theme: "dark" });
  assert.notEqual(colors, light);
  assert.equal(colors.get("b"), deliveryThemeToken("dark", "--ros-info"));
  assert.notEqual(colors.get("b"), light.get("b"));
  await app.render({ couriers: [], theme: "dark" });
  assert.equal(colors.size, 0);
});
