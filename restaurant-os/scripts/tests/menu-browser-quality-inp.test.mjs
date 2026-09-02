import assert from "node:assert/strict";
import test from "node:test";

import {
  PUB03_BUDGET,
  PUB03_INP_RUNS,
  pub03InpVerdict,
} from "../check-menu-browser-quality.mjs";

/**
 * O veredito de INP por mediana de rodadas (ver o comentario de
 * `PUB03_INP_RUNS` no gate). As rodadas aqui sao as MEDIDAS de 02/09/2026:
 * 304 ms num cenario que nas outras rodadas mede 72 e 64.
 */
function run(inpMs, failures = [], extra = {}) {
  return {
    id: "mobile-390-light",
    performance: {
      largestContentfulPaintMs: 272,
      interactionToNextPaintUpperBoundMs: inpMs,
      cumulativeLayoutShift: 0,
      ...extra,
    },
    failures: [
      ...(inpMs > PUB03_BUDGET.interactionToNextPaintMs
        ? [`INP ${inpMs}ms excede ${PUB03_BUDGET.interactionToNextPaintMs}ms`]
        : []),
      ...failures,
    ],
  };
}

test("um espirro da maquina (304, 72, 64) e vencido pela mediana", () => {
  const verdict = pub03InpVerdict([run(304), run(72), run(64)]);
  assert.deepEqual(verdict.failures, []);
  assert.equal(verdict.performance.interactionToNextPaintMedianMs, 72);
  assert.deepEqual(
    verdict.performance.interactionToNextPaintRunsMs,
    [304, 72, 64],
  );
  assert.equal(verdict.performance.interactionToNextPaintUpperBoundMs, 72);
});

test("uma regressao real (304, 232, 208) continua reprovando, contra o mesmo orcamento", () => {
  const verdict = pub03InpVerdict([run(304), run(232), run(208)]);
  assert.equal(verdict.failures.length, 1);
  assert.match(
    verdict.failures[0],
    /^INP 232ms \(mediana de 3 rodadas: 304, 232, 208\) excede 200ms$/u,
  );
  assert.equal(PUB03_BUDGET.interactionToNextPaintMs, 200);
  assert.equal(PUB03_INP_RUNS, 3);
});

test("duas rodadas ruins em tres reprovam: a mediana e a segunda pior, nao a melhor", () => {
  const verdict = pub03InpVerdict([run(304), run(64), run(304)]);
  assert.equal(verdict.performance.interactionToNextPaintMedianMs, 304);
  assert.equal(verdict.failures.length, 1);
});

test("falhas que nao sao de INP em QUALQUER rodada entram no veredito — rodar de novo so pode achar mais", () => {
  const verdict = pub03InpVerdict([
    run(304),
    run(72, ["catalogo: contraste 3.9:1 abaixo de 4.5:1"]),
    run(64, ["configurador: Escape nao restaurou foco"]),
  ]);
  assert.deepEqual(verdict.failures, [
    "catalogo: contraste 3.9:1 abaixo de 4.5:1",
    "configurador: Escape nao restaurou foco",
  ]);
});

test("rodada sem medicao (cenario interrompido) conta como infinito e reprova", () => {
  const broken = {
    id: "mobile-390-light",
    performance: null,
    failures: ["cenario interrompido: timeout"],
  };
  const verdict = pub03InpVerdict([run(304), broken, broken]);
  assert.ok(verdict.failures.includes("cenario interrompido: timeout"));
  assert.ok(
    verdict.failures.some((failure) => failure.startsWith("INP Infinity")),
  );
});
