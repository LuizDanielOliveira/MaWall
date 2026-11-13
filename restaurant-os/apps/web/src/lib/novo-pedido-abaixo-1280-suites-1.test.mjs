import test from "node:test";
import { CHILD_TIMEOUT_MS, runAt1024 } from "./test-support/abaixo-1280-envelope.mjs";

/*
 * Abaixo de 1280 px = producao: envelope 1 de 3 (ver
 * test-support/abaixo-1280-envelope.mjs). Lista EXPLICITA das suites de modo
 * largo da main que este envelope roda a 1024 px.
 */
const SUITES = [
  "entrega.behavior",
  "acabamento.behavior",
  "ajustes.behavior",
  "ajustes-barreira.behavior",
  "ajustes-mesa-desconto.behavior",
  "ajustes-servico.behavior",
  "ajustes-taxa.behavior",
  "aprovacao-api.behavior",
  "chip.behavior",
];

/**
 * O total medido a 1024 px em 13/11/2026 (era 97 em 12/11; +5: desconto com a
 * comanda vazia e o orfao retomado). SOBE quando entrar teste ou suite nova
 * nesta lista (o piso pega a suite que sumiu ou esvaziou, nunca desce).
 */
const MIN_TESTS = 102;

test("abaixo de 1280 = producao (1/3): as suites de modo largo da main passam a 1024 px", { timeout: CHILD_TIMEOUT_MS + 60_000 }, () => {
  runAt1024(SUITES, MIN_TESTS);
});
