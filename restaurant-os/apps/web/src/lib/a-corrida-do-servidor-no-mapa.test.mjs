import assert from "node:assert/strict";
import { readdir } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";
import { readFile } from "../../../../scripts/lib/read-contract-source.mjs";
import {
  filterSnapshotForRequest,
  generateDeliverySnapshot,
} from "./testing/delivery-fixtures.mjs";
import { computeRunProgress, serverRunsOf } from "./testing/server-runs.mjs";

/**
 * A CORRIDA DO SERVIDOR NO MAPA (Entregas V3 5.4) — V3-RUN06 e V3-RUN09.
 *
 * Desde o 5.4 o mapa nao agrupa nem decide: recebe `runs[]` com a identidade
 * (`id`, `stopIds`) e a referencia operacional (`progress`) que o servidor
 * calcula em `run-progress.ts`. Os cenarios aqui sao descritos por FATOS e as
 * corridas saem da MESMA funcao do servidor (transpilada, nunca copiada).
 *
 *  - RUN06: A entregue, B cancelada na rua, C ainda na rua. O plano gravado
 *    de C sai de B, e a moto nunca esteve em B: nenhum vertice de B->C entra
 *    no traco, nenhuma moto parte de B, e o trecho ate C sai de A,
 *    pontilhado e sem moto, ate o replanejamento (5.5).
 *  - RUN09: um filtro que esconde parada concluida (o painel, a lista) e o
 *    corte por visibilidade nao mudam a perna ativa nem a assinatura da moto;
 *    dois planos frescos do mesmo instantaneo (F5) sao identicos; os dois
 *    motores montam o plano do instantaneo inteiro, com `runs[]`.
 */

const dir = new URL("../components/delivery/", import.meta.url);
const read = async (rel) =>
  (await readFile(new URL(rel, dir), "utf8")).replace(/\r\n/g, "\n");
const geoSimSource = await read("geo-sim.ts");
const mapbox = await read("MapboxDeliveryMap.tsx");
const leaflet = await read("LeafletDeliveryMap.tsx");

const { outputText } = ts.transpileModule(
  geoSimSource.replace(
    'import { formatCurrency } from "../../ui/formatters";',
    "const formatCurrency = (cents) => String(cents);",
  ),
  {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ES2022,
    },
  },
);
const geoSim = await import(
  `data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`
);
const { movementStart, planRuns } = geoSim;

const T0 = Date.parse("2026-09-28T20:00:00.000Z");
const MIN = 60_000;
const at = (minutes) => new Date(T0 + minutes * MIN).toISOString();
const LOJA = { lat: -23.55, lng: -46.63 };
const A = { lat: -23.56, lng: -46.64 };
const B = { lat: -23.57, lng: -46.65 };
const C = { lat: -23.575, lng: -46.62 };
/** Perna medida, `[lng, lat]`, com um vertice do meio proprio. */
const perna = (de, para, desvio) => [
  [de.lng, de.lat],
  [(de.lng + para.lng) / 2 + desvio, (de.lat + para.lat) / 2 - desvio],
  [para.lng, para.lat],
];
const LOJA_A = perna(LOJA, A, 0.001);
const A_B = perna(A, B, 0.002);
const B_C = perna(B, C, 0.003);

function parada(over) {
  return {
    status: "DISPATCHED",
    runId: "run-1",
    courierId: "c-1",
    courierName: "Ana Paula",
    customerName: "Cliente",
    dispatchedAt: at(0),
    deliveredAt: null,
    returnedAt: null,
    arrivedAt: null,
    cancelledAt: null,
    courierReportedDeliveredAt: null,
    courierReportedReturnAt: null,
    returnGeometry: null,
    returnRouteDurationSec: null,
    returnRouteSource: null,
    routeSource: "osrm",
    attemptNo: 1,
    ...over,
  };
}

