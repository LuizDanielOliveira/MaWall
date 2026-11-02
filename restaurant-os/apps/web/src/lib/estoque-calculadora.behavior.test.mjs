import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import {
  React,
  act,
  click,
  input,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";

/*
 * A CONTA DO ESTOQUE, MONTADA.
 *
 * O que a tela manda para a API e o que importa aqui: quantidade em ate 3 casas
 * na unidade do insumo, preco inteiro em centavos, e entrada sem preco SEM
 * `unitCostCents` (o "0,00" antigo entrava na media e derrubava o custo).
 */
const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
const t = (key, values = {}) => {
  const detail = Object.values(values).join("|");
  return detail ? `${key}:${detail}` : key;
};
window.matchMedia = () => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
});
HTMLElement.prototype.scrollTo = function () {};
HTMLElement.prototype.scrollIntoView = function () {};
HTMLElement.prototype.getClientRects = function () {
  return [{ width: 100, height: 44 }];
};

const quantity = loadComponent("components/inventory/inventory-quantity.ts");
const utils = {
  formatInventoryMoney: (cents) => `money:${cents}`,
  formatQuantity: (value, unit) => `${value} ${unit}`,
  getInventoryErrorMessage: (error) => error.message,
  inventoryMoneyInput: (cents) => (cents / 100).toFixed(2).replace(".", ","),
  movementLabel: { MANUAL_IN: "Entrada" },
  parseInventoryMoney: (value) => {
    if (!/^\d+(,\d{1,2})?$/.test(value)) return -1;
    return Math.round(Number(value.replace(",", ".")) * 100);
  },
  unitLabel: { KG: "kg", G: "g", L: "L", ML: "ml", UNIT: "un" },
  wasteReasonLabel: { OTHER: "Outro" },
};
const common = {
  "react-i18next": { useTranslation: () => ({ t }) },
  "../../ui/formatters": {
    formatCurrency: (cents) => `money:${cents}`,
    formatDate: String,
    formatDateTime: String,
  },
  "./inventory.utils": utils,
};
const { IngredientDialog, StockActionDialog, PurchaseOrderDialog } = loadComponent(
  "components/inventory/InventoryDialogs.tsx",
  common,
);

const tomate = {
  id: "tomate",
  name: "Tomate",
  unit: "KG",
  currentStock: 1.8,
  minimumStock: 3,
  averageCostCents: 3600,
  stockValueCents: 6480,
  stockStatus: "LOW",
  isActive: true,
  _count: { recipeItems: 1, stockMovements: 1 },
};
const ovo = { ...tomate, id: "ovo", name: "Ovo", unit: "UNIT" };

test("numero inteiro, quebrado, com virgula ou ponto", () => {
  const { parseDecimalInput } = quantity;
  assert.equal(parseDecimalInput("5"), 5);
  assert.equal(parseDecimalInput("2,5"), 2.5);
  assert.equal(parseDecimalInput("2.5"), 2.5);
  assert.equal(parseDecimalInput("1.250,5"), 1250.5);
  assert.equal(parseDecimalInput("1,250.5"), 1250.5);
  assert.equal(parseDecimalInput("1.234.567"), 1234567);
  assert.equal(parseDecimalInput("5,"), 5);
  assert.ok(Number.isNaN(parseDecimalInput("")));
  assert.ok(Number.isNaN(parseDecimalInput("abc")));
  assert.ok(Number.isNaN(parseDecimalInput(",")));
});

test("gramas viram a unidade do insumo em ate 3 casas, e avisa quando arredonda", () => {
  const { quantityFromInput } = quantity;
  assert.deepEqual(quantityFromInput("30", "KG", true), {
    typed: 30,
    base: 0.03,
    rounded: false,
  });
  assert.deepEqual(quantityFromInput("12,5", "KG", true), {
    typed: 12.5,
    base: 0.013,
    rounded: true,
  });
  // Unidade sem miuda ignora o interruptor: 30 ovos nao viram 0,03 ovo.
  assert.equal(quantityFromInput("30", "UNIT", true).base, 30);
});

