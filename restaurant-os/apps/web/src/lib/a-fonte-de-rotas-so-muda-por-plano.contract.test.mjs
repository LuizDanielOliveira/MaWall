import assert from "node:assert/strict";
import { readFile } from "../../../../scripts/lib/read-contract-source.mjs";
import test from "node:test";
import ts from "typescript";
import { serverRunsOf } from "./testing/server-runs.mjs";

/**
 * A FONTE DE ROTAS SO MUDA POR PLANO (26/09/2026) — H2.2, executado.
 *
 * O `setData` de uma fonte GeoJSON manda a geometria inteira para o worker
 * tesselar. Uma fonte de rotas reescrita a cada tick do ETA, a cada
 * recebimento de dinheiro ou a cada refetch e o serrilhado que o dono relatou
 * — e dinheiro nao tem nada a ver com onde a moto esta. O que se prova aqui,
 * com o geo-sim REAL e recortes reais do motor Mapbox:
 *
 *  1. as assinaturas da corrida (`planRuns`) NAO mudam com settledAt,
 *     amountReceivedCents, bill, paymentStatus, returnLate, version. Desde o
 *     5.4 sao DUAS: `pathSignature` (o que a linha desenha — a que guarda a
 *     fonte de rotas) muda com a geometria; `motionSignature` (o que a moto
 *     faz — a que guarda o veiculo e o laco) muda com startsAt (a conclusao
 *     aceita da anterior), status, duracao e geometria;
 *  2. a colecao de rotas do Mapbox (`routesCollection` real) pede detalhe
 *     cheio para a corrida selecionada e o nivel do zoom para as outras, e a
 *     linha vem do cache — pedir de novo nao refaz geometria;
 *  3. no motor, a escrita de ROUTES_SOURCE e guardada pela assinatura do
 *     identidade + plano; cor muda pela pintura, sem reenviar geometria.
 *     A assinatura do laco (`movingSignature`) tambem nao le
 *     dinheiro; e o laco nao escreve fonte nenhuma (ja pinado em
 *     delivery-map-performance).
 */

const dir = new URL("../components/delivery/", import.meta.url);
const read = async (rel) => readFile(new URL(rel, dir), "utf8");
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
const geoSimUrl = (() => {
  const { outputText } = ts.transpileModule(
    geoSimSource.replace(
      'import { formatCurrency } from "../../ui/formatters";',
      "const formatCurrency = (cents) => String(cents);",
    ),
    { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 } },
  );
  return `data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`;
})();
const geoSim = await import(geoSimUrl);
/*
 * Desde o 5.4 (Entregas V3) a corrida e a do SERVIDOR (`runs[]`); as desta
 * fixture saem da MESMA funcao do servidor (`testing/server-runs.mjs`).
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

const T0 = Date.parse("2026-09-26T12:00:00.000Z");
const MIN = 60_000;
const LOJA = { lat: -23.55, lng: -46.63 };
const ROTA = [
  [-46.63, -23.55],
  [-46.64, -23.56],
];
const ROTA2 = [
  [-46.64, -23.56],
  [-46.65, -23.57],
];
function entrega(over = {}) {
  return {
    id: "d-1",
    version: 3,
    status: "DISPATCHED",
    dispatchedAt: new Date(T0).toISOString(),
    deliveredAt: null,
    returnedAt: null,
    arrivedAt: null,
    settledAt: null,
    courierReportedDeliveredAt: null,
    courierReportedReturnAt: null,
    routeGeometry: ROTA,
    returnGeometry: null,
    routeDurationSec: 600,
    returnRouteDurationSec: null,
    routeSeq: 1,
    routeSource: "mapbox",
    lat: -23.56,
    lng: -46.64,
    etaMinutes: 10,
    courierId: "c-1",
    paymentStatus: "PENDING",
    amountReceivedCents: null,
    bill: null,
    returnLate: false,
    ...over,
  };
}
/** O que a LINHA da corrida desenha: guarda a fonte de rotas. */
const traco = (...entregas) => planRuns(entregas, LOJA).runs[0].pathSignature;
/** O que a MOTO da corrida faz: guarda o veiculo e o laco. */
const moto = (...entregas) => planRuns(entregas, LOJA).runs[0].motionSignature;
/** As duas juntas: dinheiro nao pode mexer em nenhuma. */
const assinatura = (...entregas) =>
  `${traco(...entregas)}#${moto(...entregas)}`;

