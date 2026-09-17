import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const source = await readFile(
  new URL("../components/delivery/RoutesDeliveries.tsx", import.meta.url),
  "utf8",
);
const leafletSource = await readFile(
  new URL("../components/delivery/LeafletDeliveryMap.tsx", import.meta.url),
  "utf8",
);
const clockSource = await readFile(
  new URL("./live-clock.js", import.meta.url),
  "utf8",
);

test("delivery fallback reconciles persistent Leaflet layers instead of rebuilding every refetch", () => {
  assert.match(
    leafletSource,
    /deliveryMarkerSignatures\s*=\s*useRef<Map<string, string>>/,
  );
  assert.match(
    leafletSource,
    /zoneShapes\s*=\s*useRef<Map<string, ZoneShape>>/,
  );
  assert.match(leafletSource, /originShape\s*=\s*useRef<OriginShape \| null>/);
  assert.match(
    leafletSource,
    /currentVehicle\?\.signature === vehicleSignature/,
  );
  assert.match(
    leafletSource,
    /deliveryMarkerSignatures\.current\.get\(d\.id\) !== markerSignature/,
  );
  // A espera longa entra na assinatura: o pino cruza o limite sem mudar de
  // lugar nem de estado, e so a assinatura faz o reconcile redesenha-lo.
  assert.match(leafletSource, /waitingLong \? "wait" : "",\s*\]\.join\(":"\)/);
  assert.match(
    leafletSource,
    /for \(const \[id, marker\] of deliveryMarkers\.current\)/,
  );
  assert.match(
    leafletSource,
    /for \(const \[id, vehicle\] of vehicles\.current\)/,
  );
  assert.match(leafletSource, /removeVehicleLayers\(vlayer, vehicle\)/);
  assert.doesNotMatch(
    leafletSource,
    /(?:stat|vlayer|zoneLayer\.current\?)\.clearLayers\(\)/,
  );
});

