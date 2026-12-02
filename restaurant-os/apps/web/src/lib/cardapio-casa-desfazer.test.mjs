import assert from "node:assert/strict";
import test from "node:test";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

/**
 * DESFAZER COM LISTAS (Cardapio novo, 29/11/2026): a pagina do produto passa
 * a gravar etiquetas e galeria. Antes de desfazer, o servidor tem de mostrar
 * o "depois" gravado; com lista, a comparacao nao pode ser `!==` (duas listas
 * iguais sao objetos diferentes) e a ordem importa so na galeria (a 1a foto e
 * a capa da loja). Etiquetas em outra ordem nao sao "alguem mudou no meio".
 */
registerTsxHooks();
const { driftOf, inverseOf } = await import("../features/cardapio/model/inversas.ts");

const entrada = (after, before = {}) => ({ kind: "field", after, before });

test("etiquetas iguais em outra ordem nao contam como mudanca de outra pessoa", () => {
  assert.equal(driftOf(entrada({ tags: ["Picante", "Novo"] }), { tags: ["Novo", "Picante"] }), false);
  assert.equal(driftOf(entrada({ tags: ["Picante"] }), { tags: ["Picante", "Vegano"] }), true);
  assert.equal(driftOf(entrada({ tags: [] }), { tags: undefined }), false);
});

test("galeria vale na ordem: trocar a capa e mudanca", () => {
  assert.equal(driftOf(entrada({ galleryImageUrls: ["a.jpg", "b.jpg"] }), { galleryImageUrls: ["a.jpg", "b.jpg"] }), false);
  assert.equal(driftOf(entrada({ galleryImageUrls: ["a.jpg", "b.jpg"] }), { galleryImageUrls: ["b.jpg", "a.jpg"] }), true);
});

test("campo simples continua comparando valor; o desfazer de campo devolve o antes inteiro", () => {
  assert.equal(driftOf(entrada({ sku: "PZ-01" }), { sku: "PZ-01" }), false);
  assert.equal(driftOf(entrada({ sku: "PZ-01" }), { sku: "PZ-02" }), true);
  const inversa = inverseOf(entrada({ tags: ["Novo"], costCents: 1200 }, { tags: [], costCents: 900 }));
  assert.equal(inversa.route, "patch");
  assert.deepEqual(inversa.body, { tags: [], costCents: 900 });
});
