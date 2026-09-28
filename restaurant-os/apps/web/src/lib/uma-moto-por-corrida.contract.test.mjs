import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";
import { serverRunsOf } from "./testing/server-runs.mjs";

/**
 * UMA MOTO POR CORRIDA, UMA LINHA SO.
 *
 * 19/09/2026, print do dono: duas entregas do MESMO entregador desenhavam
 * DUAS rotas azuis saindo da loja e DUAS motos partindo juntas. Nao era um
 * defeito de desenho — era o mapa acreditando que cada entrega e uma viagem
 * inteira. O servidor passou a mandar a PERNA (parada anterior -> esta
 * parada), o `etaMinutes` CUMULATIVO desde a loja e a `returnGeometry` so na
 * ultima parada; este arquivo e a prova de que o navegador leu esse contrato
 * como corrida, e nao como duas viagens.
 *
 * O que ele guarda, em uma frase cada:
 *  (a) a corrida tem UMA moto, e a parada k so comeca a andar em
 *      `saida da loja + soma das pernas anteriores`;
 *  (b) as pernas viram UM caminho continuo;
 *  (c) sem `returnGeometry` NAO HA volta — inverter a perna mandava a moto
 *      para a casa do cliente anterior;
 *  (d) a perna sem geometria e um risco reto que parte da PARADA ANTERIOR,
 *      nunca da loja.
 */

const dir = new URL("../components/delivery/", import.meta.url);
const read = (rel) => readFile(new URL(rel, dir), "utf8");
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
const { movementStart, movementPath, simulationArrived } = geoSim;
/*
 * DESDE O 5.4 (Entregas V3) a identidade da corrida e a referencia
 * operacional vem do SERVIDOR (`runs[]` com `stopIds` e `progress`). O cenario
 * segue descrito por fatos; as corridas que o servidor mandaria para eles saem
 * da MESMA funcao do servidor (`testing/server-runs.mjs`).
 */
const planRuns = (lista, loja) =>
  geoSim.planRuns(lista, loja, serverRunsOf(lista));

const T0 = Date.parse("2026-09-19T18:00:00.000Z");
const MIN = 60_000;
const LOJA = { lat: -23.55, lng: -46.63 };
const P1 = { lat: -23.56, lng: -46.64 };
const P2 = { lat: -23.57, lng: -46.65 };
/** Perna medida pelo roteirizador, em [lng, lat] como o servidor manda. */
const perna = (de, para) => [
  [de.lng, de.lat],
  [(de.lng + para.lng) / 2, (de.lat + para.lat) / 2],
  [para.lng, para.lat],
];

function parada(over = {}) {
  return {
    id: "d-1",
    status: "DISPATCHED",
    courierId: "c-1",
    courierName: "Ana Paula",
    customerName: "Dona Rita",
    routeSeq: 1,
    lat: P1.lat,
    lng: P1.lng,
    dispatchedAt: new Date(T0).toISOString(),
    deliveredAt: null,
    returnedAt: null,
    arrivedAt: null,
    courierReportedDeliveredAt: null,
    courierReportedReturnAt: null,
    routeGeometry: perna(LOJA, P1),
    returnGeometry: null,
    routeDurationSec: 600,
    returnRouteDurationSec: null,
    etaMinutes: 10,
    ...over,
  };
}

/** A corrida de sempre: duas paradas do mesmo entregador. */
function corrida(over1 = {}, over2 = {}) {
  const p1 = parada(over1);
  const p2 = parada({
    id: "d-2",
    routeSeq: 2,
    lat: P2.lat,
    lng: P2.lng,
    customerName: "Seu Joao",
    routeGeometry: perna(P1, P2),
    routeDurationSec: 300,
    // CUMULATIVO desde a loja: 10 min ate a primeira, 15 ate a segunda.
    etaMinutes: 15,
    ...over2,
  });
  return [p1, p2];
}