test("media ponderada igual a da API, inclusive com saldo negativo", () => {
  const { weightedAverageCents } = quantity;
  assert.equal(weightedAverageCents(1.8, 3600, 3.2, 4000), 3856);
  assert.equal(weightedAverageCents(0, 750, 5, 800), 800);
  assert.equal(weightedAverageCents(-2, 750, 5, 800), 800);
});

test("vendas possiveis nunca ficam negativas nem caem por erro de ponto flutuante", () => {
  const { salesPossible } = quantity;
  assert.equal(salesPossible(0.3, 0.1), 3);
  assert.equal(salesPossible(-1, 0.1), 0);
  assert.equal(salesPossible(5, 0), 0);
});

async function entrada() {
  const saved = [];
  const view = await mount(StockActionDialog, {
    mode: "in",
    ingredients: [tomate, ovo],
    initialIngredientId: "tomate",
    saving: false,
    onSave: async (payload) => {
      saved.push(payload);
      return true;
    },
    onClose() {},
  });
  const form = () => document.body.querySelector(".inventory-form");
  const button = (text) =>
    [...form().querySelectorAll("button")].find((item) =>
      item.textContent.includes(text),
    );
  return {
    view,
    saved,
    form,
    button,
    qty: (value) => input(form().querySelector("[data-inventory-qty]"), value),
    price: (value) => input(form().querySelector(".inv-price input"), value),
    submit: () => click(form().querySelector('button[type="submit"]')),
  };
}

test("entrada sem preco nao manda custo: a media continua a mesma", async () => {
  const env = await entrada();
  try {
    await env.qty("2");
    assert.match(env.form().textContent, /averageKept/);
    await env.submit();
    assert.equal(env.saved.length, 1);
    assert.equal(env.saved[0].quantity, 2);
    assert.equal("unitCostCents" in env.saved[0], false);
  } finally {
    await env.view.unmount();
  }
});

test("calculadora: 5 kg a 7,50 o kg da 37,50 e grava 750 centavos", async () => {
  const env = await entrada();
  try {
    await env.qty("5");
    await env.price("7,50");
    assert.match(env.form().textContent, /money:3750/);
    await env.submit();
    assert.deepEqual(
      { q: env.saved[0].quantity, c: env.saved[0].unitCostCents },
      { q: 5, c: 750 },
    );
  } finally {
    await env.view.unmount();
  }
});

test("calculadora: 3 kg por 40,00 no total grava o preco do kg", async () => {
  const env = await entrada();
  try {
    await env.qty("3");
    await click(env.button("modeTotal"));
    await env.price("40");
    await env.submit();
    assert.equal(env.saved[0].unitCostCents, 1333);
  } finally {
    await env.view.unmount();
  }
});

test("500 g de um insumo em kg saem como 0,5; preco com ponto tambem vale", async () => {
  const env = await entrada();
  try {
    await env.qty("500");
    await click(env.form().querySelectorAll(".inv-unit-toggle button")[1]);
    await env.price("7.50");
    assert.match(env.form().textContent, /understood:500 G/);
    await env.submit();
    assert.equal(env.saved[0].quantity, 0.5);
    assert.equal(env.saved[0].unitCostCents, 750);
  } finally {
    await env.view.unmount();
  }
});

test("preco invalido nao grava; quantidade abaixo de 1 g tambem nao", async () => {
  const env = await entrada();
  try {
    await env.qty("2");
    await env.price("abc");
    await env.submit();
    assert.equal(env.saved.length, 0);
    assert.match(env.form().textContent, /costInvalid/);
    await env.price("");
    await click(env.form().querySelectorAll(".inv-unit-toggle button")[1]);
    await env.qty("0,2");
    await env.submit();
    assert.equal(env.saved.length, 0);
    assert.match(env.form().textContent, /quantityInvalid/);
  } finally {
    await env.view.unmount();
  }
});

