import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { React, click, loadComponent, mount } from "./test-support/component-harness.mjs";

const h = React.createElement;
const labels = {
  "menu.workspace.categories.aria": "Categorias",
  "menu.workspace.categories.all": "Todas",
  "menu.workspace.categories.none": "Sem categoria",
  "menu.workspace.categories.expand": "Expandir categorias",
  "menu.workspace.categories.collapse": "Recolher categorias",
  "menu.workspace.categories.rename": "Renomear",
  "menu.workspace.create.category": "Nova categoria",
};
const { CategoryRail } = loadComponent("components/menu/CategoryRail.tsx", {
  "react-i18next": { useTranslation: () => ({ t: key => labels[key] ?? key }) },
});
const categories = Array.from({ length: 30 }, (_, index) => ({
  id: `category-${index}`, name: index === 0
    ? "Categoria com nome comprido para pratos, acompanhamentos e bebidas especiais"
    : `Categoria ${index + 1}`, isActive: true,
}));
const products = [{ id: "dish", categoryId: categories[0].id }, { id: "loose", categoryId: null }];

// jsdom does not evaluate viewport/hover media queries. Let its CSSOM parse the
// real sheet, then apply only rules matching this explicit viewport and input.
// This checks visibility/access contracts; native geometry and Tab are browser evidence.
function categoryStyles(width, touch = false, includeForms = false) {
  const style = document.createElement("style");
  // The form substrate left the global sheet for the menu chunk; its import is
  // first in each menu component, so it still sits between the two.
  style.textContent = (includeForms
    ? readFileSync(new URL("../styles.css", import.meta.url), "utf8")
      + readFileSync(new URL("../components/menu/substrate.css", import.meta.url), "utf8")
    : "")
    + readFileSync(new URL("../components/menu/menu-workspace.css", import.meta.url), "utf8");
  document.head.append(style);
  function matches(query) {
    return query.split(",").some(branch => [...branch.matchAll(/\(([^:]+):\s*([^)]+)\)/g)].every(([, feature, value]) => {
      if (feature === "max-width") return width <= Number.parseInt(value);
      if (feature === "min-width") return width >= Number.parseInt(value);
      if (feature === "hover") return value === (touch ? "none" : "hover");
      if (feature === "pointer") return value === (touch ? "coarse" : "fine");
      return false;
    }));
  }
  function relevant(rules) {
    return [...rules].flatMap(rule => {
      if (rule.type === window.CSSRule.MEDIA_RULE)
        return matches(rule.conditionText) ? relevant(rule.cssRules) : [];
      return rule.type === window.CSSRule.STYLE_RULE && (
        /\.mw-(?:rail|workspace|icon-btn)/.test(rule.selectorText)
        || (includeForms && /\.menu-(?:form-panel|product-form|category-form)/.test(rule.selectorText))
      )
        ? [rule.cssText] : [];
    });
  }
  style.textContent = relevant(style.sheet.cssRules).join("\n");
  return () => style.remove();
}
function visible(element) {
  for (let current = element; current; current = current.parentElement) {
    if (current.hidden || window.getComputedStyle(current).display === "none") return false;
  }
  return Boolean(element?.isConnected);
}
function RailApp({ canManage = true, calls = [] }) {
  const [collapsed, setCollapsed] = React.useState(false);
  const [selectedId, setSelectedId] = React.useState("ALL");
  return h("main", { className: "mw" }, h("div", { className: "mw-workspace" },
    h(CategoryRail, {
      categories, products, collapsed, canManage, selectedId,
      onToggleCollapsed: () => setCollapsed(value => !value),
      onSelect: id => { calls.push(["select", id]); setSelectedId(id); },
      onCreate: () => calls.push(["create"]),
      onEdit: category => calls.push(["edit", category.id]),
    }),
    h("section", { className: "mw-list" }, "Produtos"),
  ));
}

