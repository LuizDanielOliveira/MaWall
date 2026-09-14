import assert from "node:assert/strict";
import test from "node:test";
import {
  React,
  click,
  loadComponent,
  mount,
} from "./test-support/component-harness.mjs";

const flip = loadComponent("ui/flip.ts");
const stubs = {
  "./flip": flip,
  "../ui/flip": flip,
  "react-i18next": { useTranslation: () => ({ t: (key) => key }) },
  "../app/use-branch-settings-context": {
    useBranchSettingsContext: () => ({
      regionalization: { locale: "pt-BR", timeZone: "America/Sao_Paulo" },
      settings: {},
    }),
  },
  "../components/documents/PrintButton": { PrintButton: () => null },
  "../lib/api": { api: {} },
  "../ui/formatters": {
    getActiveFormatting: () => ({
      locale: "pt-BR",
      timeZone: "America/Sao_Paulo",
    }),
  },
  "./kds-clock": { useKdsNow: () => Date.now() },
  "./KdsFocusBits": { KdsFuse: () => null, KdsStatusRing: () => null },
  // Geometry and fit are deterministic; production view trees, item commands,
  // event identity, React commits, cancellation and WAAPI planning are real.
  "./use-kds-fit": {
    useKdsFit: () => ({
      limit: () => null,
      capped: () => false,
      compact: () => false,
      settled: true,
    }),
  },
  "../ui/components/Modal": {
    Modal: ({ children }) =>
      React.createElement("div", { role: "dialog" }, children),
  },
};
stubs["./kds-model"] = loadComponent("kds/kds-model.ts", {
  "../components/production/production.utils": {},
});
const { ExitPresence } = loadComponent("ui/exit-presence.tsx", stubs);
const { kdsExitPresenceEntities, KDS_PRESENCE_ATTRIBUTES } = loadComponent(
  "kds/kds-exit-presence.ts",
  stubs,
);
const { KdsColumns } = loadComponent("kds/KdsColumns.tsx", stubs);
const { KdsFocusView } = loadComponent("kds/KdsFocusView.tsx", stubs);
const { KdsFlowView } = loadComponent("kds/KdsFlowView.tsx", stubs);
const { KdsPassView } = loadComponent("kds/KdsPassView.tsx", stubs);
const { KdsTicketDetails } = loadComponent("kds/KdsTicketDetails.tsx", stubs);

function environment(reduced = false) {
  const original = {
    animate: HTMLElement.prototype.animate,
    rect: HTMLElement.prototype.getBoundingClientRect,
    media: window.matchMedia,
  };
  const animations = [];
  window.matchMedia = () => ({
    matches: reduced,
    addEventListener() {},
    removeEventListener() {},
  });
  HTMLElement.prototype.getBoundingClientRect = function () {
    const item = this.closest("[data-kds-item-presence]");
    const top = item ? 100 : this.closest("[data-kds-flip]") ? 50 : 0;
    const height = item ? 50 : top ? 220 : 700;
    return {
      x: 0,
      y: top,
      left: 0,
      top,
      right: 300,
      bottom: top + height,
      width: 300,
      height,
    };
  };
  HTMLElement.prototype.animate = function (frames, options) {
    const listeners = new Map();
    const animation = {
      element: this,
      frames,
      options,
      cancelled: false,
      addEventListener(type, fn) {
        listeners.set(type, [...(listeners.get(type) ?? []), fn]);
      },
      removeEventListener(type, fn) {
        listeners.set(
          type,
          (listeners.get(type) ?? []).filter((f) => f !== fn),
        );
      },
      cancel() {
        this.cancelled = true;
        this.oncancel?.();
        for (const f of listeners.get("cancel") ?? []) f();
      },
      finish() {
        this.onfinish?.();
        for (const f of listeners.get("finish") ?? []) f();
      },
    };
    animations.push(animation);
    return animation;
  };
  return {
    animations,
    finish() {
      for (const animation of animations) animation.finish();
    },
    restore() {
      HTMLElement.prototype.animate = original.animate;
      HTMLElement.prototype.getBoundingClientRect = original.rect;
      window.matchMedia = original.media;
    },
  };
}