test("compra: tocar no ingrediente traz o ultimo custo e o total pago vira preco do kg", async () => {
  const saved = [];
  const view = await mount(PurchaseOrderDialog, {
    ingredients: [tomate, ovo],
    suppliers: [{ id: "sup", name: "Sol", isActive: true }],
    initialSupplierId: "sup",
    saving: false,
    onSave: async (payload) => {
      saved.push(payload);
      return true;
    },
    onClose() {},
  });
  try {
    const form = document.body.querySelector(".inventory-form");
    assert.equal(form.querySelector("select").value, "sup");
    await click(form.querySelector(".inv2-shelf .is-low"));
    const line = () => form.querySelector(".purchase-line");
    assert.equal(line().querySelector(".purchase-line-fields label input").value, "36,00");
    await input(line().querySelector("[data-inventory-qty]"), "2,5");
    assert.match(form.textContent, /money:9000/);
    await click(line().querySelectorAll(".inv-price-mode button")[1]);
    await input(line().querySelector(".purchase-line-fields label input"), "100");
    await act(async () =>
      form.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true }),
      ),
    );
    assert.deepEqual(saved[0].items, [
      { ingredientId: "tomate", quantity: 2.5, unitCostCents: 4000 },
    ]);
    assert.equal(saved[0].supplierId, "sup");
  } finally {
    await view.unmount();
  }
});

test("mudar os gramas na aba Usado em preserva o resto da ficha e o modo de preparo", async () => {
  const writes = [];
  const api = {
    ingredients: async (_token, query) => ({
      data: [tomate],
      total: 1,
      page: query.page,
      limit: 200,
    }),
    ingredient: async () => ({
      ...tomate,
      stockMovements: [],
      recipeItems: [
        {
          id: "line",
          quantity: 0.08,
          recipe: { product: { id: "pizza", name: "Pizza" } },
        },
      ],
    }),
    stockMovements: async () => ({ data: [], total: 0, page: 1, limit: 50 }),
    suppliers: async () => [],
    purchaseOrders: async () => [],
    productRecipe: async () => ({
      recipe: {
        instructions: "Assar 8 min",
        items: [
          { ingredientId: "tomate", quantity: 0.08 },
          { ingredientId: "massa", quantity: 1 },
        ],
      },
    }),
    updateProductRecipe: async (_token, productId, body) => {
      writes.push({ productId, body });
      return {};
    },
  };
  const { InventoryCenter } = loadComponent(
    "components/inventory/InventoryCenter.tsx",
    {
      ...common,
      "../../lib/api": { api },
      "../documents/PrintButton": { PrintButton: () => null },
      "./MenuStockDiagnosis": { MenuStockDiagnosis: () => null },
      "../remote-data/RemoteDataGroup": {
        RemoteDataGroup: ({ children }) => children,
      },
      "../remote-data/RemoteDataBoundary": {
        RemoteDataBoundary: ({ children }) => children,
      },
      "../remote-data/use-online-status": { useOnlineStatus: () => true },
      "../../ui/components": { Skeleton: () => null },
    },
  );
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  const view = await mount(
    InventoryCenter,
    {
      token: "test",
      canView: true,
      canManage: true,
      canManageSuppliers: true,
      canViewProducts: true,
      realtimeActive: true,
    },
    (child) => React.createElement(QueryClientProvider, { client }, child),
  );
  try {
    await waitFor(() => view.element.querySelector(".inventory-detail-tabs"));
    await waitFor(() =>
      view.element
        .querySelector(".inventory-detail-tabs")
        .textContent.includes("tabUses:1"),
    );
    await click(view.element.querySelectorAll(".inventory-detail-tabs button")[1]);
    const editor = () => view.element.querySelector(".inventory-use-editor input");
    assert.equal(editor().value, "80");
    assert.equal(view.element.querySelector(".inventory-use-save"), null);
    await input(editor(), "30");
    await click(view.element.querySelector(".inventory-use-save"));
    await waitFor(() => writes.length === 1);
    assert.deepEqual(writes[0], {
      productId: "pizza",
      body: {
        instructions: "Assar 8 min",
        items: [
          { ingredientId: "tomate", quantity: 0.03 },
          { ingredientId: "massa", quantity: 1 },
        ],
      },
    });
  } finally {
    await view.unmount();
    client.clear();
  }
});

