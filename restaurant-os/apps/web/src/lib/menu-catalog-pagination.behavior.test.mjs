import assert from "node:assert/strict";
import test from "node:test";
import { React, click, loadComponent, mount } from "./test-support/component-harness.mjs";

const h = React.createElement;
const { ProductRows } = loadComponent("components/menu/ProductCatalogRows.tsx", {
  "react-i18next": { useTranslation: () => ({ t: key => key }) },
  "../../ui/formatters": { formatCurrency: String },
});
const productState = {
  state: "SELLING", issues: [], checksPassed: 6, marginPercent: 60,
  explanation: { key: "menu.state.explain.selling" },
};
const products = Array.from({ length: 100 }, (_, index) => ({
  id: `p${index}`, name: `Produto ${index}`, priceCents: 1000,
  type: "SERVICE", isActive: true, isAvailable: true,
}));

function Catalog({ rows = products, pageResetKey = "all" }) {
  const [selection, setSelection] = React.useState(new Set());
  return h(React.Fragment, null,
    h("output", { "data-selection": true }, [...selection].sort().join(",")),
    h(ProductRows, {
      products: rows, pageResetKey,
      states: new Map(rows.map(product => [product.id, productState])),
      stationById: new Map(), loading: false, hasProducts: true, filtered: false,
      canManage: true, selectedId: null, selection,
      onSelect() {}, onOpenActions() {},
      onToggleCheck(product) {
        setSelection(current => {
          const next = new Set(current);
          if (next.has(product.id)) next.delete(product.id);
          else next.add(product.id);
          return next;
        });
      },
      onPageChange: () => setSelection(new Set()),
    }),
  );
}

const firstName = view => view.element.querySelector(".mw-row__identity strong")?.textContent;
const selected = view => view.element.querySelector("[data-selection]").textContent;
const nextPage = view => click([...view.element.querySelectorAll(".mw-pagination button")].at(-1));
const firstCheckbox = view => view.element.querySelector('.mw-row input[type="checkbox"]');

test("catalog refetch preserves the current page and visible bulk selection", async () => {
  const view = await mount(Catalog);
  try {
    await nextPage(view);
    await click(firstCheckbox(view));
    assert.equal(selected(view), "p40");
    const refreshed = products.map(product => ({ ...product, priceCents: 1200 }));
    await view.render({ rows: refreshed });
    assert.equal(firstName(view), "Produto 40");
    assert.equal(firstCheckbox(view).checked, true);
    assert.equal(selected(view), "p40");

    // Reordering the same page keeps every selected product visible.
    const reordered = [...refreshed.slice(0, 40), ...refreshed.slice(40, 80).reverse(), ...refreshed.slice(80)];
    await view.render({ rows: reordered });
    assert.equal(firstName(view), "Produto 79");
    assert.equal(selected(view), "p40");
    assert.equal(view.element.querySelectorAll('.mw-row input:checked').length, 1);
  } finally { await view.unmount(); }
});

test("changed page membership, filters and explicit paging clear bulk selection", async () => {
  const view = await mount(Catalog);
  try {
    await nextPage(view);
    await click(firstCheckbox(view));
    const moved = [...products];
    [moved[0], moved[40]] = [moved[40], moved[0]];
    await view.render({ rows: moved });
    assert.equal(firstName(view), "Produto 0");
    assert.equal(selected(view), "");

    await click(firstCheckbox(view));
    assert.equal(selected(view), "p0");
    await view.render({ rows: moved, pageResetKey: "category:featured" });
    assert.equal(firstName(view), "Produto 40");
    assert.equal(selected(view), "");

    await click(firstCheckbox(view));
    await nextPage(view);
    assert.equal(firstName(view), "Produto 0");
    assert.equal(selected(view), "");

    await click(firstCheckbox(view));
    await view.render({ rows: moved, pageResetKey: "all" });
    assert.equal(firstName(view), "Produto 40");
    assert.equal(selected(view), "");
  } finally { await view.unmount(); }
});

test("a shrinking catalog clamps the page without restoring an obsolete page later", async () => {
  const view = await mount(Catalog);
  try {
    await nextPage(view);
    await nextPage(view);
    await click(firstCheckbox(view));
    assert.equal(selected(view), "p80");
    await view.render({ rows: products.slice(0, 55) });
    assert.equal(firstName(view), "Produto 40");
    assert.equal(selected(view), "");
    await view.render({ rows: products });
    assert.equal(firstName(view), "Produto 40");
  } finally { await view.unmount(); }
});