function ticket(status = "IN_PREPARATION", itemStatus = "SENT", id = "ticket") {
  return {
    id,
    orderId: "order",
    code: "#123",
    status,
    stationId: "grill",
    stationName: "Grelha",
    tableLabel: "Mesa 3",
    origin: "hall",
    source: "internal",
    orderStations: [],
    allergy: null,
    priority: false,
    itemCount: 1,
    deadlineMs: Date.now() + 60_000,
    startedAtMs: Date.now() - 60_000,
    prepMinutes: 10,
    ticket: {
      id,
      status,
      orderId: "order",
      order: { origin: "INTERNAL", channel: "DINE_IN" },
      items: [
        {
          id: "ticket-item",
          orderItemId: "same-item",
          orderItem: {
            status: itemStatus,
            quantity: 1,
            product: { name: "Prato com instruções completas" },
            notes: "Sem amendoim",
            modifiers: [],
          },
        },
      ],
    },
  };
}

function passOrders(queue) {
  if (!queue.length) return [];
  const stations = queue.map((vm) => ({
    vm,
    stationId: vm.stationId,
    stationName: vm.stationName,
    done: vm.status === "READY",
    active: vm.status === "IN_PREPARATION",
  }));
  return [
    {
      orderId: "order",
      code: "#123",
      tableLabel: "Mesa 3",
      source: "internal",
      origin: "hall",
      stations,
      complete: stations.every((s) => s.done),
      doneCount: stations.filter((s) => s.done).length,
      totalCount: stations.length,
      priority: false,
      allergy: null,
    },
  ];
}

function BoardViews({
  queue,
  view,
  kind,
  reduced,
  pending = new Map(),
  layoutKey = "all",
  onAction = () => {},
  onItemReady = () => {},
}) {
  const rootRef = React.useRef(null);
  const common = {
    filtered: queue,
    orders: passOrders(queue),
    passOrders: passOrders(queue),
    view,
    kind,
    mode: "integrated",
    demo: false,
    pending,
    coarseNow: Date.now(),
    recentIds: new Set(),
    busyTicketId: null,
    selectedTicketId: null,
    permissions: { canStart: true, canReady: true, canDeliver: true },
    canDeliver: true,
    canSignalReady: false,
    signalledOrderIds: new Set(),
    signallingOrderId: null,
    layoutKey,
    onAction,
    onItemReady,
    onRelease: (order) => onAction(order.stations[0].vm, "deliver"),
    onUndo() {},
    onSelect() {},
    onOpenDetails() {},
    onSignalReady() {},
    onFocusTicket() {},
  };
  const View =
    view === "focus"
      ? KdsFocusView
      : view === "flow"
        ? KdsFlowView
        : view === "pass"
          ? KdsPassView
          : KdsColumns;
  return React.createElement(
    ExitPresence,
    {
      rootRef,
      attributes: KDS_PRESENCE_ATTRIBUTES,
      entities: kdsExitPresenceEntities(queue, pending),
      layoutKey: `${kind}|${view}|${layoutKey}`,
      settled: true,
    },
    React.createElement(
      "section",
      { ref: rootRef },
      queue.length
        ? React.createElement(View, common)
        : React.createElement(
            "p",
            { className: "queue-empty" },
            "Fila concluída",
          ),
    ),
  );
}