test("uma corrida e um DESPACHO, nao um entregador", () => {
  /*
   * A mesma pessoa pode receber um pedido novo meia hora depois de sair. O
   * servidor encadeia essa segunda ida da LOJA e carimba outro
   * `dispatchedAt`. Juntar as duas numa corrida so faria a parada nova
   * partir do relogio da ida anterior — e desenharia uma linha que emenda a
   * casa do cliente antigo na loja.
   */
  const [p1] = corrida();
  const maisTarde = parada({
    id: "d-3",
    routeSeq: 1,
    customerName: "Dona Ines",
    dispatchedAt: new Date(T0 + 30 * MIN).toISOString(),
  });
  const plano = planRuns([p1, maisTarde], LOJA);
  assert.equal(plano.runs.length, 2, "duas idas viraram uma corrida so");
  const nova = plano.byDelivery.get("d-3").stop;
  assert.equal(nova.index, 1);
  assert.equal(nova.offsetSec, 0);
  assert.equal(nova.lead, true);
  assert.equal(
    movementStart(maisTarde, nova).startedAt,
    new Date(T0 + 30 * MIN).toISOString(),
  );
});

test("(b) as pernas da corrida viram UM caminho continuo, e UMA linha so", () => {
  const plano = planRuns(corrida(), LOJA);
  assert.equal(plano.runs.length, 1, "duas entregas, duas linhas: o defeito");
  const [run] = plano.runs;
  assert.equal(run.courierId, "c-1");
  assert.equal(run.stops.length, 2);
  // loja -> p1 -> p2, sem repetir o ponto de emenda.
  assert.deepEqual(run.path[0], [LOJA.lng, LOJA.lat]);
  assert.deepEqual(run.path[run.path.length - 1], [P2.lng, P2.lat]);
  assert.equal(run.path.length, 5, "a emenda em p1 entrou duas vezes");
  assert.deepEqual(run.path[2], [P1.lng, P1.lat]);
  // E o caminho nao volta para a loja enquanto a corrida nao acabou.
  assert.equal(
    run.path.filter(([lng, lat]) => lng === LOJA.lng && lat === LOJA.lat)
      .length,
    1,
  );
});

test("(a) a corrida tem UMA moto, e a parada 2 so parte quando a 1 termina", () => {
  const [p1, p2] = corrida();
  const plano = planRuns([p1, p2], LOJA);
  const s1 = plano.byDelivery.get("d-1").stop;
  const s2 = plano.byDelivery.get("d-2").stop;

  /*
   * O escalonamento: a segunda perna comeca depois da primeira inteira.
   * Ate o 5.4 isso era um relogio PLANEJADO na parada 2 (offset 600, perna
   * 300) antes mesmo de a 1 terminar. Desde a referencia operacional do
   * servidor (V3-RUN05), so a perna ATIVA tem relogio: a da parada 2 nao
   * existe ate o fato que conclui a 1 — a forma mais forte de "so parte
   * quando a 1 termina". A perna 1 anda da saida, com a duracao MEDIDA.
   */
  assert.equal(s1.offsetSec, 0);
  assert.equal(s2.offsetSec, null);
  assert.equal(s1.legDurationSec, 600);
  assert.equal(s2.legDurationSec, null);
  assert.equal(s2.startsAt, null, "a parada 2 ganhou relogio antes do fato");

  // E a moto e UMA: so a parada da vez a carrega.
  assert.equal(s1.lead, true);
  assert.equal(s2.lead, false);
  const m1 = movementStart(p1, s1);
  assert.notEqual(m1, null);
  assert.equal(m1.startedAt, new Date(T0).toISOString());
  assert.equal(
    movementStart(p2, s2),
    null,
    "duas motos saindo juntas: o defeito do print",
  );

  /*
   * ENTREGUE a primeira, a moto passa para a segunda — e ela parte no FATO,
   * nao no plano (26/09/2026). Ate aqui este teste fixava o minuto 10 (saida
   * + perna planejada de A); o relato do dono foi exatamente o custo disso:
   * o motoboy tocava "Entreguei" em A e a moto ficava parada la ate o
   * horario planejado. Agora a perna B abre no `deliveredAt` de A (minuto 9),
   * e `offsetSec` passa a ser a distancia REAL da saida ate esse fato — assim
   * `startedAt - offsetSec` continua sendo a saida da loja, que e o relogio
   * da promessa. O plano so sobra como fallback para a linha antiga sem
   * carimbo (ver `o-selo-de-eta-nao-vence-cedo` e
   * `a-perna-seguinte-nasce-do-fato`).
   */
  const entregue = {
    status: "DELIVERED",
    deliveredAt: new Date(T0 + 9 * MIN).toISOString(),
  };
  const [q1, q2] = corrida(entregue);
  const depois = planRuns([q1, q2], LOJA);
  const t1 = depois.byDelivery.get("d-1").stop;
  const t2 = depois.byDelivery.get("d-2").stop;
  assert.equal(t1.lead, false);
  assert.equal(t2.lead, true);
  assert.equal(t2.startsAt, entregue.deliveredAt, "a perna B abre no fato de A");
  const m2 = movementStart(q2, t2);
  assert.notEqual(m2, null);
  assert.equal(m2.startedAt, new Date(T0 + 9 * MIN).toISOString());
  assert.equal(m2.offsetSec, 540);
  assert.equal(
    Date.parse(m2.startedAt) - m2.offsetSec * 1000,
    T0,
    "a promessa continua contada da saida da loja",
  );
  assert.equal(m2.durationSec, 300, "a perna, nunca o tempo acumulado");
});

