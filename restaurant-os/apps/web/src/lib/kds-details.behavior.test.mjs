import assert from "node:assert/strict";
import test from "node:test";
import { React, click, loadComponent, mount } from "./test-support/component-harness.mjs";

const stubs = {
  "react-i18next": { useTranslation: () => ({ t: (key) => key }) },
  "../app/use-branch-settings-context": { useBranchSettingsContext: () => ({ regionalization: { locale: "pt-BR", timeZone: "America/Sao_Paulo" }, settings: {} }) },
  "../components/documents/PrintButton": { PrintButton: () => null },
  "../lib/api": { api: {} },
  "./kds-clock": { useKdsNow: () => Date.now() },
  "./KdsFocusBits": { KdsFuse: () => null, KdsStatusRing: () => null },
  "./kds-model": { formatDeadline: () => "12:00", formatElapsed: () => "1:00", kdsStateKey: () => "preparing", ticketTimerTone: () => "normal" },
  // Modal geometry/focus trapping is exercised by the existing dialog suite;
  // this test mounts the production preview, details and item commands.
  "../ui/components/Modal": { Modal: ({ title, children, onClose }) => React.createElement("div", { role: "dialog" }, title, children, React.createElement("button", { className: "close", onClick: onClose }, "Close")) },
};
const { KdsTicketCard } = loadComponent("kds/KdsTicketCard.tsx", stubs);
const { KdsTicketDetails } = loadComponent("kds/KdsTicketDetails.tsx", stubs);
const { useKdsTicketDetails } = loadComponent("kds/use-kds-ticket-details.ts");

function TicketSurface(options) {
  const details = useKdsTicketDetails(options.queue ?? [options.vm], options.scope ?? "branch:kitchen");
  return React.createElement(React.Fragment, null,
    React.createElement("section", { key: options.previewParent ?? "now" },
      !options.hidePreview && React.createElement(KdsTicketCard, { ...options, onOpenDetails: details.open })),
    details.ticket && React.createElement(KdsTicketDetails, {
      vm: details.ticket, mode: options.mode, busy: options.busy,
      canReady: options.permissions.canReady, demo: options.demo,
      onClose: details.close, onItemReady: options.onItemReady,
    }));
}

const items = Array.from({ length: 4 }, (_, index) => ({
  id: `ti-${index}`, orderItemId: `oi-${index}`,
  orderItem: { quantity: 1, status: "SENT", product: { name: `Prato ${index}` }, notes: `Instrucao completa ${index}`, modifiers: [{ id: `m-${index}`, nameSnapshot: `Modificador ${index}` }] },
}));
const vm = {
  id: "ticket", code: "#123", status: "IN_PREPARATION", origin: "hall", source: "internal", tableLabel: "Mesa 3", stationName: "Grelha",
  ticket: { items }, orderStations: [], deadlineMs: Date.now() + 60000, startedAtMs: Date.now(), allergy: null,
};
const props = {
  vm, kind: "kitchen", mode: "integrated", busy: false, recent: false, selected: false, demo: false, pending: null,
  permissions: { canReady: true, canStart: true, canDeliver: true }, onAction() {}, onUndo() {}, onItemReady() {}, onSelect() {},
};

test("cut Agora and next previews expose all items, modifiers and notes with a working item action", async () => {
  for (const variant of [{ zone: "now", itemLimit: 0 }, { zone: "now", itemLimit: 1 }, { zone: "next" }, { fill: true, itemsFit: "fill", itemLimit: 1 }]) {
    const sent = [];
    const app = await mount(TicketSurface, { ...props, ...variant, onItemReady: (ticket, id) => sent.push([ticket.id, id]) });
    try {
      assert.equal(app.element.querySelector('[role="dialog"]'), null);
      assert.equal(app.element.textContent.includes("Instrucao completa 3"), false);
      await click(app.element.querySelector(".kds-ticket-more-details"));
      const dialog = app.element.querySelector('[role="dialog"]');
      assert.ok(dialog);
      for (let index = 0; index < 4; index += 1) {
        assert.ok(dialog.textContent.includes(`Prato ${index}`));
        assert.ok(dialog.textContent.includes(`Instrucao completa ${index}`));
        assert.ok(dialog.textContent.includes(`Modificador ${index}`));
      }
      await click(dialog.querySelectorAll(".kds-item-bump")[3]);
      assert.deepEqual(sent, [["ticket", "oi-3"]]);
      await click(dialog.querySelector(".close"));
      assert.equal(app.element.querySelector('[role="dialog"]'), null);
    } finally { await app.unmount(); }
  }
});

test("ticket code opens full instructions even when a two-item preview has no +N line", async () => {
  const app = await mount(TicketSurface, { ...props, zone: "next", vm: { ...vm, ticket: { items: items.slice(0, 2) } }, permissions: { ...props.permissions, canReady: false } });
  try {
    assert.equal(app.element.querySelector(".kds-ticket-more-details"), null);
    await click(app.element.querySelector(".kds-ticket-details-trigger"));
    const dialog = app.element.querySelector('[role="dialog"]');
    assert.ok(dialog.textContent.includes("Instrucao completa 1"));
    assert.equal(dialog.querySelector(".kds-item-bump"), null);
  } finally { await app.unmount(); }
});