test("a assinatura do plano ignora dinheiro, baixa, conta e versao — e le fato, status e geometria", () => {
  const base = assinatura(entrega());
  for (const dinheiro of [
    { settledAt: new Date(T0 + 9 * MIN).toISOString() },
    { amountReceivedCents: 5_000 },
    { bill: { totalCents: 4_500, paidCents: 0, remainingCents: 4_500 } },
    { paymentStatus: "PAID_AT_DOOR" },
    { returnLate: true },
    { version: 4 },
    { totalCents: 9_999 },
  ]) {
    assert.equal(
      assinatura(entrega(dinheiro)),
      base,
      `a fonte de rotas seria reescrita por ${Object.keys(dinheiro)[0]}`,
    );
  }
  // O que MUDA a corrida muda a assinatura: a moto le fato, status e
  // duracao; a linha le a geometria (e so ela reescreve a fonte de rotas).
  assert.notEqual(moto(entrega({ status: "DELIVERED", deliveredAt: new Date(T0 + 8 * MIN).toISOString() })), moto(entrega()), "status");
  assert.notEqual(traco(entrega({ routeGeometry: [...ROTA, [-46.641, -23.561]] })), traco(entrega()), "geometria");
  assert.notEqual(moto(entrega({ routeGeometry: [...ROTA, [-46.641, -23.561]] })), moto(entrega()), "geometria na moto");
  assert.notEqual(moto(entrega({ routeDurationSec: 900 })), moto(entrega()), "duracao da perna");
  // startsAt: a conclusao aceita da parada anterior abre a proxima perna.
  const p1 = entrega();
  const p2 = entrega({ id: "d-2", routeSeq: 2, routeGeometry: ROTA2, lat: -23.57, lng: -46.65, etaMinutes: 15, routeDurationSec: 300 });
  const antes = moto(p1, p2);
  const depois = moto(
    { ...p1, status: "DELIVERED", deliveredAt: new Date(T0 + 9 * MIN).toISOString() },
    p2,
  );
  assert.notEqual(antes, depois, "o fato que abre a perna 2 tem de entrar");
  assert.match(depois, /2026-09-26T12:09:00\.000Z/, "startsAt da perna 2 na assinatura");
  // E a baixa do dinheiro da parada 1 (settledAt) NAO reentra depois disso —
  // nem na moto, nem na linha.
  const baixada = { ...p1, status: "DELIVERED", deliveredAt: new Date(T0 + 9 * MIN).toISOString(), settledAt: new Date(T0 + 20 * MIN).toISOString(), amountReceivedCents: 4_500 };
  assert.equal(moto(baixada, p2), depois);
  assert.equal(
    traco(baixada, p2),
    traco({ ...p1, status: "DELIVERED", deliveredAt: new Date(T0 + 9 * MIN).toISOString() }, p2),
  );
  // O geo-sim nem LE esses campos (os comentarios dele citam `settledAt`
  // exatamente para dizer que nao o le — por isso a varredura e do codigo).
  const codigo = geoSimSource.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  assert.doesNotMatch(
    codigo,
    /\.settledAt\b|\.amountReceivedCents\b|\.paymentStatus\b|\.bill\b|\.totalCents\b/,
  );
});

test("routesCollection (real): selecionada em detalhe cheio, as outras no nivel do zoom, do cache", async () => {
  const recorte = [
    trecho(mapbox, "interface RunLine {", "\n}\n"),
    trecho(mapbox, "class RunLineRegistry extends Map<string, RunLine> {", "\n}\n"),
    trecho(mapbox, "function runLineFor(", "\n}\n"),
    trecho(mapbox, "const toLngLat = (", ";\n"),
    trecho(mapbox, "function lineFeature(", "\n}\n"),
    trecho(mapbox, "function routesCollection(", "\n}\n"),
  ].join("\n");
  const probes = await importarTs(
    `import { simplifyRoutePath, routeToleranceMeters, RUN_LINE_MAX_POINTS, ROUTE_DETAIL_FULL, ROUTE_DETAIL_MIN_LEVEL, createRouteGeometryCache, planRuns } from ${JSON.stringify(geoSimUrl)};
    type LngLatLike = [number, number];
    type DeliveryRun = any; type GeoFeature = any; type FeatureCollection = any; type LineFeature = any;
    type RouteGeometryCache<T> = any;
    ${recorte}
    export { RunLineRegistry, runLineFor, routesCollection };`,
  );
  const { RunLineRegistry, runLineFor, routesCollection } = probes;
  const { createRouteGeometryCache, ROUTE_DETAIL_FULL } = geoSim;
  // Uma perna densa (200 pontos quase colineares com um desvio no meio).
  const densa = Array.from({ length: 200 }, (_, i) => [
    -46.63 - i * 0.0002,
    -23.55 - i * 0.0001 + (i === 100 ? 0.002 : 0),
  ]);
  const a = entrega({ id: "a", courierId: "c-a", routeGeometry: densa, lat: densa[199][1], lng: densa[199][0] });
  const b = entrega({ id: "b", courierId: "c-b", routeGeometry: densa.map(([lng, lat]) => [lng + 0.05, lat]), lat: densa[199][1], lng: densa[199][0] + 0.05 });
  const plano = planRuns([a, b], LOJA);
  const cache = createRouteGeometryCache();
  let rebuilds = 0;
  const registry = new RunLineRegistry();
  for (const run of plano.runs) {
    registry.set(run.id, runLineFor(run, "#123456", cache, () => (rebuilds += 1)));
  }
  registry.level = 11;
  const runA = plano.runs[0].id;
  const colecao = routesCollection(registry, runA);
  assert.equal(colecao.features.length, 2);
  const [fa, fb] = colecao.features;
  assert.equal(fa.properties.selected, 1);
  assert.equal(fb.properties.muted, 1);
  // A selecionada em cheio (200 pontos: dentro do teto, nada podado); a
  // outra podada para o nivel 11 (~17 m): a reta colapsa, o desvio fica.
  assert.equal(fa.geometry.coordinates.length, 200);
  assert.ok(fb.geometry.coordinates.length < 10, `b: ${fb.geometry.coordinates.length}`);
  assert.deepEqual(fb.geometry.coordinates[0], plano.runs[1].path[0]);
  assert.deepEqual(fb.geometry.coordinates.at(-1), plano.runs[1].path.at(-1));
  assert.equal(rebuilds, 2, "uma construcao por (corrida, nivel)");
  // Pedir de novo (refetch com o mesmo plano, mesma selecao): zero rebuild.
  routesCollection(registry, runA);
  assert.equal(rebuilds, 2);
  // Trocar a selecao: a antiga cai para o nivel 11 (1 rebuild), a nova sobe
  // para o cheio (1 rebuild); voltar depois vem do cache.
  routesCollection(registry, plano.runs[1].id);
  assert.equal(rebuilds, 4);
  routesCollection(registry, runA);
  assert.equal(rebuilds, 4);
  // Trocar de nivel: uma construcao por corrida nao selecionada.
  registry.level = 15;
  routesCollection(registry, runA);
  assert.equal(rebuilds, 5);
  assert.equal(ROUTE_DETAIL_FULL, -1);
});