test("(c) sem returnGeometry nao ha volta — e a parada do meio nunca volta", () => {
  // A primeira parada foi baixada e ainda nao ha confirmacao de retorno: o
  // codigo antigo desenhava a moto voltando pela geometria invertida.
  const [p1, p2] = corrida({
    status: "DELIVERED",
    deliveredAt: new Date(T0 + 9 * MIN).toISOString(),
  });
  const plano = planRuns([p1, p2], LOJA);
  const s1 = plano.byDelivery.get("d-1").stop;
  assert.equal(s1.last, false);
  assert.equal(s1.returnLeg, null);
  assert.equal(movementStart(p1, s1), null);

  // A ULTIMA parada baixada, com a linha da volta: ai sim ha volta, e ela
  // percorre `returnGeometry` — nao a perna ao contrario.
  const volta = perna(P2, LOJA);
  const [q1, q2] = corrida(
    { status: "DELIVERED", deliveredAt: new Date(T0 + 9 * MIN).toISOString() },
    {
      status: "DELIVERED",
      deliveredAt: new Date(T0 + 16 * MIN).toISOString(),
      returnGeometry: volta,
      returnRouteDurationSec: 420,
    },
  );
  const depois = planRuns([q1, q2], LOJA);
  const t2 = depois.byDelivery.get("d-2").stop;
  const m2 = movementStart(q2, t2);
  assert.equal(m2.returning, true);
  assert.equal(m2.durationSec, 420);
  assert.deepEqual(movementPath(m2, t2), volta);
  // O inverso da perna levaria a moto de volta a p1, a casa do cliente
  // anterior: e exatamente isso que nao pode acontecer.
  assert.notDeepEqual(movementPath(m2, t2), [...q2.routeGeometry].reverse());
  // E o traco da corrida ganha o caminho de casa, no mesmo fio.
  const [run] = depois.runs;
  assert.deepEqual(run.path[run.path.length - 1], [LOJA.lng, LOJA.lat]);

  // Mesma ultima parada, SEM a linha da volta: o sistema diz que nao sabe.
  const [, r2] = corrida(
    { status: "DELIVERED", deliveredAt: new Date(T0 + 9 * MIN).toISOString() },
    {
      status: "DELIVERED",
      deliveredAt: new Date(T0 + 16 * MIN).toISOString(),
    },
  );
  const semVolta = planRuns([r2], LOJA).byDelivery.get("d-2").stop;
  assert.equal(semVolta.returnLeg, null);
  assert.equal(movementStart(r2, semVolta), null);
});

