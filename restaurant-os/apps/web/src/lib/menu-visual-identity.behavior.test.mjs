import assert from "node:assert/strict";
import test from "node:test";
import { structuralContractDifferences } from "../../../../scripts/lib/structural-visual-contract.mjs";
import { browserMenuTabIdentityAudit } from "../../../../scripts/lib/menu-visual-identity.mjs";
import {
  React,
  act,
  loadComponent,
  mount,
} from "./test-support/component-harness.mjs";

const { useTabList } = loadComponent("ui/use-tab-list.ts");

const groups = [
  ["products", "modifiers", "production"],
  ["catalog", "now", "showcase"],
];

function contract(prefixes = ["_r_4_", "_r_5_"], path = "/app/menu") {
  const anchor = (tag, id, classes) => ({
    tag,
    id,
    classes,
    rect4: { x: 92, y: 128, width: 52, height: 44 },
    color: "rgb(245, 241, 235)",
    backgroundColor: "rgba(0, 0, 0, 0)",
    borderColor: "rgb(245, 241, 235)",
    borderRadius: "0px",
  });
  return {
    path,
    viewport: "compact",
    h1Text: "Menu",
    visualAnchors: [
      anchor("main", "main-content", ["app-main"]),
      ...groups.flatMap((views, index) => [
        ...views.map((view, tab) =>
          anchor(
            "button",
            `${prefixes[index]}-tab-${view}`,
            tab === 0 ? ["is-active"] : [],
          ),
        ),
        anchor("div", `${prefixes[index]}-panel`, ["mw-panel"]),
      ]),
    ],
  };
}

test("Menu complete tab relationships compare across client mount counters without mutating raw evidence", () => {
  const expected = contract(),
    actual = contract(["_r_8_", "_r_9_"]);
  const before = JSON.stringify([expected, actual]);
  assert.deepEqual(structuralContractDifferences(expected, actual), []);
  assert.equal(JSON.stringify([expected, actual]), before);
});

test("Menu identity matching rejects partial groups, duplicate IDs, mixed namespaces and unsupported IDs", () => {
  const expected = contract();
  for (const change of [
    (c) => c.visualAnchors.splice(2, 1),
    (c) => c.visualAnchors.splice(5),
    (c) => {
      c.visualAnchors[2].id = "_r_a_-tab-modifiers";
    },
    (c) => {
      c.visualAnchors[2].id = c.visualAnchors[1].id;
    },
    (c) => {
      c.visualAnchors[2].id = "_r_8_-tab-extra";
    },
    (c) => {
      c.visualAnchors[2].tag = "a";
    },
    (c) => {
      c.visualAnchors[4].classes = ["unrelated-panel"];
    },
    (c) => {
      c.visualAnchors[1].classes.push("unexpected");
    },
    (c) => {
      c.visualAnchors[2].classes = ["is-active"];
    },
    (c) => {
      c.visualAnchors.push({ ...c.visualAnchors[2], id: "_r_8_-extra" });
    },
    (c) => {
      c.visualAnchors.push({ ...c.visualAnchors[0], id: "_r_8_" });
    },
    (c) => {
      c.visualAnchors.push({ ...c.visualAnchors[4] });
    },
  ]) {
    const actual = contract(["_r_8_", "_r_9_"]);
    change(actual);
    assert.notDeepEqual(structuralContractDifferences(expected, actual), []);
  }
  for (const prefixes of [
    ["custom", "other"],
    ["_r_INVALID_", "_r_9_"],
    ["_r_8_", "_r_8_"],
  ]) {
    assert.notDeepEqual(
      structuralContractDifferences(expected, contract(prefixes)),
      [],
    );
  }
});

test("Menu comparison keeps scope, stable IDs, order, selection, text, styles and geometry strict", () => {
  const expected = contract();
  for (const change of [
    (c) => {
      [c.visualAnchors[2], c.visualAnchors[3]] = [
        c.visualAnchors[3],
        c.visualAnchors[2],
      ];
    },
    (c) => {
      c.visualAnchors[1].classes = [];
      c.visualAnchors[2].classes = ["is-active"];
    },
    (c) => {
      c.visualAnchors[2].color = "rgb(255, 0, 0)";
    },
    (c) => {
      c.visualAnchors[2].rect4.x += 20;
    },
    (c) => {
      c.visualAnchors[0].id = "_r_8_";
    },
    (c) => {
      c.h1Text = "Changed";
    },
  ]) {
    const actual = contract(["_r_8_", "_r_9_"]);
    change(actual);
    assert.notDeepEqual(structuralContractDifferences(expected, actual), []);
  }
  for (const path of ["/app/kitchen", "/app/settings", "/menu", undefined]) {
    const actual = contract(["_r_8_", "_r_9_"]);
    const before = contract();
    before.path = actual.path = path;
    assert.notDeepEqual(structuralContractDifferences(before, actual), []);
  }
  assert.notDeepEqual(
    structuralContractDifferences(
      expected,
      contract(["_r_8_", "_r_9_"], "/app/settings"),
    ),
    [],
  );
});

