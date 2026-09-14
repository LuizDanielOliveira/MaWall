import assert from "node:assert/strict";
import test from "node:test";
import type { MenuCategory, MenuItem } from "../api.ts";
import {
  discoverMenu,
  EMPTY_FILTERS,
  parseFavorites,
} from "./menu-discovery.ts";

const item = (id: string, extra: Partial<MenuItem> = {}): MenuItem => ({
  id,
  name: id,
  description: null,
  priceCents: 1200,
  imageUrl: null,
  available: true,
  modifierGroups: [],
  ...extra,
});
const categories: MenuCategory[] = [
  {
    id: "food",
    name: "Comidas",
    items: [
      item("açaí", { prepMinutes: 5, priceCents: 1000, priceFromCents: 1800 }),
      item("Peixe", { prepMinutes: 25, priceCents: 1500 }),
      item("Pudim", { available: false, prepMinutes: 10, priceCents: 900 }),
      item("Sopa", { prepMinutes: null, priceCents: 1100 }),
    ],
  },
];
const ids = (sections: ReturnType<typeof discoverMenu>) =>
  sections.flatMap((section) => section.items.map((product) => product.id));
test("quick requires a known preparation time and combines with availability", () => {
  assert.deepEqual(
    ids(
      discoverMenu(
        categories,
        "",
        { ...EMPTY_FILTERS, quick: true, available: true },
        "house",
        new Set(),
      ),
    ),
    ["açaí"],
  );
});
test("price ordering uses the purchasable price including required choices", () => {
  assert.deepEqual(
    ids(discoverMenu(categories, "", EMPTY_FILTERS, "price", new Set())),
    ["Pudim", "Sopa", "Peixe", "açaí"],
  );
});
test("unknown times follow known times and preserve server order on ties", () => {
  assert.deepEqual(
    ids(discoverMenu(categories, "", EMPTY_FILTERS, "time", new Set())),
    ["açaí", "Pudim", "Peixe", "Sopa"],
  );
});
test("favorites filter intersects current catalog and accent-insensitive search", () => {
  const saved = new Set(["açaí", "deleted-product"]);
  assert.deepEqual(
    ids(
      discoverMenu(
        categories,
        "acai",
        { ...EMPTY_FILTERS, saved: true },
        "house",
        saved,
      ),
    ),
    ["açaí"],
  );
  assert.deepEqual(
    ids(
      discoverMenu(
        categories,
        "peixe",
        { ...EMPTY_FILTERS, saved: true },
        "house",
        saved,
      ),
    ),
    [],
  );
});
test("default preserves server categories, available flag and prices without mutation", () => {
  const before = JSON.stringify(categories);
  const result = discoverMenu(
    categories,
    "",
    EMPTY_FILTERS,
    "house",
    new Set(),
  );
  assert.equal(result[0].id, "food");
  assert.equal(result[0].items[2].available, false);
  assert.equal(JSON.stringify(categories), before);
});
test("repeated placements are deduplicated in a global price order", () => {
  assert.equal(
    ids(
      discoverMenu(
        [...categories, { ...categories[0], id: "featured", featured: true }],
        "",
        EMPTY_FILTERS,
        "price",
        new Set(),
      ),
    ).length,
    4,
  );
});
test("favorites storage rejects malformed inputs and retains bounded unique identifiers", () => {
  for (const raw of [null, "", "oops", "{}", "true", "x".repeat(32769)])
    assert.deepEqual(parseFavorites(raw), []);
  assert.deepEqual(parseFavorites('["p1",null,12,"p1","", "p2"]'), [
    "p1",
    "p2",
  ]);
  assert.equal(
    parseFavorites(
      JSON.stringify(Array.from({ length: 120 }, (_, i) => `p${i}`)),
    ).length,
    100,
  );
});
