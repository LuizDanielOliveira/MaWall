import assert from "node:assert/strict";
import test from "node:test";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

registerTsxHooks();

const {
  anchorOrder,
  countRuns,
  dockRunMatches,
  projectDockRuns,
  runOfStopIndex,
  viewOf,
} = await import("../components/delivery/delivery-dock-views.ts");

/*
 * AS TRES VISTAS SAO PROJECAO, NAO ESTADO (26/09/2026).
 *
 * O que estes testes prendem: a corrida do servidor manda quando existe; a
 * parada na rua sem corrida do servidor vira uma corrida SEM resumo (nunca com
 * zero); a vista de cada corrida nasce dos eixos do dominio; e os contadores
 * leem a mesma projecao que a lista, com a unidade.
 */

const DISPATCHED_AT = "2026-09-26T10:00:00.000Z";

function stop(id, overrides = {}) {
  return {
    id,
    version: 1,
    code: `D-${id.toUpperCase()}`,
    customerName: `Cliente ${id}`,
    phone: id === "a" ? "+55 11 98765-4321" : null,
    addressLine: `Rua ${id}`,
    neighborhood: "Centro",
    lat: -23.5,
    lng: -47.4,
    items: [],
    totalCents: 4_000,
    status: "DISPATCHED",
    courierId: "c1",
    courierName: "Joao Carlos",
    routeSeq: null,
    placedAt: DISPATCHED_AT,
    dispatchedAt: DISPATCHED_AT,
    deliveredAt: null,
    settledAt: null,
    returnedAt: null,
    arrivedAt: null,
    courierReportedDeliveredAt: null,
    courierReportedReturnAt: null,
    returnDueAt: null,
    returnLate: false,
    runId: null,
    ...overrides,
  };
}

const collect = (overrides = {}) => ({
  eligible: false,
  blockers: [],
  expectedCashCents: 0,
  cashSalesCents: 0,
  changeFundCents: 0,
  electronic: [],
  prepaidCents: 0,
  alreadySettledCents: 0,
  unknown: [],
  summaryVersion: "v1",
  ...overrides,
});

function serverRun(id, stopIds, overrides = {}) {
  return {
    id,
    legacy: false,
    version: 2,
    courierId: "c1",
    dispatchedAt: DISPATCHED_AT,
    stopIds,
    changeFundCents: 3_000,
    returnDueAt: null,
    courierReportedReturnAt: null,
    returnedAt: null,
    collectedAt: null,
    collectionReceiptId: null,
    settlementPendingReason: null,
    closedAt: null,
    phase: "ON_ROUTE",
    collect: collect(),
    ...overrides,
  };
}

test("a corrida do servidor manda: uma por moto, paradas na ordem da rua, tamanho inteiro", () => {
  const deliveries = [
    stop("b", { routeSeq: 2, runId: "run_1" }),
    stop("a", { routeSeq: 1, runId: "run_1", status: "DELIVERED", deliveredAt: DISPATCHED_AT }),
  ];
  const runs = projectDockRuns(deliveries, [serverRun("run_1", ["a", "b", "c"])]);
  assert.equal(runs.length, 1, "duas paradas da mesma moto sao UM cartao");
  const [run] = runs;
  assert.equal(run.id, "run_1");
  assert.equal(run.fallback, false);
  assert.deepEqual(run.stops.map((s) => s.id), ["a", "b"], "a ordem e a de stopIds");
  assert.equal(run.totalStops, 3, "a parada fora do recorte ainda conta no tamanho");
  assert.equal(run.resolvedStops, 1);
  assert.equal(run.leadIndex, 1, "a moto esta na primeira parada nao entregue");
  assert.equal(run.view, "onRoad");
  assert.equal(run.courierName, "Joao Carlos");
});

test("parada na rua sem corrida do servidor vira corrida SOLO sem resumo — nunca com zero, nunca reagrupada", () => {
  /*
   * DESDE O 5.4 (Entregas V3, decisao D10) o agrupamento de reserva do
   * navegador (C2) foi apagado: o servidor manda `runs[]` desde o V2, e uma
   * parada na rua que nenhuma corrida cobre aparece SOZINHA (`solo:<id>`),
   * com o contador de diagnostico do mapa — nunca juntada pelo entregador.
   * Juntar aqui seria a doca inventar uma corrida que o servidor nao tem.
   * O resto do contrato continua: sem resumo e `null`, nunca zero.
   */
  const deliveries = [
    stop("a"),
    stop("b"),
    stop("z", { courierId: "c2", courierName: "Ana", dispatchedAt: "2026-09-26T10:30:00.000Z" }),
    stop("p", { status: "PENDING", courierId: null, courierName: null, dispatchedAt: null }),
  ];
  const runs = projectDockRuns(deliveries, undefined);
  assert.equal(runs.length, 3, "tres paradas na rua sem corrida, tres solos; a pendente nao e corrida");
  const joao = runs.find((run) => run.id === "solo:a");
  assert.equal(joao.courierId, "c1");
  assert.deepEqual(joao.stops.map((s) => s.id), ["a"], "nunca reagrupada com b");
  assert.equal(joao.fallback, true);
  assert.equal(joao.legacy, true);
  assert.equal(joao.version, 0);
  assert.equal(joao.collect, null, "sem servidor nao ha resumo: null, nao zero");
  assert.equal(joao.view, "onRoad");
  // Uma corrida do servidor que cubra parte das paradas nao apaga o resto.
  const mixed = projectDockRuns(deliveries, [serverRun("run_1", ["a"])]);
  assert.deepEqual(
    mixed.map((run) => [run.id, run.stops.map((s) => s.id)]),
    [
      ["run_1", ["a"]],
      ["solo:b", ["b"]],
      ["solo:z", ["z"]],
    ],
  );
});

