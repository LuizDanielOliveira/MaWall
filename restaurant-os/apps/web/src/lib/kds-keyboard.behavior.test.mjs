import assert from "node:assert/strict";
import test from "node:test";
import { loadComponent } from "./test-support/component-harness.mjs";

const { acceptsKdsShortcut } = loadComponent("kds/kds-keyboard.ts");

function eventFrom(target, options = {}) {
  const event = new window.KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true, ...options });
  target.dispatchEvent(event);
  return event;
}

test("KDS Space preserves focused native controls instead of advancing a different ticket", () => {
  const board = document.createElement("section");
  const article = document.createElement("article");
  article.tabIndex = 0;
  const button = document.createElement("button");
  const label = document.createElement("span");
  label.textContent = "Next page";
  button.append(label);
  const link = document.createElement("a");
  link.setAttribute("href", "#");
  link.textContent = "Details";
  const summary = document.createElement("summary");
  summary.textContent = "Expand";
  board.append(article, button, document.createElement("input"), document.createElement("select"), document.createElement("textarea"), link, summary);
  document.body.append(board);
  try {
    assert.equal(acceptsKdsShortcut(eventFrom(board.querySelector("article")), board), true);
    assert.equal(acceptsKdsShortcut(eventFrom(document.body), board), true);
    for (const target of board.querySelectorAll("button, button span, input, select, textarea, a, summary")) {
      assert.equal(acceptsKdsShortcut(eventFrom(target), board), false, target.outerHTML);
    }
    assert.equal(acceptsKdsShortcut(eventFrom(board.querySelector("button"), { key: "n" }), board), true);
  } finally { board.remove(); }
});

test("KDS shortcuts never run behind a dialog, outside the board, or for a held key", () => {
  const board = document.createElement("section");
  const elsewhere = document.createElement("div");
  document.body.append(board, elsewhere);
  try {
    assert.equal(acceptsKdsShortcut(eventFrom(elsewhere, { key: "n" }), board), false);
    for (const options of [{ repeat: true }, { isComposing: true }, { ctrlKey: true }, { altKey: true }, { metaKey: true }]) {
      assert.equal(acceptsKdsShortcut(eventFrom(board, options), board), false);
    }
    const handled = eventFrom(board); handled.preventDefault();
    assert.equal(acceptsKdsShortcut(handled, board), false);
    document.documentElement.dataset.overlayOpen = "true";
    for (const key of [" ", "n", "1", "f", "r", "s"]) {
      assert.equal(acceptsKdsShortcut(eventFrom(board, { key }), board), false);
    }
    delete document.documentElement.dataset.overlayOpen;
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    const closeButton = document.createElement("button");
    closeButton.textContent = "Close";
    dialog.append(closeButton);
    board.append(dialog);
    assert.equal(acceptsKdsShortcut(eventFrom(board.querySelector("button"), { key: "n" }), board), false);
    assert.equal(acceptsKdsShortcut(eventFrom(board, { key: "n" }), board), false);
    assert.equal(acceptsKdsShortcut(eventFrom(board.querySelector("button"), { key: "Escape" }), board), true);
  } finally {
    delete document.documentElement.dataset.overlayOpen;
    board.remove(); elsewhere.remove();
  }
});

test("integrated kiosk takeover owns its board shortcuts", () => {
  const takeover = document.createElement("div");
  takeover.setAttribute("role", "dialog");
  const board = document.createElement("section");
  takeover.append(board); document.body.append(takeover);
  try {
    assert.equal(acceptsKdsShortcut(eventFrom(board), board), true);
    assert.equal(acceptsKdsShortcut(eventFrom(board, { key: "n" }), board), true);
  } finally { takeover.remove(); }
});
