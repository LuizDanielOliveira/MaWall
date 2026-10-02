import assert from "node:assert/strict";
import test from "node:test";
import {
  act,
  click,
  flush,
  input,
  loadComponent,
  mount,
  React,
  waitFor,
} from "./test-support/component-harness.mjs";

globalThis.getComputedStyle = window.getComputedStyle.bind(window);
globalThis.HTMLDetailsElement = window.HTMLDetailsElement;
globalThis.Element = window.Element;
globalThis.SVGElement = window.SVGElement;
globalThis.ResizeObserver = class {
  observe() {}
  disconnect() {}
};
const originalRect = HTMLElement.prototype.getBoundingClientRect;
HTMLElement.prototype.getBoundingClientRect = function () {
  const height = Number(this.dataset.height ?? 0);
  return {
    x: 0,
    y: 0,
    width: 300,
    height,
    top: 0,
    left: 0,
    bottom: height,
    right: 300,
    toJSON() {},
  };
};
const originalHeight = Object.getOwnPropertyDescriptor(
  HTMLElement.prototype,
  "clientHeight",
);
Object.defineProperty(HTMLElement.prototype, "clientHeight", {
  configurable: true,
  get() {
    return this.classList.contains("sfw__viewport") ? 192 : 0;
  },
});
const style = document.createElement("style");
style.textContent =
  '.sfw__viewport {padding:16px} .sfw__flow {display: contents} [data-sfw-hidden="true"] {display:none}';
document.head.append(style);
const layout = loadComponent(
  "components/settings/storefront-workspace-layout.ts",
);
const { StorefrontWorkspace } = loadComponent(
  "components/settings/StorefrontWorkspace.tsx",
  { "react-i18next": { useTranslation: () => ({ t: (key) => key }) } },
);
const { SettingsSectionNavigation } = loadComponent(
  "components/settings/SettingsSectionNavigation.tsx",
);

function node(tag, attributes = {}, children = []) {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes))
    element.setAttribute(name, String(value));
  element.append(...children);
  return element;
}

test("the bounded section picker preserves permissions, unsaved labels and the original navigation guard", async () => {
  let requests = 0;
  const children = [
    React.createElement(
      "button",
      { key: "storefront", "aria-current": "page", onClick: () => {} },
      "Loja online",
    ),
    false,
    React.createElement(
      "button",
      {
        key: "general",
        onClick: () => {
          requests++;
        },
      },
      "Geral",
      React.createElement(
        "span",
        { className: "sr-only" },
        "Alterações não salvas",
      ),
    ),
    React.createElement(
      "button",
      {
        key: "restricted",
        disabled: true,
        onClick: () => {
          throw new Error("restricted navigation");
        },
      },
      "Restrito",
    ),
  ];
  const app = await mount(SettingsSectionNavigation, {
    compact: true,
    title: "Configurações",
    sectionLabel: "Loja online",
    changeLabel: "Trocar área",
    children,
  });
  try {
    const select = app.element.querySelector("select");
    assert.equal(select.options.length, 3);
    assert.equal(select.options[1].textContent, "Geral Alterações não salvas");
    assert.equal(select.options[2].disabled, true);
    await input(select, "1");
    assert.equal(requests, 1);
    assert.equal(
      select.value,
      "0",
      "a rejected original handler keeps the current section selected",
    );
    await input(select, "2");
    assert.equal(requests, 1);
    assert.equal(select.value, "0");
  } finally {
    await app.unmount();
  }
});

test("height packing conserves every control and keeps fitting pages within viewport after resize", () => {
  for (const capacity of [80, 120, 160, 320, 600]) {
    const heights = Array.from(
      { length: 111 },
      (_, index) => 25 + ((index * 13) % 49),
    );
    const pages = layout.packStorefrontPages(heights, capacity);
    assert.deepEqual(
      pages.flat(),
      heights.map((_, index) => index),
    );
    assert.equal(new Set(pages.flat()).size, heights.length);
    for (const page of pages)
      assert.ok(
        page.reduce((sum, index) => sum + heights[index], 0) +
          (page.length - 1) * 12 <=
          capacity,
      );
  }
});