/** A corrida loja -> A -> B -> C como o despacho do 5.2 a grava. */
function corrida({ a = {}, b = {}, c = {} } = {}) {
  return [
    parada({
      id: "A",
      routeSeq: 1,
      lat: A.lat,
      lng: A.lng,
      legFromKind: "STORE",
      legFromDeliveryId: null,
      routeGeometry: LOJA_A,
      routeDurationSec: 600,
      etaMinutes: 10,
      ...a,
    }),
    parada({
      id: "B",
      routeSeq: 2,
      lat: B.lat,
      lng: B.lng,
      legFromKind: "STOP",
      legFromDeliveryId: "A",
      routeGeometry: A_B,
      routeDurationSec: 360,
      etaMinutes: 16,
      ...b,
    }),
    parada({
      id: "C",
      routeSeq: 3,
      lat: C.lat,
      lng: C.lng,
      legFromKind: "STOP",
      legFromDeliveryId: "B",
      routeGeometry: B_C,
      routeDurationSec: 300,
      etaMinutes: 21,
      returnGeometry: perna(C, LOJA, 0.004),
      returnRouteDurationSec: 540,
      returnRouteSource: "osrm",
      ...c,
    }),
  ];
}

/** A entregue as 20:07, B cancelada na rua as 20:10, C ainda na rua. */
const cancelouB = () =>
  corrida({
    a: {
      status: "DELIVERED",
      deliveredAt: at(7),
      courierReportedDeliveredAt: at(7),
    },
    b: { status: "CANCELLED", cancelledAt: at(10) },
  });

const contem = (path, ponto) =>
  path.some(([lng, lat]) => lng === ponto[0] && lat === ponto[1]);

test("V3-RUN06: cancelar B em loja->A->B->C — nenhum vertice de B->C no traco e nenhuma moto partindo de B", () => {
  const lista = cancelouB();
  const runs = serverRunsOf(lista);
  assert.equal(runs.length, 1);
  // O servidor: referencia A (20:07), proxima C, a perna gravada de C (que
  // sai de B) recusada, B removida.
  const { progress } = runs[0];
  assert.equal(progress.reference.kind, "STOP_COMPLETED");
  assert.equal(progress.reference.deliveryId, "A");
  assert.deepEqual(progress.next, { kind: "STOP", deliveryId: "C" });
  assert.equal(progress.activeLeg.geometry, null);
  assert.deepEqual(progress.activeLeg.from, { kind: "STOP", deliveryId: "A" });
  assert.ok(progress.divergence.includes("STOP_REMOVED"));

  // O painel pode ou nao trazer a cancelada na lista; o mapa e o mesmo.
  for (const [nome, entregas] of [
    ["com B na lista", lista],
    ["sem B na lista", lista.filter((d) => d.id !== "B")],
  ]) {
    const plano = planRuns(entregas, LOJA, runs);
    assert.equal(plano.runs.length, 1, nome);
    const [run] = plano.runs;
    assert.equal(run.id, "run-1", nome);
    assert.equal(plano.byDelivery.has("B"), false, `${nome}: B desenhada`);
    // Nenhum vertice de B->C, nem de A->B alem da emenda em A. (A casa de C
    // e o destino do trecho pontilhado: ela e a parada, nao a perna de B.)
    for (const vertice of B_C) {
      assert.equal(contem(run.path, vertice), false, `${nome}: ${vertice}`);
    }
    for (const vertice of B_C.slice(0, -1)) {
      for (const reta of run.straight)
        assert.equal(contem(reta, vertice), false, `${nome}: reta ${vertice}`);
    }
    for (const vertice of A_B.slice(1)) {
      assert.equal(contem(run.path, vertice), false, `${nome}: ${vertice}`);
    }
    // O que fica desenhado de rua e a perna que aconteceu: loja -> A.
    assert.deepEqual(run.path, LOJA_A, nome);
    // Ate C, so o trecho sem rua, saindo de A (a ancora do servidor).
    assert.deepEqual(
      run.straight,
      [
        [
          [A.lng, A.lat],
          [C.lng, C.lat],
        ],
      ],
      nome,
    );
    // Nenhuma moto: a perna ativa nao tem rua aceita — e nunca parte de B.
    const lider = plano.byDelivery.get("C");
    assert.equal(lider.stop.lead, true, nome);
    assert.deepEqual(lider.stop.previous, { lat: A.lat, lng: A.lng }, nome);
    assert.equal(lider.stop.motion, null, nome);
    const c = entregas.find((d) => d.id === "C");
    assert.equal(movementStart(c, lider.stop), null, `${nome}: moto em B->C`);
    for (const outra of run.stops) {
      const d = entregas.find((e) => e.id === outra.deliveryId);
      assert.equal(movementStart(d, outra), null, `${nome}: moto em ${d.id}`);
    }
  }
});

