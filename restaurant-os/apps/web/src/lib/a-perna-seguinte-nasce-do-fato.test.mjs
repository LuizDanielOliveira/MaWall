import assert from "node:assert/strict";
import { readFile } from "../../../../scripts/lib/read-contract-source.mjs";
import test from "node:test";
import ts from "typescript";

/**
 * A PERNA SEGUINTE NASCE DO FATO, NAO DO PLANO.
 *
 * O relato do dono (26/09/2026): com duas entregas na mesma corrida, o motoboy
 * toca "Entreguei" na primeira casa e a moto simulada NAO segue de A para B.
 * Ela so passa a andar depois — na pratica, quando o relogio PLANEJADO da
 * perna B chega, ou quando o operador da a baixa e o tablet recarrega tudo.
 *
 * A CAUSA, executavel aqui: `movementStart` ancorava a perna k>1 em
 * `saida da loja + soma das pernas anteriores` (`stop.offsetSec`). O toque do
 * motoboy em A grava `deliveredAt`/`courierReportedDeliveredAt` no servidor,
 * mas esse fato nao entrava no relogio de B:
 *
 *   - A entregue ANTES do previsto: a moto de B ficava parada na porta de A
 *     ate o horario planejado — e com `simSpeed` > 1 o atraso e ainda maior,
 *     porque o offset planejado nao era escalado pela velocidade da simulacao;
 *   - A entregue DEPOIS do previsto: a moto de B ja aparecia adiantada, ou
 *     "chegada", numa perna que ainda nem tinha comecado.
 *
 * O CONTRATO: a perna k>1 comeca no instante ACEITO PELO SERVIDOR em que a
 * parada anterior foi concluida (o mais cedo entre `deliveredAt` e
 * `courierReportedDeliveredAt`). A promessa original ao cliente nao muda —
 * `simulationArrived` continua medindo contra `etaMinutes` desde a loja.
 *
 * Os testes executam o geo-sim de producao e os trechos de `frac` dos dois
 * motores, recortados dos arquivos reais — a mesma tecnica de
 * `mapa-obedece-o-relato-do-motoboy.test.mjs`.
 */

const dir = new URL("../components/delivery/", import.meta.url);
const read = async (rel) =>
  (await readFile(new URL(rel, dir), "utf8")).replace(/\r\n/g, "\n");
const geoSimSource = await read("geo-sim.ts");
const mapbox = await read("MapboxDeliveryMap.tsx");
const leaflet = await read("LeafletDeliveryMap.tsx");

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

const geoSim = await importarTs(
  geoSimSource.replace(
    'import { formatCurrency } from "../../ui/formatters";',
    "const formatCurrency = (cents) => String(cents);",
  ),
);
const { movementStart, planRuns, simulationArrived, leadIndexOf } = geoSim;

function trecho(fonte, inicio, fim) {
  const i = fonte.indexOf(inicio);
  assert.notEqual(i, -1, `marcador nao encontrado: ${inicio}`);
  const j = fonte.indexOf(fim, i);
  assert.notEqual(j, -1, `fim nao encontrado: ${fim}`);
  return fonte.slice(i, j + fim.length);
}
function ate(fonte, inicio, fim) {
  return trecho(fonte, inicio, fim).slice(0, -fim.length);
}

/** Os calculos de `frac` dos dois motores, recortados do arquivo real. */
const motores = await importarTs(
  [
    "export function fracMapbox(now, simSpeed, entry) {\n" +
      `${ate(mapbox, "const elapsed = ((now - entry.dispatchedMs)", "if (!Number.isFinite(frac))")}\nreturn frac;` +
      "\n}",
    "export function fracLeaflet(now, simSpeed, vehicle) {\n" +
      `let moving = false;\n${trecho(leaflet, "const elapsed = ((now - vehicle.dispatchedMs)", "moving ||= fraction < 1;")}\nreturn fraction;` +
      "\n}",
  ].join("\n"),
);

const MIN = 60_000;
/** Saida da loja: 20:00. */
const SAIDA = Date.parse("2026-09-26T20:00:00.000Z");
const iso = (ms) => new Date(ms).toISOString();