test("perdas recentes: conta so 30 dias e aponta o motivo que se repete", () => {
  const { wasteInsights } = quantity;
  const now = Date.parse("2026-11-02T12:00:00Z");
  const result = wasteInsights(
    [
      { reason: "EXPIRED", costCents: 500, createdAt: "2026-11-01T12:00:00Z" },
      { reason: "EXPIRED", costCents: 300, createdAt: "2026-10-20T12:00:00Z" },
      { reason: "SPILLAGE", costCents: 100, createdAt: "2026-10-30T12:00:00Z" },
      { reason: "SPILLAGE", costCents: 900, createdAt: "2026-08-01T12:00:00Z" },
    ],
    now,
  );
  assert.deepEqual(result, {
    count: 3,
    totalCents: 900,
    topReason: "EXPIRED",
    topCount: 2,
  });
});

test("perda: atalho de porcao, sugestao de observacao, prejuizo e aviso de minimo", async () => {
  const saved = [];
  const details = {
    ...tomate,
    stockMovements: [],
    recipeItems: [
      {
        id: "line",
        quantity: 0.08,
        recipe: { product: { id: "pizza", name: "Pizza" } },
      },
    ],
    wasteRecords: [
      { id: "a", reason: "OTHER", costCents: 100, quantity: 1, createdAt: new Date().toISOString() },
      { id: "b", reason: "OTHER", costCents: 200, quantity: 1, createdAt: new Date().toISOString() },
    ],
  };
  const view = await mount(StockActionDialog, {
    mode: "waste",
    ingredients: [tomate],
    initialIngredientId: "tomate",
    details,
    saving: false,
    onSave: async (payload) => {
      saved.push(payload);
      return true;
    },
    onClose() {},
  });
  try {
    const form = document.body.querySelector(".inventory-form");
    assert.match(form.textContent, /waste\.pattern:2/);
    const portion = [...form.querySelectorAll(".inv-waste-quick button")].find(
      (button) => button.textContent.includes("onePortion"),
    );
    await click(portion);
    assert.equal(form.querySelector("[data-inventory-qty]").value, "80");
    assert.match(form.textContent, /waste\.loss/);
    assert.match(form.textContent, /money:288/);
    assert.match(form.textContent, /belowMinimum/);
    assert.equal(form.querySelector(".inv-waste-notes"), null);
    await act(async () =>
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
    );
    assert.equal(saved.length, 0, "observacao continua obrigatoria");
    await input(form.querySelector("textarea"), "Caiu no chao");
    await act(async () =>
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
    );
    assert.equal(saved[0].quantity, 0.08);
    assert.equal(saved[0].reason, "Caiu no chao");
  } finally {
    await view.unmount();
  }
});

test("entrada sem ingrediente escolhe na grade e troca sem perder a janela", async () => {
  const saved = [];
  const view = await mount(StockActionDialog, {
    mode: "in",
    ingredients: [tomate, ovo, { ...ovo, id: "x", name: "Inativo", isActive: false }],
    saving: false,
    onSave: async (payload) => {
      saved.push(payload);
      return true;
    },
    onClose() {},
  });
  try {
    const form = document.body.querySelector(".inventory-form");
    const tiles = () => [...form.querySelectorAll(".inv2-picker-grid button")];
    assert.equal(tiles().length, 2, "inativo fica de fora");
    await click(tiles()[0]);
    assert.equal(form.querySelector(".inv2-picker"), null);
    await click(form.querySelector(".inv2-change"));
    assert.ok(form.querySelector(".inv2-picker"));
    await click(tiles()[1]);
    await input(form.querySelector("[data-inventory-qty]"), "12");
    await act(async () =>
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
    );
    assert.equal(saved[0].ingredientId, "ovo");
    assert.equal(saved[0].quantity, 12);
  } finally {
    await view.unmount();
  }
});

