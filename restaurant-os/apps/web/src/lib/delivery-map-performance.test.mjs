import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const source = await readFile(
  new URL("../components/delivery/RoutesDeliveries.tsx", import.meta.url),
  "utf8",
);

test("delivery map reconciles persistent Leaflet layers instead of rebuilding every refetch", () => {
  assert.match(source, /deliveryMarkerSignatures\s*=\s*useRef<Map<string, string>>/);
  assert.match(source, /zoneShapes\s*=\s*useRef<Map<string, ZoneShape>>/);
  assert.match(source, /originShape\s*=\s*useRef<OriginShape \| null>/);
  assert.match(source, /currentVehicle\?\.signature === vehicleSignature/);
  assert.match(source, /deliveryMarkerSignatures\.current\.get\(d\.id\) !== markerSignature/);
  assert.match(source, /for \(const \[id, marker\] of deliveryMarkers\.current\)/);
  assert.match(source, /for \(const \[id, vehicle\] of vehicles\.current\)/);
  assert.match(source, /removeVehicleLayers\(vlayer, vehicle\)/);

  assert.doesNotMatch(
    source,
    /(?:stat|vlayer|zoneLayer\.current\?)\.clearLayers\(\)/,
    "operational layers must not be cleared wholesale during overview refetches",
  );
});

