import assert from "node:assert/strict";
import { readFile } from "../../../../scripts/lib/read-contract-source.mjs";
import test from "node:test";
import ts from "typescript";
import { serverRunsOf } from "./testing/server-runs.mjs";

/**
 * DETALHE PROGRESSIVO DA ROTA (geo-sim.ts, 26/09/2026) — executado.
 *
 * `capRoutePoints` cortava "um vertice a cada N", cego para a forma: guardava
 * dezenas de pontos colineares numa avenida e jogava fora a curva de um
 * retorno. Agora o corte e Douglas-Peucker: cada vertice tem uma IMPORTANCIA
 * em metros, extremos e ancoras (as paradas) valem infinito, e os niveis por
 * zoom sao aninhados. O que se prova aqui: a curva sobrevive ao corte, as
 * paradas sobrevivem a qualquer nivel, o cache poupa a conta, e NADA disto
 * encosta em distancia, ETA ou dinheiro — `cumulative` da moto continua
 * medindo a perna cheia.
 */

const geoSimSource = await readFile(
  new URL("../components/delivery/geo-sim.ts", import.meta.url),
  "utf8",
);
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
const {
  capRoutePoints,
  createRouteGeometryCache,
  cumulative,
  planRuns,
  ROUTE_DETAIL_FULL,
  ROUTE_DETAIL_MAX_LEVEL,
  ROUTE_DETAIL_MIN_LEVEL,
  routeDetailLevel,
  routeToleranceMeters,
  routeVertexImportance,
  RUN_LINE_MAX_POINTS,
  simplifyRoutePath,
} = await importarTs(
  geoSimSource.replace(
    'import { formatCurrency } from "../../ui/formatters";',
    "const formatCurrency = (cents) => String(cents);",
  ),
);

/** Uma avenida reta com um retorno em U no meio, em [lat, lng], Sao Paulo. */
function avenidaComRetorno(pontosNaReta = 400) {
  const pts = [];
  const lat0 = -23.55;
  const lng0 = -46.63;
  // Reta para o leste: 4 km, um ponto a cada 10 m (colineares, quase todos).
  for (let i = 0; i < pontosNaReta; i += 1) {
    pts.push([lat0, lng0 + (i * 10) / 111_320 / Math.cos((lat0 * Math.PI) / 180)]);
  }
  // O retorno: sobe 60 m para o norte, volta 200 m para o oeste, desce.
  const fim = pts[pts.length - 1];
  const dx = 200 / 111_320 / Math.cos((lat0 * Math.PI) / 180);
  const dy = 60 / 110_574;
  pts.push([fim[0] + dy, fim[1]]);
  pts.push([fim[0] + dy, fim[1] - dx]);
  pts.push([fim[0] + 2 * dy, fim[1] - dx]);
  return pts;
}

test("a importancia: extremos infinitos, colineares em zero, a curva alta; ancoras infinitas", () => {
  const pts = avenidaComRetorno(50);
  const imp = routeVertexImportance(pts);
  assert.equal(imp.length, pts.length);
  assert.equal(imp[0], Number.POSITIVE_INFINITY);
  assert.equal(imp[pts.length - 1], Number.POSITIVE_INFINITY);
  // Os pontos do meio da reta sao colineares: importancia (quase) zero.
  for (let i = 1; i < 49; i += 1) assert.ok(imp[i] < 0.05, `reta ${i}: ${imp[i]}`);
  // Os vertices do retorno valem dezenas de metros.
  const retorno = [49, 50, 51].map((i) => imp[i]);
  assert.ok(retorno.some((v) => v > 30), `retorno: ${retorno}`);
  // A ancora recebe infinito e vira limite de segmento.
  const comAncora = routeVertexImportance(pts, [25]);
  assert.equal(comAncora[25], Number.POSITIVE_INFINITY);
  // Aninhamento: um filho nunca vale mais que o pai que o expos.
  const zigzag = [];
  for (let i = 0; i < 40; i += 1) {
    zigzag.push([-23.55 + (i % 2 ? 0.0005 : 0), -46.63 + i * 0.0002]);
  }
  const z = routeVertexImportance(zigzag);
  const finitos = [...z].filter((v) => Number.isFinite(v));
  assert.ok(finitos.length > 0);
  // Guardar quem passa de X e exatamente o Douglas-Peucker com tolerancia X:
  // o conjunto de tolerancia menor contem o de tolerancia maior.
  const guardados = (tol) => new Set([...z].map((v, i) => (v >= tol ? i : -1)).filter((i) => i >= 0));
  const largo = guardados(40);
  const fino = guardados(10);
  for (const i of largo) assert.ok(fino.has(i), `nivel fino perdeu ${i}`);
});