for (const kind of ["kitchen", "bar"])
  for (const view of ["focus", "flow", "grid", "stations", "pass"])
    for (const reduced of [false, true]) {
      test(`${kind}/${view}/${reduced ? "reduced" : "normal"}: pending feedback, undo, real last-ticket exit, no refetch/filter replay`, async () => {
        const env = environment(reduced),
          queue = [ticket(view === "pass" ? "READY" : "IN_PREPARATION")],
          commands = [];
        const props = {
          queue,
          view,
          kind,
          reduced,
          onAction: (vm, action) => commands.push([vm.id, action]),
        };
        const app = await mount(BoardViews, props);
        try {
          assert.equal(
            env.animations.length,
            0,
            "initial rendering must not animate",
          );
          const command = app.element.querySelector(".kds-ticket-action");
          await click(command);
          assert.equal(commands.length, 1);
          const pending = new Map([
            [
              "ticket",
              {
                action: view === "pass" ? "deliver" : "ready",
                commitAt: Date.now() + 5_000,
              },
            ],
          ]);
          await app.render({ ...props, pending });
          assert.equal(
            app.element.querySelector(".operation-exit-copy"),
            null,
            "undo retains a real command",
          );
          assert.ok(
            app.element.querySelector(".action-undo,.kds-ticket-undo-button"),
          );
          assert.equal(
            env.animations.filter((a) => a.options.duration === 240).length,
            reduced || view === "pass" ? 0 : 1,
          );
          await app.render(props);
          assert.equal(
            commands.length,
            1,
            "undo rendering cannot submit a second command",
          );
          env.finish();
          await app.render({ ...props, queue: [] });
          assert.ok(app.element.querySelector(".queue-empty"));
          const ghost = app.element.querySelector(".operation-exit-copy");
          if (reduced) {
            assert.equal(ghost, null);
            assert.equal(env.animations.length, 0);
          } else {
            assert.ok(
              ghost,
              "the final ticket must remain briefly as an inert visual after its entire view unmounts",
            );
            assert.equal(
              ghost.querySelectorAll(
                "[data-kds-flip],[data-kds-pass-tickets],[data-kds-ticket-id],[data-kds-item-presence]",
              ).length,
              0,
            );
            for (const button of ghost.querySelectorAll("button"))
              button.click();
            assert.equal(commands.length, 1);
            const count = env.animations.length;
            await app.render({ ...props, queue: [] });
            assert.equal(
              ghost.isConnected,
              true,
              "identical refetch must not erase a departure",
            );
            assert.equal(env.animations.length, count);
            env.finish();
            assert.equal(ghost.isConnected, false);
          }
          await app.render(props);
          env.finish();
          const beforeFilter = env.animations.length;
          await app.render({ ...props, queue: [], layoutKey: "filtered" });
          assert.equal(env.animations.length, beforeFilter);
          assert.equal(app.element.querySelector(".operation-exit-copy"), null);
        } finally {
          await app.unmount();
          env.restore();
        }
      });
    }

test("item READY feedback uses ticket+item identity, keeps instructions/action state and does not claim another station's item", async () => {
  const env = environment();
  const queue = [ticket(), ticket("IN_PREPARATION", "SENT", "sibling")],
    commands = [];
  const props = {
    queue,
    kind: "kitchen",
    view: "grid",
    onItemReady: (vm, id) => commands.push([vm.id, id]),
  };
  const app = await mount(BoardViews, props);
  try {
    await click(
      app.element.querySelector(
        '[data-kds-item-presence="i:ticket:same-item"] button',
      ),
    );
    assert.deepEqual(commands, [["ticket", "same-item"]]);
    await app.render({
      ...props,
      queue: [ticket("IN_PREPARATION", "READY"), queue[1]],
    });
    const done = app.element.querySelector(
      '[data-kds-item-presence="i:ticket:same-item"]',
    );
    assert.ok(done.classList.contains("is-done"));
    assert.ok(done.textContent.includes("Sem amendoim"));
    assert.equal(done.querySelector("button").disabled, true);
    assert.equal(
      app.element
        .querySelector('[data-kds-item-presence="i:sibling:same-item"]')
        .classList.contains("is-done"),
      false,
    );
    assert.equal(
      env.animations.filter((a) => a.options.duration === 240).length,
      1,
    );
    assert.equal(env.animations[0].element, done);
    assert.equal(
      env.animations[0].frames.some((f) => "transform" in f),
      false,
      "feedback must not replace the active layout transform",
    );
    assert.equal(app.element.querySelector(".operation-exit-copy"), null);
  } finally {
    await app.unmount();
    env.restore();
  }
});

test("full details READY feedback remains finite and instructions stay visible outside the board DOM", async () => {
  const env = environment();
  const props = {
    vm: ticket(),
    mode: "integrated",
    busy: false,
    canReady: true,
    demo: false,
    onClose() {},
    onItemReady() {},
  };
  const app = await mount(KdsTicketDetails, props);
  try {
    await app.render({ ...props, vm: ticket("IN_PREPARATION", "READY") });
    assert.equal(
      env.animations.filter((a) => a.options.duration === 240).length,
      1,
    );
    assert.ok(
      app.element
        .querySelector(".is-done")
        .textContent.includes("Sem amendoim"),
    );
    assert.equal(app.element.querySelector(".operation-exit-copy"), null);
    await app.render({ ...props, vm: ticket("IN_PREPARATION", "READY") });
    assert.equal(env.animations.length, 1);
  } finally {
    await app.unmount();
    env.restore();
  }
});