test("a vista nasce dos eixos do dominio: fase, elegibilidade, presenca, custodia", () => {
  const base = {
    phase: "ON_ROUTE",
    collect: collect(),
    settlementPendingReason: null,
    courierReportedReturnAt: null,
    returnLate: false,
    collectedAt: null,
  };
  assert.equal(viewOf(base), "onRoad");
  assert.equal(viewOf({ ...base, phase: "RETURNING" }), "onRoad");
  assert.equal(viewOf({ ...base, phase: "AT_STORE" }), "collect");
  assert.equal(viewOf({ ...base, collect: collect({ eligible: true }) }), "collect");
  assert.equal(viewOf({ ...base, courierReportedReturnAt: DISPATCHED_AT }), "collect");
  assert.equal(viewOf({ ...base, returnLate: true }), "collect");
  assert.equal(
    viewOf({ ...base, phase: "AT_STORE", settlementPendingReason: "CASH_REGISTER_CLOSED" }),
    "collect",
    "retorno registrado com acerto pendente FICA em Recolher",
  );
  assert.equal(viewOf({ ...base, phase: "CLOSED" }), "closed");
  // E a projecao completa respeita: fechada sai; atrasada pelo servidor entra.
  const runs = projectDockRuns(
    [stop("a", { returnLate: true }), stop("q", { courierId: "c9", courierName: "Q" })],
    [
      serverRun("run_late", ["a"], { phase: "RETURNING" }),
      serverRun("run_closed", ["q"], { phase: "CLOSED", courierId: "c9" }),
    ],
  );
  assert.deepEqual(
    runs.map((run) => [run.id, run.view]),
    [["run_late", "collect"], ["run_closed", "closed"]],
  );
});

test("os contadores dizem a unidade e leem a mesma projecao que a lista", () => {
  const runs = projectDockRuns(
    [stop("a"), stop("b"), stop("z", { courierId: "c2", courierName: "Ana" })],
    [serverRun("run_1", ["a", "b", "c"]), serverRun("run_2", ["z"], { courierId: "c2" })],
  );
  assert.deepEqual(countRuns(runs), { runs: 2, stops: 4 });
  assert.deepEqual(countRuns([]), { runs: 0, stops: 0 });
  const index = runOfStopIndex(runs);
  assert.equal(index.get("b").id, "run_1");
  assert.equal(index.get("z").id, "run_2");
  assert.equal(index.has("c"), false, "parada fora do instantaneo nao tem cartao");
});

test("a busca local casa a corrida inteira sem geocodificar: pedido, cliente, fone, entregador", () => {
  const [run] = projectDockRuns([stop("a"), stop("b")], [serverRun("run_1", ["a", "b"])]);
  assert.equal(dockRunMatches(run, "", ""), true);
  assert.equal(dockRunMatches(run, "d-b", ""), true, "codigo da segunda parada");
  assert.equal(dockRunMatches(run, "cliente a", ""), true);
  assert.equal(dockRunMatches(run, "98765", ""), true, "so os digitos do telefone");
  assert.equal(dockRunMatches(run, "joao", ""), true, "o entregador da corrida");
  assert.equal(dockRunMatches(run, "ninguem", ""), false);
  assert.equal(dockRunMatches(run, "", "c1"), true);
  assert.equal(dockRunMatches(run, "", "c2"), false);
  assert.equal(dockRunMatches(run, "", "__none"), false, "corrida sempre tem entregador");
});

test("a ancoragem congela a ordem debaixo do dedo e conta o que chegou depois", () => {
  const keyOf = (item) => item.id;
  const natural = [{ id: "new" }, { id: "a" }, { id: "b" }];
  // Sem base a lista e a natural.
  assert.deepEqual(anchorOrder(null, natural, keyOf), {
    items: natural,
    newKeys: [],
  });
  // Congelada em [b, a]: a ordem fica, o novo vai para o fim e e contado.
  assert.deepEqual(anchorOrder(["b", "a"], natural, keyOf), {
    items: [{ id: "b" }, { id: "a" }, { id: "new" }],
    newKeys: ["new"],
  });
  // O que saiu do instantaneo sai da lista sem quebrar a ancora.
  assert.deepEqual(anchorOrder(["b", "gone", "a"], natural, keyOf), {
    items: [{ id: "b" }, { id: "a" }, { id: "new" }],
    newKeys: ["new"],
  });
  // Chave repetida na base nao duplica o cartao.
  assert.deepEqual(anchorOrder(["a", "a"], [{ id: "a" }], keyOf).items, [{ id: "a" }]);
});
