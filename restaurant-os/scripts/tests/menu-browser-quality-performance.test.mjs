import assert from "node:assert/strict";
import test from "node:test";

import { pub03PerformanceVerdict } from "../check-menu-browser-quality.mjs";

/*
 * A catraca dos vitais do PUB-03 (LCP, INP, CLS por cenario). Ate 03/09/2026
 * a baseline da loja so guardava passos e pontos de abandono; os vitais
 * tinham teto fixo, e uma tela que dobrasse de 900 para 1800 ms continuava
 * "boa". A tolerancia existe porque esses numeros tem ruido (o INP ja
 * reprovou por sorteio); as duas condicoes juntas (percentual E absoluto)
 * separam ruido de regressao.
 */
const previous = { lcpMs: 900, inpMs: 60, cls: 0.01 };

test("ruido dentro da tolerancia nao reprova", () => {
  // +30% de 60 ms sao 18 ms: percentual grande, absoluto pequeno
  const verdict = pub03PerformanceVerdict(
    "x",
    { lcpMs: 950, inpMs: 78, cls: 0.02 },
    previous,
  );
  assert.deepEqual(verdict.failures, []);
  assert.deepEqual(verdict.improvements, []);
});

test("regressao acima das duas condicoes reprova, com o numero de antes e o de agora", () => {
  const verdict = pub03PerformanceVerdict(
    "x",
    { lcpMs: 1300, inpMs: 60, cls: 0.01 },
    previous,
  );
  assert.deepEqual(verdict.failures, ["x: lcpMs piorou de 900 para 1300"]);
  const cls = pub03PerformanceVerdict(
    "x",
    { lcpMs: 900, inpMs: 60, cls: 0.04 },
    previous,
  );
  assert.deepEqual(cls.failures, ["x: cls piorou de 0.01 para 0.04"]);
});

test("melhora e relatada com a instrucao de congelar, nunca como falha", () => {
  const verdict = pub03PerformanceVerdict(
    "x",
    { lcpMs: 700, inpMs: 60, cls: 0.01 },
    previous,
  );
  assert.deepEqual(verdict.failures, []);
  assert.match(
    verdict.improvements[0],
    /x: lcpMs caiu de 900 para 700 — congele/,
  );
});

test("cenario sem vitais na baseline pede atualizacao em vez de passar em silencio", () => {
  const verdict = pub03PerformanceVerdict(
    "novo",
    { lcpMs: 1, inpMs: 1, cls: 0 },
    undefined,
  );
  assert.match(verdict.failures[0], /baseline nao tem vitais para novo/);
});
