import assert from "node:assert/strict";
import test from "node:test";

import { foldOptionName } from "./option-name-fold.ts";

test("nome da opcao: a letra s fica, espacos colapsam, acento e caixa saem como no servidor", () => {
  // O defeito: /s+/g sem a barra trocava a letra "s" por espaco.
  assert.equal(foldOptionName("Sem bebida"), "sem bebida");
  assert.equal(foldOptionName("Calabresa"), "calabresa");
  assert.equal(foldOptionName("  CALABRESA \t acebolada "), "calabresa acebolada");
  assert.equal(foldOptionName("Muçarela"), foldOptionName("Mucarela"));
  assert.equal(foldOptionName("Pão de Açúcar"), "pao de acucar");
  // Fora do mapa do servidor o acento fica (o servidor tambem nao dobra "ý").
  assert.equal(foldOptionName("Ýogurte"), "ýogurte");
  // Forma decomposta (NFD) vira a mesma chave da composta, como no servidor.
  assert.equal(foldOptionName("Muçarela"), "mucarela");
});