const LOJA = { lat: -23.55, lng: -46.63 };
/** loja -> A: 10 minutos medidos. */
const PERNA_A = [
  [-46.63, -23.55],
  [-46.635, -23.555],
  [-46.64, -23.56],
];
/** A -> B: 6 minutos medidos. */
const PERNA_B = [
  [-46.64, -23.56],
  [-46.645, -23.565],
  [-46.65, -23.57],
];
/** B -> C: 5 minutos medidos. */
const PERNA_C = [
  [-46.65, -23.57],
  [-46.655, -23.575],
  [-46.66, -23.58],
];
/** A volta da ULTIMA parada: 8 minutos medidos. */
const VOLTA = [
  [-46.65, -23.57],
  [-46.64, -23.56],
  [-46.63, -23.55],
];

function parada(over) {
  return {
    status: "DISPATCHED",
    dispatchedAt: iso(SAIDA),
    deliveredAt: null,
    settledAt: null,
    returnedAt: null,
    arrivedAt: null,
    courierReportedDeliveredAt: null,
    courierReportedReturnAt: null,
    returnGeometry: null,
    returnRouteDurationSec: null,
    routeSource: "mapbox",
    courierId: "c-1",
    courierName: "Ana Paula",
    ...over,
  };
}

/** Corrida de duas paradas, A ja entregue pelo motoboy em `entregueEm`. */
function corridaAB(entregueEm, overB = {}) {
  const A = parada({
    id: "A",
    routeSeq: 1,
    lat: -23.56,
    lng: -46.64,
    routeGeometry: PERNA_A,
    // O servidor manda `routeDurationSec` nulo para quem ja nao esta
    // DISPATCHED: a perna de A nao pode ser o que decide o relogio de B.
    routeDurationSec: null,
    etaMinutes: 10,
    customerName: "Cliente A",
    status: "DELIVERED",
    deliveredAt: iso(entregueEm),
    arrivedAt: iso(entregueEm),
    courierReportedDeliveredAt: iso(entregueEm),
  });
  const B = parada({
    id: "B",
    routeSeq: 2,
    lat: -23.57,
    lng: -46.65,
    routeGeometry: PERNA_B,
    routeDurationSec: 360,
    etaMinutes: 16,
    customerName: "Cliente B",
    returnGeometry: VOLTA,
    returnRouteDurationSec: 480,
    ...overB,
  });
  return { A, B, lista: [A, B] };
}

function movimentoDe(lista, id) {
  const plano = planRuns(lista, LOJA);
  const posto = plano.byDelivery.get(id);
  assert.ok(posto, `a parada ${id} nao entrou na corrida`);
  return { movimento: movementStart(lista.find((d) => d.id === id), posto.stop), posto };
}

// ---------------------------------------------------------------------------
// A01/A02 — a perna B comeca quando A foi ENTREGUE, nao quando estava previsto.
// ---------------------------------------------------------------------------

test("A entregue ANTES do previsto: B parte as 20:07, sem esperar as 20:10 do plano", () => {
  const { lista } = corridaAB(SAIDA + 7 * MIN);
  const { movimento, posto } = movimentoDe(lista, "B");
  assert.ok(movimento, "B e a parada da vez e precisa ter moto");
  assert.equal(posto.stop.lead, true);
  assert.equal(movimento.returning, false);
  assert.equal(
    movimento.startedAt,
    iso(SAIDA + 7 * MIN),
    "a perna B ancorou no relogio planejado (saida + perna A) em vez do fato aceito",
  );
  assert.equal(movimento.durationSec, 360);
  // A promessa ao cliente continua sendo contada DA LOJA: o offset e a
  // distancia REAL entre a saida e o fato, para `simulationArrived` medir o
  // `etaMinutes` cumulativo contra o mesmo relogio de sempre.
  assert.equal(
    Date.parse(movimento.startedAt) - movimento.offsetSec * 1000,
    SAIDA,
    "startedAt - offsetSec deve continuar sendo a saida da loja",
  );
  // As 20:10 (3 min depois do fato) a moto esta no MEIO da perna de 6 min
  // nos dois motores — e nao parada em A esperando o plano.
  const entrada = {
    dispatchedMs: Date.parse(movimento.startedAt),
    durationSec: movimento.durationSec,
    haltMs: null,
  };
  const agora = SAIDA + 10 * MIN;
  assert.ok(Math.abs(motores.fracMapbox(agora, 1, entrada) - 0.5) < 1e-9);
  assert.ok(Math.abs(motores.fracLeaflet(agora, 1, entrada) - 0.5) < 1e-9);
});

