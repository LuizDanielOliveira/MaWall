import assert from "node:assert/strict";
import test from "node:test";
import {
  React,
  act,
  click,
  loadComponent,
  mount,
} from "./test-support/component-harness.mjs";

const { KdsViewTabs } = loadComponent("kds/KdsViewTabs.tsx");
const { KdsPopover } = loadComponent("kds/KdsPopover.tsx");
const { KdsStationSelect } = loadComponent("kds/KdsStationSelect.tsx", {
  "react-i18next": { useTranslation: () => ({ t: (key) => key }) },
});
const { resolvePinnedStation } = loadComponent("kds/kds-station-pin.ts");

test("pinned station stays visible when empty, when tickets arrive, and after the queue empties again", async () => {
  const pin = "Grelha";
  const station = { id: "station-grill", name: pin };
  const propsFor = (stations) => ({
    value: resolvePinnedStation(pin, stations).stationId,
    stations,
    locked: true,
    missingLabel: pin,
    onChange() {},
  });
  const app = await mount(KdsStationSelect, propsFor([]));
  try {
    for (const stations of [[], [station], []]) {
      await app.render(propsFor(stations));
      const select = app.element.querySelector("select");
      assert.equal(select.disabled, true);
      assert.equal(select.value, stations.length ? station.id : pin);
      assert.equal(select.selectedOptions[0].textContent, pin);
      assert.notEqual(select.value, "ALL");
    }
  } finally {
    await app.unmount();
  }
});

test("unknown pinned scope does not borrow another station's label or imply ALL", async () => {
  const stations = [{ id: "cold", name: "Cold preparation" }];
  const resolution = resolvePinnedStation("retired-station", stations);
  const app = await mount(KdsStationSelect, {
    value: resolution.stationId,
    stations,
    locked: true,
    onChange() {},
  });
  try {
    assert.equal(resolution.known, false);
    const select = app.element.querySelector("select");
    assert.equal(select.value, "retired-station");
    assert.equal(select.selectedOptions[0].textContent, "retired-station");
  } finally {
    await app.unmount();
  }
});

test("unlocked station selector can leave a missing saved scope and select ALL", async () => {
  const values = [];
  const app = await mount(KdsStationSelect, {
    value: "missing",
    stations: [],
    locked: false,
    onChange: (value) => values.push(value),
  });
  try {
    const select = app.element.querySelector("select");
    assert.equal(select.disabled, false);
    await act(async () => {
      select.value = "ALL";
      select.dispatchEvent(new window.Event("change", { bubbles: true }));
    });
    assert.deepEqual(values, ["ALL"]);
  } finally {
    await app.unmount();
  }
});
const { filterPassOrders, filterTicketVMs, EMPTY_EXTRA_FILTERS } =
  loadComponent("kds/kds-model.ts", {
    "../components/production/production.utils": {},
  });
const motion = [];
const { KdsPassView } = loadComponent("kds/KdsPassView.tsx", {
  "react-i18next": {
    useTranslation: () => ({
      t: (key, data) => `${key}${data?.stations ? ` ${data.stations}` : ""}`,
    }),
  },
  "./use-kds-motion": { useKdsMotion: (_ref, options) => motion.push(options) },
});

const entries = ["focus", "flow", "stations", "grid", "pass"].map((id) => ({
  id,
  label: id,
}));
function Tabs() {
  const [value, setValue] = React.useState("focus");
  return React.createElement(
    React.Fragment,
    null,
    React.createElement(KdsViewTabs, {
      entries,
      value,
      onChange: setValue,
      panelId: "workspace",
      label: "Views",
    }),
    React.createElement(
      "div",
      {
        id: "workspace",
        role: "tabpanel",
        "aria-labelledby": `workspace-${value}`,
      },
      value,
    ),
  );
}
async function key(target, value) {
  await act(async () =>
    target.dispatchEvent(
      new window.KeyboardEvent("keydown", {
        key: value,
        bubbles: true,
        cancelable: true,
      }),
    ),
  );
}

test("five view tabs expose a single tab stop, associated panel and complete arrow/Home/End navigation", async () => {
  const app = await mount(Tabs);
  try {
    const tabs = [...app.element.querySelectorAll('[role="tab"]')];
    assert.equal(tabs.length, 5);
    tabs[0].focus();
    for (const [pressed, index] of [
      ["ArrowRight", 1],
      ["End", 4],
      ["ArrowRight", 0],
      ["ArrowLeft", 4],
      ["Home", 0],
    ]) {
      await key(document.activeElement, pressed);
      assert.equal(document.activeElement, tabs[index]);
      assert.deepEqual(
        tabs.map((tab) => tab.tabIndex),
        tabs.map((_tab, position) => (position === index ? 0 : -1)),
      );
      assert.equal(tabs[index].getAttribute("aria-selected"), "true");
      assert.equal(tabs[index].getAttribute("aria-controls"), "workspace");
      assert.equal(
        app.element
          .querySelector('[role="tabpanel"]')
          .getAttribute("aria-labelledby"),
        tabs[index].id,
      );
    }
    await click(tabs[3]);
    assert.equal(tabs[3].getAttribute("aria-selected"), "true");
  } finally {
    await app.unmount();
  }
});

function Tools() {
  const [open, setOpen] = React.useState(false);
  return React.createElement(
    React.Fragment,
    null,
    React.createElement(
      "div",
      { className: "anchor" },
      React.createElement(
        "button",
        {
          className: "launch",
          onClick: () => setOpen((value) => !value),
          "aria-expanded": open,
        },
        "Filters",
      ),
      open &&
        React.createElement(
          KdsPopover,
          { label: "Filters", onClose: () => setOpen(false) },
          React.createElement("input", { type: "checkbox" }),
          React.createElement(
            "button",
            { className: "done", onClick: () => setOpen(false) },
            "Done",
          ),
        ),
    ),
    React.createElement("button", { className: "outside" }, "Other control"),
  );
}

