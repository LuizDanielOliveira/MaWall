import assert from "node:assert/strict";
import test from "node:test";
import { React, act, click, loadComponent, mount, waitFor } from "./test-support/component-harness.mjs";

// Use the real portal and dialog lifecycle: an inline Modal stub cannot
// reproduce React bubbling a portal's key events into the kiosk takeover.
test("kiosk takeover leaves Tab and Shift+Tab inside the ticket details portal", async () => {
  const originalStyle = globalThis.getComputedStyle;
  const originalRects = HTMLElement.prototype.getClientRects;
  globalThis.getComputedStyle = () => ({ scrollbarGutter: "stable", paddingRight: "0px" });
  HTMLElement.prototype.getClientRects = () => [{}];
  const { Modal } = loadComponent("ui/components/Modal.tsx");
  const { trapTabKey } = loadComponent("lib/focus-trap.ts");
  function Takeover() {
    return React.createElement("div", {
      role: "dialog", className: "kds-kiosk-takeover", onKeyDown: trapTabKey,
    },
    React.createElement("button", { id: "board-control" }, "Board control"),
    React.createElement(Modal, { title: "Ticket details", onClose() {} },
      React.createElement("button", { id: "first-item" }, "First item"),
      React.createElement("button", { id: "last-item" }, "Last item")));
  }
  let view;
  try {
    view = await mount(Takeover);
    const firstItem = document.querySelector("#first-item");
    const lastItem = document.querySelector("#last-item");
    const close = document.querySelector(".ds-modal-close");
    const pressTab = async (target, shiftKey = false) => {
      target.focus();
      const event = new window.KeyboardEvent("keydown", {
        key: "Tab", shiftKey, bubbles: true, cancelable: true,
      });
      await act(async () => target.dispatchEvent(event));
      return event;
    };
    // Non-boundary Tab stays available to native browser navigation. The
    // broken takeover prevented it and forcibly focused the close button.
    assert.equal((await pressTab(firstItem)).defaultPrevented, false);
    assert.equal(document.activeElement, firstItem);
    assert.equal((await pressTab(lastItem)).defaultPrevented, true);
    assert.equal(document.activeElement, close);
    assert.equal((await pressTab(close, true)).defaultPrevented, true);
    assert.equal(document.activeElement, lastItem);
  } finally {
    if (view) await view.unmount();
    if (originalStyle) globalThis.getComputedStyle = originalStyle;
    else delete globalThis.getComputedStyle;
    HTMLElement.prototype.getClientRects = originalRects;
  }
});

for (const variant of ["reparented", "paged-out", "another-dialog"]) {
  test(`ticket detail restores logical focus after ${variant}`, async () => {
    const originalStyle = globalThis.getComputedStyle;
    const originalRects = HTMLElement.prototype.getClientRects;
    globalThis.getComputedStyle = () => ({ scrollbarGutter: "stable", paddingRight: "0px" });
    HTMLElement.prototype.getClientRects = () => [{}];
    const { Modal } = loadComponent("ui/components/Modal.tsx");
    const { useKdsTicketDetails } = loadComponent("kds/use-kds-ticket-details.ts");
    const tickets = [{ id: "ticket" }];
    function Board({ parent = "now", showPreview = true, other = false, removed = false }) {
      const boardRef = React.useRef(null);
      const details = useKdsTicketDetails(removed ? [] : tickets, "branch:kitchen", boardRef);
      return React.createElement(React.Fragment, null,
        React.createElement("section", { ref: boardRef, tabIndex: -1, id: "restore-board" },
          React.createElement("div", { key: parent }, showPreview && React.createElement("article", {
            "data-kds-ticket-id": "ticket",
          }, React.createElement("button", {
            className: "kds-ticket-details-trigger", onClick: () => details.open("ticket"),
          }, "Ticket"))),
          details.ticket && React.createElement(Modal, { title: "Ticket", onClose: details.close }, "Instructions")),
        other && React.createElement(Modal, { title: "Another dialog", onClose() {} },
          React.createElement("button", { id: "other-action" }, "Another action")));
    }
    let view;
    try {
      view = await mount(Board);
      const originalLauncher = view.element.querySelector(".kds-ticket-details-trigger");
      originalLauncher.focus();
      await click(originalLauncher);
      await view.render({ parent: "next", showPreview: variant === "reparented", other: variant === "another-dialog" });
      assert.equal(originalLauncher.isConnected, false);
      const board = view.element.querySelector("#restore-board");
      if (variant === "another-dialog") {
        const otherAction = document.querySelector("#other-action");
        otherAction.focus();
        let boardFocused = false;
        board.addEventListener("focus", () => { boardFocused = true; });
        await view.render({ parent: "next", showPreview: false, other: true, removed: true });
        await act(async () => new Promise((resolve) => window.requestAnimationFrame(resolve)));
        assert.ok(otherAction.closest("[role='dialog']").contains(document.activeElement));
        assert.equal(boardFocused, false, "a camada de baixo roubou o foco do outro dialogo");
      } else {
        const close = document.querySelector(".ds-modal-close");
        close.focus();
        await click(close);
        const expected = variant === "reparented"
          ? board.querySelector(".kds-ticket-details-trigger")
          : board;
        await waitFor(() => document.activeElement === expected, "o foco nao retornou ao ticket atual ou ao quadro");
      }
    } finally {
      if (view) await view.unmount();
      if (originalStyle) globalThis.getComputedStyle = originalStyle;
      else delete globalThis.getComputedStyle;
      HTMLElement.prototype.getClientRects = originalRects;
    }
  });
}
