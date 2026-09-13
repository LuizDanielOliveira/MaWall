import assert from "node:assert/strict";
import test from "node:test";
import { React, act, loadComponent, mount } from "./test-support/component-harness.mjs";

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
