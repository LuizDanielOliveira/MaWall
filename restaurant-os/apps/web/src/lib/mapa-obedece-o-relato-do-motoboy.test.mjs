import assert from "node:assert/strict";
import { readFile } from "../../../../scripts/lib/read-contract-source.mjs";
import test from "node:test";
import ts from "typescript";
import { serverRunsOf } from "./testing/server-runs.mjs";

/**
 * O MAPA OBEDECE O RELATO DO MOTOBOY — e a rota nao morre com a posicao real.
 *
 * 18/09/2026: o motoboy tocou "Cheguei" e depois "Entreguei" no celular, o
 * servidor gravou tudo e avisou o painel. Na tela do dono a moto continuou
 * rastejando rumo ao pino ate o ETA vencer, ao lado de um cartao que ja dizia
 * "entregue": duas historias sobre a mesma moto na mesma tela.
 *
 * Os testes aqui NAO leem o codigo de longe: eles EXECUTAM os trechos exatos
 * dos dois motores (a assinatura do veiculo, o calculo de `frac`, o relogio do
 * parado, o portao que decide quem fica na malha) recortados do arquivo que
 * vai para producao. Um conserto que so mudasse o comentario nao passaria.
 */

const dir = new URL("../components/delivery/", import.meta.url);
const read = async (rel) =>
  (await readFile(new URL(rel, dir), "utf8")).replace(/\r\n/g, "\n");
const geoSimSource = await read("geo-sim.ts");
const mapbox = await read("MapboxDeliveryMap.tsx");
const leaflet = await read("LeafletDeliveryMap.tsx");

/** Transpila TS e importa como modulo — o mesmo truque de map-animation.test. */
async function importarTs(source) {
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ES2022,
    },
  });
  return import(
    `data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`
  );
}

/** So o Money Core formata dinheiro; aqui ele nao entra na conta de nada. */
const geoSim = await importarTs(
  geoSimSource.replace(
    'import { formatCurrency } from "../../ui/formatters";',
    "const formatCurrency = (cents) => String(cents);",
  ),
);
const { movementStart, vehicleTagKey, MOVEMENT_HALT_TAG_KEY } = geoSim;
/*
 * Desde o 5.4 (Entregas V3) os motores recebem as corridas do SERVIDOR
 * (`runs[]`): as desta fixture saem da MESMA funcao do servidor
 * (`testing/server-runs.mjs`). E o veiculo e da CORRIDA (`placed.run.id`),
 * nao da entrega (V2-A03).
 */
const planRuns = (lista, loja) =>
  geoSim.planRuns(lista, loja, serverRunsOf(lista));

/** Recorta do arquivo real o trecho entre dois marcadores (fim incluso). */
function trecho(fonte, inicio, fim) {
  const i = fonte.indexOf(inicio);
  assert.notEqual(i, -1, `marcador nao encontrado: ${inicio}`);
  const j = fonte.indexOf(fim, i);
  assert.notEqual(j, -1, `fim nao encontrado: ${fim}`);
  return fonte.slice(i, j + fim.length);
}

/** O mesmo trecho, sem o marcador final (quando ele e so a ancora). */
function ate(fonte, inicio, fim) {
  return trecho(fonte, inicio, fim).slice(0, -fim.length);
}

