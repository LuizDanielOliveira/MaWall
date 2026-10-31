import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

/*
 * O NUMERO DA LOJA SEM VIRGULA (31/10/2026).
 *
 * "Rua Francisco Furlan 111 Sorocaba" travava o botao do ponto de saida: a
 * regra so via numero depois de virgula, "n." ou "#". O dono so conseguia
 * passar marcando "sem numero" — e o endereco era gravado ERRADO (", S/N").
 * A regra e extraida do proprio componente e exercitada aqui.
 */
const source = readFileSync(
  new URL("../components/delivery/DeliveryLocationCard.tsx", import.meta.url),
  "utf8",
);
const body = source.match(
  /function hasOriginNumber\(address: string\): boolean \{([\s\S]*?)\n\}/,
)?.[1];
assert.ok(body, "hasOriginNumber existe no componente");
const hasOriginNumber = new Function(
  "address",
  body.replace(/\/\/.*$/gm, ""),
);

test("numero natural, sem virgula, conta como numero", () => {
  for (const address of [
    "Rua francisco furlan 111 Sorocaba",
    "Av. Paulista 1578",
    "Rua 7 de Setembro 200",
    "Rua X 12A Centro",
    "Rua Francisco Furlan, 111, Sorocaba",
    "Rua X nº 45",
  ]) {
    assert.equal(hasOriginNumber(address), true, address);
  }
});

test("CEP e data no nome da rua nao viram numero da loja", () => {
  for (const address of [
    "Rua 25 de Março",
    "Rua das Flores, Sorocaba 18045-300",
    "Rua das Flores Sorocaba",
  ]) {
    assert.equal(hasOriginNumber(address), false, address);
  }
});