test("A entregue DEPOIS do previsto: B parte as 20:18 e nao aparece adiantada nem chegada", () => {
  const { lista } = corridaAB(SAIDA + 18 * MIN);
  const { movimento } = movimentoDe(lista, "B");
  assert.ok(movimento);
  assert.equal(movimento.startedAt, iso(SAIDA + 18 * MIN));
  const entrada = {
    dispatchedMs: Date.parse(movimento.startedAt),
    durationSec: movimento.durationSec,
    haltMs: null,
  };
  // Trinta segundos depois do fato: a moto acabou de sair de A.
  const agora = SAIDA + 18 * MIN + 30_000;
  const esperado = 30 / 360;
  assert.ok(Math.abs(motores.fracMapbox(agora, 1, entrada) - esperado) < 1e-9);
  assert.ok(Math.abs(motores.fracLeaflet(agora, 1, entrada) - esperado) < 1e-9);
  // E o cronometro da PROMESSA (16 min desde a loja) ja venceu — a moto anda,
  // o cartao diz "passou da hora". As duas leituras convivem porque medem
  // relogios diferentes.
  const plano = planRuns(lista, LOJA);
  assert.equal(
    simulationArrived(lista[1], agora, 1, plano.byDelivery.get("B").stop),
    true,
  );
});

test("simSpeed acelera a perna B a partir do FATO, sem esperar um offset planejado em tempo real", () => {
  const { lista } = corridaAB(SAIDA + 7 * MIN);
  const { movimento } = movimentoDe(lista, "B");
  const entrada = {
    dispatchedMs: Date.parse(movimento.startedAt),
    durationSec: movimento.durationSec,
    haltMs: null,
  };
  // Velocidade 10x: 18 s reais depois do fato a moto esta na metade.
  const agora = SAIDA + 7 * MIN + 18_000;
  assert.ok(Math.abs(motores.fracMapbox(agora, 10, entrada) - 0.5) < 1e-9);
  assert.ok(Math.abs(motores.fracLeaflet(agora, 10, entrada) - 0.5) < 1e-9);
});

// ---------------------------------------------------------------------------
// A03 — tres paradas: cada perna nasce do fato da anterior; uma moto so.
// ---------------------------------------------------------------------------

test("tres paradas: C parte do fato de B; so uma parada carrega a moto", () => {
  const { A, B } = corridaAB(SAIDA + 7 * MIN, {
    status: "DELIVERED",
    deliveredAt: iso(SAIDA + 14 * MIN),
    courierReportedDeliveredAt: iso(SAIDA + 14 * MIN),
    // B deixou de ser a ultima: a volta e de C.
    returnGeometry: null,
    returnRouteDurationSec: null,
    routeDurationSec: null,
  });
  const C = parada({
    id: "C",
    routeSeq: 3,
    lat: -23.58,
    lng: -46.66,
    routeGeometry: PERNA_C,
    routeDurationSec: 300,
    etaMinutes: 21,
    customerName: "Cliente C",
    returnGeometry: VOLTA,
    returnRouteDurationSec: 480,
  });
  const lista = [A, B, C];
  const plano = planRuns(lista, LOJA);
  assert.equal(plano.runs.length, 1, "uma pessoa, uma corrida");
  assert.equal(leadIndexOf(lista), 2);
  const motos = lista
    .map((d) => movementStart(d, plano.byDelivery.get(d.id).stop))
    .filter(Boolean);
  assert.equal(motos.length, 1, "uma entidade movel por entregador");
  assert.equal(motos[0].startedAt, iso(SAIDA + 14 * MIN));
  assert.equal(motos[0].durationSec, 300);
  assert.equal(
    Date.parse(motos[0].startedAt) - motos[0].offsetSec * 1000,
    SAIDA,
  );
});

