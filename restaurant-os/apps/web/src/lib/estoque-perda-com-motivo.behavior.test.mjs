import assert from "node:assert/strict";
import test from "node:test";
import {
  click,
  input,
  loadComponent,
  mount,
} from "./test-support/component-harness.mjs";

/*
 * PERDA DE ESTOQUE EXIGE MOTIVO, COMO A SAIDA MANUAL — montado (auditoria de
 * testes, item 12, fase 2, continuacao).
 *
 * `i18n-raw-text-contract.test.mjs` procurava no texto do `StockActionDialog`
 * a condicao `mode !== "in" && reason.trim().length < 3`. Aqui o dialogo real:
 * perda, saida e ajuste sem motivo (ou com menos de 3 letras) nao chegam ao
 * `onSave`; entrada dispensa motivo; a perda leva o tipo junto.
 */
const { StockActionDialog } = loadComponent(
  "components/inventory/InventoryDialogs.tsx",
  {
    "react-i18next": { useTranslation: () => ({ t: (key) => key }) },
    "../../ui/formatters": { formatCurrency: (cents) => `money:${cents}` },
    "../../ui/dialog-lifecycle": { useDialogLifecycle() {} },
    "./inventory.utils": {
      formatQuantity: (value, unit) => `${value} ${unit}`,
      inventoryMoneyInput: (cents) => String(cents / 100),
      parseInventoryMoney: (value) =>
        Math.round(Number(String(value).replace(",", ".")) * 100),
      unitLabel: { KG: "kg", UN: "un" },
      wasteReasonLabel: { OTHER: "Outro", EXPIRED: "Vencido" },
    },
  },
);

const ingredients = [
  {
    id: "ing-1",
    name: "Farinha",
    unit: "KG",
    currentStock: 10,
    isActive: true,
  },
];

async function open(mode) {
  const saved = [];
  const view = await mount(StockActionDialog, {
    mode,
    ingredients,
    initialIngredientId: "ing-1",
    saving: false,
    onSave: async (payload) => {
      saved.push(payload);
      return true;
    },
    onClose() {},
  });
  const form = () => document.body.querySelector(".inventory-form");
  return {
    view,
    saved,
    form,
    error: () =>
      document.body.querySelector(".inventory-form-error")?.textContent ?? null,
    async fill(quantity, reason) {
      await input(form().querySelector("[data-inventory-qty]"), quantity);
      await input(form().querySelector("textarea"), reason);
    },
    submit: () => click(form().querySelector('button[type="submit"]')),
  };
}

for (const mode of ["waste", "out", "adjust"]) {
  test(`${mode}: sem motivo de pelo menos 3 letras nada e gravado`, async () => {
    const env = await open(mode);
    try {
      await env.fill("1", "  ab  ");
      await env.submit();
      assert.equal(
        env.error(),
        "inventory.dialogs.stock.errors.reasonRequired",
      );
      assert.deepEqual(env.saved, []);
      await env.fill("1", "caiu no chao");
      await env.submit();
      assert.equal(env.saved.length, 1);
      assert.equal(env.saved[0].reason, "caiu no chao");
      if (mode === "waste") assert.equal(env.saved[0].wasteReason, "OTHER");
    } finally {
      await env.view.unmount();
    }
  });
}

test("entrada de mercadoria dispensa o motivo", async () => {
  const env = await open("in");
  try {
    await env.fill("2", "");
    await env.submit();
    assert.ok(env.error() == null);
    assert.equal(env.saved.length, 1);
    assert.equal("reason" in env.saved[0], false);
  } finally {
    await env.view.unmount();
  }
});
