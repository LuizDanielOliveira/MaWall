import assert from "node:assert/strict";
import { readFile } from "../../../../scripts/lib/read-contract-source.mjs";
import test from "node:test";
import ts from "typescript";
import { serverRunsOf } from "./testing/server-runs.mjs";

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
const { movementStart, simulationArrived } = geoSim;
/*
 * DESDE O 5.4 (Entregas V3) o mapa recebe as corridas do SERVIDOR: a
 * identidade e a referencia operacional (`progress`) vem prontas. O cenario
 * continua descrito por FATOS (status e carimbos das paradas), e as corridas
 * que o servidor mandaria para eles saem da MESMA funcao do servidor
 * (`run-progress.ts`, transpilada por `testing/server-runs.mjs`). O que este
 * arquivo prova passa a ser a cadeia inteira: o fato -> a referencia do
 * servidor -> o movimento que os dois motores desenham.
 */
const planRuns = (lista, loja) =>
  geoSim.planRuns(lista, loja, serverRunsOf(lista));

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

/**
 * Os calculos de `frac` dos dois motores, recortados do arquivo real.
 *
 * O recorte do Leaflet mudou de marcador em 26/09/2026: ele terminava em
 * `moving ||= fraction < 1;`, e essa linha deixou de existir de proposito —
 * o Leaflet passou a exigir `simSpeed > 0` para manter o laco vivo (paridade
 * com o Mapbox, achado B7) e a guardar `Number.isFinite(fraction)` antes de
 * escrever posicao (achado B2). O recorte agora para na MESMA guarda que o do
 * Mapbox, e continua sendo o calculo real da fracao.
 */
