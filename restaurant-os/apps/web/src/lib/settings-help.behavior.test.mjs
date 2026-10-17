import assert from "node:assert/strict";
import test from "node:test";
import {
  React,
  act,
  click,
  mount,
  loadComponent,
} from "./test-support/component-harness.mjs";
const i18n = { useTranslation: () => ({ t: (key) => key }) };
const key = (node) =>
  act(async () =>
    node.dispatchEvent(
      new window.KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
      }),
    ),
  );
test("contextual help begins closed, toggles on click, and nested Escape restores only the closest trigger", async () => {
  const { KitHelp } = loadComponent("components/settings/kit/KitHelp.tsx", {
    "react-i18next": i18n,
  });
  let escaped = 0;
  const props = {
    title: "Nota fiscal",
    what: "Emite NFC-e",
    where: "Contas",
    how: "Configure a loja",
    impact: "Documento fiscal",
  };
  function App() {
    return React.createElement(
      "div",
      { onKeyDown: () => escaped++ },
      React.createElement(
        KitHelp,
        props,
        React.createElement(KitHelp, { ...props, title: "CSC" }),
      ),
    );
  }
  const screen = await mount(App, {});
  try {
    const triggers = () => [
      ...screen.element.querySelectorAll(".skit-help__toggle"),
    ];
    const outer = triggers()[0],
      inner = triggers()[1];
    assert.equal(outer.getAttribute("aria-expanded"), "false");
    assert.equal(
      document.getElementById(outer.getAttribute("aria-controls")).hidden,
      true,
    );
    await click(outer);
    await click(inner);
    inner.focus();
    await key(inner);
    assert.equal(inner.getAttribute("aria-expanded"), "false");
    assert.equal(outer.getAttribute("aria-expanded"), "true");
    assert.equal(document.activeElement, inner);
    assert.equal(escaped, 0);
    await key(inner);
    assert.equal(outer.getAttribute("aria-expanded"), "false");
    assert.equal(document.activeElement, outer);
    assert.equal(escaped, 0);
    await key(outer);
    assert.equal(escaped, 1);
  } finally {
    await screen.unmount();
  }
});
test("toggle and number controls announce their own warning and error text", async () => {
  const { KitToggleField, KitNumberField } = loadComponent(
    "components/settings/kit/kit-inputs.tsx",
    {
      "react-i18next": i18n,
      "../../../ui/formatters": { formatTime: () => "12:00" },
    },
  );
  for (const [Component, props] of [
    [KitToggleField, { checked: false, onChange: () => {} }],
    [KitNumberField, { value: 1, onCommit: () => {} }],
  ]) {
    const screen = await mount(Component, {
      ...props,
      field: "sample",
      label: "Ajuste",
      warning: "Confirme o impacto",
      status: { state: "error", message: "Falhou" },
    });
    try {
      const control = screen.element.querySelector("input");
      const ids = control.getAttribute("aria-describedby").split(" ");
      assert.equal(ids.length, 2);
      assert.equal(control.getAttribute("aria-invalid"), "true");
      assert.deepEqual(
        ids.map((id) => document.getElementById(id)?.textContent),
        ["Confirme o impacto", "Falhou"],
      );
    } finally {
      await screen.unmount();
    }
  }
});
