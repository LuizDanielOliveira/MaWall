import assert from "node:assert/strict";
import test from "node:test";
import { act, flush, input, loadComponent, mount, waitFor } from "./test-support/component-harness.mjs";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

/**
 * PARIDADE DO SALVAR (onda 4, obrigatorio): o corpo que a pagina nova do
 * produto manda tem de ser PROFUNDAMENTE IGUAL ao que o formulario do
 * Cardapio de antes (`components/menu/ProductForm.tsx`) manda, nos 4 casos:
 * completo, legado (sem tags, builderKind, videoUrl nem galeria), novo e
 * duplicado. O formulario antigo e montado de verdade, com `onSave` falso, e
 * enviado sem mudar nada (o novo, preenchido igual nos dois).
 * Salvar pela tela nova nao pode perder etiqueta, meio a meio, galeria nem
 * video.
 */
registerTsxHooks();

const { buildProductInput, draftOf, duplicateValues } = await import("../features/cardapio/model/product-payload.ts");
const { duplicateProductPanel } = await import("../components/menu/menu.panel.js");

const t = (key, options) => (options && options.name !== undefined ? `${key}:${options.name}` : key);
const i18nStub = {
  useTranslation: () => ({ t, i18n: { language: "pt-BR" } }),
  initReactI18next: { type: "3rdParty", init() {} },
  Trans: ({ children }) => children ?? null,
};
const formatting = loadComponent("ui/formatters.ts", { "react-i18next": i18nStub });
formatting.configureFormatting({ locale: "pt-BR", currency: "BRL", timeZone: "America/Sao_Paulo" });
const { ProductForm } = loadComponent("components/menu/ProductForm.tsx", {
  "react-i18next": i18nStub,
  "../../ui/formatters": formatting,
});

const stations = [
  { id: "st1", name: "Cozinha", isActive: true, isDefault: true, type: "KITCHEN", sortOrder: 1 },
  { id: "st2", name: "Bar", isActive: true, isDefault: false, type: "BAR", sortOrder: 2 },
];
const categories = [{ id: "c1", name: "Pizzas", sortOrder: 1, isActive: true, brands: [] }];

const complete = {
  tenantId: "t1",
  branchId: "b1",
  categoryId: "c1",
  kitchenStationId: "st2",
  type: "SIMPLE",
  sku: "PZ-01",
  name: "Pizza Margherita",
  description: "  Molho, mussarela e manjericao  ",
  imageUrl: "https://cdn.exemplo.com/capa.jpg",
  videoUrl: "https://cdn.exemplo.com/video.mp4",
  galleryImageUrls: ["https://cdn.exemplo.com/a.jpg", "https://cdn.exemplo.com/b.jpg"],
  tags: ["Mais pedido", "Novo"],
  builderKind: "HALF_AND_HALF",
  priceCents: 5490,
  costCents: 1830,
  preparationTimeMinutes: 25,
  isActive: true,
  isAvailable: false,
  sortOrder: 3,
  createdAt: "2026-11-01T00:00:00.000Z",
  updatedAt: "2026-11-19T00:00:00.000Z",
  modifierGroups: [],
};

const legacy = (() => {
  const { tags: _tags, builderKind: _kind, videoUrl: _video, galleryImageUrls: _gallery, ...rest } = complete;
  return { ...rest, name: "Suco de laranja", kitchenStationId: null, imageUrl: null, description: null, sku: null };
})();

/** Monta o formulario antigo, envia e devolve o corpo que ele mandaria. */
async function oldBody(values, fill) {
  let captured = null;
  const view = await mount(ProductForm, {
    values,
    editing: Boolean(values),
    categories,
    stations,
    saving: false,
    token: null,
    onSave: async (body) => {
      captured = body;
      return true;
    },
    onCancel: () => undefined,
  });
  if (fill) await fill(view.element);
  const form = view.element.querySelector("form.menu-product-form");
  assert.ok(form, "o formulario antigo montou");
  await act(async () => {
    form.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
  });
  await flush();
  await waitFor(() => captured !== null, "o formulario antigo chamou onSave");
  await view.unmount();
  return captured;
}

const fieldOf = (root, labelKey) =>
  [...root.querySelectorAll("label")].find((label) => label.textContent.startsWith(labelKey))?.querySelector("input");

test("paridade 1: produto completo (etiquetas, meio a meio, galeria e video)", async () => {
  const before = await oldBody(complete);
  const after = buildProductInput(draftOf(complete), complete);
  assert.deepEqual(after, before);
  assert.deepEqual(after.tags, ["Mais pedido", "Novo"]);
  assert.equal(after.builderKind, "HALF_AND_HALF");
  assert.deepEqual(after.galleryImageUrls, complete.galleryImageUrls);
  assert.equal(after.videoUrl, complete.videoUrl);
});

test("paridade 2: produto legado nao manda tags, builderKind, videoUrl nem galeria", async () => {
  const before = await oldBody(legacy);
  const after = buildProductInput(draftOf(legacy), legacy);
  assert.deepEqual(after, before);
  for (const key of ["tags", "builderKind", "videoUrl", "galleryImageUrls"])
    assert.equal(Object.hasOwn(after, key), false, `${key} ficou de fora`);
});

test("paridade 3: produto novo nasce na estacao padrao, com etiquetas e meio a meio vazios", async () => {
  const before = await oldBody(null, async (root) => {
    await input(fieldOf(root, "menu.productForm.name"), "Pastel de queijo");
    await input(fieldOf(root, "menu.productForm.price"), "12,50");
    await input(fieldOf(root, "menu.productForm.prepTime"), "15");
  });
  const draft = { ...draftOf(null, { defaultStationId: "st1" }), name: "Pastel de queijo", priceCents: 1250, prepTime: "15" };
  const after = buildProductInput(draft, null);
  assert.deepEqual(after, before);
  assert.equal(after.kitchenStationId, "st1");
  assert.deepEqual(after.tags, []);
});

test("paridade 4: duplicado leva tudo menos o SKU, com o nome da copia", async () => {
  const oldValues = duplicateProductPanel(complete, "Pizza Margherita (copia)").values;
  const before = await oldBody(oldValues);
  const values = duplicateValues(complete, "Pizza Margherita (copia)");
  assert.deepEqual(values, oldValues, "a copia tem os mesmos valores da copia de antes");
  const after = buildProductInput(draftOf(values), values);
  assert.deepEqual(after, before);
  assert.equal(after.sku, null);
  assert.deepEqual(after.galleryImageUrls, complete.galleryImageUrls);
  assert.equal(after.builderKind, "HALF_AND_HALF");
});