function js(fragmento) {
  return ts.transpileModule(fragmento, {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText;
}

/** Compile only named probes from the two fixed local source files.
 * The existing TS module loader supplies module scope and strict semantics;
 * no Function/eval constructor or runtime/user-provided source is accepted.
 * The extracted production expressions and their behavioral assertions remain.
 */
const mapProbes = await importarTs(
  [
    "export function fracMapbox(now, simSpeed, entry) {\n" +
      `${ate(mapbox, "const elapsed = ((now - entry.dispatchedMs)", "if (!Number.isFinite(frac))")}\nreturn frac;` +
      "\n}",
    // 26/09/2026: o laco do Leaflet ganhou a guarda de fracao ilegivel (a
    // mesma do Mapbox) e o criterio de movimento passou a morar em `inMotion`.
    // A sonda recorta ate a guarda, como a do Mapbox — a fracao e a mesma
    // conta, e um `continue` fora do laco nem compilaria.
    "export function fracLeaflet(now, simSpeed, vehicle) {\n" +
      `${ate(leaflet, "const elapsed = ((now - vehicle.dispatchedMs)", "if (!Number.isFinite(fraction)) continue;")}\nreturn fraction;` +
      "\n}",
    "export function arrivalMapbox(simSpeed, entry) {\n" +
      `${ate(mapbox, "const arrivalMs =", "entry.marker.setParked(")}\nreturn arrivalMs;` +
      "\n}",
    "export function arrivalLeaflet(simSpeed, vehicle) {\n" +
      `${ate(leaflet, "const arrivalMs =", "setVehicleParked(")}\nreturn arrivalMs;` +
      "\n}",
    "export function assinaturaMapbox(deliveryId, movement, color, vehName, d, geometrySignature, stateLabel, placed, t, runId) {\n" +
      `${trecho(mapbox, "const vehicleSignature = [", '].join(":");')}\nreturn vehicleSignature;` +
      "\n}",
    "export function assinaturaLeaflet(d, placed, path, returning, movementStartedAt, durationSec, color, vehName, stateLabel, routeGeometrySignature) {\n" +
      `${trecho(leaflet, "const vehicleSignature = [", '].join(":");')}\nreturn vehicleSignature;` +
      "\n}",
    "export function portaoMapbox(movementStart, runPlan, liveCourierIds, d, deliveryId, desiredVehicleIds) {\n" +
      `${trecho(mapbox, "const placed = runPlan.byDelivery.get(deliveryId) ?? null;", "desiredVehicleIds.add(placed.run.id);")}\n}\nreturn desiredVehicleIds;` +
      "\n}",
    "export function portaoLeaflet(movementStart, runPlan, liveCourierIds, d, desiredVehicleIds) {\n" +
      `${trecho(leaflet, "const placed = runPlan.byDelivery.get(d.id) ?? null;", "desiredVehicleIds.add(placed.run.id);")}\n}\nreturn desiredVehicleIds;` +
      "\n}",
    "export function limpeza(vehicles, desiredVehicleIds, removeVehicleEntry, map, setVehicleEpoch) {\n" +
      `let routesChanged = false;\nlet vehiclesChanged = false;\n${ate(
        mapbox,
        "for (const [id, entry] of vehicles.current) {\n          if (desiredVehicleIds.has(id)) continue;",
        "if (vehiclesChanged) setVehicleEpoch(",
      )}\nreturn { routesChanged, vehiclesChanged };` +
      "\n}",
    "export function setVehicleLive(setVehicleMoving, setVehicleParked) {\n" +
      `${js(trecho(leaflet, "function setVehicleLive(", "\n}\n"))}\nreturn setVehicleLive;` +
      "\n}",
  ].join("\n"),
);

const T0 = Date.parse("2026-09-18T12:16:00.000Z");
const MIN = 60_000;
const ROTA = [
  [-46.63, -23.55],
  [-46.64, -23.56],
  [-46.65, -23.57],
];
/*
 * A VOLTA TEM LINHA PROPRIA desde 19/09/2026. `routeGeometry` virou a PERNA
 * (parada anterior -> esta parada), e o inverso de uma perna nao e o caminho
 * de casa: e o caminho da casa do cliente ANTERIOR. Por isso a fixture do
 * retorno carrega `returnGeometry`, e por isso existe o caso sem ela.
 */
const VOLTA = [
  [-46.65, -23.57],
  [-46.64, -23.555],
  [-46.63, -23.55],
];
const LOJA = { lat: -23.55, lng: -46.63 };

function entrega(over = {}) {
  return {
    id: "d-1",
    status: "DISPATCHED",
    dispatchedAt: new Date(T0).toISOString(),
    deliveredAt: null,
    returnedAt: null,
    arrivedAt: null,
    courierReportedDeliveredAt: null,
    courierReportedReturnAt: null,
    routeGeometry: ROTA,
    returnGeometry: null,
    routeDurationSec: 900,
    returnRouteDurationSec: null,
    routeSeq: 1,
    lat: -23.57,
    lng: -46.65,
    etaMinutes: 15,
    courierId: "c-1",
    courierName: "Ana Paula",
    customerName: "Dona Rita",
    ...over,
  };
}

/** A parada desta entrega dentro da corrida REAL montada pelo geo-sim. */
function paradaDe(...entregas) {
  const plano = planRuns(entregas, LOJA);
  return (id) => plano.byDelivery.get(id) ?? null;
}

// ---------------------------------------------------------------------------
// CONSERTO 3 — o relato PARA a moto.
// ---------------------------------------------------------------------------

test("movementStart devolve o carimbo que parou a moto, e nao so o ETA", () => {
  // A caminho, sem relato nenhum: quem manda e o tempo prometido.
  const aCaminho = movementStart(entrega());
  assert.equal(aCaminho.haltAt, null);
  assert.equal(aCaminho.haltReason, null);
  assert.equal(aCaminho.durationSec, 900);

  // "Cheguei" (arrivedAt): ela parou na porta, o ETA nao importa mais.
  const chegou = new Date(T0 + 4 * MIN).toISOString();
  const naPorta = movementStart(entrega({ arrivedAt: chegou }));
  assert.equal(naPorta.haltAt, chegou);
  assert.equal(naPorta.haltReason, "arrived");

  // "Entreguei" (courierReportedDeliveredAt), com o status ainda DISPATCHED:
  // a baixa continua sendo do operador, mas a moto ja nao anda.
  const entregou = new Date(T0 + 10 * MIN).toISOString();
  const relatou = movementStart(
    entrega({ courierReportedDeliveredAt: entregou }),
  );
  assert.equal(relatou.haltAt, entregou);
  assert.equal(relatou.haltReason, "reportedDelivered");

  // Com os dois: parou no MAIS CEDO (foi ali que deixou de andar) e o cracha
  // diz o fato mais forte (quem entregou espera o restaurante confirmar).
  const ambos = movementStart(
    entrega({ arrivedAt: chegou, courierReportedDeliveredAt: entregou }),
  );
  assert.equal(ambos.haltAt, chegou);
  assert.equal(ambos.haltReason, "reportedDelivered");

  // Na VOLTA quem para a moto e "Voltei" — e a volta so existe com a LINHA
  // da volta (`returnGeometry`), que e o que o servidor manda na ultima
  // parada da corrida.
  const voltou = new Date(T0 + 20 * MIN).toISOString();
  const voltando = {
    status: "DELIVERED",
    deliveredAt: new Date(T0 + 12 * MIN).toISOString(),
    returnGeometry: VOLTA,
    returnRouteDurationSec: 600,
  };
  const naVolta = movementStart(
    entrega({ ...voltando, courierReportedReturnAt: voltou }),
  );
  assert.equal(naVolta.returning, true);
  assert.equal(naVolta.haltAt, voltou);
  assert.equal(naVolta.haltReason, "reportedReturn");
  assert.equal(naVolta.durationSec, 600);

  /*
   * REANCORADO em 19/09/2026 — SEM `returnGeometry` NAO HA VOLTA.
   *
   * Antes daqui os dois motores invertiam a geometria da entrega para animar
   * o retorno (`routePoints.reverse()`). Com pernas isso manda a moto para a
   * casa do cliente ANTERIOR: o inverso de "p1 -> p2" e "p2 -> p1", e nao o
   * caminho da loja. Sem a linha da volta o sistema DIZ que nao sabe — nao
   * ha moto voltando — e a baixa continua visivel no painel.
   */
  const semLinhaDeVolta = movementStart(
    entrega({
      status: "DELIVERED",
      deliveredAt: new Date(T0 + 12 * MIN).toISOString(),
    }),
  );
  assert.equal(
    semLinhaDeVolta,
    null,
    "a volta voltou a nascer da geometria da entrega invertida",
  );

  /*
   * A animacao da VOLTA continua nascendo SO de `deliveredAt`, o clique do
   * operador: enquanto ele nao fechou, aquela parada ainda pode mudar, e
   * desenhar a moto voltando apagaria o unico sinal de que falta acao dele.
   * "Entreguei" sem baixa nao gera retorno nenhum — gera uma moto parada.
   */
  const semBaixa = movementStart(
    entrega({ courierReportedDeliveredAt: entregou }),
  );
  assert.equal(semBaixa.returning, false);
});

test("o cracha da moto parada sai de chave i18n, nos dois motores", () => {
  assert.deepEqual(MOVEMENT_HALT_TAG_KEY, {
    arrived: "delivery.map.tagArrived",
    reportedDelivered: "delivery.map.tagReportedDelivered",
    reportedReturn: "delivery.map.tagReportedReturn",
  });
  const andando = vehicleTagKey(movementStart(entrega()));
  assert.equal(andando, "delivery.map.tagDelivery");
  assert.equal(
    vehicleTagKey(
      movementStart(
        entrega({
          courierReportedDeliveredAt: new Date(T0 + MIN).toISOString(),
        }),
      ),
    ),
    "delivery.map.tagReportedDelivered",
  );
  assert.equal(
    vehicleTagKey(
      movementStart(entrega({ arrivedAt: new Date(T0 + MIN).toISOString() })),
    ),
    "delivery.map.tagArrived",
  );
  // Nenhum motor escolhe palavra: os dois leem a chave do geo-sim e passam
  // por t(). Texto cru em marcador seria texto que nao vira ingles.
  for (const fonte of [mapbox, leaflet]) {
    assert.match(fonte, /const stateLabel = t\(vehicleTagKey\(movement\)\);/);
  }
  assert.doesNotMatch(
    mapbox,
    /movement\.returning\s*\?\s*t\("delivery\.map\.tagReturn"\)/,
  );
});

test("com o carimbo do motoboy a fracao do percurso e 1 nos dois motores", () => {
  // O caso do dono: ETA de 15 min, relato de "entreguei" aos 10, tela a olhar
  // o mapa aos 11. Sem o conserto a moto estaria em 73% do caminho.
  const agora = T0 + 11 * MIN;

  const fracMapbox = mapProbes.fracMapbox;
  const entryBase = {
    dispatchedMs: T0,
    durationSec: 900,
    haltMs: null,
    total: 1200,
  };
  assert.ok(Math.abs(fracMapbox(agora, 1, entryBase) - 11 / 15) < 1e-9);
  assert.equal(
    fracMapbox(agora, 1, { ...entryBase, haltMs: T0 + 10 * MIN }),
    1,
  );

  const fracLeaflet = mapProbes.fracLeaflet;
  assert.ok(Math.abs(fracLeaflet(agora, 1, entryBase) - 11 / 15) < 1e-9);
  assert.equal(
    fracLeaflet(agora, 1, { ...entryBase, haltMs: T0 + 10 * MIN }),
    1,
  );
});

test("o halo de parado conta desde o carimbo, nao desde o ETA", () => {
  const agora = T0 + 20 * MIN;
  const parou = T0 + 10 * MIN;

  const arrivalMapbox = mapProbes.arrivalMapbox;
  assert.equal(
    arrivalMapbox(1, { dispatchedMs: T0, durationSec: 900, haltMs: parou }),
    parou,
  );
  // Sem carimbo, o relogio simulado de chegada de sempre (15 min de ETA).
  assert.equal(
    arrivalMapbox(1, { dispatchedMs: T0, durationSec: 900, haltMs: null }),
    T0 + 15 * MIN,
  );

  const arrivalLeaflet = mapProbes.arrivalLeaflet;
  assert.equal(
    arrivalLeaflet(1, { dispatchedMs: T0, durationSec: 900, haltMs: parou }),
    parou,
  );
  assert.equal(
    arrivalLeaflet(1, { dispatchedMs: T0, durationSec: 900, haltMs: null }),
    T0 + 15 * MIN,
  );
  // A moto ja esta ha 10 min na porta: a folha desconta isso do minuto de
  // espera do halo em vez de recomecar a contagem.
  assert.equal(agora - parou, 10 * MIN);
});

test("a assinatura do veiculo muda quando SO o carimbo do relato muda", () => {
  /*
   * ESTE e o teste que pega o defeito de verdade. Sem os carimbos na
   * assinatura, o snapshot em que so o relato mudou casa com a assinatura
   * anterior e cai no `continue` do reconcile: `haltMs` nunca chega ao
   * veiculo, e a moto so congela no proximo snapshot que mude outra coisa.
   * O conserto pareceria funcionar no teste e falharia na rua.
   */
  const t = (chave) => `#${chave}`;
  const assinaturaMapbox = mapProbes.assinaturaMapbox;
  const assinaturaLeaflet = mapProbes.assinaturaLeaflet;
  const geometria = () => "-46.63,-23.55;-46.64,-23.56;-46.65,-23.57";

  const assinar = (d) => {
    const placed = paradaDe(d)(d.id);
    assert.notEqual(placed, null, "a entrega saiu da corrida");
    const movement = movementStart(d, placed.stop);
    assert.notEqual(movement, null);
    const stateLabel = t(vehicleTagKey(movement));
    const path = movement.returning ? placed.stop.returnLeg : placed.stop.leg;
    return [
      assinaturaMapbox(
        d.id,
        movement,
        "#2458b8",
        "MOTO",
        d,
        `${movement.returning}:${geometria(d)}`,
        stateLabel,
        placed,
        t,
        placed.run.id,
      ),
      assinaturaLeaflet(
        d,
        placed,
        path,
        movement.returning,
        movement.startedAt,
        movement.durationSec,
        "#2458b8",
        "MOTO",
        stateLabel,
        geometria,
      ),
    ];
  };

  const [mbxBase, lfBase] = assinar(entrega());
  const [mbxChegou, lfChegou] = assinar(
    entrega({ arrivedAt: new Date(T0 + 4 * MIN).toISOString() }),
  );
  /*
   * "Entreguei" desde 19/09/2026 E a entrega: o relato grava `DELIVERED`,
   * `deliveredAt` e `courierReportedDeliveredAt` no mesmo CAS
   * (`courier-link.service.ts`), e o estado "DISPATCHED com relato" que este
   * caso usava ate o 5.4 o servidor nao produz mais. Na corrida do servidor
   * (5.4) o relato fecha a perna e a moto passa para a volta — a assinatura
   * tem de mudar com ele, que e o que este caso guarda.
   */
  const [mbxEntregou, lfEntregou] = assinar(
    entrega({
      status: "DELIVERED",
      arrivedAt: new Date(T0 + 4 * MIN).toISOString(),
      deliveredAt: new Date(T0 + 10 * MIN).toISOString(),
      courierReportedDeliveredAt: new Date(T0 + 10 * MIN).toISOString(),
      returnGeometry: VOLTA,
      returnRouteDurationSec: 600,
    }),
  );
  assert.notEqual(mbxBase, mbxChegou, 'Mapbox ignora o "Cheguei"');
  assert.notEqual(mbxChegou, mbxEntregou, 'Mapbox ignora o "Entreguei"');
  assert.notEqual(lfBase, lfChegou, 'Leaflet ignora o "Cheguei"');
  assert.notEqual(lfChegou, lfEntregou, 'Leaflet ignora o "Entreguei"');

  // Na volta, o mesmo: so o "Voltei" muda entre os dois snapshots. A volta
  // so existe com `returnGeometry` — ver o contrato la em cima.
  const voltando = {
    status: "DELIVERED",
    deliveredAt: new Date(T0 + 12 * MIN).toISOString(),
    returnGeometry: VOLTA,
    returnRouteDurationSec: 600,
  };
  const [mbxVolta, lfVolta] = assinar(entrega(voltando));
  const [mbxVoltou, lfVoltou] = assinar(
    entrega({
      ...voltando,
      courierReportedReturnAt: new Date(T0 + 20 * MIN).toISOString(),
    }),
  );
  assert.notEqual(mbxVolta, mbxVoltou, 'Mapbox ignora o "Voltei"');
  assert.notEqual(lfVolta, lfVoltou, 'Leaflet ignora o "Voltei"');
});

// ---------------------------------------------------------------------------
// CONSERTO 4 — compartilhar posicao real nao pode apagar a rota.
// ---------------------------------------------------------------------------

test("a entrega com posicao real continua na malha: a rota nao sai do mapa", () => {
  const comLive = entrega();
  const liveCourierIds = new Set([comLive.courierId]);

  const runPlan = planRuns([comLive], LOJA);
  // A chave da malha e a CORRIDA: uma moto por corrida (V2-A03).
  const corridaId = runPlan.byDelivery.get(comLive.id).run.id;
  const portaoMapbox = mapProbes.portaoMapbox;
  const desejadosMapbox = portaoMapbox(
    movementStart,
    runPlan,
    liveCourierIds,
    comLive,
    comLive.id,
    new Set(),
  );
  assert.ok(
    desejadosMapbox.has(corridaId),
    "Mapbox: a entrega saiu da malha por causa da posicao ao vivo",
  );

  const portaoLeaflet = mapProbes.portaoLeaflet;
  const desejadosLeaflet = portaoLeaflet(
    movementStart,
    runPlan,
    liveCourierIds,
    comLive,
    new Set(),
  );
  assert.ok(
    desejadosLeaflet.has(corridaId),
    "Leaflet: a entrega saiu da malha por causa da posicao ao vivo",
  );

  /*
   * E porque ela fica na malha, o laco de limpeza do Mapbox nao a destroi:
   * era ele (removeLayer + removeSource, e a `routesCollection` remontada a
   * partir da colecao de veiculos) que apagava a linha inteira do OSRM.
   */
  const limpeza = mapProbes.limpeza;
  const destruidos = [];
  const entradaViva = { live: true, baseSourceId: `rd-veh-${corridaId}-base` };
  const vehicles = { current: new Map([[corridaId, entradaViva]]) };
  limpeza(
    vehicles,
    desejadosMapbox,
    (_map, entry) => destruidos.push(entry),
    {},
    () => {},
  );
  assert.deepEqual(destruidos, [], "a rota real foi destruida pela limpeza");
  assert.equal(vehicles.current.get(corridaId), entradaViva);
});

test("ao vivo tira o MARCADOR simulado da camada e deixa as polilinhas de pe", () => {
  const setVehicleLive = mapProbes.setVehicleLive(
    (vehicle, moving) => {
      vehicle.moving = moving;
    },
    (vehicle, parkedForMs) => {
      vehicle.parked = parkedForMs !== null;
    },
  );

  const camada = {
    dentro: new Set(),
    removeLayer(alvo) {
      this.dentro.delete(alvo);
    },
  };
  const escritas = { traveled: null, remaining: null };
  const pts = [
    [-23.55, -46.63],
    [-23.56, -46.64],
    [-23.57, -46.65],
  ];
  const marker = {
    addTo(layer) {
      layer.dentro.add(this);
      return this;
    },
    getElement() {
      return null;
    },
  };
  const halo = { id: "halo" };
  const traveled = {
    setLatLngs(next) {
      escritas.traveled = next;
    },
  };
  const remaining = {
    setLatLngs(next) {
      escritas.remaining = next;
    },
  };
  const vehicle = {
    live: false,
    moving: true,
    parked: false,
    pts,
    halo,
    marker,
    traveled,
    remaining,
    lastIdx: 2,
    lastFraction: 0.7,
    root: null,
    element: null,
  };
  camada.dentro.add(halo);
  camada.dentro.add(traveled);
  camada.dentro.add(remaining);
  camada.dentro.add(marker);

  setVehicleLive(camada, vehicle, true);
  assert.equal(vehicle.live, true);
  assert.equal(vehicle.moving, false);
  assert.ok(
    !camada.dentro.has(marker),
    "o marcador simulado continuou na tela",
  );
  // As TRES polilinhas da rota continuam na camada — e o trilho volta inteiro
  // ao "por percorrer": progresso simulado sobre posicao real seria a terceira
  // historia sobre a mesma moto.
  for (const forma of [halo, traveled, remaining]) {
    assert.ok(camada.dentro.has(forma), "a rota saiu da camada com o marcador");
  }
  assert.deepEqual(escritas.traveled, [pts[0]]);
  assert.deepEqual(escritas.remaining, pts);
  assert.equal(vehicle.lastFraction, -1);

  // A posicao real envelheceu: o marcador volta, e a rota nunca piscou.
  setVehicleLive(camada, vehicle, false);
  assert.equal(vehicle.live, false);
  assert.ok(camada.dentro.has(marker), "o marcador simulado nao voltou");
  for (const forma of [halo, traveled, remaining]) {
    assert.ok(camada.dentro.has(forma));
  }
});

test("o ramo ao vivo do laco do Mapbox nao encosta em source nem em layer", () => {
  const ramo = trecho(mapbox, "if (entry.live) {", "continue;\n            }");
  assert.match(ramo, /entry\.marker\.hide\(\)/);
  assert.match(ramo, /"line-trim-offset",\s*\[0, 1\]/);
  assert.doesNotMatch(
    ramo,
    /removeLayer|removeSource|removeVehicleEntry|addSource|addLayer/,
    "o ciclo de vida da ROTA voltou a depender do marcador simulado",
  );
});
