import assert from "node:assert/strict";
import test from "node:test";
import {
  React,
  click,
  loadComponent,
  mount,
} from "./test-support/component-harness.mjs";

const { Markdown } = loadComponent("components/brain/Markdown.tsx");
const t = (key, options) =>
  key === "brain.sinapse.sourcesCount"
    ? `${options.count} fontes consultadas`
    : key === "brain.sinapse.sourceN"
      ? `fonte ${options.n}`
      : key;
const { Citations, AnswerSources } = loadComponent(
  "components/brain/AnswerSources.tsx",
  {
    "react-i18next": { useTranslation: () => ({ t }) },
    "./ChatAttachments": {
      ChatAttachmentSource: ({ children }) =>
        React.createElement("button", { type: "button" }, children),
    },
  },
);

test("answer renders readable paragraphs, semantic headings and nested ordered/unordered lists", async () => {
  const view = await mount(Markdown, {
    text: "## Prioridades\n\nUm resumo\ncom continuidade.\n\n1. **Atendimento:** verificar a mesa.\n   - Ouvir o cliente.\n   - Registrar o pedido.\n2. Conferir a cozinha.\n\n### Depois\nRever o estoque.",
    trailing: React.createElement("button", { "data-citation": "yes" }, "1"),
  });
  try {
    assert.equal(view.element.querySelector("h2").textContent, "Prioridades");
    assert.equal(view.element.querySelector("h3").textContent, "Depois");
    assert.equal(
      view.element.querySelector("p").textContent,
      "Um resumo com continuidade.",
    );
    assert.equal(view.element.querySelectorAll("ol > li").length, 2);
    assert.equal(view.element.querySelectorAll("ol > li > ul > li").length, 2);
    assert.equal(
      view.element.querySelector("strong").textContent,
      "Atendimento:",
    );
    assert.equal(view.element.querySelectorAll("[data-citation]").length, 1);
    assert.equal(
      view.element.querySelector("[data-citation]").parentElement.textContent,
      "Rever o estoque.1",
    );
  } finally {
    await view.unmount();
  }
});

test("table delimiter is required so a pipe row never silently loses data", async () => {
  const view = await mount(Markdown, {
    text: "| Mesa | Situação |\n| 01 | Em atendimento |",
  });
  try {
    assert.equal(view.element.querySelector("table"), null);
    assert.match(view.element.textContent, /Em atendimento/);
    await view.render({
      text: "| Mesa | Situação |\n| --- | --- |\n| 01 | Em atendimento |",
      trailing: React.createElement("button", { "data-citation": "yes" }, "1"),
    });
    assert.equal(view.element.querySelectorAll('th[scope="col"]').length, 2);
    assert.equal(view.element.querySelectorAll("tbody tr").length, 1);
    assert.equal(
      view.element.querySelector("[data-citation]").closest("table"),
      null,
    );
  } finally {
    await view.unmount();
  }
});

test("raw HTML and executable URLs stay inert; code preserves literal lines and safe links stay usable", async () => {
  const view = await mount(Markdown, {
    text: '<img src=x onerror="alert(1)">\n\n[unsafe](javascript:alert) [safe](https://example.com/source)\n\n```html\n<strong>literal</strong>\nsecond line\n```',
  });
  try {
    assert.equal(view.element.querySelector("img"), null);
    assert.equal(view.element.querySelector("strong"), null);
    assert.equal(view.element.querySelectorAll("a").length, 1);
    assert.equal(
      view.element.querySelector("a").href,
      "https://example.com/source",
    );
    assert.match(view.element.querySelector("a").rel, /noopener/);
    assert.equal(
      view.element.querySelector("pre code").textContent,
      "<strong>literal</strong>\nsecond line",
    );
    assert.match(view.element.textContent, /javascript:alert/);
  } finally {
    await view.unmount();
  }
});

test("a partial stream fence and a noninitial ordered item preserve text, values and one citation", async () => {
  const view = await mount(Markdown, {
    text: "3. Restam **R$ 98,67**.\n4. Conferir o recebimento.",
    highlights: ["R$ 98,67"],
    trailing: React.createElement("button", { "data-citation": "yes" }, "2"),
  });
  try {
    assert.equal(view.element.querySelector("ol").start, 3);
    assert.deepEqual(
      [...view.element.querySelectorAll("ol > li")].map((li) => li.value),
      [3, 4],
    );
    assert.equal(
      view.element.querySelector(".bchat-num").textContent,
      "R$ 98,67",
    );
    assert.equal(view.element.querySelectorAll("[data-citation]").length, 1);
    assert.equal(
      view.element.querySelector("[data-citation]").closest("li").value,
      4,
    );
    await view.render({ text: "```\nPending literal <value>" });
    assert.equal(
      view.element.querySelector("pre").textContent,
      "Pending literal <value>",
    );
  } finally {
    await view.unmount();
  }
});

const sources = [
  { ref: "table:mesa-01", label: "Mesa 01 aguarda atendimento" },
  {
    ref: "web:source",
    label: "Referência pública",
    url: "https://example.com/evidence",
  },
  { ref: "web:unsafe", label: "URL indisponível", url: "javascript:alert(1)" },
];

test("sources start collapsed; their full labels, safe links and table actions remain available", async () => {
  const openedTables = [];
  const props = {
    id: "sources-test",
    sources,
    token: null,
    focusRequest: null,
    onOpenTable: (id) => openedTables.push(id),
  };
  const view = await mount(AnswerSources, props);
  try {
    const toggle = view.element.querySelector(".bchat-sources-toggle");
    assert.equal(toggle.getAttribute("aria-expanded"), "false");
    assert.equal(toggle.textContent, "3 fontes consultadas");
    assert.equal(view.element.querySelector("ul").hidden, true);
    await click(toggle);
    assert.equal(toggle.getAttribute("aria-expanded"), "true");
    assert.equal(view.element.querySelector("ul").hidden, false);
    await click(view.element.querySelector(".is-table"));
    assert.deepEqual(openedTables, ["mesa-01"]);
    assert.equal(view.element.querySelectorAll("a").length, 1);
    assert.equal(
      view.element.querySelector("a").href,
      "https://example.com/evidence",
    );
    await click(toggle);
    await view.render({ ...props, focusRequest: { number: 2 } });
    assert.equal(view.element.querySelector("ul").hidden, false);
    assert.equal(document.activeElement.dataset.sourceNumber, "2");
    assert.match(document.activeElement.textContent, /Referência pública/);
    await click(toggle);
    assert.equal(view.element.querySelector("ul").hidden, true);
  } finally {
    await view.unmount();
  }
});

test("inline citation is keyboard-focusable and opens only its validated source number", async () => {
  const selected = [];
  const view = await mount(Citations, {
    numbers: [1, 2, 99],
    sources,
    onActivate: (number) => selected.push(number),
  });
  try {
    const buttons = [...view.element.querySelectorAll("button")];
    assert.equal(buttons.length, 2);
    assert.equal(
      buttons[1].getAttribute("aria-label"),
      "fonte 2: Referência pública",
    );
    buttons[1].focus();
    assert.equal(document.activeElement, buttons[1]);
    await click(buttons[1]);
    assert.deepEqual(selected, [2]);
  } finally {
    await view.unmount();
  }
});
