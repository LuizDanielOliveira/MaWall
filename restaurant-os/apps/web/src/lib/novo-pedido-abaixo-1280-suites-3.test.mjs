import test from "node:test";
import { CHILD_TIMEOUT_MS, runAt1024 } from "./test-support/abaixo-1280-envelope.mjs";

/*
 * Abaixo de 1280 px = producao: envelope 3 de 3 (ver
 * test-support/abaixo-1280-envelope.mjs). Lista EXPLICITA das suites de modo
 * largo da main que este envelope roda a 1024 px.
 */
const SUITES = [
  "modal.behavior",
  "money.behavior",
  "papel.behavior",
  "receive.behavior",
  "retry.behavior",
  "rua.behavior",
  "sacola-cabe.behavior",
  "sacola-linhas.behavior",
  "tabs.behavior",
];

/**
 * O total medido a 1024 px em 12/11/2026. SOBE quando entrar teste ou suite
 * nova nesta lista (o piso pega a suite que sumiu ou esvaziou, nunca desce).
 */
const MIN_TESTS = 64;

test("abaixo de 1280 = producao (3/3): as suites de modo largo da main passam a 1024 px", { timeout: CHILD_TIMEOUT_MS + 60_000 }, () => {
  runAt1024(SUITES, MIN_TESTS);
});