test("V3-RUN06: antes do cancelamento a mesma corrida anda em A->B — o traco muda porque o FATO mudou", () => {
  // Controle: A entregue, B e C na rua. A perna ativa e A->B, com moto.
  const lista = corrida({
    a: {
      status: "DELIVERED",
      deliveredAt: at(7),
      courierReportedDeliveredAt: at(7),
    },
  });
  const runs = serverRunsOf(lista);
  const plano = planRuns(lista, LOJA, runs);
  const [run] = plano.runs;
  const b = plano.byDelivery.get("B").stop;
  assert.equal(b.lead, true);
  assert.notEqual(b.motion, null);
  assert.equal(b.motion.startsAt, at(7));
  assert.deepEqual(b.motion.path, A_B);
  assert.ok(contem(run.path, A_B[1]), "a perna A->B esta no traco");
  // A perna B->C (futura, plano de pe) continua desenhada.
  assert.ok(contem(run.path, B_C[1]));

  // Cancelada B: o desenho muda (outra assinatura), a moto some.
  const depois = planRuns(cancelouB(), LOJA, serverRunsOf(cancelouB()));
  assert.notEqual(depois.runs[0].pathSignature, run.pathSignature);
  assert.notEqual(depois.runs[0].motionSignature, run.motionSignature);
});

test("V3-RUN09: filtro que esconde parada concluida nao muda a perna ativa nem a moto", () => {
  const snapshot = generateDeliverySnapshot("operacao", 9);
  const cheio = planRuns(snapshot.deliveries, snapshot.origin, snapshot.runs);
  const lideres = new Map();
  for (const run of cheio.runs) {
    const lead = run.stops.find((stop) => stop.lead);
    if (lead) lideres.set(run.id, lead.deliveryId);
  }
  assert.ok(lideres.size > 0);
  // O filtro mais agressivo que a tela aplica: some toda parada CONCLUIDA
  // que nao e a da vez (e as retornadas, como `includeReturned=false`).
  const semRetornadas = filterSnapshotForRequest(snapshot, false);
  const lideresIds = new Set(lideres.values());
  const filtrado = semRetornadas.deliveries.filter(
    (d) => d.status !== "DELIVERED" || lideresIds.has(d.id),
  );
  assert.ok(filtrado.length < snapshot.deliveries.length, "o filtro corta");
  const parcial = planRuns(filtrado, snapshot.origin, snapshot.runs);
  let comMoto = 0;
  for (const run of cheio.runs) {
    const outra = parcial.runs.find((r) => r.id === run.id);
    assert.ok(outra, `${run.id}: a corrida sumiu com o filtro`);
    assert.equal(outra.motionSignature, run.motionSignature, run.id);
    const lead = run.stops.find((stop) => stop.lead);
    const leadParcial = outra.stops.find((stop) => stop.lead);
    assert.equal(leadParcial?.deliveryId, lead?.deliveryId, run.id);
    assert.deepEqual(leadParcial?.motion ?? null, lead?.motion ?? null);
    if (lead?.motion) comMoto += 1;
  }
  assert.ok(comMoto > 0, "o perfil tem moto andando");
});

test("V3-RUN09: F5 — dois planos frescos do mesmo instantaneo sao identicos", () => {
  const snapshot = generateDeliverySnapshot("operacao", 9);
  const fresco = () => {
    // O que um F5 recebe: o mesmo JSON, objetos novos.
    const copia = JSON.parse(JSON.stringify(snapshot));
    return planRuns(copia.deliveries, copia.origin, copia.runs);
  };
  const um = fresco();
  const dois = fresco();
  assert.equal(um.runs.length, dois.runs.length);
  assert.equal(um.uncovered, 0);
  for (let i = 0; i < um.runs.length; i += 1) {
    assert.equal(dois.runs[i].id, um.runs[i].id);
    assert.equal(dois.runs[i].pathSignature, um.runs[i].pathSignature);
    assert.equal(dois.runs[i].motionSignature, um.runs[i].motionSignature);
    assert.deepEqual(dois.runs[i].path, um.runs[i].path);
    assert.deepEqual(dois.runs[i].stops, um.runs[i].stops);
  }
  assert.deepEqual([...dois.byDelivery.keys()], [...um.byDelivery.keys()]);
});

