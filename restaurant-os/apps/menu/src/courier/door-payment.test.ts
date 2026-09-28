import assert from "node:assert/strict";
import test from "node:test";

import { parseRunView, type CourierRunView } from "./api.ts";
import fixture from "./fixtures/run.json" with { type: "json" };
import { renderApp } from "./render.ts";
import { initialState, reduce, type AppState } from "./state.ts";

/*
 * A PORTA NO PORTAL (Entregas V3, incremento 4), lida no HTML como texto.
 */

const SP = "America/Sao_Paulo";
const env = () => ({ nowPerf: 1000, timeZone: SP });

/** A view da fixture com a parada ativa (`del-1042`) pagando como `payment`. */
function viewWith(payment: Record<string, unknown>): CourierRunView {
  const raw = structuredClone(fixture) as {
    run: { stops: Array<Record<string, unknown>> };
  };
  for (const stop of raw.run.stops)
    if (stop.deliveryId === "del-1042") stop.payment = payment;
  return parseRunView(raw);
}

function ready(view: CourierRunView, patch: Partial<AppState> = {}): AppState {
  return {
    ...reduce(initialState(), {
      type: "snapshot",
      view,
      receivedAt: 1000,
      generation: 0,
      startedEpoch: 0,
    }),
    ...patch,
  };
}

/** A porta como o servidor 4.2 a manda, com o estado e a base. */
function door(state: string, dueCents: number | null, method = "UNKNOWN") {
  return {
    method: state === "PAID" ? "PREPAID" : method,
    changeForCents: null,
    totalCents: dueCents,
    declared: null,
    needsDeclaration: false,
    state,
    dueCents,
    expected: method,
    allowedMethods: ["CASH", "CREDIT_MACHINE", "DEBIT_MACHINE", "PIX_EXTERNAL"],
    basis: { dueCents, state, declarationRevision: null },
    declaration: null,
    proven: { paidCents: 0, online: "NONE" },
  };
}

test("V3-PAY05: o DOM nunca diz 'Já pago' fora do estado PAID do servidor", () => {
  const cases: Array<[string, number | null, string]> = [
    ["DUE", 7000, "CASH_ON_DELIVERY"],
    ["ONLINE_PENDING", 7000, "UNKNOWN"],
    ["COURTESY", null, "COURTESY"],
    ["PARTNER", null, "PREPAID"],
    ["PARTNER", 7000, "CASH_ON_DELIVERY"],
    ["UNKNOWN", null, "UNKNOWN"],
    ["PAID", null, "PREPAID"],
  ];
  for (const [state, due, method] of cases) {
    const html = renderApp(ready(viewWith(door(state, due, method))), env());
    // A parada ativa e a unica com pagamento aberto na fixture.
    assert.equal(
      html.includes("Já pago"),
      state === "PAID",
      `${state}/${method}: "Já pago" ${state === "PAID" ? "ausente" : "presente"}`,
    );
  }
  // O Pix online nao confirmado diz o que e, com o valor a receber.
  const pendente = renderApp(
    ready(viewWith(door("ONLINE_PENDING", 7000))),
    env(),
  ).replace(/\u00a0/g, " ");
  assert.ok(pendente.includes("<b>Pagamento online não confirmado</b> · R$ 70,00"));
  // A cortesia e cortesia, nao "pago".
  assert.ok(
    renderApp(ready(viewWith(door("COURTESY", null, "COURTESY"))), env()).includes(
      "<b>Cortesia</b>",
    ),
  );
});

test("a porta do servidor 4.2 e lida inteira; campos ausentes (API anterior) viram nulo", () => {
  const nova = viewWith({
    ...door("DUE", 7000, "CASH_ON_DELIVERY"),
    allowedMethods: ["CASH", "PIX_ONLINE", "VOUCHER"],
    declaration: {
      id: "decl-1",
      revision: 2,
      outcome: "RECEIVED",
      reasonCode: null,
      parts: [{ method: "CASH", amountCents: 7000, tenderedCents: 10000 }],
      receivedCents: 7000,
      changeCents: 3000,
      at: "2026-09-28T12:00:00.000Z",
      correctable: true,
    },
  });
  const payment = nova.run.stops.find((stop) => stop.deliveryId === "del-1042")
    ?.payment;
  assert.deepEqual(
    {
      state: payment?.state,
      // So as formas de porta sobrevivem: o que nao se declara nao entra.
      allowedMethods: payment?.allowedMethods,
      basis: payment?.basis,
      declaration: payment?.declaration,
    },
    {
      state: "DUE",
      allowedMethods: ["CASH", "VOUCHER"],
      basis: { dueCents: 7000, state: "DUE", declarationRevision: null },
      declaration: {
        revision: 2,
        outcome: "RECEIVED",
        receivedCents: 7000,
        parts: [{ method: "CASH", amountCents: 7000, tenderedCents: 10000 }],
        correctable: true,
      },
    },
  );
  const antiga = parseRunView(fixture).run.stops[0]?.payment;
  assert.deepEqual(
    {
      state: antiga?.state,
      allowedMethods: antiga?.allowedMethods,
      basis: antiga?.basis,
      declaration: antiga?.declaration,
    },
    { state: null, allowedMethods: null, basis: null, declaration: null },
  );
});