test("delivery rows share one parent clock regardless of active fleet size", () => {
  const activeRowStart = source.indexOf("function ActiveRow(");
  assert.notEqual(activeRowStart, -1);
  const activeRowSource = source.slice(activeRowStart);

  assert.match(source, /const \[activeClockMs, setActiveClockMs\] = useState/);
  assert.match(source, /const activeClockTimer = window\.setInterval\(updateActiveClock, 1_000\)/);
  assert.match(source, /nowMs=\{activeClockMs\}/);
  assert.match(activeRowSource, /nowMs: number/);
  assert.doesNotMatch(
    activeRowSource,
    /setInterval\(/,
    "an ActiveRow must never allocate its own interval",
  );

  const intervalCount = source.match(/window\.setInterval\(/g)?.length ?? 0;
  assert.equal(intervalCount, 1, "the feature must own exactly one shared interval");
});

test("live route animation remains requestAnimationFrame-driven and cleans map registries", () => {
  assert.match(source, /window\.requestAnimationFrame\(tick\)/);
  assert.match(source, /window\.cancelAnimationFrame\(frame\)/);
  assert.match(source, /routeGeometrySignature\(delivery\)/);
  assert.match(source, /const mountedZoneShapes = zoneShapes\.current/);
  assert.match(source, /mountedZoneShapes\.clear\(\)/);
  assert.match(source, /mountedDeliveryMarkerSignatures\.clear\(\)/);
  assert.match(source, /mountedVehicles\.clear\(\)/);
});

test("map recreation reapplies tiles, cancels deferred work and rows are keyboard selectable", () => {
  assert.match(source, /const invalidateTimer = window\.setTimeout/);
  assert.match(source, /window\.clearTimeout\(invalidateTimer\)/);
  // O motor Mapbox GL tornou o effect de tiles do Leaflet inerte enquanto ele
  // esta no ar. F13(a): o guard deixou de olhar so para a EXISTENCIA do token
  // e passou a olhar para o motor que esta REALMENTE de pe (`usingMapbox` =
  // token presente E o motor nao desistiu). Se o guard voltar a ser
  // `if (mapboxToken)`, o Leaflet fica inerte tambem quando o Mapbox caiu — e
  // a tela volta a perder o mapa inteiro com a CDN bloqueada.
  assert.match(source, /if \(usingMapbox\) return;/);
  assert.match(source, /\[originLat, originLng, usingMapbox\]/);
  assert.match(
    source,
    /const usingMapbox = Boolean\(mapboxToken\) && !mapboxFailed;/,
  );
  assert.equal(source.match(/role="button"/g)?.length, 2);
  assert.equal(source.match(/tabIndex=\{0\}/g)?.length, 2);
  assert.equal(source.match(/event\.key === "Enter" \|\| event\.key === " "/g)?.length, 2);
});

// ---- Motor Mapbox GL: invariantes de fluidez -------------------------------
// O serrilhado do mapa vinha do frame reescrever geometria (setData) e caçar
// elemento no DOM (querySelector). O motor agora anima por line-trim-offset
// (paint-only, GPU) a 60fps reais. Estes asserts impedem regressao.
const mapboxSource = await readFile(
  new URL("../components/delivery/MapboxDeliveryMap.tsx", import.meta.url),
  "utf8",
);
const miniMapSource = await readFile(
  new URL("../components/delivery/AddressMiniMap.tsx", import.meta.url),
  "utf8",
);

test("mapbox vehicle animation is paint-only: no geometry rewrite, no DOM query per frame", () => {
  // A linha percorrida anima trocando so a paint property line-trim-offset.
  assert.match(mapboxSource, /setPaintProperty\(entry\.traveledLayerId, "line-trim-offset"/);
  // O source do veiculo declara lineMetrics (requisito do line-gradient/trim).
  assert.match(mapboxSource, /lineMetrics: true/);
  // O loop nao reescreve geometria nem consulta o DOM.
  const loopStart = mapboxSource.indexOf("const renderVehicles = () =>");
  const loopEnd = mapboxSource.indexOf("useImperativeHandle(", loopStart);
  assert.notEqual(loopStart, -1);
  const loop = mapboxSource.slice(loopStart, loopEnd);
  assert.doesNotMatch(loop, /setData\(/, "the frame loop must never rewrite GeoJSON sources");
  assert.doesNotMatch(loop, /querySelector/, "the frame loop must never query the DOM");
  // Sem o throttle de 100ms que segurava a animacao em ~10fps.
  assert.doesNotMatch(loop, /timestamp - lastFrameAt >= 100/);
  // Rumo e trim so mudam quando ha delta relevante (evita trabalho por frame).
  assert.match(loop, /entry\.lastBearing/);
  assert.match(loop, /entry\.lastFrac/);
});

test("mapbox engine offers functional map kinds and purges dead layers on style swap", () => {
  // Tres tipos funcionais sobre o flagship Standard (+ Standard Satellite).
  assert.match(mapboxSource, /"mapbox:\/\/styles\/mapbox\/standard-satellite"/);
  assert.match(mapboxSource, /theme", kind === "focus" \? "faded" : "default"/);
  assert.match(mapboxSource, /showPointOfInterestLabels/);
  // setStyle mata sources/layers proprios: o style.load purga os registros
  // (veiculos + assinatura de zonas) para o reconcile reconstruir.
  const handlerStart = mapboxSource.indexOf('created.on("style.load"');
  assert.notEqual(handlerStart, -1);
  const handler = mapboxSource.slice(handlerStart, handlerStart + 500);
  assert.match(handler, /removeVehicleEntry\(created, entry\)/);
  assert.match(handler, /lastZonesSignature\.current = ""/);
  assert.match(handler, /applyMapKindConfig/);
  // O marcador cacheia o elemento do veiculo (setBearing), nunca o busca por frame.
  assert.match(mapboxSource, /let vehicleEl = content\.querySelector<HTMLElement>\("\.rd-veh"\)/);
});

test("mapbox maps follow their container size instead of freezing at creation", () => {
  // POR QUE ISTO EXISTE. Medido na producao (01/08/2026): canvas de 704x300
  // dentro de um host de 704x764. O GL JS mede o container UMA vez, na criacao;
  // quando a casca cresce depois (grid assentando, painel lateral, modal
  // abrindo, DevTools), o canvas congela e o resto da area fica sem mapa —
  // no tema escuro isso le exatamente como "o mapa nao carregou".
  // Reproduzido em Chrome headless: sem observer o canvas fica em 704x300
  // quando o host vai para 764; com observer acompanha.
  for (const [name, source] of [
    ["MapboxDeliveryMap", mapboxSource],
    ["AddressMiniMap", miniMapSource],
  ]) {
    assert.match(source, /new ResizeObserver\(\(\) => \w+\.resize\(\)\)/, `${name} must observe its container`);
    assert.match(source, /resizeObserver[?]?\.disconnect\(\)/, `${name} must disconnect the observer on unmount`);
  }
});

test("map container beats the mapbox stylesheet in the cascade", async () => {
  // POR QUE ISTO EXISTE. Reproduzido localmente em 01/08/2026: o container do
  // mapa media 1030x0 dentro de um host de 1030x780, e como ele carrega
  // `overflow: hidden` o canvas (filho absoluto, 1030x300) era recortado por
  // inteiro. Mapa carregado, tiles baixados, rAF rodando, tela vazia, console
  // limpo — o pior tipo de bug.
  //
  // Causa: o GL JS carimba `mapboxgl-map` no MESMO elemento que leva
  // `rd-mbx-canvas`, e o mapbox-gl.css (injetado por <link> em runtime, depois
  // da folha do app) declara `.mapboxgl-map { position: relative }` com a
  // MESMA especificidade. Empate resolve por ordem e o Mapbox ganhava.
  const css = await readFile(
    new URL("../components/delivery/delivery-v2.css", import.meta.url),
    "utf8",
  );
  assert.match(
    css,
    /\.rd-map\s+\.rd-mbx-canvas\s*\{[^}]*position:\s*absolute/,
    "o container do mapa precisa de seletor mais especifico que .mapboxgl-map",
  );
  assert.doesNotMatch(
    css,
    /^\s*\.rd-mbx-canvas\s*[,{]/m,
    "seletor cru .rd-mbx-canvas empata com .mapboxgl-map e perde por ordem de carga",
  );
});