test("no motor, a fonte de rotas muda por identidade+plano, selecao ou nivel; cor muda so na pintura e o laco nao le dinheiro", () => {
  // Uma corrida nova precisa de uma feature nova mesmo com caminho igual.
  // Tema/cor nao fazem parte da assinatura: nao podem retesselar a linha.
  assert.match(
    mapbox,
    /routeSignature \+= `\$\{run\.id\}#\$\{run\.pathSignature\}\|`;/,
  );
  assert.match(mapbox, /if \(routesChanged \|\| routesWritten\.current !== routeSignature\) \{/);
  const geometryWrite = trecho(
    mapbox,
    "if (routesChanged || routesWritten.current !== routeSignature) {",
    '\n          diag.count("setDataCalls");\n        }',
  );
  assert.match(
    geometryWrite,
    /\.getSource\(ROUTES_SOURCE\)\s*\?\.setData\(routesCollection\(runLines\.current, focusRunId\)\)/,
  );
  assert.doesNotMatch(geometryWrite, /applyOverlayPalette/);
  assert.match(
    mapbox.slice(mapbox.indexOf(geometryWrite) + geometryWrite.length),
    /applyOverlayPalette\(map, paintWriter, runLines\.current, palette, theme\);/,
  );
  const paletteWrite = trecho(
    mapbox,
    "function applyOverlayPalette(",
    "\n}\n",
  );
  assert.match(
    paletteWrite,
    /writer\.set\(\s*map,\s*ROUTES_REMAINING,\s*"line-color",\s*mapColorExpression\(\s*"runId",\s*\[\.\.\.runs\]\.map\(\(\[id, run\]\) => \[id, run\.color\]\),/,
  );
  assert.doesNotMatch(paletteWrite, /setData|getSource|routesCollection/);
  // A troca de selecao/nivel reescreve UMA vez, guardada pelas duas marcas.
  assert.match(
    mapbox,
    /routesFocusWritten\.current !== focusRunId \|\|\s*routeLevelWritten\.current !== detailLevel/,
  );
  // O nivel so muda em `zoomend`, nunca em `zoom`/`move`.
  assert.match(mapbox, /map\.on\("zoomend", syncDetailLevel\)/);
  assert.doesNotMatch(mapbox, /map\.on\("zoom", /);
  // A assinatura do laco (quem esta em movimento) nao le dinheiro nem baixa.
  const movendo = trecho(mapbox, "const movingSignature = useMemo(", "}, [deliveries, runPlan]);");
  assert.doesNotMatch(movendo, /settledAt|amountReceivedCents|bill|paymentStatus|totalCents/);
  // As linhas do Leaflet so renascem quando a assinatura do PLANO muda.
  assert.match(leaflet, /if \(existente\?\.signature === run\.pathSignature\) continue;/);
  const movendoLeaflet = trecho(leaflet, "const movingSignature = useMemo(", "[data?.deliveries, runPlan],");
  assert.doesNotMatch(movendoLeaflet, /settledAt|amountReceivedCents|bill|paymentStatus|totalCents/);
  // A linha da corrida e pedida por nivel, com as emendas de ancora, nos dois.
  for (const fonte of [mapbox, leaflet]) {
    assert.match(fonte, /anchors: run\.junctions,/);
    assert.match(fonte, /maxPoints: RUN_LINE_MAX_POINTS,/);
  }
});
