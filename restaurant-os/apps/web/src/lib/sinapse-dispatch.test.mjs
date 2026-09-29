import assert from "node:assert/strict";
import test from "node:test";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

/*
 * "DESPACHAR ESTA CORRIDA", A PARTE PURA (Entregas V3 8.7), CHAMADA.
 *
 *  - o corpo e EXATAMENTE o que a decisao aprovou: plano, entregador e as
 *    paradas na ordem aprovada; sem fundo digitado, sem `changeFundCents`
 *    (nunca zero inventado); sem decisao, plano, entregador ou paradas, nada;
 *  - o fundo de troco digitado vira centavos ou e recusado — nada de
 *    arredondar "12,345" nem aceitar negativo, letra ou valor acima do teto;
 *  - a fonte da perna: `straight` e linha reta (estimativa); o resto e rua;
 *  - a recusa: as com nome tem a frase delas; o conflito sob a trava vira uma
 *    linha por parada (o codigo do instantaneo no lugar do id) e o codigo que
 *    a tela nao conhece vira a linha generica, nunca some; o resto e o erro
 *    generico — e em NENHUM caso existe a queda para atribuir parada a parada.
 */
registerTsxHooks();

const {
  MAX_CHANGE_FUND_CENTS,
  dispatchRefusal,
  legSourceKey,
  parseChangeFund,
  planDispatchBody,
} = await import("../components/delivery/sinapse-dispatch.ts");
const { ApiError } = await import("./api-error.ts");

const APPROVED = {
  decisionId: "dec-1",
  planId: "plan-1",
  courierId: "courier-a",
  approvedStopIds: ["s2", "s1"],
};

test("o corpo e o que a decisao aprovou, na ordem aprovada; fundo so quando digitado", () => {
  assert.deepEqual(planDispatchBody(APPROVED, null), {
    planId: "plan-1",
    courierId: "courier-a",
    stopIds: ["s2", "s1"],
  });
  assert.deepEqual(planDispatchBody(APPROVED, 0), {
    planId: "plan-1",
    courierId: "courier-a",
    stopIds: ["s2", "s1"],
    changeFundCents: 0,
  });
  // A lista do corpo e uma copia: mexer nela nao mexe na aprovada.
  const body = planDispatchBody(APPROVED, null);
  body.stopIds.push("s9");
  assert.deepEqual(APPROVED.approvedStopIds, ["s2", "s1"]);
  for (const missing of [
    { decisionId: null },
    { planId: null },
    { courierId: null },
    { approvedStopIds: [] },
  ]) {
    assert.equal(
      planDispatchBody({ ...APPROVED, ...missing }, null),
      null,
      JSON.stringify(missing),
    );
  }
});

test("o fundo de troco: reais com ate dois decimais viram centavos; o resto e recusado", () => {
  assert.deepEqual(parseChangeFund(""), { ok: true, cents: null });
  assert.deepEqual(parseChangeFund("   "), { ok: true, cents: null });
  assert.deepEqual(parseChangeFund("50"), { ok: true, cents: 5000 });
  assert.deepEqual(parseChangeFund("50,00"), { ok: true, cents: 5000 });
  assert.deepEqual(parseChangeFund("12,5"), { ok: true, cents: 1250 });
  assert.deepEqual(parseChangeFund("12.05"), { ok: true, cents: 1205 });
  assert.deepEqual(parseChangeFund("R$ 12,50"), { ok: true, cents: 1250 });
  assert.deepEqual(parseChangeFund("0"), { ok: true, cents: 0 });
  assert.deepEqual(parseChangeFund("999999,99"), {
    ok: true,
    cents: 99_999_999,
  });
  for (const invalid of [
    "doze reais",
    "-5",
    "12,345",
    "1.000,00",
    "12,",
    ",50",
    "1e3",
    "1000000",
  ]) {
    assert.deepEqual(parseChangeFund(invalid), { ok: false }, invalid);
  }
  assert.equal(MAX_CHANGE_FUND_CENTS, 100_000_000);
});