test("the clock subscribes only time-dependent leaves and never renders the map parent", () => {
  const parentStart = source.indexOf("export const RoutesDeliveries = memo(");
  const listsStart = source.indexOf("const DeliveryLists = memo(");
  const rowStart = source.indexOf("const ActiveRow = memo(");
  assert.notEqual(parentStart, -1);
  assert.notEqual(listsStart, -1);
  assert.notEqual(rowStart, -1);
  const parent = source.slice(
    parentStart,
    source.indexOf("const EMPTY_DELIVERIES"),
  );
  assert.doesNotMatch(
    parent,
    /useDeliveryClock\(|setActiveClockMs|setArrivedVersion|setInterval\(/,
  );
  assert.match(
    source.slice(listsStart, rowStart),
    /useDeliveryClock\(clock, sort === "urgency"\)/,
  );
  assert.match(source.slice(rowStart), /useDeliveryClock\(/);
  assert.doesNotMatch(
    source,
    /setInterval\(/,
    "rows and their parent must not allocate timers",
  );
  assert.match(clockSource, /timer = runtime\.setInterval\(tick, 1_000\)/);
  assert.match(clockSource, /listeners\.size === 1/);
  assert.match(source, /onSelect=\{onSelect\}/);
  assert.match(source, /onAssign=\{onAssign\}/);
});

test("fallback animation stops completed movement and cleans map registries", () => {
  assert.match(leafletSource, /window\.requestAnimationFrame\(tick\)/);
  assert.match(leafletSource, /window\.cancelAnimationFrame\(frame\)/);
  assert.match(leafletSource, /if \(!renderVehicles\(\)\) return;/);
  assert.match(leafletSource, /fraction === vehicle\.lastFraction/);
  assert.match(
    leafletSource,
    /document\.addEventListener\("visibilitychange", syncMotion\)/,
  );
  assert.match(leafletSource, /routeGeometrySignature\(delivery\)/);
  assert.match(leafletSource, /const mountedZoneShapes = zoneShapes\.current/);
  assert.match(leafletSource, /mountedZoneShapes\.clear\(\)/);
  assert.match(leafletSource, /mountedDeliveryMarkerSignatures\.clear\(\)/);
  assert.match(leafletSource, /mountedVehicles\.clear\(\)/);
});

test("Leaflet is lazy, initial fit cannot repeat on polling, and rows remain keyboard selectable", () => {
  assert.doesNotMatch(
    source,
    /import L from "leaflet"|import "leaflet\/dist\/leaflet.css"/,
  );
  assert.match(source, /import\("\.\/LeafletDeliveryMap"\)/);
  assert.match(
    source,
    /const usingMapbox = Boolean\(mapboxToken\) && !mapboxFailed;/,
  );
  assert.match(source, /leafletData\?\.origin \? \(/);
  assert.match(leafletSource, /if \(!lastFitSignature\.current\)/);
  assert.match(leafletSource, /window\.clearTimeout\(invalidateTimer\)/);
  assert.match(leafletSource, /resizeObserver\?\.disconnect\(\)/);
  assert.match(leafletSource, /\[originLat, originLng\]/);
  assert.equal(source.match(/role="button"/g)?.length, 2);
  assert.equal(source.match(/tabIndex=\{0\}/g)?.length, 2);
  assert.equal(
    source.match(/event\.key === "Enter" \|\| event\.key === " "/g)?.length,
    2,
  );
});

// ---- Motor Mapbox GL: invariantes de fluidez -------------------------------
// O serrilhado do mapa vinha do frame reescrever geometria (setData) e caçar
// elemento no DOM (querySelector). O motor agora anima por line-trim-offset
// (paint-only, GPU). Estes contratos impedem reescrita por frame;
// fluidez real depende do dispositivo e e verificada separadamente no navegador.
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
  assert.match(
    mapboxSource,
    /setPaintProperty\(entry\.traveledLayerId, "line-trim-offset"/,
  );
  // O source do veiculo declara lineMetrics (requisito do line-gradient/trim).
  assert.match(mapboxSource, /lineMetrics: true/);
  // O loop nao reescreve geometria nem consulta o DOM.
  const loopStart = mapboxSource.indexOf("const renderVehicles = () =>");
  const loopEnd = mapboxSource.indexOf("useImperativeHandle(", loopStart);
  assert.notEqual(loopStart, -1);
  const loop = mapboxSource.slice(loopStart, loopEnd);
  assert.doesNotMatch(
    loop,
    /setData\(/,
    "the frame loop must never rewrite GeoJSON sources",
  );
  assert.doesNotMatch(
    loop,
    /querySelector/,
    "the frame loop must never query the DOM",
  );
  // Sem o throttle de 100ms que segurava a animacao em ~10fps.
  assert.doesNotMatch(loop, /timestamp - lastFrameAt >= 100/);
  // Rumo e trim so mudam quando ha delta relevante (evita trabalho por frame).
  assert.match(loop, /entry\.lastBearing/);
  assert.match(loop, /entry\.lastFrac/);
});

test("mapbox engine offers functional map kinds and purges dead layers on style swap", () => {
  // Tres tipos funcionais sobre o flagship Standard (+ Standard Satellite).
  assert.match(mapboxSource, /"mapbox:\/\/styles\/mapbox\/standard-satellite"/);
  assert.match(
    mapboxSource,
    /theme",\s*kind === "focus" \? "faded" : "default"/,
  );
  assert.match(mapboxSource, /showPointOfInterestLabels/);
  // setStyle mata sources/layers proprios: o style.load purga os registros
  // (veiculos + assinatura de zonas) para o reconcile reconstruir.
  const handlerStart = mapboxSource.indexOf('created.on("style.load"');
  assert.notEqual(handlerStart, -1);
  const handler = mapboxSource.slice(
    handlerStart,
    mapboxSource.indexOf("/**", handlerStart),
  );
  assert.match(handler, /removeVehicleEntry\(created, entry\)/);
  assert.match(handler, /lastZonesSignature\.current = ""/);
  assert.match(handler, /applyMapKindConfig/);
  // O marcador cacheia o elemento do veiculo (setBearing), nunca o busca por frame.
  assert.match(
    mapboxSource,
    /let vehicleEl = content\.querySelector<HTMLElement>\("\.rd-veh"\)/,
  );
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
    assert.match(
      source,
      /new ResizeObserver\(\(\) => \w+\.resize\(\)\)/,
      `${name} must observe its container`,
    );
    assert.match(
      source,
      /resizeObserver[?]?\.disconnect\(\)/,
      `${name} must disconnect the observer on unmount`,
    );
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

test("mapbox uses demand-driven movement and never takes the camera during overview updates", () => {
  assert.match(mapboxSource, /createMapAnimationLoop/);
  assert.match(mapboxSource, /frac === 1 && entry\.lastFrac === 1/);
  assert.match(mapboxSource, /active \|\|= moving/);
  assert.match(mapboxSource, /surfaceVisible/);
  assert.match(mapboxSource, /styleEpoch,\s*vehicleEpoch,\s*movingSignature/);
  assert.match(mapboxSource, /clockOffsetMs,\s*simSpeed/);
  assert.match(mapboxSource, /if \(!initialFitDone\.current\)/);
  assert.match(mapboxSource, /lastCameraSelection\.current !== selectedId/);
  assert.doesNotMatch(mapboxSource, /fitSignature !== lastFitSignature/);
  assert.match(
    mapboxSource,
    /export const MapboxDeliveryMap = memo\(\s*forwardRef/,
  );
});

test("static route strokes are shared and viewport reconciliation preserves keyboard focus", () => {
  assert.match(mapboxSource, /ensureRouteLayers\(map\)/);
  assert.match(mapboxSource, /layerIds: \[traveledLayerId\]/);
  assert.doesNotMatch(mapboxSource, /rd-veh-\$\{deliveryId\}-halo/);
  assert.doesNotMatch(mapboxSource, /rd-veh-\$\{deliveryId\}-remaining/);
  assert.match(mapboxSource, /root\.contains\(focused\)/);
  assert.match(mapboxSource, /id === selectedIdRef\.current/);
  assert.match(mapboxSource, /map\.off\("move", scheduleViewportRefresh\)/);
  assert.match(mapboxSource, /JSON\.stringify\(feature\.geometry\)/);
});