test("popover enters its content and returns focus to its launcher on Escape or explicit close", async () => {
  const app = await mount(Tools);
  try {
    const launcher = app.element.querySelector(".launch");
    await click(launcher);
    assert.equal(document.activeElement.tagName, "INPUT");
    await key(document.activeElement, "Escape");
    assert.equal(app.element.querySelector('[role="dialog"]'), null);
    assert.equal(document.activeElement, launcher);
    await click(launcher);
    await click(app.element.querySelector(".done"));
    assert.equal(document.activeElement, launcher);
  } finally {
    await app.unmount();
  }
});

test("popover closes on outside pointer/focus without pulling focus away from the destination", async () => {
  const app = await mount(Tools);
  try {
    const outside = app.element.querySelector(".outside");
    await click(app.element.querySelector(".launch"));
    await act(async () => {
      outside.dispatchEvent(new window.Event("pointerdown", { bubbles: true }));
      outside.focus();
    });
    assert.equal(app.element.querySelector('[role="dialog"]'), null);
    assert.equal(document.activeElement, outside);
    await click(app.element.querySelector(".launch"));
    await act(async () => outside.focus());
    assert.equal(app.element.querySelector('[role="dialog"]'), null);
    assert.equal(document.activeElement, outside);
  } finally {
    await app.unmount();
  }
});

const now = 1000000;
const ticket = (id, stationId, status, extra = {}) => ({
  id,
  orderId: "order",
  code: "#42",
  stationId,
  stationName: stationId,
  status,
  origin: "hall",
  priority: false,
  allergy: null,
  changedAfterSend: false,
  deadlineMs: now + 1000,
  ticket: { items: [], order: { origin: "INTERNAL" } },
  ...extra,
});
const ready = ticket("ready", "grill", "READY");
const waiting = ticket("waiting", "cold", "IN_PREPARATION", {
  deadlineMs: now - 1,
});
const order = {
  orderId: "order",
  code: "#42",
  tableLabel: "Mesa 2",
  source: "internal",
  complete: false,
  doneCount: 1,
  totalCount: 2,
  channelReady: false,
  stations: [ready, waiting].map((vm) => ({
    vm,
    stationName: vm.stationName,
    stationId: vm.stationId,
    done: vm.status === "READY",
    active: vm.status === "IN_PREPARATION",
  })),
};
const props = {
  orders: [order],
  mode: "integrated",
  demo: false,
  pending: new Map(),
  canDeliver: true,
  canSignalReady: true,
  signalledOrderIds: new Set(),
  signallingOrderId: null,
  onSignalReady() {},
  onRelease() {},
  onUndo() {},
  onFocusTicket() {},
};

test("Pass station/status scope keeps loaded siblings and never turns a partly ready order into releasable work", async () => {
  const filtered = filterTicketVMs(
    [ready, waiting],
    "READY",
    "grill",
    EMPTY_EXTRA_FILTERS,
    now,
  );
  const orders = filterPassOrders([order], filtered);
  assert.equal(
    orders[0],
    order,
    "the full order remains authoritative, not rebuilt from the filtered slice",
  );
  assert.equal(orders[0].stations.length, 2);
  const details = [];
  const app = await mount(KdsPassView, {
    ...props,
    orders,
    onFocusTicket: (id) => details.push(id),
  });
  try {
    assert.equal(app.element.querySelector(".action-deliver"), null);
    assert.match(app.element.textContent, /cold/);
    await click(app.element.querySelectorAll(".kds-pass-station-link")[1]);
    assert.deepEqual(details, ["waiting"]);
    assert.match(
      app.element
        .querySelectorAll(".kds-pass-station-link")[1]
        .getAttribute("aria-label"),
      /#42 · cold/,
    );
  } finally {
    await app.unmount();
  }
});

test("Pass shares LATE/origin/flag filter semantics, and an empty slice stays empty", () => {
  const query = (status, extra) =>
    filterPassOrders(
      [order],
      filterTicketVMs([ready, waiting], status, "ALL", extra, now),
    );
  assert.deepEqual(query("LATE", EMPTY_EXTRA_FILTERS), [order]);
  assert.deepEqual(query("ALL", { origins: ["delivery"], flags: [] }), []);
  assert.deepEqual(query("ALL", { origins: [], flags: ["priority"] }), []);
  assert.deepEqual(filterPassOrders([order], []), []);
});

test("Pass in-flight release is disabled, retains its order identity and uses the shared event motion", async () => {
  const complete = { ...order, complete: true, doneCount: 2 };
  const sent = [];
  const app = await mount(KdsPassView, {
    ...props,
    orders: [complete],
    busyTicketId: "ready",
    layoutKey: "bar|grill",
    onRelease: () => sent.push("release"),
  });
  try {
    assert.equal(app.element.querySelector(".action-deliver").disabled, true);
    assert.equal(
      app.element.querySelector("article").getAttribute("aria-busy"),
      "true",
    );
    assert.equal(
      app.element.querySelector("article").getAttribute("data-kds-flip"),
      "o:order",
    );
    await click(app.element.querySelector(".action-deliver"));
    assert.deepEqual(sent, []);
    const invocation = motion.at(-1);
    assert.equal(invocation.busyTicketId, "ready");
    assert.equal(invocation.layoutKey, "pass|integrated|bar|grill");
    assert.deepEqual(
      invocation.tickets.map((vm) => vm.id),
      ["ready", "waiting"],
    );
  } finally {
    await app.unmount();
  }
});
