import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { initPtBrI18n, registerTsxHooks } from "./testing/mount-tsx.mjs";

registerTsxHooks({
  stubs: {
    "/ui/press-ember.ts":
      "export function emberPointerDown() {} export function afterPaint(task) { globalThis.__draftQueued.push(task); }",
  },
});
const React = await import("react");
const { RunCard } = await import("../components/delivery/RunCard.tsx");
const {
  createDockDraftStore,
  dockDraftKey,
  collectDraftKey,
  collectGestureKey,
} = await import("../components/delivery/dock-drafts.ts");
const { configureFormatting } = await import("../ui/formatters.ts");
configureFormatting({
  locale: "pt-BR",
  currency: "BRL",
  timeZone: "America/Sao_Paulo",
});
await initPtBrI18n();

function dock(unknown = true, version = 1) {
  return {
    id: "run-drafts",
    version,
    legacy: false,
    fallback: false,
    courierId: "courier-drafts",
    courierName: "Entregador",
    dispatchedAt: null,
    totalStops: 1,
    resolvedStops: 1,
    leadIndex: -1,
    phase: "AT_STORE",
    view: "collect",
    stops: [
      {
        id: "stop-drafts",
        code: "1001",
        status: "DELIVERED",
        customerName: "Cliente",
        courierReportedDeliveredAt: "2026-09-29T10:00:00Z",
        deliveredAt: "2026-09-29T10:00:00Z",
        returnedAt: null,
      },
    ],
    returnDueAt: null,
    courierReportedReturnAt: null,
    returnedAt: null,
    collectedAt: null,
    collectionReceiptId: null,
    settlementPendingReason: null,
    returnLate: false,
    plan: null,
    progress: null,
    collect: {
      eligible: true,
      blockers: [],
      expectedCashCents: unknown ? null : 7000,
      cashSalesCents: unknown ? 0 : 7000,
      changeFundCents: 0,
      electronic: [],
      prepaidCents: 0,
      alreadySettledCents: 0,
      summaryVersion: `summary-${version}`,
      unknown: unknown
        ? [
            {
              deliveryId: "stop-drafts",
              remainingCents: 7000,
              reason: "PAYMENT_UNKNOWN",
              declaredTenderedCents: null,
            },
          ]
        : [],
    },
  };
}

async function mount(t, initial = dock()) {
  const dom = new JSDOM('<main id="root"></main>', {
    url: "https://mawall.test/app/delivery",
    pretendToBeVisual: true,
  });
  const queue = [],
    calls = [];
  const globals = {
    window: dom.window,
    document: dom.window.document,
    navigator: dom.window.navigator,
    HTMLElement: dom.window.HTMLElement,
    HTMLInputElement: dom.window.HTMLInputElement,
    Element: dom.window.Element,
    Node: dom.window.Node,
    IS_REACT_ACT_ENVIRONMENT: true,
    __draftQueued: queue,
  };
  const previous = new Map(
    Object.keys(globals).map((key) => [
      key,
      Object.getOwnPropertyDescriptor(globalThis, key),
    ]),
  );
  for (const [key, value] of Object.entries(globals))
    Object.defineProperty(globalThis, key, {
      value,
      writable: true,
      configurable: true,
    });
  dom.window.HTMLElement.prototype.scrollIntoView = () => {};
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(dom.window.document.getElementById("root"));
  const drafts = createDockDraftStore();
  let current = initial;
  const props = {
    drafts,
    dock: current,
    hidden: false,
    courier: null,
    view: "collect",
    selectedStopId: null,
    inspectorOpen: false,
    canCollect: true,
    canReplan: false,
    apiUnavailable: false,
    collectState: { status: "idle" },
    clock: {
      getSnapshot: () => Date.parse("2026-09-29T10:20:00Z"),
      subscribe: () => () => {},
    },
    incidents: [],
    onSelectStop() {},
    onToggleInspector() {},
    onCloseInspector() {},
    onCollect: (...args) => calls.push(args),
    onConfirmAgain() {},
    onOpenReceipt() {},
    onReplan() {},
    onOpenIncident() {},
  };
  const show = async (next = current) => {
    current = next;
    await React.act(async () => {
      drafts.retain([collectDraftKey(current), collectGestureKey(current.id)]);
      root.render(React.createElement(RunCard, { ...props, dock: current }));
    });
  };
  t.after(async () => {
    await React.act(async () => root.unmount());
    drafts.clear();
    dom.window.close();
    for (const [key, value] of previous)
      if (value) Object.defineProperty(globalThis, key, value);
      else delete globalThis[key];
  });
  await show();
  const query = (selector) => dom.window.document.querySelector(selector);
  return {
    drafts,
    calls,
    queue,
    show,
    query,
    hide: () => React.act(async () => root.render(null)),
    click: async (selector) => {
      const el = query(selector);
      assert.ok(el, selector);
      await React.act(async () => el.click());
    },
    type: async (selector, value) => {
      const el = query(selector);
      assert.ok(el, selector);
      await React.act(async () => {
        Object.getOwnPropertyDescriptor(
          dom.window.HTMLInputElement.prototype,
          "value",
        ).set.call(el, value);
        el.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
      });
    },
    flush: () =>
      React.act(async () => {
        for (const task of queue.splice(0)) task();
      }),
  };
}