test("capRoutePoints mantem o nome, a assinatura e o retorno antecipado — e agora guarda a curva", () => {
  const curta = avenidaComRetorno(5);
  assert.equal(capRoutePoints(curta), curta, "abaixo do teto volta a MESMA referencia");
  assert.equal(capRoutePoints(curta, 350), curta);
  const pts = avenidaComRetorno(400);
  const cortada = capRoutePoints(pts, 20);
  assert.equal(cortada.length, 20);
  assert.deepEqual(cortada[0], pts[0]);
  assert.deepEqual(cortada[cortada.length - 1], pts[pts.length - 1]);
  // Os tres vertices do retorno estao no corte: e a UNICA forma da linha.
  for (const vertice of pts.slice(-3)) {
    assert.ok(
      cortada.some((p) => p[0] === vertice[0] && p[1] === vertice[1]),
      "o corte jogou fora a curva do retorno",
    );
  }
  // O corte antigo ("um a cada N") teria pego posicoes fixas e, com 20 de
  // 403, perderia o penultimo vertice do retorno (indice 401).
  const passo = (pts.length - 1) / 19;
  const antigoPegaria = new Set(
    Array.from({ length: 18 }, (_, i) => Math.round((i + 1) * passo)),
  );
  assert.equal(antigoPegaria.has(401), false, "o teste nao esta comparando com nada");
  // Ordem preservada e sem duplicatas.
  const chaves = cortada.map((p) => p.join(","));
  assert.equal(new Set(chaves).size, chaves.length);
});

test("simplifyRoutePath: tolerancia por nivel, ancoras sempre presentes, teto respeitado", () => {
  const pts = avenidaComRetorno(400);
  // Tolerancia de 5 m: a reta colapsa em dois pontos e o retorno fica inteiro.
  const simples = simplifyRoutePath(pts, { toleranceMeters: 5, maxPoints: 700 });
  assert.ok(simples.length <= 6, `sobraram ${simples.length} pontos`);
  assert.deepEqual(simples[0], pts[0]);
  assert.deepEqual(simples[simples.length - 1], pts[pts.length - 1]);
  // Ancoras (as paradas da corrida) ficam em qualquer tolerancia.
  const ancorada = simplifyRoutePath(pts, {
    toleranceMeters: 500,
    maxPoints: 700,
    anchors: [100, 200, 300],
  });
  for (const i of [100, 200, 300]) {
    assert.ok(
      ancorada.some((p) => p[0] === pts[i][0] && p[1] === pts[i][1]),
      `a ancora ${i} saiu do desenho`,
    );
  }
  // Teto: mesmo sem tolerancia, nunca mais que maxPoints.
  const teto = simplifyRoutePath(pts, { toleranceMeters: 0, maxPoints: 50 });
  assert.equal(teto.length, 50);
  // Curta ou dentro do teto sem tolerancia: a MESMA referencia (nada a fazer).
  assert.equal(simplifyRoutePath(pts, { toleranceMeters: 0, maxPoints: 1000 }), pts);
  assert.equal(simplifyRoutePath(pts.slice(0, 2), { toleranceMeters: 50, maxPoints: 2 }).length, 2);
});