test("large zoom separates a preferred label pair if keeping it together would overflow", () => {
  const heights = [24, 72, 44, 30];
  const pages = layout.packStorefrontPages(heights, 88, 12, [true]);
  assert.deepEqual(pages.flat(), [0, 1, 2, 3]);
  for (const page of pages)
    assert.ok(
      page.reduce((sum, index) => sum + heights[index], 0) +
        Math.max(0, page.length - 1) * 12 <=
        88,
    );
});

test("one hundred oversized table rows are measured without interleaving layout mutations", () => {
  const block = node("section", { "data-height": 25000 }, [
    node(
      "ul",
      { class: "sfv__records", "data-height": 25000 },
      Array.from({ length: 100 }, (_, index) =>
        node("li", { "data-height": 250 }, [
          node("strong", { "data-height": 24 }, [`Mesa ${index + 1}`]),
          node("span", { "data-height": 24 }, ["QR ativo"]),
          node("code", { "data-height": 20 }, ["hash público"]),
          node("time", { "data-height": 24 }, ["01/10/2026"]),
          node("button", { "data-height": 44 }, ["Gerar QR"]),
        ]),
      ),
    ),
  ]);
  for (const element of [block, ...block.querySelectorAll("*")]) {
    element.getBoundingClientRect = () => {
      assert.equal(
        block.querySelector(".sfw__flow,.sfw__piece"),
        null,
        "traversal must finish all reads before changing display",
      );
      return { height: Number(element.dataset.height) };
    };
  }
  document.body.append(block);
  try {
    const pieces = layout.storefrontPieces(block, 127);
    assert.equal(pieces.filter((piece) => piece.matches("button")).length, 100);
    const pages = layout.packStorefrontPages(
      pieces.map((piece) => Number(piece.dataset.height)),
      127,
      12,
      pieces.map((piece) => piece.dataset.sfwKeep === "true"),
    );
    assert.equal(new Set(pages.flat()).size, pieces.length);
  } finally {
    layout.resetStorefrontPagination(block);
    block.remove();
  }
});

test("preview artwork keeps SVG icons inside measured blocks and media headings with their preview", () => {
  const block = node("section", {}, [
    node("div", { class: "sfv-phone", "data-height": 600 }, [
      node("div", { class: "sfv-phone__hero", "data-height": 230 }, [
        node("span", {}, ["Design"]),
      ]),
      node("div", { class: "sfv-phone__tabs", "data-height": 56 }),
    ]),
    node("div", { class: "sfv__media", "data-height": 600 }, [
      node("strong", { "data-height": 24 }, ["Logo"]),
      node("div", { class: "sfv__media-preview", "data-height": 100 }),
      node("button", { "data-height": 44 }, ["Escolher arquivo"]),
    ]),
  ]);
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("data-height", "20");
  svg.getBoundingClientRect = () => ({ height: 20 });
  block.querySelector(".sfv-phone__tabs").append(svg);
  block.append(svg.cloneNode(true));
  document.body.append(block);
  try {
    const pieces = layout.storefrontPieces(block, 300);
    assert.ok(pieces.includes(block.querySelector(".sfv-phone__hero")));
    assert.ok(pieces.includes(block.querySelector(".sfv-phone__tabs")));
    const lastSvg = block.querySelector(":scope > svg");
    assert.ok(pieces.includes(lastSvg));
    const pages = layout.packStorefrontPages(
      pieces.map((piece) => piece.getBoundingClientRect().height),
      300,
      12,
      pieces.map((piece) => piece.dataset.sfwKeep === "true"),
    );
    assert.equal(
      layout.storefrontPageForElement(
        pages,
        pieces,
        block.querySelector(".sfv__media strong"),
      ),
      layout.storefrontPageForElement(
        pages,
        pieces,
        block.querySelector(".sfv__media-preview"),
      ),
    );
  } finally {
    layout.resetStorefrontPagination(block);
    block.remove();
  }
});