// Exercise the production hook and Menu's nested/conditional composition.
// No reimplementation of ID generation, ARIA or keyboard navigation lives here.
function Menu() {
  const [workspace, setWorkspace] = React.useState("products");
  const [mode, setMode] = React.useState("catalog");
  const workspaceTabs = useTabList({
    items: groups[0],
    active: workspace,
    onChange: setWorkspace,
  });
  const modeTabs = useTabList({
    items: groups[1],
    active: mode,
    onChange: setMode,
  });
  const list = (navigation, views, active, className) =>
    React.createElement(
      "div",
      { className, ...navigation.listProps },
      ...views.map((view) =>
        React.createElement(
          "button",
          {
            key: view,
            ...navigation.tabProps(view),
            className: active === view ? "is-active" : "",
          },
          view,
        ),
      ),
    );
  return React.createElement(
    "section",
    { className: "mw" },
    list(workspaceTabs, groups[0], workspace, "mw-tabs"),
    React.createElement(
      "div",
      { className: "mw-panel", ...workspaceTabs.panelProps },
      workspace === "products"
        ? React.createElement(
            React.Fragment,
            null,
            React.createElement(
              "div",
              { className: "mw-health" },
              list(modeTabs, groups[1], mode, "mw-health__modes"),
            ),
            React.createElement(
              "div",
              { className: "mw-panel", ...modeTabs.panelProps },
              mode,
            ),
          )
        : workspace,
    ),
  );
}

const audit = () => browserMenuTabIdentityAudit("/app/menu");

test("mounted useTabList keeps native Menu links through keyboard changes and conditional nested modes", async () => {
  const app = await mount(Menu);
  try {
    const ids = [...app.element.querySelectorAll("[id]")].map(
      (element) => element.id,
    );
    assert.equal(new Set(ids).size, 8);
    assert.deepEqual(audit(), { failures: [] });
    for (const [selector, cases] of [
      [
        ".mw-health__modes",
        [
          ["ArrowRight", "now"],
          ["End", "showcase"],
          ["Home", "catalog"],
        ],
      ],
      [
        ".mw-tabs",
        [
          ["ArrowRight", "modifiers"],
          ["End", "production"],
          ["Home", "products"],
        ],
      ],
    ]) {
      app.element.querySelector(`${selector} button`).focus();
      for (const [key, selected] of cases) {
        await act(async () =>
          document.activeElement.dispatchEvent(
            new window.KeyboardEvent("keydown", {
              key,
              bubbles: true,
              cancelable: true,
            }),
          ),
        );
        assert.deepEqual(audit(), { failures: [] });
        assert.ok(document.activeElement.id.endsWith(`-tab-${selected}`));
        if (selected === "modifiers" || selected === "production") {
          assert.equal(app.element.querySelector(".mw-health__modes"), null);
          assert.equal(app.element.querySelectorAll(".mw-panel").length, 1);
        }
      }
    }
    assert.deepEqual(
      [...app.element.querySelectorAll("[id]")].map((element) => element.id),
      ids,
    );
  } finally {
    await app.unmount();
  }
});

test("Menu DOM audit rejects cross-group controls, invalid labels, roles, IDs and selection", async () => {
  const app = await mount(Menu);
  try {
    const lists = [
      app.element.querySelector(".mw-tabs"),
      app.element.querySelector(".mw-health__modes"),
    ];
    const panels = [...app.element.querySelectorAll(".mw-panel")];
    for (const [index, list] of lists.entries()) {
      const panel = panels[index],
        otherPanel = panels[1 - index];
      const [tab, inactive] = list.children;
      const mutations = [
        ...[...list.children].map((element) => [
          element,
          "aria-controls",
          otherPanel.id,
          /own panel/,
        ]),
        [panel, "aria-labelledby", inactive.id, /single selected tab/],
        [
          panel,
          "aria-labelledby",
          lists[1 - index].children[0].id,
          /single selected tab/,
        ],
        [tab, "id", "", /unique matching id/],
        [tab, "id", "unrelated-tab", /unique matching id/],
        [tab, "role", "button", /tab role/],
        [panel, "role", "region", /tabpanel role/],
        [list, "role", "group", /tablist role/],
        [panel, "tabindex", "-1", /tabIndex 0/],
        [tab, "aria-selected", "false", /single selected tab/],
        [inactive, "aria-selected", "true", /single selected tab/],
        [tab, "tabindex", "-1", /tab stop disagree/],
        [inactive, "tabindex", "0", /tab stop disagree/],
        [tab, "class", "", /active class/],
      ];
      for (const [element, name, value, expected] of mutations) {
        const original = element.getAttribute(name);
        element.setAttribute(name, value);
        try {
          assert.match(audit().failures.join("\n"), expected);
        } finally {
          if (original === null) element.removeAttribute(name);
          else element.setAttribute(name, original);
        }
      }
      const extra = tab.cloneNode(true);
      list.append(extra);
      try {
        assert.match(audit().failures.join("\n"), /exactly three tabs/);
      } finally {
        extra.remove();
      }
    }
    assert.deepEqual(audit(), { failures: [] });
  } finally {
    await app.unmount();
  }
});

test("Menu DOM audit rejects global ID collisions and misplaced nested relationships while leaving other routes alone", async () => {
  const app = await mount(Menu);
  try {
    for (const element of app.element.querySelectorAll("[id]")) {
      const duplicate = document.createElement("div");
      duplicate.id = element.id;
      document.body.append(duplicate);
      try {
        assert.match(audit().failures.join("\n"), /unique/);
      } finally {
        duplicate.remove();
      }
    }
    for (const selector of [".mw-health__modes", ".mw-panel .mw-panel"]) {
      const element = app.element.querySelector(selector);
      const parent = element.parentNode,
        next = element.nextSibling;
      app.element.querySelector(".mw").append(element);
      try {
        assert.ok(audit().failures.length > 0);
        assert.deepEqual(browserMenuTabIdentityAudit("/app/settings"), {
          failures: [],
        });
      } finally {
        parent.insertBefore(element, next);
      }
    }
    assert.deepEqual(audit(), { failures: [] });
  } finally {
    await app.unmount();
  }
  assert.match(audit().failures.join("\n"), /one Menu workspace/);
});