test("V3-RUN09: os dois motores montam o plano do instantaneo INTEIRO, com runs[] — o corte por visibilidade nao entra", () => {
  const memoDe = (fonte) =>
    fonte.match(/const runPlan = useMemo\(\s*\(\) =>[\s\S]*?\n\s*\);/)?.[0] ??
    "";
  const memoMapbox = memoDe(mapbox);
  assert.match(
    memoMapbox,
    /planRuns\(deliveries, \{ lat: originLat, lng: originLng \}, runs\)/,
  );
  assert.match(memoMapbox, /\[deliveries, originLat, originLng, runs\]/);
  const memoLeaflet = memoDe(leaflet);
  assert.match(
    memoLeaflet,
    /planRuns\(data\?\.deliveries \?\? \[\], data\?\.origin \?\? null, data\?\.runs\)/,
  );
  for (const memo of [memoMapbox, memoLeaflet]) {
    assert.ok(memo.length > 0, "o plano do motor sumiu");
    assert.doesNotMatch(memo, /viewport|bounds|visible|filter\(/i);
  }
  assert.match(memoLeaflet, /\[data\?\.deliveries, data\?\.origin, data\?\.runs\]/);
  // Um plano so por motor.
  assert.equal(mapbox.match(/planRuns\(/g).length, 1);
  assert.equal(leaflet.match(/planRuns\(/g).length, 1);
});

/* ------------------------------------------------------------------------ */
/* As fixtures de paridade (services/api/test/fixtures/run-progress)        */
/* ------------------------------------------------------------------------ */

const FIXTURES = new URL(
  "../../../../services/api/test/fixtures/run-progress/",
  import.meta.url,
);
const fixtures = await Promise.all(
  (await readdir(FIXTURES))
    .filter((name) => name.endsWith(".json"))
    .sort()
    .map(async (name) => [
      name,
      JSON.parse(await readFile(new URL(name, FIXTURES), "utf8")),
    ]),
);
const LOJA_FX = { lat: -23.55, lng: -46.63 };
const dataOf = (iso) => (iso ? new Date(iso) : null);
const desenhada = (geometry) => Array.isArray(geometry) && geometry.length >= 2;

/** A parada da fixture como o DTO do painel a entrega (`readOverview`). */
function dtoDa(stop, fixture) {
  const naRua = stop.status === "DISPATCHED";
  return {
    id: stop.id,
    code: stop.code,
    status: stop.status,
    runId: "run-fx",
    courierId: "c-1",
    courierName: "Ana Paula",
    customerName: "Cliente",
    routeSeq: stop.routeSeq,
    attemptNo: stop.attemptNo,
    lat: stop.latitude,
    lng: stop.longitude,
    dispatchedAt: stop.dispatchedAt ?? fixture.run.dispatchedAt,
    arrivedAt: stop.arrivedAt,
    deliveredAt: stop.deliveredAt,
    courierReportedDeliveredAt: stop.courierReportedDeliveredAt,
    courierReportedReturnAt: null,
    cancelledAt: stop.cancelledAt,
    returnedAt: stop.returnedAt,
    legFromKind: stop.legFromKind,
    legFromDeliveryId: stop.legFromDeliveryId,
    routeGeometry: stop.routeGeometry,
    // O servidor zera fonte e duracao da perna fora de DISPATCHED.
    routeSource: naRua ? stop.routeSource : null,
    routeDurationSec: naRua ? stop.routeDurationSec : null,
    returnGeometry: stop.returnGeometry,
    returnRouteSource: stop.returnRouteSource,
    returnRouteDurationSec: stop.returnRouteDurationSec,
    etaMinutes: null,
  };
}

test("V3-RUN09: as fixtures de paridade — a funcao do servidor transpilada aqui da a MESMA saida gravada", () => {
  assert.ok(fixtures.length >= 5, "as fixtures de paridade sumiram");
  for (const [name, fixture] of fixtures) {
    const progress = computeRunProgress({
      run: {
        ...fixture.run,
        dispatchedAt: new Date(fixture.run.dispatchedAt),
        planAppliedAt: dataOf(fixture.run.planAppliedAt),
        returnedAt: dataOf(fixture.run.returnedAt),
        courierReportedReturnAt: dataOf(fixture.run.courierReportedReturnAt),
        closedAt: dataOf(fixture.run.closedAt),
      },
      stops: fixture.stops.map(({ routeGeometry, returnGeometry, ...stop }) => ({
        ...stop,
        dispatchedAt: dataOf(stop.dispatchedAt),
        arrivedAt: dataOf(stop.arrivedAt),
        deliveredAt: dataOf(stop.deliveredAt),
        courierReportedDeliveredAt: dataOf(stop.courierReportedDeliveredAt),
        cancelledAt: dataOf(stop.cancelledAt),
        returnedAt: dataOf(stop.returnedAt),
        hasRouteGeometry: desenhada(routeGeometry),
        hasReturnGeometry: desenhada(returnGeometry),
      })),
      startPoint: null,
      planStopIds: null,
    });
    assert.deepEqual(JSON.parse(JSON.stringify(progress)), fixture.expected, name);
  }
});

test("V3-RUN09: o mapa desenha e anima exatamente o que a referencia gravada diz", () => {
  for (const [name, fixture] of fixtures) {
    const deliveries = fixture.stops.map((stop) => dtoDa(stop, fixture));
    const expected = fixture.expected;
    const run = {
      id: "run-fx",
      legacy: false,
      version: 1,
      courierId: "c-1",
      dispatchedAt: fixture.run.dispatchedAt,
      stopIds: [...fixture.stops]
        .sort((a, b) => a.routeSeq - b.routeSeq)
        .map((stop) => stop.id),
      phase: fixture.stops.some((stop) => stop.status === "DISPATCHED")
        ? "ON_ROUTE"
        : "RETURNING",
      // A saida do servidor, gravada — nao recalculada aqui.
      progress: expected,
    };
    const plano = planRuns(deliveries, LOJA_FX, [run]);
    assert.equal(plano.runs.length, 1, name);
    const [desenho] = plano.runs;
    const leg = expected.activeLeg;
    const liderEsperado =
      expected.next?.kind === "STOP"
        ? expected.next.deliveryId
        : (leg?.geometry?.deliveryId ??
          expected.returnEstimate?.fromDeliveryId ??
          expected.reference.deliveryId);
    const lider = desenho.stops.find((stop) => stop.lead);
    assert.equal(lider?.deliveryId, liderEsperado, `${name}: parada da vez`);
    // Moto so com rua medida, no plano e com duracao — e no relogio do fato.
    const anda =
      leg?.geometryQuality === "ROUTED" &&
      leg.positionState === "ON_PLAN" &&
      leg.durationSec > 0;
    const delivery = deliveries.find((d) => d.id === lider.deliveryId);
    const movement = movementStart(delivery, lider);
    assert.equal(movement !== null, anda, `${name}: moto`);
    if (anda) {
      assert.equal(movement.startedAt, leg.startsAt, `${name}: relogio`);
      assert.equal(movement.durationSec, leg.durationSec, `${name}: duracao`);
      assert.equal(movement.returning, leg.kind === "RETURN", name);
      const dono = fixture.stops.find((s) => s.id === leg.geometry.deliveryId);
      assert.deepEqual(
        lider.motion.path,
        leg.geometry.column === "return" ? dono.returnGeometry : dono.routeGeometry,
        `${name}: a moto anda na coluna que o servidor aponta`,
      );
    }
    // A perna que o servidor recusou nao entra no traco de rua.
    if (leg?.kind === "TO_STOP" && leg.geometry === null) {
      const alvo = fixture.stops.find((s) => s.id === leg.toDeliveryId);
      for (const vertice of alvo.routeGeometry.slice(0, -1))
        assert.equal(contem(desenho.path, vertice), false, `${name}: ${vertice}`);
    }
    // Removida nao e desenhada.
    for (const removida of expected.removed)
      assert.equal(plano.byDelivery.has(removida.deliveryId), false, name);
  }
});
