import assert from "node:assert/strict";
import test from "node:test";
import {
  overviewSourceState,
  toRemoteDataSource,
  worstOverviewState,
} from "./overview-source-state.js";

test("a fonte tem cinco estados, e 403 e veredito (forbidden), nao falha", () => {
  assert.equal(overviewSourceState({ allowed: false }), "unavailable");
  assert.equal(overviewSourceState({ allowed: true, isLoading: true }), "loading");
  assert.equal(overviewSourceState({ allowed: true, hold: true }), "loading");
  assert.equal(overviewSourceState({ allowed: true, isError: true }), "error");
  assert.equal(
    overviewSourceState({ allowed: true, isError: true, forbidden: true }),
    "forbidden",
  );
  assert.equal(overviewSourceState({ allowed: true }), "ready");
  // Perfil sem acesso vence qualquer observer: a consulta nem montou.
  assert.equal(
    overviewSourceState({ allowed: false, isError: true, forbidden: true }),
    "unavailable",
  );
});

test("entre varias fontes vence o pior estado; uma pronta nao apaga a falha da outra", () => {
  assert.equal(worstOverviewState("ready", "error"), "error");
  assert.equal(worstOverviewState("ready", "forbidden"), "forbidden");
  assert.equal(worstOverviewState("ready", "loading"), "loading");
  assert.equal(worstOverviewState("error", "forbidden"), "error");
  assert.equal(worstOverviewState("ready", "unavailable"), "ready");
  assert.equal(worstOverviewState("unavailable", "unavailable"), "unavailable");
  assert.equal(worstOverviewState("ready", "ready"), "ready");
});

test("a traducao para o kernel: unavailable entra desligada, o resto mapeia um a um", () => {
  assert.deepEqual(toRemoteDataSource("ready", 10), {
    state: "ready",
    updatedAt: 10,
    enabled: true,
  });
  assert.deepEqual(toRemoteDataSource("loading", 0), {
    state: "initial-loading",
    updatedAt: 0,
    enabled: true,
  });
  assert.equal(toRemoteDataSource("error", 1).state, "failed");
  assert.equal(toRemoteDataSource("forbidden", 1).state, "forbidden");
  assert.deepEqual(toRemoteDataSource("unavailable", undefined), {
    state: "unavailable",
    updatedAt: undefined,
    enabled: false,
  });
});