test("a fonte da perna: `straight` e estimativa; qualquer roteirizador e rua", () => {
  assert.equal(
    legSourceKey("straight"),
    "delivery.sinapseDispatch.leg.straight",
  );
  for (const source of ["mapbox", "osrm", "cache"]) {
    assert.equal(legSourceKey(source), "delivery.sinapseDispatch.leg.street");
  }
});

const codes = { s1: "1001", s2: "1002", s3: "1003" };
const stopCode = (id) => codes[id] ?? "?";
const conflict = (body) => new ApiError("conflict", 409, body);

test("as recusas com nome: cada uma tem a frase dela", () => {
  for (const code of [
    "SINAPSE_PLAN_EXPIRED",
    "SINAPSE_MODE_NOT_ASSIST",
    "SINAPSE_PLAN_MISMATCH",
    "SINAPSE_NOT_APPLICABLE",
    "SINAPSE_ALREADY_APPLIED",
    "SINAPSE_DECISION_NOT_SHOWN",
  ]) {
    assert.deepEqual(dispatchRefusal(conflict({ code }), stopCode), {
      kind: "named",
      key: `delivery.sinapseDispatch.refusal.${code}`,
    });
  }
});

test("o conflito sob a trava: uma linha por parada, com o codigo do instantaneo; o desconhecido vira a linha generica", () => {
  const refusal = dispatchRefusal(
    conflict({
      code: "SINAPSE_APPLY_CONFLICT",
      conflicts: [
        { code: "STOP_TAKEN", stopId: "s1", current: { status: "ASSIGNED" } },
        { code: "ORDER_NOT_READY", stopId: "s2" },
        { code: "CAPACITY", current: { load: 9, limit: 6 } },
        { code: "MAX_STOPS", current: { stops: 5, maxStops: 4 } },
        {
          code: "COMPOSITION_CHANGED",
          current: { extraStopIds: ["s3", "s2", 7] },
        },
        { code: "COURIER_NOT_PRESENT" },
        { code: "ALGO_NOVO" },
        null,
        "texto",
      ],
    }),
    stopCode,
  );
  assert.deepEqual(refusal, {
    kind: "conflicts",
    lines: [
      {
        key: "delivery.sinapseDispatch.conflict.STOP_TAKEN",
        params: { code: "1001" },
      },
      {
        key: "delivery.sinapseDispatch.conflict.ORDER_NOT_READY",
        params: { code: "1002" },
      },
      {
        key: "delivery.sinapseDispatch.conflict.CAPACITY",
        params: { load: 9, limit: 6 },
      },
      {
        key: "delivery.sinapseDispatch.conflict.MAX_STOPS",
        params: { stops: 5, maxStops: 4 },
      },
      {
        key: "delivery.sinapseDispatch.conflict.COMPOSITION_CHANGED",
        params: { codes: "1003, 1002", count: 2 },
      },
      {
        key: "delivery.sinapseDispatch.conflict.COURIER_NOT_PRESENT",
        params: {},
      },
      { key: "delivery.sinapseDispatch.conflict.OTHER", params: {} },
    ],
  });
});

test("sem lista de conflitos, sem codigo ou sem resposta: o erro generico (tentar de novo)", () => {
  assert.deepEqual(
    dispatchRefusal(conflict({ code: "SINAPSE_APPLY_CONFLICT" }), stopCode),
    { kind: "generic" },
  );
  assert.deepEqual(
    dispatchRefusal(
      conflict({ code: "SINAPSE_APPLY_CONFLICT", conflicts: [] }),
      stopCode,
    ),
    { kind: "generic" },
  );
  assert.deepEqual(dispatchRefusal(new ApiError("rede", 0, null), stopCode), {
    kind: "generic",
  });
  assert.deepEqual(
    dispatchRefusal(conflict({ code: "DELIVERY_ASSIGN_RACE" }), stopCode),
    { kind: "generic" },
  );
  assert.deepEqual(dispatchRefusal(new Error("x"), stopCode), {
    kind: "generic",
  });
});