for (const width of [768, 900, 1023]) test(`category management is reachable in the single-column layout at ${width}px`, async () => {
  const removeStyle = categoryStyles(width);
  const calls = [];
  const view = await mount(RailApp, { calls });
  try {
    const rail = view.element.querySelector("nav");
    const list = rail.querySelector("ul");
    assert.equal(visible(rail), true, "the only category management entry must not be display:none");
    assert.equal(view.element.querySelectorAll(".mw-rail").length, 1);
    assert.equal(window.getComputedStyle(rail).alignSelf, "start", "the compact rail cannot stretch like the old column");
    assert.notEqual(window.getComputedStyle(list).maxHeight, "none");
    assert.notEqual(window.getComputedStyle(list).maxHeight, "");
    assert.equal(window.getComputedStyle(list).overflowY, "auto", "many categories stay in a bounded scroll area");

    const create = rail.querySelector(".mw-rail__new");
    assert.equal(visible(create), true);
    assert.equal(create.getAttribute("aria-label"), "Nova categoria");
    assert.equal(rail.querySelectorAll(".mw-rail__new").length, 1);
    await click(create);
    const edit = rail.querySelector(".mw-rail__edit");
    assert.equal(visible(edit), true);
    assert.equal(window.getComputedStyle(edit).opacity, "1", "touch does not require hover to discover edit");
    assert.equal(window.getComputedStyle(edit).position, "static", "edit reserves space instead of covering counts");
    assert.equal(edit.getAttribute("aria-label"), `Renomear: ${categories[0].name}`);
    assert.equal(edit.tagName, "BUTTON");
    assert.equal(edit.tabIndex, 0);
    edit.focus();
    assert.equal(document.activeElement, edit);
    await click(edit);
    await click(list.querySelectorAll("li > button:first-child")[2]);
    assert.deepEqual(calls, [["create"], ["edit", categories[0].id], ["select", categories[0].id]]);

    const toggle = rail.querySelector(".mw-rail__head button");
    assert.equal(toggle.getAttribute("aria-controls"), list.id);
    toggle.focus();
    await click(toggle);
    assert.equal(rail, view.element.querySelector("nav"), "collapse retains the same instance");
    assert.equal(list, rail.querySelector("ul"));
    assert.equal(visible(list), false, "collapsed descendants leave rendered and keyboard navigation");
    assert.equal(toggle.getAttribute("aria-expanded"), "false");
    assert.equal(toggle.getAttribute("aria-label"), "Expandir categorias");
    assert.equal(document.activeElement, toggle);
    assert.equal(create.getAttribute("aria-label"), "Nova categoria", "icon-only collapsed action remains named");
    await click(create);
    await click(toggle);
    assert.equal(visible(list), true);
    assert.equal(list.querySelector("button.is-active").textContent.includes(categories[0].name), true, "selection survives collapse");
    assert.equal(rail.querySelectorAll(".mw-rail__edit").length, categories.length, "one edit per category, never duplicated");
  } finally {
    await view.unmount();
    removeStyle();
  }
});

test("read-only users can navigate categories but never receive management controls", async () => {
  const removeStyle = categoryStyles(768, true);
  const calls = [];
  const view = await mount(RailApp, { canManage: false, calls });
  try {
    const rail = view.element.querySelector("nav");
    assert.equal(visible(rail), true);
    assert.equal(rail.querySelector(".mw-rail__new, .mw-rail__edit"), null);
    await click(rail.querySelector(".mw-rail__loose"));
    assert.deepEqual(calls, [["select", "none"]]);
  } finally {
    await view.unmount();
    removeStyle();
  }
});

test("touch editing remains discoverable when tablet categories occupy the side column", async () => {
  const removeStyle = categoryStyles(1024, true);
  const view = await mount(RailApp);
  try {
    const edit = view.element.querySelector(".mw-rail__edit");
    assert.equal(visible(edit), true);
    assert.equal(window.getComputedStyle(edit).opacity, "1");
    assert.equal(window.getComputedStyle(edit).position, "static");
  } finally {
    await view.unmount();
    removeStyle();
  }
});

