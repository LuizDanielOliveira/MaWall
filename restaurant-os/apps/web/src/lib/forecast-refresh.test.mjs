import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  FORECAST_REFRESH_GRACE_MS,
  forecastExpiresAtMs,
  forecastIsCurrent,
  forecastRefetchDelayMs,
} from "./forecast-refresh.js";

const generatedAt = "2026-09-06T10:00:00.000Z";
const at = (offsetMs) => Date.parse(generatedAt) + offsetMs;
const MIN = 60_000;

test("o vencimento e o validUntil do servidor; sem ele, generatedAt + 10 min", () => {
  assert.equal(
    forecastExpiresAtMs({ generatedAt, validUntil: "2026-09-06T10:20:00.000Z" }),
    at(20 * MIN),
  );
  assert.equal(forecastExpiresAtMs({ generatedAt }), at(10 * MIN));
  assert.ok(Number.isNaN(forecastExpiresAtMs({ generatedAt: "ontem" })));
  assert.ok(Number.isNaN(forecastExpiresAtMs(null)));
});

test("a previsao vale ate o vencimento mais a folga, nunca antes de nascer, nunca marcada stale", () => {
  const forecast = { generatedAt };
  assert.equal(forecastIsCurrent(forecast, at(9 * MIN)), true);
  assert.equal(forecastIsCurrent(forecast, at(10 * MIN + 30_000)), true, "dentro da folga");
  assert.equal(forecastIsCurrent(forecast, at(10 * MIN + FORECAST_REFRESH_GRACE_MS)), true);
  assert.equal(forecastIsCurrent(forecast, at(11 * MIN)), false);
  assert.equal(forecastIsCurrent(forecast, at(-1_000)), false, "relogio do cliente atrasado");
  assert.equal(forecastIsCurrent({ ...forecast, freshness: "stale" }, at(MIN)), false);
  // O servidor manda: um validUntil mais longo vale mais que os 10 min fixos.
  assert.equal(
    forecastIsCurrent({ generatedAt, validUntil: "2026-09-06T10:20:00.000Z" }, at(15 * MIN)),
    true,
  );
});

test("a reconsulta cai logo depois do vencimento, com piso de 5 s e teto no intervalo antigo", () => {
  const forecast = { generatedAt };
  assert.equal(forecastRefetchDelayMs(forecast, at(0), 5 * MIN), 5 * MIN, "teto");
  assert.equal(forecastRefetchDelayMs(forecast, at(9 * MIN), 5 * MIN), MIN + 1_500);
  assert.equal(forecastRefetchDelayMs(forecast, at(10 * MIN), 5 * MIN), 5_000, "piso");
  assert.equal(forecastRefetchDelayMs(forecast, at(30 * MIN), 5 * MIN), 5_000, "ja vencida: nada de laco apertado");
  assert.equal(forecastRefetchDelayMs(undefined, at(0), 150_000), 150_000, "sem dado, intervalo de antes");
  assert.equal(forecastRefetchDelayMs({ generatedAt: "x" }, at(0), 150_000), 150_000);
});

test("as duas telas que consultam a previsao reconsultam no vencimento, e o plano de equipe segue a previsao", () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
  const brainCenter = read("../components/brain/BrainCenter.tsx");
  const salonView = read("../components/floor-map/SalonView.tsx");
  const shiftCommand = read("../components/brain/ShiftCommand.tsx");
  for (const [name, source] of [["BrainCenter", brainCenter], ["SalonView", salonView]]) {
    assert.match(
      source,
      /queryKey: \["brain", "forecast"\],[\s\S]{0,400}?refetchInterval: \(query\) =>\s*forecastRefetchDelayMs\(/u,
      `${name}: a consulta da previsao precisa reconsultar no vencimento declarado pelo servidor`,
    );
  }
  assert.match(
    shiftCommand,
    /queryKey: \["assistant", "labor-plan"\]/u,
    "a chave do plano de equipe nao muda (o roteador realtime a invalida por prefixo)",
  );
  assert.match(
    shiftCommand,
    /basedOnForecastAt[\s\S]{0,200}?invalidateQueries\(\{\s*queryKey: \["assistant", "labor-plan"\]/u,
    "um plano de equipe calculado sobre uma previsao anterior e reconsultado assim que a previsao nova chega",
  );
});
