import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  duplicateProductPanel,
  editProductPanel,
  newProductPanel,
  productSaveTarget,
} from "../components/menu/menu.panel.js";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const center = read("../components/menu/MenuCenter.tsx");
const form = read("../components/menu/ProductForm.tsx");
const types = read("../components/menu/menu.types.ts");

const product = {
  id: "prod-1",
  name: "Bife ancho",
  sku: "BIF-01",
  priceCents: 8900,
  costCents: 3100,
  categoryId: "cat-1",
  kitchenStationId: "st-1",
  type: "SIMPLE",
  description: "Corte alto",
  imageUrl: null,
  preparationTimeMinutes: 22,
  isActive: true,
  isAvailable: true,
};

/**
 * DEFEITO REAL: duplicar um produto abria o formulario EM BRANCO e, ao salvar,
 * chamava `PATCH /products/` com id vazio — 404 em toda tentativa, depois de o
 * operador preencher tudo. A causa era uma so: identidade e valores viajavam no
 * mesmo objeto, e um `id: ""` tentava dizer "isto ainda nao existe".
 */
test("duplicar leva os valores da origem e NENHUMA identidade", () => {
  const panel = duplicateProductPanel(product, "Bife ancho (copia)");

  assert.equal(panel.mode, "product-form");
  assert.equal(panel.productId, null, "copia nao herda a identidade da origem");
  assert.equal(panel.values.name, "Bife ancho (copia)");
  assert.equal(panel.values.priceCents, 8900, "o prefill e o ponto de duplicar");
  assert.equal(panel.values.categoryId, "cat-1");
  assert.equal(panel.values.kitchenStationId, "st-1");
  // SKU e unico por filial: herdar o codigo faria o servidor recusar a copia.
  assert.equal(panel.values.sku, null);
});

test("Salvar decide criar vs atualizar pela IDENTIDADE, nunca pelos valores", () => {
  assert.deepEqual(productSaveTarget(newProductPanel()), { action: "create" });
  assert.deepEqual(productSaveTarget(editProductPanel(product)), {
    action: "update",
    productId: "prod-1",
  });
  // O caso que gerava o 404: formulario cheio, produto inexistente.
  assert.deepEqual(
    productSaveTarget(duplicateProductPanel(product, "Bife ancho (copia)")),
    { action: "create" },
  );
  // Painel de detalhe nunca decide gravacao de produto.
  assert.deepEqual(
    productSaveTarget({ mode: "detail", productId: "prod-1" }),
    { action: "create" },
  );
  assert.deepEqual(productSaveTarget(null), { action: "create" });
});

test("editar continua apontando para o mesmo produto", () => {
  const panel = editProductPanel(product);
  assert.equal(panel.productId, product.id);
  assert.equal(panel.values, product, "edicao exibe o produto como ele veio");
});

test("a tela usa a autoridade unica e nao improvisa a decisao no JSX", () => {
  // A decisao de gravacao sai de productSaveTarget.
  assert.match(center, /const target = productSaveTarget\(panel\);/);
  assert.match(
    center,
    /target\.action === "update"\s*\?\s*await api\.updateProduct\(token, target\.productId, input\)\s*:\s*await api\.createProduct\(token, input\)/,
  );
  // As tres aberturas passam pelos construtores do painel.
  assert.match(center, /setPanel\(newProductPanel\(\)\)/);
  assert.match(center, /setPanel\(editProductPanel\(product\)\)/);
  assert.match(center, /setPanel\(editProductPanel\(selected\)\)/);
  assert.match(center, /duplicateProductPanel\(\s*product,/);
  // O prefill chega inteiro ao formulario: nada de filtrar por id truthy.
  assert.match(center, /values=\{panel\.values\}/);
  assert.match(center, /editing=\{panel\.productId !== null\}/);

  // As formas antigas do defeito nao podem voltar.
  assert.doesNotMatch(center, /panel\.product\?\.id \? panel\.product : null/);
  assert.doesNotMatch(center, /id: "",/);
  assert.doesNotMatch(center, /api\.updateProduct\(token, current\.id/);
  // O nome da copia vive no catalogo de traducao, nao no componente.
  assert.match(center, /t\("menu\.center\.duplicateName", \{ name: product\.name \}\)/);
});

test("o formulario nao deduz existencia a partir dos valores", () => {
  assert.match(form, /values: ProductFormValues \| null;/);
  assert.match(form, /editing: boolean;/);
  assert.match(
    form,
    /editing\s*\?\s*t\('menu\.productForm\.editTitle'\)\s*:\s*t\('menu\.productForm\.newTitle'\)/,
  );
  // O tipo do painel proibe identidade dentro dos valores.
  assert.match(types, /export type ProductFormValues = Omit<Product, 'id'>;/);
  assert.match(types, /productId: string \| null;/);
});

test("os dois catalogos nomeiam a copia", () => {
  for (const locale of ["pt-BR", "en-US"]) {
    const catalog = read(`../i18n/locales/${locale}.ts`);
    assert.match(
      catalog,
      /duplicateName: "\{\{name\}\} \((cópia|copy)\)"/,
      `${locale} sem menu.center.duplicateName`,
    );
  }
});