test("large uploads and record lists split into reachable semantic controls with labels and errors together", () => {
  const block = document.createElement("section");
  block.append(
    node("div", { class: "sfv__media", "data-height": 600 }, [
      node("strong", { "data-height": 24 }, ["Capa"]),
      node("img", { "data-height": 100 }),
      node("button", { "data-height": 44 }, ["Escolher arquivo"]),
      node("label", { class: "sfv__field", "data-height": 90 }, [
        node("span", {}, ["URL"]),
        node("input"),
        node("small", { role: "alert" }, ["URL inválida"]),
      ]),
    ]),
    node("ul", { class: "sfv__records" }, [
      node("li", { "data-height": 90 }, [
        node("strong", {}, ["Mesa 1"]),
        node("button", {}, ["QR"]),
      ]),
      node("li", { "data-height": 90 }, [
        node("strong", {}, ["Mesa 2"]),
        node("button", {}, ["QR"]),
      ]),
    ]),
  );
  document.body.append(block);
  try {
    const pieces = layout.storefrontPieces(block, 160);
    const controls = [...block.querySelectorAll("input,button")];
    for (const control of controls)
      assert.equal(
        pieces.filter((piece) => piece === control || piece.contains(control))
          .length,
        1,
      );
    assert.equal(
      pieces.find((piece) => piece.contains(block.querySelector("input"))),
      block.querySelector("label"),
    );
    const pages = layout.packStorefrontPages(
      pieces.map((piece) => piece.getBoundingClientRect().height),
      160,
    );
    assert.ok(pages.length >= 3);
    for (const control of controls)
      assert.ok(layout.storefrontPageForElement(pages, pieces, control) >= 0);
  } finally {
    layout.resetStorefrontPagination(block);
    block.remove();
  }
});

test("one hundred product choices in a fieldset paginate instead of becoming an oversized field", () => {
  const block = document.createElement("section");
  block.append(
    node("fieldset", { class: "sfv__field", "data-height": 5000 }, [
      node("legend", { "data-height": 24 }, ["Peça também"]),
      node("input", {
        type: "search",
        "aria-label": "Buscar produto",
        "data-height": 44,
      }),
      node(
        "div",
        { class: "sfv__product-options" },
        Array.from({ length: 100 }, (_, index) =>
          node("label", { "data-height": 44 }, [
            node("input", { type: "checkbox" }),
            `Produto ${index + 1}`,
          ]),
        ),
      ),
    ]),
  );
  document.body.append(block);
  try {
    const pieces = layout.storefrontPieces(block, 160);
    const pages = layout.packStorefrontPages(
      pieces.map((piece) => piece.getBoundingClientRect().height),
      160,
    );
    assert.ok(pages.length > 20);
    const choices = [...block.querySelectorAll("input[type=checkbox]")];
    assert.equal(choices.length, 100);
    for (const choice of choices)
      assert.ok(layout.storefrontPageForElement(pages, pieces, choice) >= 0);
    for (const page of pages)
      assert.ok(
        page.reduce(
          (sum, index) => sum + pieces[index].getBoundingClientRect().height,
          0,
        ) +
          (page.length - 1) * 12 <=
          160,
      );
  } finally {
    layout.resetStorefrontPagination(block);
    block.remove();
  }
});

test("a long field explanation moves to another page while its visible label stays with its input", () => {
  const block = document.createElement("section");
  block.append(
    node("div", { class: "sfv__field", "data-height": 220 }, [
      node("label", { for: "long-description", "data-height": 20 }, [
        "Descrição",
      ]),
      node("input", {
        id: "long-description",
        "aria-describedby": "explanation",
        "data-height": 44,
      }),
      node("p", { id: "explanation", "data-height": 80 }, [
        "Uma explicação longa e completa.",
      ]),
      node("small", { role: "alert", "data-height": 40 }, [
        "Revise este texto.",
      ]),
    ]),
  );
  document.body.append(block);
  try {
    const pieces = layout.storefrontPieces(block, 120);
    const pages = layout.packStorefrontPages(
      pieces.map((piece) => piece.getBoundingClientRect().height),
      120,
      12,
      pieces.map((piece) => piece.dataset.sfwKeep === "true"),
    );
    const control = block.querySelector("input");
    assert.equal(
      layout.storefrontPageForElement(pages, pieces, control),
      layout.storefrontPageForElement(
        pages,
        pieces,
        block.querySelector("label"),
      ),
    );
    assert.notEqual(
      layout.storefrontPageForElement(pages, pieces, control),
      layout.storefrontPageForElement(
        pages,
        pieces,
        block.querySelector("#explanation"),
      ),
    );
    assert.ok(
      layout.storefrontPageForElement(
        pages,
        pieces,
        block.querySelector("[role=alert]"),
      ) >= 0,
    );
  } finally {
    layout.resetStorefrontPagination(block);
    block.remove();
  }
});

