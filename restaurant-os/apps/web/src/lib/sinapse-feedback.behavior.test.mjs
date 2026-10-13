import assert from "node:assert/strict";
import test from "node:test";
import { React, act, click, input, loadComponent, mount } from "./test-support/component-harness.mjs";

const { SinapseFeedback } = loadComponent("components/brain/SinapseFeedback.tsx", { "react-i18next": { useTranslation: () => ({ t: key => key }) } });
async function fixture({ failDetails = false } = {}) {
  const calls = [];
  function Wrapper() {
    const [verdict, setVerdict] = React.useState();
    return React.createElement(SinapseFeedback, { verdict, busy: false, onFeedback: async (value, details) => {
      calls.push({ value, details }); if (details && failDetails) return false; setVerdict(value); return true;
    } });
  }
  const app = await mount(Wrapper);
  return { ...app, calls, panel: () => app.element.querySelector('[role="group"]'),
    negative: () => app.element.querySelector('[aria-label="brain.chat.feedbackNotUsefulAria"]'),
    positive: () => app.element.querySelector('[aria-label="brain.chat.feedbackUsefulAria"]'),
    button: text => [...app.element.querySelectorAll("button")].find(node => node.textContent === `brain.feedback.${text}`) };
}
test("negative vote is immediate, explanation is optional and changing vote remains possible", async () => {
  const h = await fixture();
  try {
    await click(h.negative()); assert.deepEqual(h.calls, [{ value: "REJECTED", details: undefined }]);
    assert.equal(h.panel().hidden, false);
    await click(h.button("skip")); assert.equal(h.panel().hidden, true); assert.equal(h.calls.length, 1);
    await click(h.negative()); assert.equal(h.calls.length, 1, "reopening details does not add a vote");
    await click(h.positive()); assert.equal(h.calls.length, 2); assert.equal(h.calls[1].value, "ACCEPTED");
    assert.equal(h.positive().getAttribute("aria-pressed"), "true"); assert.equal(h.panel().hidden, true);
  } finally { await h.unmount(); }
});
test("reason and bounded optional note are sent only on Save", async () => {
  const h = await fixture();
  try {
    await click(h.negative()); const select = h.element.querySelector("select");
    await act(async () => { select.value = "INCORRECT"; select.dispatchEvent(new window.Event("change", { bubbles: true })); });
    const note = h.element.querySelector("textarea"); assert.equal(note.maxLength, 500);
    await input(note, "  o total está incorreto  "); assert.equal(h.calls.length, 1);
    await click(h.button("save"));
    assert.deepEqual(h.calls[1], { value: "REJECTED", details: { reasonCode: "INCORRECT", note: "o total está incorreto" } });
    assert.equal(h.panel().hidden, true); assert.equal(document.activeElement, h.negative());
    assert.equal(h.element.querySelector('[role="status"]').textContent, "brain.feedback.saved");
  } finally { await h.unmount(); }
});
test("failed details preserve the optional draft for retry", async () => {
  const h = await fixture({ failDetails: true });
  try {
    await click(h.negative()); await input(h.element.querySelector("textarea"), "explicar melhor");
    await click(h.button("save"));
    assert.equal(h.panel().hidden, false); assert.equal(h.element.querySelector("textarea").value, "explicar melhor");
    assert.equal(h.element.querySelector('[role="status"]'), null);
  } finally { await h.unmount(); }
});
