import assert from "node:assert/strict";
import test from "node:test";
import {
  React,
  act,
  click,
  flush,
  input,
  loadComponent,
  mount,
} from "./test-support/component-harness.mjs";

/*
 * "EM QUAIS LOJAS" DA CATEGORIA.
 *
 * A loja principal e o primeiro chip; a ultima loja ligada nao desliga; quem
 * nao gere a filial ve os chips travados e nem manda o campo; a recusa do
 * servidor aparece no proprio formulario. Tudo com o CategoryForm real.
 */
const t = (key) => key;
const lensModule = loadComponent("lib/brand-lens.tsx");
const { CategoryForm } = loadComponent("components/menu/CategoryForm.tsx", {
  "react-i18next": { useTranslation: () => ({ t }) },
  "../../lib/brand-lens": lensModule,
});
const brands = [
  { id: "sushi", name: "Sushi do Largo" },
  { id: "pizza", name: "Pizza da Praca" },
];

async function submit(form) {
  assert.ok(form);
  await act(async () =>
    form.dispatchEvent(
      new window.Event("submit", { bubbles: true, cancelable: true }),
    ),
  );
  await flush();
}

function chips(app) {
  return [...app.element.querySelectorAll(".menu-category-brands button")];
}

function pressed(app) {
  return chips(app).map((chip) => chip.getAttribute("aria-pressed") === "true");
}

function hint(app) {
  return app.element.querySelector(".menu-category-brands small")?.textContent ?? null;
}

async function open(props, onSave = async () => true) {
  const app = await mount(CategoryForm, {
    category: null,
    brands,
    saving: false,
    onSave,
    onCancel() {},
    ...props,
  });
  return app;
}

async function save(app, name = "Peixes") {
  await input(app.element.querySelector("input:not([type])"), name);
  await submit(app.element.querySelector("form"));
}

test("categoria nova em Todas as marcas nasce em todas as lojas, com a principal primeiro", async () => {
  let saved;
  const app = await open({ activeBrandId: null }, async (body) => {
    saved = body;
    return true;
  });
  try {
    assert.deepEqual(
      chips(app).map((chip) => chip.textContent),
      ["menu.categoryForm.mainStore", "Sushi do Largo", "Pizza da Praca"],
    );
    assert.deepEqual(pressed(app), [true, true, true]);
    assert.equal(hint(app), null);
    await save(app);
    assert.deepEqual(saved.brandIds, ["sushi", "pizza"]);
    assert.equal(saved.mainStoreHidden, false);
  } finally {
    await app.unmount();
  }
});

test("o nome do chip da principal vem da lente quando ela tem a filial", async () => {
  const lens = {
    token: null,
    canManage: true,
    canViewReports: false,
    enabled: true,
    brands: [{ id: lensModule.MAIN_STORE_ID, name: "Casa Matriz" }, ...brands],
    activeBrandId: null,
    activeBrand: null,
    selectBrand() {},
    menuOpen: false,
    switchCount: 0,
    toggleMenu() {},
    closeMenu() {},
    openNewBrand() {},
  };
  const app = await mount(
    CategoryForm,
    { category: null, brands, activeBrandId: null, saving: false, onSave: async () => true, onCancel() {} },
    (child) => React.createElement(lensModule.BrandLensContext.Provider, { value: lens }, child),
  );
  try {
    assert.equal(chips(app)[0].textContent, "Casa Matriz");
  } finally {
    await app.unmount();
  }
});

test("categoria nova dentro de uma marca e so dela: a principal nasce desligada", async () => {
  let saved;
  const app = await open({ activeBrandId: "sushi" }, async (body) => {
    saved = body;
    return true;
  });
  try {
    assert.deepEqual(pressed(app), [false, true, false]);
    assert.equal(hint(app), "menu.categoryForm.lastStore");
    await save(app);
    assert.deepEqual(saved.brandIds, ["sushi"]);
    assert.equal(saved.mainStoreHidden, true);
  } finally {
    await app.unmount();
  }
});

test("categoria nova dentro da loja principal fica so nela", async () => {
  let saved;
  const app = await open({ activeBrandId: lensModule.MAIN_STORE_ID }, async (body) => {
    saved = body;
    return true;
  });
  try {
    assert.deepEqual(pressed(app), [true, false, false]);
    await save(app);
    assert.deepEqual(saved.brandIds, []);
    assert.equal(saved.mainStoreHidden, false);
  } finally {
    await app.unmount();
  }
});

test("a ultima loja ligada nao desliga; ligar outra libera, e tudo vai no pedido", async () => {
  let saved;
  const app = await open(
    {
      category: {
        id: "cat",
        name: "Combinados",
        sortOrder: 0,
        isActive: true,
        brands: [{ brandId: "pizza" }],
        mainStoreHidden: true,
      },
    },
    async (body) => {
      saved = body;
      return true;
    },
  );
  try {
    assert.deepEqual(pressed(app), [false, false, true]);
    const [main, , pizza] = chips(app);
    assert.equal(pizza.getAttribute("aria-disabled"), "true");
    assert.equal(hint(app), "menu.categoryForm.lastStore");
    await click(pizza);
    assert.deepEqual(pressed(app), [false, false, true], "a ultima loja segue ligada");
    await click(main);
    assert.deepEqual(pressed(app), [true, false, true]);
    assert.equal(hint(app), null);
    assert.equal(pizza.getAttribute("aria-disabled"), null);
    await click(pizza);
    assert.deepEqual(pressed(app), [true, false, false]);
    await submit(app.element.querySelector("form"));
    assert.deepEqual(saved.brandIds, []);
    assert.equal(saved.mainStoreHidden, false);
    assert.equal(saved.name, "Combinados");
  } finally {
    await app.unmount();
  }
});

test("quem nao gere a filial ve os chips travados e nem manda as lojas", async () => {
  let saved;
  const app = await open(
    { activeBrandId: "sushi", canChooseStores: false },
    async (body) => {
      saved = body;
      return true;
    },
  );
  try {
    assert.ok(chips(app).every((chip) => chip.disabled));
    // O que o servidor vai fazer de fato: so a loja principal.
    assert.deepEqual(pressed(app), [true, false, false]);
    assert.equal(hint(app), "menu.categoryForm.storesLocked");
    await save(app);
    assert.equal("brandIds" in saved, false);
    assert.equal("mainStoreHidden" in saved, false);
  } finally {
    await app.unmount();
  }
});

test("a recusa do servidor aparece no formulario, com a frase dele", async () => {
  const phrase = "Só quem gerencia a filial escolhe em quais lojas a categoria aparece.";
  const app = await open({ activeBrandId: null }, async () => ({ error: phrase }));
  try {
    await save(app);
    assert.equal(app.element.querySelector('[role="alert"]').textContent, phrase);
  } finally {
    await app.unmount();
  }
});

test("sem marca na filial nao ha chips nem campo de loja no pedido", async () => {
  let saved;
  const app = await open({ brands: [], activeBrandId: null }, async (body) => {
    saved = body;
    return true;
  });
  try {
    assert.equal(chips(app).length, 0);
    await save(app);
    assert.equal("brandIds" in saved, false);
    assert.equal("mainStoreHidden" in saved, false);
  } finally {
    await app.unmount();
  }
});
