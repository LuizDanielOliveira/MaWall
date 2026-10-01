import assert from "node:assert/strict";
import test from "node:test";
import {
  act,
  click,
  input,
  loadComponent,
  mount,
} from "./test-support/component-harness.mjs";

const { parseBuilderMultiplier } = loadComponent(
  "components/modifiers/builder-multiplier.ts",
);
test("builder factor accepts bounded decimal input without money or exponent ambiguity", () => {
  for (const [input, expected] of [
    ["1", 10000],
    ["1,6", 16000],
    ["0.25", 2500],
    ["10.0000", 100000],
    ["1.2345", 12345],
  ])
    assert.equal(parseBuilderMultiplier(input), expected);
  for (const input of [
    "",
    "0.2499",
    "10.0001",
    "1e0",
    "1,000.0",
    "1.23456",
    "Infinity",
    "-1",
  ])
    assert.equal(parseBuilderMultiplier(input), null);
});

test("choosing Size or Halves configures exactly the required group rules", async () => {
  const saves = [];
  const { ModifierGroupForm } = loadComponent(
    "components/modifiers/ModifierGroupForm.tsx",
    {
      "react-i18next": { useTranslation: () => ({ t: (key) => key }) },
      "../menu/menu-form-shell": { menuFormShellRef: () => {} },
    },
  );
  const app = await mount(ModifierGroupForm, {
    group: null,
    saving: false,
    onSave: async (body) => {
      saves.push(body);
      return false;
    },
    onCancel() {},
  });
  try {
    await input(app.element.querySelector("input"), "Montagem");
    const role = app.element.querySelector("select");
    for (const [value, maximum, pricing] of [
      ["SIZE", 1, "ADDITIVE"],
      ["HALVES", 2, "MAX_OF_SELECTED"],
    ]) {
      await act(async () => {
        role.value = value;
        role.dispatchEvent(new Event("change", { bubbles: true }));
      });
      await click(app.element.querySelector('button[type="submit"]'));
      assert.deepEqual(
        {
          role: saves.at(-1).builderRole,
          min: saves.at(-1).minSelected,
          max: saves.at(-1).maxSelected,
          required: saves.at(-1).isRequired,
          pricing: saves.at(-1).pricingMode,
        },
        { role: value, min: 1, max: maximum, required: true, pricing },
      );
    }
  } finally {
    await app.unmount();
  }
});
