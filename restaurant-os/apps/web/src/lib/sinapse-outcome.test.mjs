import assert from "node:assert/strict";
import test from "node:test";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

/*
 * OS RESULTADOS DA SINAPSE, A PARTE PURA (Entregas V3 8.8), CHAMADA.
 *
 *  - a janela pedida e a dos ultimos N dias ate agora, ao minuto;
 *  - o erro e em minutos com sinal (positivo = depois do previsto) e a banda
 *    sem caso e "sem caso", nunca zero;
 *  - a faixa P80 e "N de M" — nunca percentual — e sem caso e a frase de
 *    ausencia;
 *  - as fontes da matriz saem na ordem do catalogo; fonte desconhecida vira
 *    "sem registro".
 */
registerTsxHooks();

const {
  OUTCOME_WINDOWS,
  bandText,
  matrixSources,
  p80Text,
  signedMinutes,
  summaryPath,
} = await import("../components/settings/sinapse-outcome.ts");

test("a janela: ultimos N dias ate agora, ao minuto, na forma da rota", () => {
  const now = new Date("2026-09-28T20:07:42.123Z");
  assert.equal(
    summaryPath(7, now),
    "/delivery/sinapse/outcomes/summary?from=2026-09-21T20%3A07%3A00.000Z&to=2026-09-28T20%3A07%3A00.000Z",
  );
  assert.equal(
    summaryPath(1, now),
    "/delivery/sinapse/outcomes/summary?from=2026-09-27T20%3A07%3A00.000Z&to=2026-09-28T20%3A07%3A00.000Z",
  );
  assert.deepEqual([...OUTCOME_WINDOWS], [1, 7, 30]);
});

test("minutos com sinal: atraso positivo, adiantado negativo, zero sem sinal", () => {
  assert.equal(signedMinutes(180), "+3");
  assert.equal(signedMinutes(-170), "-3");
  assert.equal(signedMinutes(-20), "0");
  assert.equal(signedMinutes(0), "0");
  assert.equal(signedMinutes(29), "0");
  assert.equal(signedMinutes(31), "+1");
});

test("a banda: mediana e p90 em minutos com o numero de casos; sem caso e a frase", () => {
  assert.deepEqual(bandText({ n: 4, p50Sec: 60, p90Sec: 600 }), {
    key: "settings.sinapseOutcome.band",
    params: { p50: "+1", p90: "+10", n: 4 },
  });
  for (const empty of [
    undefined,
    { n: 0, p50Sec: null, p90Sec: null },
    { n: 2, p50Sec: null, p90Sec: 5 },
  ]) {
    assert.deepEqual(bandText(empty), {
      key: "settings.sinapseOutcome.noSample",
    });
  }
});

test("a faixa P80 e contada, nunca percentual; 0/0 e ausencia", () => {
  assert.deepEqual(p80Text({ covered: 3, total: 4, rate: 0.75 }), {
    key: "settings.sinapseOutcome.p80",
    params: { covered: 3, total: 4 },
  });
  assert.deepEqual(p80Text({ covered: 0, total: 0, rate: null }), {
    key: "settings.sinapseOutcome.p80None",
  });
});

test("as fontes da matriz na ordem do catalogo; a desconhecida vira 'sem registro'", () => {
  const band = { n: 1, p50Sec: 0, p90Sec: 0 };
  assert.deepEqual(
    matrixSources({
      arriveErrorByMatrixSource: {
        estimate: band,
        provider: band,
        algo: band,
      },
    }).map((item) => item.source),
    ["provider", "estimate", "unknown"],
  );
});