test("(d) o risco reto do servidor e reancorado na PARADA ANTERIOR", () => {
  /*
   * O servidor, sem rua medida, manda DOIS pontos loja -> casa e declara
   * `routeSource: "straight"` — honesto sobre nao ter medido, mas ancorado na
   * loja ate para a segunda parada. Na corrida isso desenha um raio
   * atravessando o bairro por um caminho que a moto nunca fez.
   */
  const [a1, a2] = corrida(
    {},
    {
      routeSource: "straight",
      routeGeometry: [
        [LOJA.lng, LOJA.lat],
        [P2.lng, P2.lat],
      ],
    },
  );
  const reancorada = planRuns([a1, a2], LOJA).byDelivery.get("d-2").stop;
  assert.equal(reancorada.legStraight, true);
  assert.deepEqual(reancorada.leg, [
    [P1.lng, P1.lat],
    [P2.lng, P2.lat],
  ]);
  // A rua MEDIDA passa intacta, mesmo com dois pontos: ela e a perna.
  const medida = planRuns(
    corrida({}, { routeSource: "osrm" }),
    LOJA,
  ).byDelivery.get("d-2").stop;
  assert.equal(medida.legStraight, false);
  assert.deepEqual(medida.leg, perna(P1, P2));

  const [p1, p2] = corrida({}, { routeGeometry: null });
  const plano = planRuns([p1, p2], LOJA);
  const s2 = plano.byDelivery.get("d-2").stop;
  assert.equal(s2.legStraight, true);
  assert.deepEqual(s2.leg, [
    [P1.lng, P1.lat],
    [P2.lng, P2.lat],
  ]);
  assert.deepEqual(s2.previous, { lat: P1.lat, lng: P1.lng });

  // A primeira parada sem geometria parte da LOJA — ali a anterior e ela.
  const [solo] = corrida({ routeGeometry: null });
  const s1 = planRuns([solo], LOJA).byDelivery.get("d-1").stop;
  assert.deepEqual(s1.leg, [
    [LOJA.lng, LOJA.lat],
    [P1.lng, P1.lat],
  ]);
  assert.equal(s1.previous, null);

  // Sem ponto da loja nao ha de onde sair: a perna fica vazia e nao ha moto.
  const semLoja = planRuns([solo], null).byDelivery.get("d-1").stop;
  assert.deepEqual(semLoja.leg, []);
  assert.equal(movementStart(solo, semLoja), null);
});

test("a duracao da perna e a MEDIDA da perna — nunca o etaMinutes CUMULATIVO", () => {
  /*
   * O defeito que este teste guardava: a parada 2 andava os QUINZE minutos
   * cumulativos desde a loja em vez dos cinco da perna. Ate o 5.4 o mapa
   * derivava a perna do `etaMinutes` (15 - 10) quando faltava medicao. Desde
   * a referencia operacional do servidor (D4: previsao so de roteirizador), o
   * relogio da perna ativa vem de `routeDurationSec` da propria perna e de
   * mais nada: sem medicao, a moto nao anda com duracao inventada — e a
   * PROMESSA continua lendo o `etaMinutes` (ver o teste do cronometro).
   */
  const [p1, p2] = corrida(
    { routeDurationSec: null },
    { routeDurationSec: null },
  );
  const plano = planRuns([p1, p2], LOJA);
  const s1 = plano.byDelivery.get("d-1").stop;
  assert.equal(s1.legDurationSec, null, "duracao inventada do etaMinutes");
  assert.equal(movementStart(p1, s1), null);
  assert.equal(plano.byDelivery.get("d-2").stop.legDurationSec, null);
  assert.equal(plano.byDelivery.get("d-2").stop.offsetSec, null);

  // Entregue a 1, a perna 2 anda os CINCO minutos medidos dela, nunca os
  // quinze que o cumulativo cru daria.
  const [q1, q2] = corrida(
    { status: "DELIVERED", deliveredAt: new Date(T0 + 9 * MIN).toISOString() },
    {},
  );
  const depois = planRuns([q1, q2], LOJA).byDelivery.get("d-2").stop;
  assert.equal(depois.legDurationSec, 300);
  assert.notEqual(depois.legDurationSec, 15 * 60);
  assert.equal(movementStart(q2, depois).durationSec, 300);
});

test("o cronometro da linha le o tempo prometido DESDE A LOJA", () => {
  const [p1, p2] = corrida();
  // A segunda parada promete 15 min desde a saida: aos 14 ainda nao venceu,
  // aos 16 venceu. Contar so a perna dela (5 min) diria "atrasada" aos 6.
  assert.equal(simulationArrived(p2, T0 + 6 * MIN, 1), false);
  assert.equal(simulationArrived(p2, T0 + 14 * MIN, 1), false);
  assert.equal(simulationArrived(p2, T0 + 16 * MIN, 1), true);
  assert.equal(simulationArrived(p1, T0 + 11 * MIN, 1), true);
});