test("editar ingrediente com saldo negativo salva: o saldo nem esta no formulario", async () => {
  const saved = [];
  const view = await mount(IngredientDialog, {
    ingredient: {
      ...tomate,
      name: "Mussarela",
      currentStock: -0.15,
      minimumStock: 37.999,
      averageCostCents: 3890,
    },
    saving: false,
    onSave: async (payload) => {
      saved.push(payload);
      return true;
    },
    onClose() {},
  });
  try {
    const form = document.body.querySelector(".inventory-form");
    await input(form.querySelector("[data-inventory-qty]"), "5");
    await act(async () =>
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
    );
    assert.equal(form.querySelector('[role="alert"]'), null);
    assert.equal(saved.length, 1);
    assert.equal(saved[0].minimumStock, 5);
    assert.equal(saved[0].averageCostCents, 3890);
    assert.equal("currentStock" in saved[0], false);
  } finally {
    await view.unmount();
  }
});

test("criar ingrediente recusa saldo invalido e aceita tudo vazio como zero", async () => {
  const saved = [];
  const view = await mount(IngredientDialog, {
    ingredient: null,
    saving: false,
    onSave: async (payload) => {
      saved.push(payload);
      return true;
    },
    onClose() {},
  });
  try {
    const form = document.body.querySelector(".inventory-form");
    await input(form.querySelector("input"), "Farinha");
    await input(form.querySelector("[data-inventory-qty]"), "abc");
    await act(async () =>
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
    );
    assert.equal(saved.length, 0);
    assert.ok(form.querySelector('[role="alert"]'));
    await input(form.querySelector("[data-inventory-qty]"), "");
    await act(async () =>
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
    );
    assert.equal(saved[0].currentStock, 0);
    assert.equal(saved[0].minimumStock, 0);
    assert.equal(saved[0].averageCostCents, 0);
  } finally {
    await view.unmount();
  }
});

test("cadastro guiado: toca no ingrediente, digita em gramas e grava na unidade do insumo", async () => {
  const writes = [];
  const { GuidedRecipeDialog } = loadComponent(
    "components/inventory/GuidedRecipeDialog.tsx",
    {
      ...common,
      "../../ui/dialog-presence": {
        DialogSurface: ({ children, as: _as, ...props }) =>
          React.createElement("div", props, children),
      },
      "../../lib/api": {
        api: {
          ingredients: async (_token, query) => ({
            data: [tomate, { ...ovo, isActive: false }],
            total: 2,
            page: query.page,
            limit: 200,
          }),
          updateProductRecipe: async (_token, productId, body) => {
            writes.push({ productId, body });
            return {};
          },
        },
      },
    },
  );
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { gcTime: 0 },
    },
  });
  let closed = 0;
  const view = await mount(
    GuidedRecipeDialog,
    {
      token: "test",
      product: { productId: "pizza", name: "Pizza", channels: [] },
      onClose: () => closed++,
    },
    (child) => React.createElement(QueryClientProvider, { client }, child),
  );
  try {
    await click(view.element.querySelector(".grd__option"));
    const save = () => view.element.querySelector(".grd__btn.is-primary");
    assert.equal(save().disabled, true, "ficha vazia nao salva");
    await waitFor(() => view.element.querySelector(".grd__chips"));
    assert.equal(
      view.element.querySelectorAll(".grd__chips button").length,
      1,
      "ingrediente inativo fica de fora",
    );
    await click(view.element.querySelector(".grd__chips button"));
    const amount = view.element.querySelector(".grd__amount input");
    assert.equal(document.activeElement, amount);
    assert.equal(
      view.element.querySelector(".grd__unit-toggle .is-active").textContent,
      "g",
      "insumo em kg abre em gramas",
    );
    await input(amount, "30");
    assert.equal(save().disabled, false);
    assert.match(view.element.querySelector(".grd__summary").textContent, /money:108/);
    await input(amount, "abc");
    assert.equal(save().disabled, true, "texto invalido nao salva");
    await click(view.element.querySelectorAll(".grd__presets button")[2]);
    assert.equal(amount.value, "50");
    await click(save());
    await waitFor(() => closed === 1);
    assert.deepEqual(writes, [
      {
        productId: "pizza",
        body: { items: [{ ingredientId: "tomate", quantity: 0.05 }] },
      },
    ]);
  } finally {
    await view.unmount();
    client.clear();
  }
});