const motores = await importarTs(
  [
    "export function fracMapbox(now, simSpeed, entry) {\n" +
      `${ate(mapbox, "const elapsed = ((now - entry.dispatchedMs)", "if (!Number.isFinite(frac))")}\nreturn frac;` +
      "\n}",
    "export function fracLeaflet(now, simSpeed, vehicle) {\n" +
      `${ate(leaflet, "const elapsed = ((now - vehicle.dispatchedMs)", "if (!Number.isFinite(fraction))")}\nreturn fraction;` +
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
  assert.equal(plano.byDelivery.get("C").stop.lead, true, "C e a parada da vez");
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
// M6 (26/09/2026) — entrega FORA DE ORDEM: a ultima por routeSeq baixa antes.
// ---------------------------------------------------------------------------

/** Corrida A -> B em que B (a ultima por `routeSeq`) foi entregue PRIMEIRO. */
function corridaBAntesDeA(overA = {}) {
  const A = parada({
    id: "A",
    routeSeq: 1,
    lat: -23.56,
    lng: -46.64,
    routeGeometry: PERNA_A,
    routeDurationSec: 600,
    etaMinutes: 10,
    customerName: "Cliente A",
    ...overA,
  });
  const B = parada({
    id: "B",
    routeSeq: 2,
    lat: -23.57,
    lng: -46.65,
    routeGeometry: PERNA_B,
    routeDurationSec: null,
    etaMinutes: 16,
    customerName: "Cliente B",
    status: "DELIVERED",
    deliveredAt: iso(SAIDA + 20 * MIN),
    courierReportedDeliveredAt: iso(SAIDA + 20 * MIN),
    returnGeometry: VOLTA,
    returnRouteDurationSec: 480,
  });
  return { A, B, lista: [A, B] };
}

test("B (ultima por routeSeq) entregue as 20:20 com A ainda na rua: NADA volta, e loja->A nao anda (V3-RUN05)", () => {
  /*
   * EXPECTATIVA REANCORADA NO 5.4 (V3-RUN05), nao afrouxada. Ate aqui a moto
   * de A andava loja->A desde a saida mesmo com o motoboy ja em B: o mapa
   * desenhava o plano, e nao o fato. A referencia do servidor diz agora que a
   * pessoa esta em B (o fato mais recente) e que a perna loja->A NAO sai de B:
   * sem geometria aceita, sem moto — e com a divergencia ORDER_DIFFERS para
   * a central revisar. A volta continua fora enquanto A esta na rua.
   */
  const { lista } = corridaBAntesDeA();
  const plano = planRuns(lista, LOJA);
  const [run] = plano.runs;
  assert.equal(run.runCompletedAt, null, "a corrida nao terminou: A esta na rua");
  // Nenhuma rua desenhada: loja->A nao sai de B, e A->B nunca aconteceu (B
  // foi entregue antes de A). A volta tambem nao.
  assert.deepEqual(run.path, []);
  assert.equal(
    run.path.some(([lng, lat]) => lng === LOJA.lng && lat === LOJA.lat),
    false,
  );
  const postoB = plano.byDelivery.get("B").stop;
  assert.equal(postoB.last, true);
  assert.equal(postoB.returnLeg, null, "a volta nao pertence a quem ainda tem companheiro na rua");
  assert.equal(movementStart(lista[1], postoB), null, "B nao carrega moto");
  // A e a parada da vez, mas sem moto: a perna planejada sai da loja, e a
  // pessoa esta em B.
  const postoA = plano.byDelivery.get("A").stop;
  assert.equal(postoA.lead, true);
  assert.equal(movementStart(lista[0], postoA), null, "nenhuma moto em loja->A depois de B");
  const [servidor] = serverRunsOf(lista);
  assert.ok(servidor.progress.divergence.includes("ORDER_DIFFERS"));
});

test("A baixada depois (20:35): a volta de B NUNCA e usada; com a volta de A, ela nasce as 20:35 (V3-RUN05)", () => {
  /*
   * EXPECTATIVA REANCORADA NO 5.4 (V3-RUN05). O relogio da volta ja era o
   * MAIOR carimbo (20:35); o que mudou e POR ONDE ela anda. A volta gravada em
   * B saia de B, e a moto terminou em A: desenhar o caminho de B ate a loja
   * mandaria a moto voltar de uma casa onde ela nao esta. Sem a volta de A
   * (derivada pelo servidor depois do commit), nao ha volta desenhada nem
   * moto; com ela, a volta sai de A as 20:35.
   */
  const { lista } = corridaBAntesDeA({
    status: "DELIVERED",
    deliveredAt: iso(SAIDA + 35 * MIN),
    courierReportedDeliveredAt: iso(SAIDA + 35 * MIN),
    routeDurationSec: null,
  });
  const plano = planRuns(lista, LOJA);
  const [run] = plano.runs;
  assert.equal(run.runCompletedAt, iso(SAIDA + 35 * MIN));
  const postoA = plano.byDelivery.get("A").stop;
  const postoB = plano.byDelivery.get("B").stop;
  assert.equal(postoA.lead, true, "a volta sai de onde a corrida terminou");
  assert.equal(postoB.returnLeg, null, "a volta de B nunca e desenhada");
  assert.equal(
    run.path.some(([lng, lat]) => lng === LOJA.lng && lat === LOJA.lat),
    true,
    "so a saida toca a loja",
  );
  assert.notDeepEqual(run.path[run.path.length - 1], [LOJA.lng, LOJA.lat]);
  assert.equal(movementStart(lista[0], postoA), null, "volta de A pendente: sem moto");
  assert.equal(movementStart(lista[1], postoB), null);

  // A volta de A chega (derivada pelo servidor): a moto volta DE A, as 20:35.
  const VOLTA_A = [
    [-46.64, -23.56],
    [-46.635, -23.555],
    [-46.63, -23.55],
  ];
  const comVolta = lista.map((d) =>
    d.id === "A"
      ? { ...d, returnGeometry: VOLTA_A, returnRouteSource: "osrm", returnRouteDurationSec: 540 }
      : d,
  );
  const plano2 = planRuns(comVolta, LOJA);
  const [run2] = plano2.runs;
  assert.deepEqual(run2.path[run2.path.length - 1], [LOJA.lng, LOJA.lat]);
  const volta = movementStart(comVolta[0], plano2.byDelivery.get("A").stop);
  assert.ok(volta);
  assert.equal(volta.returning, true);
  assert.equal(volta.startedAt, iso(SAIDA + 35 * MIN));
  assert.equal(volta.durationSec, 540);
  const entrada = {
    dispatchedMs: Date.parse(volta.startedAt),
    durationSec: volta.durationSec,
    haltMs: null,
  };
  const agora = SAIDA + 35 * MIN + 10_000;
  assert.ok(Math.abs(motores.fracMapbox(agora, 1, entrada) - 10 / 540) < 1e-9);
  assert.ok(Math.abs(motores.fracLeaflet(agora, 1, entrada) - 10 / 540) < 1e-9);
  // A volta nova muda o desenho e o movimento: as duas assinaturas.
  assert.notEqual(run2.pathSignature, run.pathSignature);
  assert.notEqual(run2.motionSignature, run.motionSignature);
});

// ---------------------------------------------------------------------------
// B1 (26/09/2026) — fato ANTERIOR a saida da loja: prende os dois.
// ---------------------------------------------------------------------------

test("A 'concluida' 5 min ANTES da saida: B parte na saida, offset 0, e a promessa nao vence cedo", () => {
  const { lista } = corridaAB(SAIDA - 5 * MIN);
  const { movimento } = movimentoDe(lista, "B");
  assert.ok(movimento);
  assert.equal(movimento.returning, false);
  // Antes: startedAt = 19:55 (o fato) e offsetSec = 0 -> `startedAt -
  // offsetSec` caia ANTES da saida, e a moto de B andava 5 min adiantada.
  assert.equal(movimento.startedAt, iso(SAIDA), "startedAt preso na saida");
  assert.equal(movimento.offsetSec, 0);
  assert.equal(Date.parse(movimento.startedAt) - movimento.offsetSec * 1000, SAIDA);
  const entrada = {
    dispatchedMs: Date.parse(movimento.startedAt),
    durationSec: movimento.durationSec,
    haltMs: null,
  };
  // Tres minutos depois da saida: metade da perna de 6 min (adiantada,
  // estaria em 8/6 e "chegada").
  const agora = SAIDA + 3 * MIN;
  assert.ok(Math.abs(motores.fracMapbox(agora, 1, entrada) - 0.5) < 1e-9);
  assert.ok(Math.abs(motores.fracLeaflet(agora, 1, entrada) - 0.5) < 1e-9);
  // A promessa de B e de 16 min desde a loja: aos 15 NAO venceu (antes vencia
  // aos 11, porque o relogio da saida estava 5 min atrasado).
  const plano = planRuns(lista, LOJA);
  const postoB = plano.byDelivery.get("B").stop;
  assert.equal(simulationArrived(lista[1], SAIDA + 15 * MIN, 1, postoB), false);
  assert.equal(simulationArrived(lista[1], SAIDA + 16 * MIN, 1, postoB), true);
});

// ---------------------------------------------------------------------------
// B2 (26/09/2026) — carimbo ilegivel na volta: sem moto, nunca NaN.
// ---------------------------------------------------------------------------

test("volta com carimbo ilegivel: movementStart devolve null em vez de um relogio NaN", () => {
  // A corrida inteira "concluiu", mas o carimbo de B nao se le.
  const { lista } = corridaAB(SAIDA + 7 * MIN, {
    status: "DELIVERED",
    deliveredAt: "ontem a noite",
    courierReportedDeliveredAt: null,
    routeDurationSec: null,
  });
  const plano = planRuns(lista, LOJA);
  assert.equal(plano.runs[0].runCompletedAt, null);
  /*
   * REANCORADO NO 5.4 (V3-RUN05): ate aqui a volta de B era DESENHADA (so nao
   * andava). A volta agora so sai da casa que o servidor aponta como o fim da
   * execucao; com o carimbo de B ilegivel, o fato legivel mais recente e A, e
   * a volta de B nao e desenhada. O que este caso guarda continua: nenhuma
   * moto, nenhum NaN.
   */
  assert.equal(plano.byDelivery.get("B").stop.returnLeg, null);
  // Nenhuma parada da corrida tem moto: sem carimbo legivel nao ha relogio,
  // e nenhum NaN chega ao desenho.
  for (const d of lista) {
    assert.equal(
      movementStart(d, plano.byDelivery.get(d.id).stop),
      null,
      "sem relogio nao ha moto",
    );
  }
  // E a entrega SOZINHA (sem plano de corrida) responde o mesmo: antes o
  // fallback `?? delivery.deliveredAt` devolvia a string crua, `Date.parse`
  // dava NaN e `pointAt(..., NaN)` chegava ao `setLatLng([NaN, NaN])`.
  const solo = parada({
    id: "S",
    routeSeq: 1,
    lat: -23.57,
    lng: -46.65,
    routeGeometry: PERNA_B,
    etaMinutes: 16,
    customerName: "Cliente S",
    status: "DELIVERED",
    deliveredAt: "ontem a noite",
    returnGeometry: VOLTA,
    returnRouteDurationSec: 480,
  });
  assert.equal(movementStart(solo), null);
  // Com carimbo legivel a solo volta normalmente.
  const soloOk = { ...solo, deliveredAt: iso(SAIDA + 25 * MIN) };
  const volta = movementStart(soloOk);
  assert.ok(volta);
  assert.equal(volta.returning, true);
  assert.equal(volta.startedAt, iso(SAIDA + 25 * MIN));
  assert.ok(Number.isFinite(Date.parse(volta.startedAt)));
});

// ---------------------------------------------------------------------------
// A07 — a parada A oculta por filtro continua sendo a ORIGEM da perna B.
// ---------------------------------------------------------------------------

test("a corrida preserva A como origem de B mesmo quando A ja foi baixada (settledAt)", () => {
  const { lista } = corridaAB(SAIDA + 7 * MIN);
  lista[0] = { ...lista[0], settledAt: iso(SAIDA + 40 * MIN) };
  const plano = planRuns(lista, LOJA);
  const postoB = plano.byDelivery.get("B");
  // A perna de B continua saindo da casa de A.
  assert.deepEqual(postoB.stop.previous, { lat: -23.56, lng: -46.64 });
  assert.deepEqual(postoB.stop.leg[0], [-46.64, -23.56]);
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