// ---------------------------------------------------------------------------
// A05 — a ultima entrega inicia a VOLTA, sem baixa financeira.
// ---------------------------------------------------------------------------

test("B entregue pelo motoboy (sem settledAt): a volta estimada nasce as 20:25", () => {
  const { lista } = corridaAB(SAIDA + 7 * MIN, {
    status: "DELIVERED",
    deliveredAt: iso(SAIDA + 25 * MIN),
    courierReportedDeliveredAt: iso(SAIDA + 25 * MIN),
    settledAt: null,
    routeDurationSec: null,
  });
  const { movimento } = movimentoDe(lista, "B");
  assert.ok(movimento, "a ultima parada entregue carrega a volta");
  assert.equal(movimento.returning, true);
  assert.equal(movimento.startedAt, iso(SAIDA + 25 * MIN));
  assert.equal(movimento.durationSec, 480);
  // A parada A (entregue, sem retorno) nao ganha moto: a corrida tem UMA.
  const plano = planRuns(lista, LOJA);
  assert.equal(
    movementStart(lista[0], plano.byDelivery.get("A").stop),
    null,
  );
});

test("a conclusao de uma parada do MEIO nunca inicia a volta", () => {
  const { lista } = corridaAB(SAIDA + 7 * MIN);
  const plano = planRuns(lista, LOJA);
  const A = movementStart(lista[0], plano.byDelivery.get("A").stop);
  assert.equal(A, null, "A entregue no meio da corrida nao volta para a loja");
  const caminho = plano.runs[0].path;
  // O traco da corrida vai loja -> A -> B e NAO inclui a volta enquanto B
  // ainda esta na rua.
  assert.deepEqual(caminho[caminho.length - 1], PERNA_B[PERNA_B.length - 1]);
});

// ---------------------------------------------------------------------------
// A07 — a parada A oculta por filtro continua sendo a ORIGEM da perna B.
// ---------------------------------------------------------------------------

test("a corrida preserva A como origem de B mesmo quando A ja foi baixada (settledAt)", () => {
  const { lista } = corridaAB(SAIDA + 7 * MIN);
  lista[0] = { ...lista[0], settledAt: iso(SAIDA + 40 * MIN) };
  const plano = planRuns(lista, LOJA);
  const postoB = plano.byDelivery.get("B");
  assert.deepEqual(postoB.stop.previous, { lat: -23.56, lng: -46.64 });
  assert.equal(postoB.stop.index, 2);
  // A baixa (dinheiro) nao mexe no relogio da perna: o fato fisico continua o
  // mesmo, e a moto tambem.
  const movimento = movementStart(lista[1], postoB.stop);
  assert.equal(movimento.startedAt, iso(SAIDA + 7 * MIN));
});

// ---------------------------------------------------------------------------
// A04 — so "Cheguei" em A: espera de atendimento, sem pular para B.
// ---------------------------------------------------------------------------

test("so Cheguei em A: a moto para em A e B nao ganha moto", () => {
  const A = parada({
    id: "A",
    routeSeq: 1,
    lat: -23.56,
    lng: -46.64,
    routeGeometry: PERNA_A,
    routeDurationSec: 600,
    etaMinutes: 10,
    customerName: "Cliente A",
    arrivedAt: iso(SAIDA + 8 * MIN),
  });
  const B = parada({
    id: "B",
    routeSeq: 2,
    lat: -23.57,
    lng: -46.65,
    routeGeometry: PERNA_B,
    routeDurationSec: 360,
    etaMinutes: 16,
    customerName: "Cliente B",
  });
  const lista = [A, B];
  const plano = planRuns(lista, LOJA);
  const motoA = movementStart(A, plano.byDelivery.get("A").stop);
  const motoB = movementStart(B, plano.byDelivery.get("B").stop);
  assert.ok(motoA);
  assert.equal(motoA.haltAt, iso(SAIDA + 8 * MIN));
  assert.equal(motoA.haltReason, "arrived");
  assert.equal(motoB, null);
});