test("os dois motores leem a corrida do geo-sim, e nenhum inverte geometria", () => {
  for (const [nome, fonte] of [
    ["Mapbox", mapbox],
    ["Leaflet", leaflet],
  ]) {
    assert.match(fonte, /planRuns\(/, `${nome} monta corrida por fora`);
    assert.match(
      fonte,
      /movementStart\(d, placed\.stop\)/,
      `${nome} decide a moto sem a corrida`,
    );
    assert.doesNotMatch(
      fonte,
      /routePoints\.reverse\(\)|\.reverse\(\)/,
      `${nome} voltou a inverter a perna para desenhar a volta`,
    );
  }
  // O traco encadeado entra nas TRES camadas que ja existiam, pelo MESMO
  // source — e a selecao continua acendendo por expressao, num `setData` so.
  for (const camada of ["ROUTES_CASING", "ROUTES_REMAINING", "ROUTES_FLOW"]) {
    assert.match(mapbox, new RegExp(`lineLayer\\(${camada}, ROUTES_SOURCE`));
  }
  assert.match(
    mapbox,
    /\.getSource\(ROUTES_SOURCE\)\s*\?\.setData\(routesCollection\(runLines\.current, focusRunId\)\)/,
  );
  assert.doesNotMatch(
    mapbox,
    /routesCollection\(vehicles\.current/,
    "a linha voltou a ser por entrega",
  );
  // No Leaflet o arremate e o tracejado seguem o caminho da CORRIDA.
  assert.match(leaflet, /const casing = L\.polyline\(runPts, \{/);
  assert.match(leaflet, /const flow = L\.polyline\(runPts, \{/);
});

test("(e) o TRACO da corrida nao depende de a moto ser calculavel", () => {
  /*
   * A LINHA E DA CORRIDA; A MOTO E DA PARADA DA VEZ.
   *
   * No Leaflet o arremate e o tracejado nasciam DENTRO do bloco do veiculo, e
   * o veiculo so existe quando `movementStart` devolve movimento — e ela so
   * devolve para a parada da vez (`stop.lead`), porque uma corrida tem UMA
   * moto. Resultado: bastava a parada da vez nao ter movimento calculavel
   * para a corrida INTEIRA ficar sem linha nenhuma no mapa, com as outras
   * paradas ainda na rua.
   *
   * E o gatilho nao e caso de laboratorio: `legDurationSec` recusa delta
   * <= 0, e `etaMinutes` e INTEIRO em minutos. Duas casas no mesmo
   * quarteirao caem no mesmo minuto cumulativo, a perna da segunda mede zero,
   * e a moto some — junto com o caminho de todo mundo.
   */
  const [p1, p2] = corrida(
    { status: "DELIVERED", deliveredAt: new Date(T0 + 9 * MIN).toISOString() },
    // Mesmo minuto cumulativo da primeira: a perna da segunda vira delta 0.
    { etaMinutes: 10, routeDurationSec: null },
  );
  const plano = planRuns([p1, p2], LOJA);
  const corridaUnica = plano.runs[0];
  const lider = plano.byDelivery.get("d-2").stop;

  // A parada da vez e a d-2 (a d-1 ja foi entregue) e ela NAO tem movimento.
  assert.equal(lider.lead, true);
  assert.equal(lider.legDurationSec, null);
  assert.equal(movementStart(p2, lider), null);
  // E mesmo assim a corrida TEM caminho para desenhar.
  assert.ok(corridaUnica.path.length >= 2);

  // Por isso o desenho da corrida nasce ANTES — e fora — do bloco do veiculo.
  const inicioDaCorrida = leaflet.indexOf("for (const run of runPlan.runs) {");
  const criacaoDoArremate = leaflet.indexOf("const casing = L.polyline(runPts");
  const criacaoDoFluxo = leaflet.indexOf("const flow = L.polyline(runPts");
  const blocoDoVeiculo = leaflet.indexOf("if (movement && placed) {");
  assert.ok(inicioDaCorrida > 0, "a passada por corrida sumiu do Leaflet");
  assert.ok(blocoDoVeiculo > 0, "o bloco do veiculo sumiu do Leaflet");
  assert.ok(
    criacaoDoArremate > inicioDaCorrida && criacaoDoArremate < blocoDoVeiculo,
    "o arremate voltou para dentro do bloco do veiculo",
  );
  assert.ok(
    criacaoDoFluxo > inicioDaCorrida && criacaoDoFluxo < blocoDoVeiculo,
    "o tracejado voltou para dentro do bloco do veiculo",
  );
  // E a linha morre com a CORRIDA, nao com o veiculo: sem esta poda propria,
  // o traco de uma corrida encerrada ficaria no mapa para sempre.
  assert.match(leaflet, /removeRunLines\(vlayer, lines\);/);
  assert.match(leaflet, /runLines\.current\.delete\(id\);/);
});