function Fields() {
  const [value, setValue] = React.useState("");
  const [extra, setExtra] = React.useState(false);
  return React.createElement(
    "div",
    { className: "sfv__content" },
    React.createElement(
      "section",
      { "data-sfp-section": "test" },
      React.createElement(
        "form",
        { onSubmit: (event) => event.preventDefault() },
        React.createElement(
          "label",
          { className: "sfv__field", "data-height": "90" },
          "Título",
          React.createElement("input", {
            id: "title",
            value,
            required: true,
            onChange: (event) => setValue(event.target.value),
          }),
        ),
        React.createElement(
          "label",
          { className: "sfv__field", "data-height": "90" },
          "Data",
          React.createElement("input", {
            id: "date",
            type: "date",
            required: true,
          }),
        ),
        React.createElement(
          "button",
          {
            "data-height": "44",
            type: "button",
            onClick: () => setExtra(true),
          },
          "Abrir editor",
        ),
        extra
          ? React.createElement(
              "div",
              null,
              React.createElement(
                "p",
                { role: "alert", "data-height": "30" },
                "Confira os dados",
              ),
              React.createElement(
                "label",
                { "data-height": "90" },
                "Mais um campo",
                React.createElement("input", { id: "extra" }),
              ),
            )
          : null,
        React.createElement(
          "button",
          { "data-height": "44", type: "submit" },
          "Salvar",
        ),
      ),
    ),
  );
}

test("pager preserves mounted fields and drafts, visits hidden invalid field, and reveals dynamic error", async () => {
  const app = await mount(StorefrontWorkspace, {
    context: "branch:task",
    title: "Aparência",
    children: React.createElement(Fields),
  });
  try {
    await input(app.element.querySelector("#title"), "Minha loja");
    const initial = app.element.querySelector("#title");
    await click(app.element.querySelector(".sfw__footer button:last-child"));
    assert.equal(app.element.querySelector("#title"), initial);
    assert.equal(initial.value, "Minha loja");
    assert.equal(initial.closest(".sfw__piece").dataset.sfwHidden, "true");
    initial.setCustomValidity("Confira o título");
    await act(async () =>
      initial.dispatchEvent(
        new window.Event("invalid", { bubbles: false, cancelable: true }),
      ),
    );
    await waitFor(
      () => initial.closest(".sfw__piece").dataset.sfwHidden === "false",
    );
    assert.ok(app.element.querySelector(".sfw__validation[role=alert]"));
    initial.setCustomValidity("");
    await input(initial, "Minha loja");
    await click(
      [...app.element.querySelectorAll("button")].find(
        (button) => button.textContent === "Abrir editor",
      ),
    );
    await waitFor(
      () =>
        app.element
          .querySelector("[role=alert]")
          ?.textContent.includes("Confira os dados") &&
        app.element.querySelector("#extra"),
    );
    await flush();
    assert.equal(app.element.querySelector("#title"), initial);
    assert.equal(initial.value, "Minha loja");
    assert.ok(
      Number(
        app.element.querySelector(".sfw__page-select select").options.length,
      ) >= 3,
    );
    for (
      let page = 0;
      page <
      app.element.querySelector(".sfw__page-select select").options.length;
      page++
    ) {
      await input(
        app.element.querySelector(".sfw__page-select select"),
        String(page),
      );
      const visible = [...app.element.querySelectorAll(".sfw__piece")].filter(
        (piece) => piece.dataset.sfwHidden === "false",
      );
      assert.ok(
        visible.reduce(
          (sum, piece) => sum + piece.getBoundingClientRect().height,
          0,
        ) +
          Math.max(0, visible.length - 1) * 12 <=
          160,
      );
    }
  } finally {
    await app.unmount();
  }
});

test.after(() => {
  HTMLElement.prototype.getBoundingClientRect = originalRect;
  if (originalHeight)
    Object.defineProperty(
      HTMLElement.prototype,
      "clientHeight",
      originalHeight,
    );
  style.remove();
});