test("pointer activation establishes the real launcher before the form opens", async () => {
  let observed;
  const view = await mount(CategoryRail, {
    categories, products, selectedId: "ALL", collapsed: false, canManage: true,
    onSelect() {}, onToggleCollapsed() {},
    onCreate: () => { observed = document.activeElement; },
    onEdit: () => { observed = document.activeElement; },
  });
  try {
    // Like Safari pointer activation, jsdom click() does not focus a button.
    // The real event handler must set the restore target before setPanel runs.
    for (const selector of [".mw-rail__new", ".mw-rail__edit"]) {
      const launcher = view.element.querySelector(selector);
      await click(launcher);
      assert.equal(observed === launcher, true, `${selector} must be active before opening`);
    }
  } finally {
    await view.unmount();
  }
});

test("the touch and compact edit target keeps 44px in the flex row, not the loose 36px basis", async () => {
  for (const [width, touch] of [[768, false], [1023, false], [1024, true], [1920, true]]) {
    const removeStyle = categoryStyles(width, touch);
    const view = await mount(RailApp);
    try {
      const computed = window.getComputedStyle(view.element.querySelector(".mw-rail__edit"));
      // In a row flex container the basis wins over `width`: 36px here made a 36x44 target.
      assert.equal(computed.flexBasis, "44px", `${width}px touch=${touch}: flex-basis`);
      assert.equal(computed.flexShrink, "0", `${width}px touch=${touch}: the pencil never shrinks`);
      assert.equal(computed.width, "44px", `${width}px touch=${touch}: width`);
      assert.equal(computed.height, "44px", `${width}px touch=${touch}: height`);
    } finally {
      await view.unmount();
      removeStyle();
    }
  }
});

test("44px edit target has no absolute pseudo-element covering category selection", () => {
  for (const [width, touch] of [[768, false], [1023, false], [1024, true]]) {
    const removeStyle = categoryStyles(width, touch);
    try {
      // The positioned li would contain a static button's absolute ::after.
      // Check the applicable stylesheet cascade: the real 44px button suffices.
      const contents = [...document.styleSheets].flatMap(sheet => [...sheet.cssRules])
        .filter(rule => [".mw-icon-btn::after", ".mw-rail__edit::after"].includes(rule.selectorText))
        .map(rule => rule.style.content).filter(Boolean);
      assert.equal(contents.at(-1), "none", `${width}px touch=${touch}: edit must not cover the row`);
    } finally {
      removeStyle();
    }
  }
});

for (const [width, touch] of [[768, false], [1023, false], [1599, false], [1920, true], [1920, false]]) {
  test(`form close/cancel/save targets respect compact and touch sizing at ${width}px touch=${touch}`, () => {
    const removeStyle = categoryStyles(width, touch, true);
    const workspace = document.createElement("div");
    workspace.className = "mw-workspace";
    // CSS contract fixtures mirror both existing form structures. Native hit-testing
    // remains a browser check; jsdom only proves the applicable sizing cascade.
    for (const kind of ["product", "category"]) {
      const panel = document.createElement("aside");
      panel.className = "menu-form-panel";
      const header = document.createElement("header");
      const close = document.createElement("button");
      close.textContent = "Fechar";
      header.append(close);
      const form = document.createElement("form");
      form.className = `menu-${kind}-form`;
      const footer = document.createElement("footer");
      for (const [type, label] of [["button", "Cancelar"], ["submit", "Salvar"]]) {
        const button = document.createElement("button");
        button.type = type;
        button.textContent = label;
        footer.append(button);
      }
      form.append(footer);
      panel.append(header, form);
      workspace.append(panel);
    }
    document.body.append(workspace);
    try {
      const compactOrTouch = width <= 1599 || touch;
      for (const button of workspace.querySelectorAll("button")) {
        const computed = window.getComputedStyle(button);
        const label = `${button.textContent} in ${button.closest("aside").querySelector("form").className}`;
        if (compactOrTouch) {
          assert.ok(Number.parseFloat(computed.minWidth) >= 44, `${label}: minimum width must be 44px`);
          assert.ok(Number.parseFloat(computed.minHeight) >= 44, `${label}: minimum height must be 44px`);
        } else if (button.closest("header")) {
          assert.equal(computed.width, "30px", "wide fine-pointer header keeps its existing sizing");
          assert.equal(computed.height, "30px");
        } else {
          assert.equal(computed.minHeight, "36px", "wide fine-pointer footer keeps its existing sizing");
        }
      }
    } finally {
      workspace.remove();
      removeStyle();
    }
  });
}