test("teto menor que ancoras + extremos: o ULTIMO vertice nunca sai do corte (B6, 26/09/2026)", () => {
  /*
   * O corte ordenava por importancia e fatiava no teto. Os infinitos (0,
   * ancoras, n-1) vinham primeiro POR INDICE: quando so eles ja passavam do
   * teto, o `slice` cortava o de maior indice — o ultimo vertice. A linha
   * desenhada terminava numa parada do meio, e nao na casa (ou na loja, na
   * volta).
   *
   * Cinco infinitos para tres vagas. Ate o incremento 7 os extremos ficavam
   * e UMA ancora disputava a vaga que sobrava — as outras duas paradas
   * saiam do traco em silencio. O roteiro (§18.3, V3-PER06) proibe isso:
   * agora extremos E paradas sao obrigatorios, e o teto vale para o resto
   * (`teto-menor-que-as-paradas.behavior`).
   */
  const pts = avenidaComRetorno(400);
  const n = pts.length;
  const corte = simplifyRoutePath(pts, {
    toleranceMeters: 0,
    maxPoints: 3,
    anchors: [100, 200, 300],
  });
  assert.equal(corte.length, 5, "as tres paradas e os dois extremos ficam");
  assert.deepEqual(corte[0], pts[0], "o primeiro vertice saiu");
  assert.deepEqual(corte[4], pts[n - 1], "o ultimo vertice saiu do corte");
  assert.deepEqual(
    corte.slice(1, 4),
    [pts[100], pts[200], pts[300]],
    "uma parada saiu do traco",
  );
  // O mesmo pelo teto puro (capRoutePoints), sem ancoras: teto 2 = extremos.
  const doisPontos = capRoutePoints(pts, 2);
  assert.deepEqual(doisPontos, [pts[0], pts[n - 1]]);
  // E com o teto exatamente igual ao numero de infinitos, todos ficam.
  const justo = simplifyRoutePath(pts, {
    toleranceMeters: 0,
    maxPoints: 5,
    anchors: [100, 200, 300],
  });
  assert.deepEqual(justo, [pts[0], pts[100], pts[200], pts[300], pts[n - 1]]);
  // Ordem crescente e sem duplicatas, sempre.
  for (const lista of [corte, doisPontos, justo]) {
    const chaves = lista.map((p) => p.join(","));
    assert.equal(new Set(chaves).size, chaves.length);
  }
});

test("a simplificacao e do DESENHO: cumulative/pointAt da moto medem a perna cheia", () => {
  const pts = avenidaComRetorno(400);
  const cheia = cumulative(pts).total;
  const desenhada = cumulative(simplifyRoutePath(pts, { toleranceMeters: 5, maxPoints: 700 })).total;
  // A reta colapsada mede o mesmo (colinear); o total do desenho e MENOR ou
  // igual — e e por isso que ele nunca pode ser a distancia cobrada.
  assert.ok(desenhada <= cheia + 1e-6);
  assert.ok(Math.abs(desenhada - cheia) < 1, "colineares nao mudam a medida");
  // Com uma tolerancia grosseira o desenho encurta de verdade: a medida
  // cobrada/remunerada tem de vir da perna cheia, nunca do desenho.
  const grosseira = cumulative(simplifyRoutePath(pts, { toleranceMeters: 500, maxPoints: 700 })).total;
  assert.ok(grosseira < cheia);
  // E o geo-sim nao expoe nenhuma funcao que derive dinheiro da geometria.
  assert.doesNotMatch(geoSimSource, /feeCents|deliveryFeeCents|amountReceivedCents|courierPay/);
});

test("niveis por zoom: inteiros presos a [9, 18]; tolerancia de meio pixel no zoom mais fino do nivel; FULL = 0", () => {
  assert.equal(ROUTE_DETAIL_FULL, -1);
  assert.equal(ROUTE_DETAIL_MIN_LEVEL, 9);
  assert.equal(ROUTE_DETAIL_MAX_LEVEL, 18);
  assert.equal(routeDetailLevel(13.7), 13);
  assert.equal(routeDetailLevel(3), 9);
  assert.equal(routeDetailLevel(22), 18);
  assert.equal(routeDetailLevel(Number.NaN), 9);
  assert.equal(routeToleranceMeters(ROUTE_DETAIL_FULL, -23.55), 0);
  const sp13 = routeToleranceMeters(13, -23.55);
  assert.ok(sp13 > 4 && sp13 < 5, `nivel 13 em SP: ${sp13} m`);
  const sp11 = routeToleranceMeters(11, -23.55);
  assert.ok(sp11 > 17 && sp11 < 18, `nivel 11 em SP: ${sp11} m`);
  assert.ok(routeToleranceMeters(18, -23.55) < 0.2);
  // Mais fino quanto mais zoom; mais fino quanto mais perto do polo.
  for (let level = 9; level < 18; level += 1) {
    assert.ok(routeToleranceMeters(level, 0) > routeToleranceMeters(level + 1, 0));
  }
  assert.ok(routeToleranceMeters(12, 60) < routeToleranceMeters(12, 0));
});

