import assert from "node:assert/strict";
import test from "node:test";
import { browserKdsTabIdentityAudit } from "../../../../scripts/lib/kds-visual-identity.mjs";
import { structuralContractDifferences } from "../../../../scripts/lib/structural-visual-contract.mjs";
import {
  React,
  act,
  loadComponent,
  mount,
} from "./test-support/component-harness.mjs";

const { KdsViewTabs } = loadComponent("kds/KdsViewTabs.tsx");
const views = ["focus", "flow", "stations", "grid", "pass"];
function contract(prefix, path = "/app/kitchen") {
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
    viewport: "tablet-portrait",
    visualAnchors: [
      anchor("main", "main-content", ["app-main"]),
      ...views.map((view, index) =>
        anchor("button", `${prefix}-${view}`, index === 0 ? ["is-active"] : []),
      ),
      anchor("div", prefix, ["kds-workspace-panel"]),
    ],
  };
}

test("KDS complete tab relationships compare across fresh React mount counters without changing raw evidence", () => {
  for (const path of ["/app/kitchen", "/app/bar"]) {
    const expected = contract("_r_8_", path),
      actual = contract("_r_4_", path);
    const before = JSON.stringify([expected, actual]);
    assert.deepEqual(structuralContractDifferences(expected, actual), []);
    assert.equal(JSON.stringify([expected, actual]), before);
  }
});

test("KDS identity matching does not mask missing tabs, mixed prefixes, duplicate IDs or unsupported ID formats", () => {
  const expected = contract("_r_8_");
  const changes = [
    (c) => c.visualAnchors.splice(2, 1),
    (c) => {
      c.visualAnchors[2].id = "_r_9_-flow";
    },
    (c) => {
      c.visualAnchors[2].id = c.visualAnchors[1].id;
    },
    (c) => {
      c.visualAnchors[2].id = "_r_4_-unknown";
    },
    (c) => {
      c.visualAnchors[2].tag = "a";
    },
    (c) => {
      c.visualAnchors[6].classes = ["unrelated-panel"];
    },
    (c) => {
      c.visualAnchors[1].classes = ["is-active", "unexpected"];
    },
    (c) => {
      c.visualAnchors[2].classes = ["is-active"];
    },
    (c) => {
      c.visualAnchors.push({ ...c.visualAnchors[2], id: "_r_4_-extra" });
    },
  ];
  for (const change of changes) {
    const actual = contract("_r_4_");
    change(actual);
    assert.notDeepEqual(structuralContractDifferences(expected, actual), []);
  }
  assert.notDeepEqual(
    structuralContractDifferences(expected, contract("custom")),
    [],
  );
  assert.notDeepEqual(
    structuralContractDifferences(expected, contract("_r_INVALID_")),
    [],
  );
});

test("KDS comparison keeps order, selected view, styles, geometry and every other element ID strict", () => {
  const expected = contract("_r_8_");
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
      c.visualAnchors[0].id = "_r_4_";
    },
  ]) {
    const actual = contract("_r_4_");
    change(actual);
    assert.notDeepEqual(structuralContractDifferences(expected, actual), []);
  }
  for (const path of ["/waiter/tables", "/app/settings", "/kds", undefined]) {
    const before = contract("_r_8_"),
      after = contract("_r_4_");
    before.path = path;
    after.path = path;
    assert.notDeepEqual(structuralContractDifferences(before, after), []);
  }
  const actual = contract("_r_4_", "/app/bar");
  assert.notDeepEqual(structuralContractDifferences(expected, actual), []);
});

function Board() {
  const panelId = React.useId();
  const [view, setView] = React.useState("focus");
  return React.createElement(
    "section",
    { className: "kds-board" },
    React.createElement(KdsViewTabs, {
      entries: views.map((id) => ({ id, label: id })),
      value: view,
      panelId,
      label: "Views",
      onChange: setView,
    }),
    React.createElement(
      "div",
      {
        id: panelId,
        className: "kds-workspace-panel",
        role: "tabpanel",
        "aria-labelledby": `${panelId}-${view}`,
        tabIndex: 0,
      },
      view,
    ),
  );
}

test("mounted KdsViewTabs retain unique native useId links across two boards and keyboard selection", async () => {
  const app = await mount(() =>
    React.createElement(
      React.Fragment,
      null,
      React.createElement(Board),
      React.createElement(Board),
    ),
  );
  try {
    const ids = [...app.element.querySelectorAll("[id]")].map((e) => e.id);
    assert.equal(new Set(ids).size, 12);
    assert.deepEqual(browserKdsTabIdentityAudit(), { failures: [] });
    const tab = app.element.querySelector('[role="tab"]');
    tab.focus();
    for (const [key, view] of [
      ["ArrowRight", "flow"],
      ["ArrowRight", "stations"],
      ["ArrowRight", "grid"],
      ["End", "pass"],
      ["Home", "focus"],
    ]) {
      await act(async () =>
        document.activeElement.dispatchEvent(
          new window.KeyboardEvent("keydown", {
            key,
            bubbles: true,
            cancelable: true,
          }),
        ),
      );
      assert.deepEqual(browserKdsTabIdentityAudit(), { failures: [] });
      assert.deepEqual(
        [...app.element.querySelectorAll("[id]")].map((e) => e.id),
        ids,
      );
      assert.ok(document.activeElement.id.endsWith(`-${view}`));
    }
  } finally {
    await app.unmount();
  }
});

test("DOM audit rejects duplicate native IDs, cross-board controls, wrong labels, missing roles and malformed tab IDs", async () => {
  const app = await mount(() =>
    React.createElement(
      React.Fragment,
      null,
      React.createElement(Board),
      React.createElement(Board),
    ),
  );
  try {
    const boards = app.element.querySelectorAll(".kds-board");
    const tab = boards[0].querySelector('[role="tab"]');
    const panel = boards[0].querySelector('[role="tabpanel"]');
    const otherPanel = boards[1].querySelector('[role="tabpanel"]');
    const switcher = boards[0].querySelector('[role="tablist"]');
    for (const [element, name, value, expected] of [
      [tab, "aria-controls", otherPanel.id, /own workspace panel/],
      [panel, "aria-labelledby", `${panel.id}-flow`, /single selected tab/],
      [tab, "id", "", /unique matching id/],
      [tab, "id", `${panel.id}-wrong`, /unique matching id/],
      [tab, "role", "button", /tab role/],
      [panel, "role", "region", /tabpanel role/],
      [switcher, "role", "group", /tablist role/],
      [tab, "aria-selected", "false", /single selected tab/],
      [tab, "tabindex", "-1", /selection and tab stop/],
    ]) {
      const original = element.getAttribute(name);
      element.setAttribute(name, value);
      assert.match(browserKdsTabIdentityAudit().failures.join("\n"), expected);
      element.setAttribute(name, original);
    }
    const duplicate = document.createElement("div");
    duplicate.id = panel.id;
    document.body.append(duplicate);
    try {
      assert.match(
        browserKdsTabIdentityAudit().failures.join("\n"),
        /unique nonempty id/,
      );
    } finally {
      duplicate.remove();
    }
    const extra = tab.cloneNode(true);
    switcher.append(extra);
    try {
      assert.match(
        browserKdsTabIdentityAudit().failures.join("\n"),
        /exactly five view tabs/,
      );
    } finally {
      extra.remove();
    }
    assert.deepEqual(browserKdsTabIdentityAudit(), { failures: [] });
  } finally {
    await app.unmount();
  }
});
