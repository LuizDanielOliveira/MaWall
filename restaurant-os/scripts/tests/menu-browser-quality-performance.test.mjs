import assert from "node:assert/strict";
import test from "node:test";

import { pub03PerformanceVerdict } from "../check-menu-browser-quality.mjs";

/*
 * A baseline dos vitais do PUB-03 (LCP, INP, CLS por cenario). CLS e catraca;
 * LCP e INP sao informacao ao lado do teto absoluto do cenario: o primeiro CI
 * em que a catraca de LCP rodou (03/09/2026) mediu o dobro da baseline em
 * todos os cenarios sem throttling, no mesmo commit, so por ser outra
 * maquina. A tolerancia (25% E 100 ms) agora separa "ruido" de "vale a pena
 * dizer", nunca "passa" de "reprova".
 */
const previous = { lcpMs: 900, inpMs: 60, cls: 0.01 };

test("ruido dentro da tolerancia nao reprova nem aparece como desvio", () => {
  // +30% de 60 ms sao 18 ms: percentual grande, absoluto pequeno
  const verdict = pub03PerformanceVerdict(
    "x",
    { lcpMs: 950, inpMs: 78, cls: 0.02 },
    previous,
  );
  assert.deepEqual(verdict.failures, []);
  assert.deepEqual(verdict.improvements, []);
  assert.deepEqual(verdict.drift, []);
});

test("LCP que dobra NAO reprova: vira desvio informativo com o numero de antes e o de agora", () => {
  const verdict = pub03PerformanceVerdict(
    "mobile-320-light",
    { lcpMs: 1800, inpMs: 60, cls: 0.01 },
    previous,
  );
  assert.deepEqual(verdict.failures, []);
  assert.equal(verdict.drift.length, 1);
  assert.match(
    verdict.drift[0],
    /^mobile-320-light: lcpMs 900 na baseline, 1800 medido \(\+100%\) — informativo/,
  );
});

test("CLS continua catraca: piora acima de 0,02 reprova", () => {
  const cls = pub03PerformanceVerdict(
    "x",
    { lcpMs: 900, inpMs: 60, cls: 0.04 },
    previous,
  );
  assert.deepEqual(cls.failures, ["x: cls piorou de 0.01 para 0.04"]);
});

test("melhora nunca reprova: LCP que cai vira desvio, CLS que cai vira instrucao de congelar", () => {
  const verdict = pub03PerformanceVerdict(
    "x",
    { lcpMs: 32, inpMs: 60, cls: 0 },
    previous,
  );
  assert.deepEqual(verdict.failures, []);
  assert.match(
    verdict.drift[0],
    /x: lcpMs 900 na baseline, 32 medido \(-96%\)/,
  );
  assert.equal(verdict.improvements.length, 0);
  const cls = pub03PerformanceVerdict(
    "x",
    { lcpMs: 900, inpMs: 60, cls: 0.01 },
    { lcpMs: 900, inpMs: 60, cls: 0.05 },
  );
  assert.deepEqual(cls.failures, []);
  assert.match(cls.improvements[0], /x: cls caiu de 0.05 para 0.01 — congele/);
});

test("cenario sem vitais na baseline pede atualizacao em vez de passar em silencio", () => {
  const verdict = pub03PerformanceVerdict(
    "novo",
    { lcpMs: 1, inpMs: 1, cls: 0 },
    undefined,
  );
  assert.match(verdict.failures[0], /baseline nao tem vitais para novo/);
});

test("baseline sem uma das metricas e contabilidade quebrada, e reprova", () => {
  const verdict = pub03PerformanceVerdict(
    "x",
    { lcpMs: 900, inpMs: 60, cls: 0.01 },
    { lcpMs: 900, cls: 0.01 },
  );
  assert.deepEqual(verdict.failures, ["baseline de x nao tem inpMs"]);
});
