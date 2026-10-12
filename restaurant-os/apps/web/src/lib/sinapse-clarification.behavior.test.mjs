import assert from "node:assert/strict";
import test from "node:test";
import {
  act,
  click,
  input,
  loadComponent,
  mount,
} from "./test-support/component-harness.mjs";
test.beforeEach(() => window.sessionStorage.clear());
const { ChatClarificationCard } = loadComponent(
  "components/brain/ChatClarificationCard.tsx",
  { "react-i18next": { useTranslation: () => ({ t: (key) => key }) } },
);
const card = {
  id: "draft-1",
  title: "Criar esfiha",
  fields: [
    {
      id: "station",
      label: "Praca",
      type: "choice",
      required: true,
      allowOther: true,
      options: [
        { value: "kitchen", label: "Cozinha" },
        { value: "bar", label: "Bar" },
      ],
    },
    {
      id: "cost",
      label: "Custo do frango",
      type: "number",
      required: true,
      unit: "R$/kg",
    },
    {
      id: "stock",
      label: "Saldo de frango",
      type: "number",
      required: true,
      unit: "kg",
    },
  ],
};
async function submit(view) {
  await act(async () =>
    view.element
      .querySelector("form")
      .dispatchEvent(
        new window.Event("submit", { bubbles: true, cancelable: true }),
      ),
  );
}

test("groups missing fields, keeps numeric unknowns empty, and sends all answers once", async () => {
  const answers = [];
  const view = await mount(ChatClarificationCard, {
    card,
    disabled: false,
    onSubmit: (answer) => answers.push(answer),
  });
  try {
    assert.equal(view.element.querySelectorAll("fieldset").length, 3);
    assert.equal(
      view.element.querySelector('input[aria-label="Custo do frango"]').value,
      "",
    );
    await submit(view);
    assert.equal(answers.length, 0);
    assert.equal(view.element.querySelectorAll('[role="alert"]').length, 3);
    await click(
      [...view.element.querySelectorAll("button")].find(
        (button) => button.textContent === "Cozinha",
      ),
    );
    await input(
      view.element.querySelector('input[aria-label="Custo do frango"]'),
      "25,50",
    );
    await input(
      view.element.querySelector('input[aria-label="Saldo de frango"]'),
      "5",
    );
    await submit(view);
    await submit(view);
    assert.deepEqual(answers, [
      "Criar esfiha\nPraca: Cozinha\nCusto do frango: 25,50 R$/kg\nSaldo de frango: 5 kg",
    ]);
  } finally {
    await view.unmount();
  }
});

test("another answer opens free text without losing the other filled fields", async () => {
  const answers = [];
  const view = await mount(ChatClarificationCard, {
    card,
    disabled: false,
    onSubmit: (answer) => answers.push(answer),
  });
  try {
    await input(
      view.element.querySelector('input[aria-label="Custo do frango"]'),
      "25",
    );
    await input(
      view.element.querySelector('input[aria-label="Saldo de frango"]'),
      "5",
    );
    await click(
      [...view.element.querySelectorAll("button")].find((button) =>
        button.textContent.includes("brain.chat.clarify.other"),
      ),
    );
    await input(
      view.element.querySelector('input[aria-label*="Praca"]'),
      "Forno",
    );
    await submit(view);
    assert.match(answers[0], /Praca: Forno/);
    assert.match(answers[0], /25 R\$\/kg/);
  } finally {
    await view.unmount();
  }
});

test("does not silently truncate a grouped response beyond the question limit", async () => {
  const answers = [];
  const view = await mount(ChatClarificationCard, {
    card: {
      id: "long",
      title: "Details",
      fields: [
        {
          id: "a",
          label: "A",
          type: "text",
          required: true,
          value: "x".repeat(999),
        },
      ],
    },
    disabled: false,
    onSubmit: (answer) => answers.push(answer),
  });
  try {
    assert.ok(view.element.querySelector('button[type="submit"]').disabled);
    await submit(view);
    assert.equal(answers.length, 0);
    assert.match(view.element.textContent, /brain.chat.clarify.tooLong/);
  } finally {
    await view.unmount();
  }
});

test("reopening a clarification restores the values kept in this browser tab", async () => {
  const first = await mount(ChatClarificationCard, {
    card,
    disabled: false,
    onSubmit() {},
  });
  await input(
    first.element.querySelector('input[aria-label="Custo do frango"]'),
    "25,50",
  );
  await first.unmount();
  const reopened = await mount(ChatClarificationCard, {
    card,
    disabled: false,
    onSubmit() {},
  });
  try {
    assert.equal(
      reopened.element.querySelector('input[aria-label="Custo do frango"]')
        .value,
      "25,50",
    );
  } finally {
    await reopened.unmount();
  }
});
