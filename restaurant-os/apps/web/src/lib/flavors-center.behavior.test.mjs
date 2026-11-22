import assert from "node:assert/strict";
import test from "node:test";
import { act, click, flush, input, loadComponent, mount } from "./test-support/component-harness.mjs";

test.after(() => window.close());

const t = (key, values = {}) => `${key} ${Object.values(values).join(" ")}`.trim();
const money = (cents) => `R$ ${(cents / 100).toFixed(2).replace(".", ",")}`;
const parse = (text) => {
  const match = /^(?:R\$\s*)?(\d+)(?:,(\d{1,2}))?$/.exec(text.trim());
  return match
    ? { ok: true, cents: Number(match[1]) * 100 + Number((match[2] ?? "0").padEnd(2, "0")) }
    : { ok: false, code: "INVALID_FORMAT" };
};

// O formato da Caseritta: o mesmo sabor em listas por tamanho.
function caserita() {
  const option = (id, name, priceCents, isActive = true) => ({ id, name, priceCents, isActive, sortOrder: 0 });
  const product = (name, isActive = true) => ({ product: { id: name, name, isActive } });
  return [
    {
      id: "grande", name: "Sabores tradicionais (grande)", builderRole: "HALVES", isActive: true, sortOrder: 0,
      products: [product("Pizza Tradicional Grande")],
      modifiers: [option("g-abo", "Abobrinha", 6290), option("g-ale", "Alemanha", 6290)],
    },
    {
      id: "pequena", name: "Sabores tradicionais (pequena)", builderRole: "STANDARD", isActive: true, sortOrder: 1,
      products: [product("Pizza Tradicional Pequena")],
      modifiers: [option("p-abo", "Abobrinha", 3900)],
    },
    {
      id: "borda", name: "Massa e borda", builderRole: "STANDARD", isActive: true, sortOrder: 2,
      products: [product("Pizza Tradicional Grande")],
      modifiers: [option("b-ched", "Borda Cheddar", 1500)],
    },
    {
      id: "velha", name: "Sabores antigos", builderRole: "STANDARD", isActive: true, sortOrder: 3,
      products: [product("Pizza velha", false)],
      modifiers: [option("v-atum", "Atum", 5600)],
    },
  ];
}

async function open({ canManage = true } = {}) {
  const updates = [];
  const creates = [];
  const groups = caserita();
  const { FlavorsCenter } = loadComponent("components/menu/FlavorsCenter.tsx", {
    "react-i18next": { useTranslation: () => ({ t }) },
    "@tanstack/react-query": {
      useQuery: () => ({ data: groups, isLoading: false, isError: false }),
      useQueryClient: () => ({ invalidateQueries: async () => {} }),
    },
    "../../lib/api": {
      api: {
        updateModifier: async (...args) => {
          updates.push(args);
          return {};
        },
      },
    },
    "./catalog-form-request": {
      useCatalogFormRequests: () => ({ current: new AbortController() }),
      catalogFormApi: {
        modifier: async (...args) => {
          creates.push(args);
          return {};
        },
      },
    },
    "../../lib/authorization-session": { authenticationTransitionPending: () => false },
    "./menu.utils": {
      formatMenuMoney: money,
      moneyInputValue: money,
      parseMenuMoney: parse,
      getMenuErrorMessage: (error) => error.message,
    },
  });
  const view = await mount(FlavorsCenter, { token: "session", canManage, realtimeActive: true });
  const cell = (label) => view.element.querySelector(`input[aria-label="${label}"]`);
  return { view, updates, creates, cell };
}

async function commit(element, value) {
  await input(element, value);
  await act(async () => element.dispatchEvent(new window.FocusEvent("focusout", { bubbles: true })));
  await flush();
}

test("uma linha por sabor, uma coluna por lista de sabor em uso", async () => {
  const { view } = await open();
  try {
    const headers = [...view.element.querySelectorAll("thead th .flv-col-title")].map((node) => node.textContent);
    assert.deepEqual(headers, ["Sabores tradicionais (grande)", "Sabores tradicionais (pequena)"]);
    const names = [...view.element.querySelectorAll("tbody th > span")].map((node) => node.textContent);
    assert.deepEqual(names, ["Abobrinha", "Alemanha"]);
    assert.match(view.element.textContent, /menu\.flavors\.hidden 1/);
  } finally {
    await view.unmount();
  }
});

test("mudar o preço na célula grava só aquela opção, em centavos", async () => {
  const { view, updates, cell } = await open();
  try {
    await commit(cell("menu.flavors.priceLabel Abobrinha Sabores tradicionais (pequena)"), "42,50");
    assert.deepEqual(updates, [["session", "pequena", "p-abo", { priceCents: 4250 }]]);
  } finally {
    await view.unmount();
  }
});

test("valor igual ou inválido não grava nada", async () => {
  const { view, updates, cell } = await open();
  try {
    const grande = cell("menu.flavors.priceLabel Abobrinha Sabores tradicionais (grande)");
    await commit(grande, "62,90");
    await commit(grande, "abc");
    assert.equal(updates.length, 0);
    assert.equal(grande.closest("td").classList.contains("is-invalid"), true);
  } finally {
    await view.unmount();
  }
});

test("preço numa célula vazia põe o sabor naquela lista", async () => {
  const { view, creates, cell } = await open();
  try {
    await commit(cell("menu.flavors.priceLabel Alemanha Sabores tradicionais (pequena)"), "47");
    assert.equal(creates.length, 1);
    const [token, groupId, id, body] = creates[0];
    assert.deepEqual([token, groupId, id, body], ["session", "pequena", null, { name: "Alemanha", priceCents: 4700, isActive: true }]);
  } finally {
    await view.unmount();
  }
});

test("pausar em todos pausa o sabor em cada lista onde ele está ativo", async () => {
  const { view, updates } = await open();
  try {
    const row = [...view.element.querySelectorAll("tbody tr")].find((tr) => tr.textContent.includes("Abobrinha"));
    await click(row.querySelector(".flv-row-toggle"));
    assert.deepEqual(
      updates.map(([, group, id, body]) => [group, id, body]).sort(),
      [["grande", "g-abo", { isActive: false }], ["pequena", "p-abo", { isActive: false }]],
    );
  } finally {
    await view.unmount();
  }
});

test("sem permissão a grade só mostra", async () => {
  const { view, cell } = await open({ canManage: false });
  try {
    assert.equal(cell("menu.flavors.priceLabel Abobrinha Sabores tradicionais (grande)").readOnly, true);
    assert.equal(view.element.querySelector(".flv-row-toggle"), null);
    assert.equal(view.element.querySelector(".flv-new"), null);
  } finally {
    await view.unmount();
  }
});