test("dock drafts: only live versions retain data; removed callbacks cannot recreate it", () => {
  const store = createDockDraftStore(),
    a = dockDraftKey("row", "a", 1),
    b = dockDraftKey("row", "b", 1);
  store.retain([a, b]);
  let notices = 0;
  const off = store.subscribe(a, () => notices++);
  store.write(a, "note", "edited", "");
  store.write(b, "note", "other", "");
  assert.equal(notices, 1);
  store.retain([b]);
  assert.equal(store.read(a, "note", ""), "");
  store.write(a, "note", "late", "");
  assert.equal(store.size(), 1);
  assert.equal(notices, 2);
  off();
  store.clear();
  store.write(b, "note", "late after auth", "");
  assert.equal(store.size(), 0);
});

test("collect drafts: five fields survive page unmount and equal revision; changed summary resets all", async (t) => {
  const h = await mount(t);
  await h.click('.rd-collect-method[data-method="cash"]');
  await h.type(".rd-collect-unknown input", "100,00");
  await h.click(".rd-collect-difference-toggle");
  await h.type(".rd-collect-difference .rd-collect-money input", "90,00");
  await h.type(".rd-collect-reason", "Conferido na loja");
  await h.hide();
  const refreshed = structuredClone(dock());
  refreshed.stops[0].lat = -23.55;
  refreshed.stops[0].lng = -46.64;
  await h.show(refreshed);
  assert.equal(
    h
      .query('.rd-collect-method[data-method="cash"]')
      .getAttribute("aria-pressed"),
    "true",
  );
  assert.equal(h.query(".rd-collect-unknown input").value, "100,00");
  assert.equal(
    h.query(".rd-collect-difference .rd-collect-money input").value,
    "90,00",
  );
  assert.equal(h.query(".rd-collect-reason").value, "Conferido na loja");
  await h.click(".rd-collect-cta");
  await h.flush();
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0][1].summaryVersion, "summary-1");
  assert.equal(h.calls[0][1].resolutions[0].tenderedCents, 10000);
  assert.equal(h.calls[0][1].receivedCashCents, 9000);
  assert.equal(h.calls[0][1].note, "Conferido na loja");
  const changedSummary = dock();
  changedSummary.collect.summaryVersion = "summary-2";
  await h.show(changedSummary);
  assert.equal(
    h
      .query('.rd-collect-method[data-method="cash"]')
      .getAttribute("aria-pressed"),
    "false",
  );
  assert.equal(h.query(".rd-collect-unknown input"), null);
  assert.ok(h.query(".rd-collect-difference-toggle"));
  assert.equal(h.query(".rd-collect-reason"), null);
  assert.equal(
    h.drafts.read(collectDraftKey(dock()), "differenceNote", ""),
    "",
  );
});

test("collect drafts: sending guard survives a page change before queued command and blocks a second gesture", async (t) => {
  const h = await mount(t, dock(false));
  await h.click(".rd-collect-cta");
  assert.equal(h.queue.length, 1);
  await h.hide();
  await h.show();
  assert.equal(h.query(".rd-collect-cta").getAttribute("aria-busy"), "true");
  await h.click(".rd-collect-cta");
  assert.equal(h.queue.length, 1);
  await h.flush();
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0][1].summaryVersion, "summary-1");
});

test("collect drafts: changed authority or cleared session cancels queued work without repopulating drafts", async (t) => {
  const h = await mount(t, dock(false));
  await h.click(".rd-collect-cta");
  await h.show(dock(false, 2));
  await h.flush();
  assert.equal(
    h.calls.length,
    0,
    "old summary must not be submitted after a version change",
  );
  await h.click(".rd-collect-cta");
  await React.act(async () => h.drafts.clear());
  await h.hide();
  await h.flush();
  assert.equal(h.calls.length, 0, "old session must not submit");
  assert.equal(
    h.drafts.size(),
    0,
    "late completion cannot recreate cleared private data",
  );
});