test("o cache por chave e limitado e recente-primeiro", () => {
  const cache = createRouteGeometryCache(3);
  cache.set("a", 1);
  cache.set("b", 2);
  cache.set("c", 3);
  assert.equal(cache.get("a"), 1, "ler renova");
  cache.set("d", 4);
  assert.equal(cache.size, 3);
  assert.equal(cache.get("b"), undefined, "o mais antigo saiu");
  assert.equal(cache.get("a"), 1);
  assert.equal(cache.get("d"), 4);
  cache.clear();
  assert.equal(cache.size, 0);
});

test("planRuns anota as EMENDAS da corrida (as paradas), e elas sao as ancoras do desenho", () => {
  const T0 = Date.parse("2026-09-26T12:00:00.000Z");
  const LOJA = { lat: -23.55, lng: -46.63 };
  const perna = (de, para, n) =>
    Array.from({ length: n }, (_, i) => [
      de.lng + ((para.lng - de.lng) * i) / (n - 1),
      de.lat + ((para.lat - de.lat) * i) / (n - 1),
    ]);
  const P1 = { lat: -23.56, lng: -46.64 };
  const P2 = { lat: -23.57, lng: -46.65 };
  const base = {
    status: "DISPATCHED",
    dispatchedAt: new Date(T0).toISOString(),
    deliveredAt: null,
    returnedAt: null,
    arrivedAt: null,
    courierReportedDeliveredAt: null,
    courierReportedReturnAt: null,
    returnGeometry: null,
    returnRouteDurationSec: null,
    courierId: "c-1",
    routeSource: "mapbox",
  };
  const d1 = { ...base, id: "d-1", routeSeq: 1, lat: P1.lat, lng: P1.lng, routeGeometry: perna(LOJA, P1, 40), routeDurationSec: 600, etaMinutes: 10 };
  const d2 = { ...base, id: "d-2", routeSeq: 2, lat: P2.lat, lng: P2.lng, routeGeometry: perna(P1, P2, 30), routeDurationSec: 300, etaMinutes: 15 };
  // Desde o 5.4 a corrida e a do SERVIDOR (`runs[]`); a desta fixture sai da
  // mesma funcao do servidor (`testing/server-runs.mjs`).
  const plano = planRuns([d1, d2], LOJA, serverRunsOf([d1, d2]));
  const run = plano.runs[0];
  // Uma emenda por perna: o fim da perna 1 (indice 39) e o fim da perna 2
  // (a emenda repetida foi absorvida: 39 + 29 = 68).
  assert.deepEqual(run.junctions, [39, 68]);
  assert.deepEqual(run.path[39], [P1.lng, P1.lat]);
  assert.deepEqual(run.path[68], [P2.lng, P2.lat]);
  // Simplificar a corrida com as emendas de ancora, mesmo com tolerancia
  // absurda, preserva a loja, a casa 1 e a casa 2: o plano continua inteiro.
  const latLng = run.path.map(([lng, lat]) => [lat, lng]);
  const podada = simplifyRoutePath(latLng, {
    toleranceMeters: 5_000,
    maxPoints: RUN_LINE_MAX_POINTS,
    anchors: run.junctions,
  });
  assert.deepEqual(podada, [
    [LOJA.lat, LOJA.lng],
    [P1.lat, P1.lng],
    [P2.lat, P2.lng],
  ]);
});