test("details survive preview reparenting and pagination with current instructions and permissions", async () => {
  const sent = [];
  const options = { ...props, selected: true, zone: "now", previewParent: "now", onItemReady: (ticket, id) => sent.push([ticket, id]) };
  const app = await mount(TicketSurface, options);
  try {
    await click(app.element.querySelector(".kds-ticket-details-trigger"));
    const updated = { ...vm, ticket: { items: items.map((item) => ({ ...item, orderItem: { ...item.orderItem, notes: "Instrucao atualizada em tempo real" } })) } };
    await app.render({ ...options, vm: updated, zone: "next", previewParent: "next" });
    let dialog = app.element.querySelector('[role="dialog"]');
    assert.ok(dialog, "reparenting fechou o detalhe do ticket selecionado");
    assert.equal(app.element.querySelectorAll('[role="dialog"]').length, 1);
    assert.ok(dialog.textContent.includes("Instrucao atualizada em tempo real"));
    assert.equal(dialog.textContent.includes("Instrucao completa 3"), false);
    await app.render({ ...options, vm: updated, hidePreview: true });
    dialog = app.element.querySelector('[role="dialog"]');
    assert.ok(dialog, "paginar a previa fechou o detalhe");
    await click(dialog.querySelectorAll(".kds-item-bump")[3]);
    assert.equal(sent[0][0], updated, "o comando recebeu um VM antigo");
    assert.equal(sent[0][1], "oi-3");
    await app.render({ ...options, vm: updated, hidePreview: true, busy: true });
    assert.ok([...app.element.querySelectorAll(".kds-item-bump")].every((button) => button.disabled));
    await app.render({ ...options, vm: updated, hidePreview: true, permissions: { ...props.permissions, canReady: false } });
    assert.equal(app.element.querySelector('[role="dialog"] .kds-item-bump'), null);
  } finally { await app.unmount(); }
});

test("details close when the ticket leaves its queue or scope, and do not reopen on a later arrival", async () => {
  const app = await mount(TicketSurface, props);
  try {
    await click(app.element.querySelector(".kds-ticket-details-trigger"));
    await app.render({ ...props, queue: [], hidePreview: true });
    assert.equal(app.element.querySelector('[role="dialog"]'), null);
    await app.render(props);
    assert.equal(app.element.querySelector('[role="dialog"]'), null);
    await click(app.element.querySelector(".kds-ticket-details-trigger"));
    await app.render({ ...props, scope: "another-branch:kitchen" });
    assert.equal(app.element.querySelector('[role="dialog"]'), null);
    await app.render(props);
    assert.equal(app.element.querySelector('[role="dialog"]'), null);
  } finally { await app.unmount(); }
});

test("real Focus and Flow keep one detail through arrival, zone change, view change and page turn", async () => {
  const viewStubs = {
    ...stubs,
    "./kds-model": {
      ...loadComponent("kds/kds-model.ts", { ...stubs, "../components/production/production.utils": {} }),
      ...stubs["./kds-model"],
    },
    "./use-kds-motion": { useKdsMotion() {} },
    "./use-kds-fit": { useKdsFit: () => ({
      limit: (name) => name.startsWith("col:") ? 1 : null,
      capped: () => true, compact: () => false, settled: true,
    }) },
  };
  const { KdsFocusView } = loadComponent("kds/KdsFocusView.tsx", viewStubs);
  const { KdsFlowView } = loadComponent("kds/KdsFlowView.tsx", viewStubs);
  function BoardViews({ queue, view = "focus", canReady = true }) {
    const [selected, select] = React.useState(null);
    const details = useKdsTicketDetails(queue, "branch:kitchen");
    const common = {
      ...props, filtered: queue, coarseNow: Date.now(), passOrders: [], busyTicketId: null,
      recentIds: new Set(), selectedTicketId: selected, pending: new Map(),
      permissions: { ...props.permissions, canReady },
      canSignalReady: false, signalledOrderIds: new Set(), signallingOrderId: null,
      onRelease() {}, onSignalReady() {}, onFocusTicket() {},
      onSelect: select, onOpenDetails: (id) => { select(id); details.open(id); },
    };
    return React.createElement(React.Fragment, null,
      React.createElement(view === "focus" ? KdsFocusView : KdsFlowView, common),
      details.ticket && React.createElement(KdsTicketDetails, {
        vm: details.ticket, mode: "integrated", busy: false, canReady, demo: false,
        onClose: details.close, onItemReady() {},
      }));
  }
  const sibling = { ...vm, id: "sibling", code: "#456" };
  const arrival = { ...vm, id: "arrival", code: "#789" };
  const queue = [arrival, vm, sibling];
  const app = await mount(BoardViews, { queue: [vm, sibling] });
  try {
    await click(app.element.querySelector('[data-kds-ticket-id="ticket"] .kds-ticket-details-trigger'));
    await app.render({ queue });
    assert.ok(app.element.querySelector('.is-next [data-kds-ticket-id="ticket"]'));
    assert.equal(app.element.querySelectorAll('[role="dialog"]').length, 1);
    await app.render({ queue, view: "flow" });
    assert.ok(app.element.querySelector('.view-flow [data-kds-ticket-id="ticket"]'));
    assert.equal(app.element.querySelectorAll('[role="dialog"]').length, 1);
    await click(app.element.querySelector(".kds-column-more"));
    assert.equal(app.element.querySelector('[data-kds-ticket-id="ticket"]'), null);
    assert.equal(app.element.querySelectorAll('[role="dialog"]').length, 1);
    await app.render({ queue, view: "flow", canReady: false });
    assert.equal(app.element.querySelector('[role="dialog"] .kds-item-bump'), null);
  } finally { await app.unmount(); }
});
