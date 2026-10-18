import assert from "node:assert/strict";
import { readFile } from "../../../../scripts/lib/read-contract-source.mjs";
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
  /*
   * SO O ATRIBUTO JSX CONTA. Desde 18/09/2026 a tela tambem carrega
   * `role="button"` DENTRO de um seletor CSS (`paraSoNoBotao` pergunta ao
   * `closest` se o alvo do clique e interativo). Aquilo nao e uma linha
   * operavel pelo teclado; contar a ocorrencia crua transformaria um
   * guarda de clique em "apareceu uma terceira linha". O `[` antes marca
   * o seletor, e e por ele que as duas familias de linha seguem sendo
   * duas.
   */
  assert.equal(source.match(/(?<!\[)role="button"/g)?.length, 2);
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

test("nenhum registro do Leaflet sobrevive ao remount do mapa — nem o do entregador ao vivo", () => {
  /*
   * O DONO CORRIGE O PINO DA LOJA e o entregador SOME DO MAPA.
   *
   * `POST /delivery/location` troca `origin`, e o effect de montagem depende de
   * `[originLat, originLng]`: o mapa e destruido e recriado. Todo registro que
   * a limpeza esquecer atravessa o remount cheio de objetos presos ao mapa
   * MORTO. Com `liveSignatures` sobrevivente, o reconcile le a mesma assinatura
   * e da `continue` — o marcador nunca nasce no mapa novo, e `setLatLng`/
   * `setIcon` passam a mexer num orfao. Ao mesmo tempo
   * `couriersWithLivePosition` continua devolvendo aquele id, e por causa dele
   * o veiculo simulado daquela pessoa tambem nao e desenhado: nem ponto ao
   * vivo, nem moto, ate o componente desmontar.
   *
   * A assercao nao lista os registros a mao: ela DESCOBRE todo
   * `useRef<Map<...>>` do arquivo e cobra limpeza de cada um. Um registro novo
   * que esqueca a limpeza cai aqui no dia em que for escrito.
   */
  const efeito = leafletSource.slice(
    leafletSource.indexOf("const mountedZoneShapes = zoneShapes.current;"),
    leafletSource.indexOf("}, [originLat, originLng]);"),
  );
  assert.ok(
    efeito.length > 0,
    "o effect de montagem do Leaflet mudou de forma",
  );
  assert.match(efeito, /map\.remove\(\);/);

  const registros = [
    ...leafletSource.matchAll(
      /const (\w+) = useRef<Map<[^>]*>>\(new Map\(\)\)/g,
    ),
  ].map((m) => m[1]);
  assert.ok(
    registros.includes("liveMarkers") && registros.includes("liveSignatures"),
    "o marcador ao vivo deixou de ser um registro do Leaflet",
  );
  assert.ok(
    registros.length >= 6,
    `registros encontrados: ${registros.length}`,
  );
  for (const nome of registros) {
    const preso = `mounted${nome[0].toUpperCase()}${nome.slice(1)}`;
    assert.ok(
      efeito.includes(`const ${preso} = ${nome}.current;`),
      `a limpeza nao prende ${nome} (esperado ${preso})`,
    );
    assert.ok(
      efeito.includes(`${preso}.clear();`),
      `${nome} sobrevive ao remount do mapa: falta ${preso}.clear()`,
    );
  }
  // E o marcador vivo sai da CAMADA antes de o registro ser esvaziado — o
  // Mapbox ja faz isso (`marker.destroy()`), e a assimetria era o sinal.
  assert.match(
    efeito,
    /for \(const \[, marker\] of mountedLiveMarkers\) marker\.remove\(\);/,
  );
  assert.match(
    mapboxSource,
    /for \(const \[, marker\] of mountedLiveMarkers\) marker\.destroy\(\);/,
  );
});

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
  // (veiculos + assinatura de zonas) para o reconcile reconstruir. Desde
  // 26/09/2026 o handler tem NOME (`onStyleLoad`) para a limpeza do Map o
  // remover como remove os demais — o recorte comeca na declaracao dele.
  const handlerStart = mapboxSource.indexOf("const onStyleLoad = () => {");
  assert.notEqual(handlerStart, -1);
  const handler = mapboxSource.slice(
    handlerStart,
    mapboxSource.indexOf("/**", handlerStart),
  );
  assert.match(handler, /created\.on\("style\.load", onStyleLoad\);/);
  assert.match(mapboxSource, /created\.off\("style\.load", onStyleLoad\);/);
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
  // 18/09/2026: so quem esta EM ROTA NA TELA mantem o laco vivo (era
  // `active ||= moving`, que somava quem andava fora da tela e deixava o laco
  // sondando a 1 Hz sem nada para desenhar).
  assert.match(mapboxSource, /activeVisible \|\|= moving/);
  assert.doesNotMatch(mapboxSource, /\bactive \|\|= moving/);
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
  // O contorno do alcance entra na assinatura pela IDENTIDADE (V3-PER02,
  // incremento 7): serializa-lo a cada reconcile lia todos os vertices numa
  // batida de GPS. Contorno novo continua reescrevendo a fonte — a prova de
  // comportamento esta em `o-gps-no-mapa-toca-so-a-moto.behavior`.
  assert.match(mapboxSource, /objectId\(feature\.geometry\)/);
  assert.doesNotMatch(mapboxSource, /JSON\.stringify\(feature\.geometry\)/);
});

/*
 * ============================================================================
 * DESEMPENHO POR CONSTRUCAO (18/09/2026) — "melhorar MUITO o desempenho do
 * mapa, nao pode travar".
 *
 * O Mapbox so roda em producao (nao ha token no ambiente); o que se prova
 * aqui e a CONSTRUCAO, nao a medida. Cada asserção abaixo reprova sozinha se
 * a regra cair — a perturbacao mental de cada uma:
 *
 *  1. `data-map-busy`: apagar o atributo do modulo, tirar um dos cinco
 *     eventos de camera da lista, acordar o laco a cada `idle` (segundo
 *     laco), ou esquecer o `set("routes", false)` na limpeza — cada um
 *     derruba uma asserção diferente. Um vidro NOVO com blur fora do bloco
 *     `[data-map-busy]` reprova pela varredura de regras.
 *  2. Raio: qualquer `blur(11px..99px)` na folha reprova; 16px reprova.
 *  3. Cadencia: `MAP_LOOP_STEP_MS` != 125, `getDelayMs` devolvendo 0 (rAF a
 *     60 Hz), a fase do tracejado com a constante antiga de 90 ms, ou a
 *     posicao sem o passo de 250 ms — tudo reprova; a prova de runtime roda o
 *     laco de verdade com um scheduler falso e conta timers, nao quadros.
 *  4. Pausas: tirar `document.visibilityState` de `surfaceVisible`, o
 *     `!cameraMoving.current` do `wake`, o `document.hidden ||
 *     cameraMoving.current` do Leaflet, ou o `return activeVisible` (laco que
 *     nao para sem rota visivel) reprova.
 *  5. rAF: um `requestAnimationFrame(` a mais em qualquer dos quatro
 *     arquivos reprova (os dois de sempre por motor, zero nos modulos).
 *  6. `setPaintProperty` fora do laco: 2 em d36bf295 (cor do percorrido no
 *     reconcile, esmaecer na selecao); 3 reprova. Dentro do laco cada
 *     escrita e guardada por comparacao (trim so com delta, fase so quando
 *     muda).
 *  7. Vidro legivel sem blur: o contraste do `--ros-text-soft` sobre o vidro
 *     composto sobre o pior pixel do mapa e CALCULADO aqui (>= 4,5:1); baixar
 *     o tom do vidro de volta a 0,72/0,78 reprova.
 *  8. Animacao sutil: cada regra nova e CSS (`animation`/`transition`) em
 *     marcador HTML; os keyframes so tocam `transform`/`opacity`/`scale`;
 *     o bloco de movimento reduzido desliga cada uma; tirar qualquer um
 *     reprova. O "parado" e dado real (relogio de chegada) e classe trocada
 *     na transicao — um `setTimeout` para isso reprova.
 *  9. Dock e calha: piso da pagina maior que a area util de 640px reprova;
 *     a fila sem `min-block-size: 0`/`overflow-y: auto` reprova; as fichas
 *     com `flex` que encolhe reprova; a calha sem a regra `html[data-rd-page]`
 *     (posta e tirada pela Central) reprova, e um `html:has(...)` tambem;
 *     tirar o `scrollbar-gutter: stable` da casca reprova.
 * ============================================================================
 */
import ts from "typescript";

const css = await readFile(
  new URL("../components/delivery/delivery-v2.css", import.meta.url),
  "utf8",
);
const tokensCss = await readFile(
  new URL("../design-system/v2/tokens.css", import.meta.url),
  "utf8",
);
// O substrato de Entregas saiu da folha global para o chunk da tela; as duas
// metades continuam sendo a "folha legada" que estes contratos vigiam.
const shellCss =
  (await readFile(new URL("../styles.css", import.meta.url), "utf8")) +
  (await readFile(
    new URL("../components/delivery/substrate.css", import.meta.url),
    "utf8",
  ));
const geoSimSource = await readFile(
  new URL("../components/delivery/geo-sim.ts", import.meta.url),
  "utf8",
);
const busySource = await readFile(
  new URL("./map-busy.ts", import.meta.url),
  "utf8",
);
const animationSource = await readFile(
  new URL("./map-animation.ts", import.meta.url),
  "utf8",
);

async function importTs(sourceText) {
  const { outputText } = ts.transpileModule(sourceText, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ES2022,
    },
  });
  return import(
    `data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`
  );
}

const { createMapBusyFlag, mapBusyTarget, MAP_BUSY_ATTRIBUTE } =
  await importTs(busySource);
const {
  createMapAnimationLoop,
  MAP_LOOP_STEP_MS,
  MAP_POSITION_STEP_MS,
  MAP_LOOP_STEP_LITE_MS,
  MAP_POSITION_STEP_LITE_MS,
} = await importTs(animationSource);
// geo-sim importa o formatador de moeda (../../ui/formatters): so o helper
// puro do rumo e transpilado, sem a arvore de dependencias.
const { unwrapBearing } = await importTs(
  geoSimSource.slice(
    geoSimSource.indexOf("export function unwrapBearing("),
    geoSimSource.indexOf("export function pointAt("),
  ),
);

/** O bloco de uma regra pela linha exata do seletor (como no contrato de Entregas). */
function cssBlock(sheet, selectorLine) {
  const start = sheet.indexOf(selectorLine);
  assert.notEqual(start, -1, `regra ausente: ${selectorLine}`);
  return sheet.slice(start, sheet.indexOf("}", start) + 1);
}

/** Um bloco INTEIRO (chaves aninhadas: @keyframes) pela linha exata do seletor. */
function cssRule(sheet, selectorLine) {
  const start = sheet.indexOf(selectorLine);
  assert.notEqual(start, -1, `regra ausente: ${selectorLine}`);
  let depth = 0;
  for (let index = start; index < sheet.length; index += 1) {
    if (sheet[index] === "{") depth += 1;
    else if (sheet[index] === "}") {
      depth -= 1;
      if (depth === 0) return sheet.slice(start, index + 1);
    }
  }
  assert.fail(`bloco sem fim: ${selectorLine}`);
}

/** Os corpos de todos os `@media (prefers-reduced-motion: reduce)` da folha. */
function reducedMotionBlocks(sheet) {
  const marker = "@media (prefers-reduced-motion: reduce) {";
  const bodies = [];
  let from = sheet.indexOf(marker);
  while (from !== -1) {
    let depth = 0;
    let index = from + marker.length - 1;
    for (; index < sheet.length; index += 1) {
      if (sheet[index] === "{") depth += 1;
      else if (sheet[index] === "}") {
        depth -= 1;
        if (depth === 0) break;
      }
    }
    bodies.push(sheet.slice(from + marker.length, index));
    from = sheet.indexOf(marker, index);
  }
  assert.ok(bodies.length > 0, "a folha nao tem bloco de movimento reduzido");
  return bodies.join("\n");
}

const mapboxLoopStart = mapboxSource.indexOf("const renderVehicles = () =>");
const mapboxLoopEnd = mapboxSource.indexOf(
  "useImperativeHandle(",
  mapboxLoopStart,
);
const mapboxLoop = mapboxSource.slice(mapboxLoopStart, mapboxLoopEnd);
const mapboxOutsideLoop =
  mapboxSource.slice(0, mapboxLoopStart) + mapboxSource.slice(mapboxLoopEnd);
const leafletLoopStart = leafletSource.indexOf("const renderVehicles = () =>");
const leafletLoop = leafletSource.slice(
  leafletLoopStart,
  leafletSource.indexOf("useImperativeHandle(", leafletLoopStart),
);

function fakeElement() {
  const attributes = new Map();
  let writes = 0;
  return {
    attributes,
    get writes() {
      return writes;
    },
    setAttribute(name, value) {
      writes += 1;
      attributes.set(name, value);
    },
    removeAttribute(name) {
      writes += 1;
      attributes.delete(name);
    },
    getAttribute(name) {
      return attributes.get(name) ?? null;
    },
  };
}

test("o mapa ocupado desliga o vidro: data-map-busy nasce dos eventos certos, nos dois motores", () => {
  assert.equal(MAP_BUSY_ATTRIBUTE, "data-map-busy");
  // Runtime do modulo: razoes independentes, valor ordenado, escrita so na
  // transicao, atributo removido (nao vazio) quando nada ocupa o mapa.
  const page = fakeElement();
  const busy = createMapBusyFlag(page);
  busy.set("camera", true);
  assert.equal(page.getAttribute("data-map-busy"), "camera");
  busy.set("camera", true);
  assert.equal(page.writes, 1, "repetir a mesma razao nao toca o DOM");
  busy.set("routes", true);
  assert.equal(page.getAttribute("data-map-busy"), "camera routes");
  busy.set("camera", false);
  assert.equal(page.getAttribute("data-map-busy"), "routes");
  assert.equal(busy.has("routes"), true);
  busy.set("routes", false);
  assert.equal(page.attributes.has("data-map-busy"), false);
  assert.equal(page.writes, 4);
  busy.set("camera", true);
  busy.set("routes", true);
  busy.clear();
  assert.equal(page.attributes.has("data-map-busy"), false);
  busy.clear();
  assert.equal(page.writes, 7, "limpar o que ja esta limpo nao escreve");
  assert.doesNotThrow(() => createMapBusyFlag(null).set("camera", true));
  // A raiz e `.rd-page`; sem ela, o proprio host.
  const root = { id: "page" };
  const host = {
    closest: (selector) => (selector === ".rd-page" ? root : null),
  };
  assert.equal(mapBusyTarget(host), root);
  const orphan = { closest: () => null };
  assert.equal(mapBusyTarget(orphan), orphan);
  assert.equal(mapBusyTarget(null), null);

  // Mapbox: os cinco eventos de camera, so a TRANSICAO escreve, `idle` e
  // "parado" por definicao, e a camera suspende/acorda o laco.
  assert.match(
    mapboxSource,
    /const CAMERA_EVENTS = \[\s*"movestart",\s*"moveend",\s*"zoomstart",\s*"zoomend",\s*"idle",\s*\] as const;/,
  );
  assert.match(
    mapboxSource,
    /for \(const type of CAMERA_EVENTS\) map\.on\(type, syncCamera\);/,
  );
  assert.match(
    mapboxSource,
    /for \(const type of CAMERA_EVENTS\) map\.off\(type, syncCamera\);/,
  );
  assert.match(
    mapboxSource,
    /const moving = type === "idle" \? false : map\.isMoving\(\);/,
  );
  assert.match(mapboxSource, /if \(cameraMoving\.current === moving\) return;/);
  assert.match(mapboxSource, /busy\.set\("camera", moving\);/);
  assert.match(
    mapboxSource,
    /if \(moving\) \{\s*animationLoop\.current\?\.suspend\(\);\s*gpsMotion\.current\?\.settle\(\);\s*\} else animationLoop\.current\?\.wake\(\);/,
  );
  assert.match(
    mapboxSource,
    /createMapBusyFlag\(mapBusyTarget\(hostRef\.current\)\)/,
  );
  assert.match(mapboxSource, /busy\.clear\(\);/);
  // O laco marca `routes` ao andar e solta ao parar e na limpeza.
  assert.match(
    mapboxLoop,
    /busyFlag\.current\?\.set\("routes", activeVisible && !reduceMotion\);/,
  );
  assert.match(mapboxLoop, /busyFlag\.current\?\.set\("routes", false\);/);

  // Leaflet: paridade — movestart/zoomstart ligam, moveend desliga e retoma.
  assert.match(
    leafletSource,
    /createMapBusyFlag\(mapBusyTarget\(mapRef\.current\)\)/,
  );
  assert.match(
    leafletSource,
    /map\.on\("movestart", cameraStart\);\s*map\.on\("zoomstart", cameraStart\);\s*map\.on\("moveend", cameraEnd\);/,
  );
  assert.match(leafletSource, /busy\.set\("camera", true\);/);
  assert.match(
    leafletSource,
    /busy\.set\("camera", false\);\s*resumeMotion\.current\?\.\(\);/,
  );
  assert.match(
    leafletLoop,
    /busyFlag\.current\?\.set\("routes", moving && !reduceMotion\);/,
  );
  assert.match(leafletLoop, /busyFlag\.current\?\.set\("routes", false\);/);

  /*
   * A FOLHA: NENHUM VIDRO BORRA O MAPA (04/10/2026). Ate aqui o blur saia
   * so enquanto o mapa se mexia (`[data-map-busy]`) e voltava com ele parado.
   * No MacBook Intel do dono (GPU integrada, Retina) a GPU foi a 93-95% so de
   * ter Entregas aberta: o compositor refaz o desfoque de cada vidro a cada
   * quadro do canvas por baixo, e o canvas do mapa repinta com moto andando.
   * Agora o vidro e o tom translucido de sempre (`--ros-glass`, medido para
   * ler SEM blur no teste seguinte) em qualquer aparelho — o mesmo visual que
   * o operador ja via toda vez que arrastava o mapa. O `data-map-busy`
   * continua: ele ainda pausa a decoracao (radar da origem) com a camera
   * andando.
   */
  const cssSemComentarios = css.replace(/\/\*[\s\S]*?\*\//g, "");
  assert.doesNotMatch(
    cssSemComentarios,
    /backdrop-filter:(?!\s*none\b)[^;]+;/,
    "um vidro desta folha voltou a borrar o que esta por baixo",
  );
  const declaracoes = [
    ...cssSemComentarios.matchAll(/backdrop-filter:\s*([^;]+);/g),
  ].map(([, value]) => value.trim());
  assert.ok(
    declaracoes.length >= 7,
    `a folha declara ${declaracoes.length} vidros sem blur`,
  );
  // As superficies que a folha LEGADA (styles.css) ainda borra precisam do
  // `none` explicito daqui: apagar a linha devolveria o blur de la.
  const glass = cssBlock(css, '[data-ui-version="2"] .rd-glass {');
  assert.match(glass, /backdrop-filter: none;/);
  assert.doesNotMatch(glass, /transition: backdrop-filter/);
  for (const legado of [".rd-legend", ".rd-map-tools", ".rd-route-planner"]) {
    assert.match(
      shellCss,
      new RegExp(
        legado.replace(".", "\\.") + "[^{]*\\{[^}]*backdrop-filter: blur",
      ),
      `${legado}: a folha legada mudou — reveja este contrato`,
    );
  }
  assert.match(
    cssBlock(css, '[data-ui-version="2"] .rd-route-planner {'),
    /backdrop-filter: none;/,
  );
  // O veu dos modais de Entregas cobre o mapa: sem blur tambem.
  assert.match(
    cssBlock(
      css,
      '[data-ui-version="2"] .rd-modal-backdrop,\n[data-ui-version="2"] .rd-new-delivery-backdrop {',
    ),
    /backdrop-filter: none;/,
  );
  // O movimento reduzido continua sem transicao no vidro.
  assert.match(
    reducedMotionBlocks(css),
    /\[data-ui-version="2"\] \.rd-glass,\s*\[data-ui-version="2"\] \.rd-vehicle-art \{\s*transition: none;/,
  );
  /* Contencao de pintura so no vidro cujo conteudo muda (a doca). A promocao
     `will-change: backdrop-filter` saiu com o blur: sem filtro nao ha o que
     preparar. Sobra `will-change` so no marcador em movimento (x2 motores). */
  const contained = cssBlock(
    cssSemComentarios,
    '[data-ui-version="2"] .rd-panel {',
  );
  assert.match(contained, /contain: paint;/);
  assert.doesNotMatch(contained, /will-change/);
  assert.equal(
    (cssSemComentarios.match(/will-change:/g) ?? []).length,
    2,
    "will-change so no marcador em movimento (x2 motores)",
  );
});

test("o vidro nao borra (04/10/2026) e o texto apagado le sobre ele sem blur nos dois temas", () => {
  // Era "o raio do vidro e 10px": desde 04/10/2026 nao ha raio nenhum (ver o
  // contrato anterior). O que continua valendo, e agora sempre, e a leitura
  // do texto sobre o tom translucido SEM desfoque.
  const radii = [...css.matchAll(/backdrop-filter:\s*blur\((\d+)px\)/g)];
  assert.equal(radii.length, 0, "nenhum vidro desta folha borra");
  // Contraste calculado (WCAG): texto `soft` composto sobre o vidro composto
  // sobre o pior pixel do mapa (branco no escuro, preto no claro).
  const rgba = (text) => {
    const match = text.match(
      /rgba?\(\s*(\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\s*\)/,
    );
    assert.ok(match, `cor ilegivel: ${text}`);
    return {
      rgb: [Number(match[1]), Number(match[2]), Number(match[3])],
      alpha: match[4] === undefined ? 1 : Number(match[4]),
    };
  };
  const luminance = ([r, g, b]) => {
    const channel = (value) => {
      const c = value / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
  };
  const contrast = (a, b) => {
    const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (light + 0.05) / (dark + 0.05);
  };
  const over = ({ rgb, alpha }, backdrop) =>
    rgb.map((value, i) => value * alpha + backdrop[i] * (1 - alpha));
  const lightBlock = tokensCss.slice(
    0,
    tokensCss.indexOf('[data-theme="dark"]'),
  );
  const darkBlock = tokensCss.slice(tokensCss.indexOf('[data-theme="dark"]'));
  const readToken = (block, name) =>
    block.match(new RegExp(`${name}:\\s*([^;]+);`))?.[1].trim();
  for (const [theme, block, worstPixels] of [
    [
      "claro",
      lightBlock,
      [
        [0, 0, 0],
        [40, 40, 40],
        [90, 90, 90],
      ],
    ],
    [
      "escuro",
      darkBlock,
      [
        [255, 255, 255],
        [235, 235, 230],
        [190, 190, 190],
      ],
    ],
  ]) {
    const glass = rgba(readToken(block, "--ros-glass"));
    const softToken = readToken(block, "--ros-text-soft");
    const softName =
      softToken.match(/var\((--ros-[a-z0-9-]+)\)/)?.[1] ?? softToken;
    const soft = rgba(readToken(block, softName));
    for (const pixel of worstPixels) {
      const backdrop = over(glass, pixel);
      const ratio = contrast(over(soft, backdrop), backdrop);
      assert.ok(
        ratio >= 4.5,
        `${theme}: texto apagado sobre vidro sem blur mede ${ratio.toFixed(2)}:1`,
      );
    }
  }
});

test("a cadencia do laco e de 8 passos por segundo, por timer; a posicao a 4 Hz; a velocidade da simulacao nao a acelera", () => {
  assert.equal(MAP_LOOP_STEP_MS, 125);
  assert.equal(MAP_POSITION_STEP_MS, 250);
  assert.ok(MAP_POSITION_STEP_MS >= 2 * MAP_LOOP_STEP_MS);
  /*
   * O MODO LEVE (26/09/2026, lib/map-quality.ts) alonga os dois passos — e
   * so isso: metade do ritmo, nunca dado, valor ou atualizacao. O laco le
   * a constante certa POR PASSO (`liteRef.current`), entao o modo troca sem
   * rearmar o scheduler; e continua pedindo uma constante, nunca 0 (que seria
   * rAF a 60 Hz) nem algo que a velocidade da simulacao multiplique.
   */
  assert.equal(MAP_LOOP_STEP_LITE_MS, 250);
  assert.equal(MAP_POSITION_STEP_LITE_MS, 500);
  assert.ok(MAP_LOOP_STEP_LITE_MS >= MAP_LOOP_STEP_MS);
  assert.ok(MAP_POSITION_STEP_LITE_MS >= 2 * MAP_LOOP_STEP_LITE_MS);
  /*
   * 04/10/2026: o passo de 125 ms (250 no leve) so vale ENQUANTO o tracejado
   * escorre (a rajada de `ROUTE_FLOW_BURST_CYCLES` voltas). Depois sobra a
   * posicao, e o laco dorme o passo DELA (250 ms; 500 no leve): acordar 8
   * vezes por segundo para nao escrever nada era trabalho sem quadro.
   */
  assert.match(
    mapboxLoop,
    /getDelayMs: \(\) => \{\s*const lite = liteRef\.current;\s*scheduledDelayMs = wantsFlowStep\s*\? lite\s*\? MAP_LOOP_STEP_LITE_MS\s*: MAP_LOOP_STEP_MS\s*: lite\s*\? MAP_POSITION_STEP_LITE_MS\s*: MAP_POSITION_STEP_MS;\s*return scheduledDelayMs;\s*\},/,
  );
  // O medidor de qualidade recebe o passo que foi de fato agendado.
  assert.match(
    mapboxLoop,
    /qualityMeter\.current\?\.recordStep\(performance\.now\(\), scheduledDelayMs\);/,
  );
  assert.doesNotMatch(mapboxLoop, /getDelayMs: \(\) =>[\s\S]{0,120}(?:\? 0|simSpeed)/);
  assert.doesNotMatch(mapboxSource, /ROUTE_FLOW_STEP_MS/);
  assert.match(
    mapboxLoop,
    /Math\.floor\(now \/ MAP_LOOP_STEP_MS\) % ROUTE_FLOW_STEPS\.length/,
  );
  assert.match(
    mapboxLoop,
    /const now = Date\.now\(\) \+ clockOffsetRef\.current;/,
  );
  assert.match(
    mapboxLoop,
    /const positionStepMs = lite\s*\? MAP_POSITION_STEP_LITE_MS\s*: MAP_POSITION_STEP_MS;/,
  );
  assert.match(mapboxLoop, /now - entry\.lastPositionMs >= positionStepMs/);
  assert.match(mapboxLoop, /entry\.lastPositionMs = now;/);
  // Runtime: o laco de verdade, com um scheduler falso — so timers de 125 ms,
  // nenhum quadro; um segundo simulado = 8 passos.
  let nextId = 0;
  const frames = new Map();
  const timers = new Map();
  let renders = 0;
  const loop = createMapAnimationLoop({
    render: () => {
      renders += 1;
      return true;
    },
    requestFrame: (callback) => {
      frames.set(++nextId, callback);
      return nextId;
    },
    cancelFrame: (id) => frames.delete(id),
    setTimer: (callback, delayMs) => {
      timers.set(++nextId, { callback, delayMs });
      return nextId;
    },
    clearTimer: (id) => timers.delete(id),
    reducedMotion: false,
    getDelayMs: () => MAP_LOOP_STEP_MS,
  });
  loop.wake();
  assert.equal(frames.size, 0, "nenhum requestAnimationFrame");
  let elapsed = 0;
  while (elapsed < 1_000) {
    const [id, { callback, delayMs }] = [...timers][0];
    assert.equal(delayMs, MAP_LOOP_STEP_MS);
    timers.delete(id);
    elapsed += delayMs;
    callback();
  }
  assert.equal(renders, 1 + 8, "um segundo = 8 passos (mais o do wake)");
  assert.equal(frames.size, 0);
  loop.dispose();
  assert.equal(timers.size, 0);
  // Leaflet: a mesma cadencia no rAF de sempre (gated), e a posicao a 4 Hz —
  // e o mesmo modo leve, lido por quadro do rAF.
  assert.match(
    leafletSource,
    /const loopStepMs = liteRef\.current\s*\? MAP_LOOP_STEP_LITE_MS\s*: MAP_LOOP_STEP_MS;\s*if \(timestamp - lastFrameAt >= loopStepMs\)/,
  );
  assert.match(
    leafletLoop,
    /const positionStepMs = lite\s*\? MAP_POSITION_STEP_LITE_MS\s*: MAP_POSITION_STEP_MS;/,
  );
  assert.match(leafletLoop, /now - vehicle\.lastPositionMs < positionStepMs/);
  assert.match(leafletLoop, /vehicle\.lastPositionMs = now;/);
  // A velocidade da simulacao so multiplica o tempo decorrido.
  for (const engine of [mapboxLoop, leafletLoop]) {
    assert.match(engine, /\/ 1000\) \* simSpeed/);
    assert.doesNotMatch(
      engine,
      /STEP_MS\s*[/*]\s*simSpeed|simSpeed\s*[/*]\s*MAP_/,
    );
  }
});

test("o laco para sem rota visivel, pausa com a aba oculta e enquanto a camera se mexe", () => {
  // Mapbox: o laco so continua com alguem EM ROTA NA TELA...
  assert.match(mapboxLoop, /let activeVisible = false;/);
  assert.match(
    mapboxLoop,
    /if \(!visible\) \{\s*entry\.marker\.hide\(\);\s*continue;\s*\}\s*activeVisible \|\|= moving;/,
  );
  assert.match(mapboxLoop, /return activeVisible;/);
  assert.doesNotMatch(mapboxLoop, /return active;/);
  // ...o tracejado tambem so escorre com alguem na tela. Desde 19/09 ele mora
  // em `ROUTES_FLOW`, camada propria e fina por cima do nucleo SOLIDO: o
  // tracejado no proprio nucleo tirava 61% da tinta da rota e a deixava em
  // 1,29:1 contra o basemap. O que este assert guarda nao e o nome da camada,
  // e a condicao — o laco nao escreve nada sem alguem em rota na tela. E
  // desde 26/09 tambem nao escreve no MODO LEVE (`lite`): o tracejado e a
  // primeira decoracao que o aparelho fraco deixa de pagar.
  // E desde 04/10/2026 ele escorre uma RAJADA e para (para todo aparelho):
  // `ROUTE_FLOW_BURST_CYCLES` voltas por movimento NOVO (assinatura das
  // rotas em andamento), cada fase escrita gasta um passo da rajada, e o laco
  // que renasce pelo mesmo conjunto de rotas nao reacende. Um tracejado que
  // escorria para sempre era um repaint do WebGL inteiro 8 vezes por segundo.
  assert.match(
    mapboxLoop,
    /activeVisible &&\s*!reduceMotion &&\s*!lite &&\s*burst\.stepsLeft > 0 &&\s*Boolean\(map\.getLayer\(ROUTES_FLOW\)\)/,
  );
  assert.match(mapboxLoop, /routeFlowStep\.current = step;\s*burst\.stepsLeft -= 1;/);
  assert.match(
    mapboxSource,
    /if \(burst\.signature !== movingSignature\) \{\s*burst\.signature = movingSignature;\s*burst\.stepsLeft = ROUTE_FLOW_BURST_STEPS;\s*\}/,
  );
  assert.match(
    mapboxSource,
    /const ROUTE_FLOW_BURST_CYCLES = 3;\s*const ROUTE_FLOW_BURST_STEPS = ROUTE_FLOW_BURST_CYCLES \* ROUTE_FLOW_STEPS\.length;/,
  );
  assert.match(mapboxLoop, /const lite = liteRef\.current;/);
  // E o nucleo NAO pode voltar a ser tracejado: o defeito que o #297 fechou
  // estava exatamente ai.
  assert.doesNotMatch(
    mapboxLoop,
    /setPaintProperty\(ROUTES_REMAINING, "line-dasharray"/,
  );
  // ...a camera acorda-o (moveend/resize) e nunca no meio do arraste...
  assert.match(
    mapboxSource,
    /if \(!animationHasFrames\.current && !cameraMoving\.current\)\s*animationLoop\.current\?\.wake\(\);/,
  );
  assert.match(mapboxSource, /if \(!cameraMoving\.current\) loop\.wake\(\);/);
  // ...e a aba oculta derruba a superficie (o effect do laco nem monta).
  assert.match(
    mapboxSource,
    /const visible =\s*document\.visibilityState === "visible" &&\s*intersects &&\s*host\.clientWidth > 0 &&\s*host\.clientHeight > 0;/,
  );
  assert.match(
    mapboxSource,
    /if \(!visible\) gpsMotion\.current\?\.settle\(\);\s*setSurfaceVisible\(visible\);/,
  );
  assert.match(
    mapboxSource,
    /if \(!map \|\| !styleReady \|\| !movingSignature \|\| !surfaceVisible\) return;/,
  );
  // Leaflet: oculto ou camera em transicao = nenhum render; moveend retoma.
  assert.match(
    leafletSource,
    /if \(document\.hidden \|\| cameraMoving\.current\) return;/,
  );
  assert.match(
    leafletSource,
    /if \(document\.hidden \|\| cameraMoving\.current \|\| !renderVehicles\(\)\)\s*return;/,
  );
  assert.match(leafletSource, /resumeMotion\.current = syncMotion;/);
  assert.match(
    leafletSource,
    /document\.addEventListener\("visibilitychange", syncMotion\)/,
  );
});

test("a pausa da camera nao e passo lento: os motores avisam o medidor (markGap); o Leaflet segue o Mapbox em simSpeed e em fracao ilegivel (26/09/2026)", () => {
  /*
   * M4: os motores suspendem o laco em `movestart` e acordam em `moveend`;
   * o primeiro passo depois do arraste media a duracao do arraste. O
   * medidor ganhou `markGap()`; quem sabe que pausou avisa. No Mapbox todo
   * despertar passa por `wake()` do laco (moveend, superficie de volta, laco
   * recriado): um unico ponto, `onWake`. No Leaflet o laco e proprio (rAF):
   * avisa ao suspender (`cameraStart`) e ao acordar (`syncMotion`, que e o
   * `resumeMotion` do moveend, a volta da aba e o nascimento do laco).
   */
  // 27/09/2026 (M10 do roteiro): o `onWake` tambem abre uma VIDA nova do laco
  // (`life += 1`), para a chegada que se deu com o laco dormindo nao tocar
  // atrasada; o aviso ao medidor continua sendo feito aqui, a cada wake.
  assert.match(
    mapboxLoop,
    /onWake: \(\) => \{\s*life \+= 1;\s*qualityMeter\.current\?\.markGap\(\);\s*\},/,
  );
  const recorte = (fonte, inicio, fim) => {
    const i = fonte.indexOf(inicio);
    assert.notEqual(i, -1, `marcador ausente: ${inicio}`);
    const j = fonte.indexOf(fim, i);
    assert.notEqual(j, -1, `fim ausente: ${fim}`);
    return fonte.slice(i, j + fim.length);
  };
  const cameraStart = recorte(
    leafletSource,
    "const cameraStart = () => {",
    "\n      };",
  );
  assert.match(cameraStart, /qualityMeter\.current\?\.markGap\(\);/);
  const syncMotion = recorte(
    leafletSource,
    "const syncMotion = () => {",
    "if (document.hidden || cameraMoving.current || !renderVehicles())",
  );
  assert.match(syncMotion, /qualityMeter\.current\?\.markGap\(\);/);
  // O laco de verdade: `onWake` dispara a cada wake, ANTES do render daquela
  // vida, e nunca depois de dispose.
  const wakes = [];
  let renders = 0;
  const loop = createMapAnimationLoop({
    render: () => {
      renders += 1;
      return false;
    },
    requestFrame: () => 1,
    cancelFrame() {},
    setTimer: () => 1,
    clearTimer() {},
    reducedMotion: false,
    onWake: () => wakes.push(renders),
  });
  loop.wake();
  loop.wake();
  loop.suspend();
  loop.wake();
  assert.deepEqual(wakes, [0, 1, 2], "onWake antes de cada render de wake");
  assert.equal(renders, 3);
  loop.dispose();
  loop.wake();
  assert.equal(wakes.length, 3, "depois de dispose nao ha wake");
  /*
   * B7: o Leaflet mantinha o laco vivo com `simSpeed <= 0` (`moving ||=
   * fraction < 1`) enquanto o Mapbox exigia `simSpeed > 0`: rAF a 8 Hz para
   * nao mover nada. B2: `pointAt(..., NaN)` chegava ao `setLatLng([NaN,
   * NaN])` e a excecao no tick matava o laco; o Mapbox ja guardava a fracao.
   */
  assert.match(leafletLoop, /if \(!Number\.isFinite\(fraction\)\) continue;/);
  assert.match(
    leafletLoop,
    /const inMotion = fraction < 1 && simSpeed > 0 && vehicle\.total > 0;\s*moving \|\|= inMotion;/,
  );
  assert.doesNotMatch(leafletLoop, /moving \|\|= fraction < 1;/);
  assert.match(mapboxLoop, /if \(!Number\.isFinite\(frac\)\) continue;/);
  assert.match(
    mapboxLoop,
    /const moving = frac < 1 && simSpeed > 0 && entry\.total > 0;/,
  );
});

test("GPS tem um scheduler finito adicional; simulacao e paint mantem seu orcamento", () => {
  // One new scheduler is shared by every real courier, bounded to 900 ms per
  // confirmed movement. courier-gps-motion.test exercises idle/hidden/cleanup
  // and a forty-courier burst; no per-courier or perpetual loop is permitted.
  assert.equal(
    (mapboxSource.match(/requestAnimationFrame\(/g) ?? []).length,
    3,
  );
  assert.equal(
    (
      mapboxSource.match(
        /const mountedGpsMotion = createCourierGpsMotion\(/g,
      ) ?? []
    ).length,
    1,
  );
  assert.match(mapboxSource, /mountedGpsMotion\.dispose\(\)/);
  assert.equal(
    (leafletSource.match(/requestAnimationFrame\(/g) ?? []).length,
    2,
  );
  assert.equal(
    (leafletSource.match(/window\.requestAnimationFrame\(tick\)/g) ?? [])
      .length,
    2,
  );
  for (const [name, text] of [
    ["map-busy.ts", busySource],
    ["map-animation.ts", animationSource],
    ["geo-sim.ts", geoSimSource],
  ]) {
    assert.doesNotMatch(
      text,
      /requestAnimationFrame|setInterval\(/,
      `${name} agenda quadro`,
    );
  }
  assert.equal((mapboxSource.match(/createMapAnimationLoop/g) ?? []).length, 3);
  /*
   * Fora do laco, TRES — e o terceiro esta justificado por escrito, que e a
   * unica forma de um orcamento subir nesta casa.
   *
   *   1. a cor do percorrido no reconcile;
   *   2. o esmaecer na troca de selecao;
   *   3. (19/09/2026) a cor do ARREMATE da rota quando o TEMA muda.
   *
   * O que este orcamento existe para impedir e escrita de paint POR QUADRO
   * fora do laco. O terceiro nao e isso: ele mora no effect de tema/tipo de
   * mapa e dispara quando `data-theme` muda no documento — dezenas de vezes
   * por turno, no maximo. Ele existe porque `ensureRouteLayers` roda UMA vez
   * por Map e pinta o arremate com o tema do nascimento; sem esta escrita a
   * rota ficaria com arremate escuro sobre mapa escuro depois de trocar o
   * tema, que e o proprio defeito que o arremate conserta, ao contrario.
   *
   * Continua EXATO: um quarto `setPaintProperty` fora do laco reprova aqui.
   */
  assert.equal(
    (mapboxOutsideLoop.match(/map\.setPaintProperty\(/g) ?? []).length,
    3,
  );
  // E o terceiro e mesmo o do tema: sem esta ancora, qualquer escrita nova
  // poderia ocupar a vaga que a justificativa acima abriu.
  assert.match(
    mapboxOutsideLoop,
    /map\.setPaintProperty\(layerId, "line-color", casingColor\)/,
  );
  // Dentro: trim, o trim de volta ao inteiro quando a posicao REAL entra no
  // ar, fase, repouso e repouso na limpeza — cada um guardado.
  assert.equal((mapboxLoop.match(/map\.setPaintProperty\(/g) ?? []).length, 5);
  assert.match(
    mapboxLoop,
    /frac !== entry\.lastFrac &&\s*map\.getLayer\(entry\.traveledLayerId\)/,
  );
  assert.match(mapboxLoop, /if \(step !== routeFlowStep\.current\) \{/);
  assert.match(mapboxLoop, /\} else if \(routeFlowStep\.current !== -1\) \{/);
  assert.doesNotMatch(mapboxLoop, /setData\(|querySelector|style\.setProperty/);
});

test("a animacao sutil do mapa e CSS em marcador HTML, com dado real, e para sem movimento", () => {
  const reduced = reducedMotionBlocks(css);
  /*
   * NENHUM ENFEITE DO MAPA E INFINITO (04/10/2026), para todo aparelho: cada
   * sinal toca TRES vezes (o radar da casa, de 4 s, DUAS: cabe nos 8 s em que
   * a tela assenta) e para no proprio estado (a cor, o anel e o ponto
   * continuam na tela). Um sinal infinito sobre o mapa mantinha o compositor
   * desenhando sem parar — no MacBook Intel do dono, a GPU integrada a 93-95%
   * com a tela parada. A animacao CSS recomeca quando o seletor volta a casar
   * (pino novo, moto que para de novo): o sinal vira noticia, nao ruido. So o
   * esqueleto de carregamento segue infinito: ele diz "trabalhando" e some
   * sozinho com o dado.
   */
  const infinitos = [
    ...css
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .matchAll(/animation:\s*([\w-]+)[^;]*\binfinite\b/g),
  ].map(([, name]) => name);
  assert.deepEqual([...new Set(infinitos)], ["rd-skeleton-pulse"]);
  // ORIGEM: radar de 4 s, duas vezes, so transform/opacity, pausado enquanto
  // a camera anda.
  const radar = cssBlock(css, '[data-ui-version="2"] .rd-pin-origin::before {');
  assert.match(
    radar,
    /animation: rd-origin-radar 4s var\(--ros-ease-standard\) 2;/,
  );
  const radarFrames = cssRule(css, "@keyframes rd-origin-radar {");
  assert.match(radarFrames, /opacity: 0\.18;\s*transform: scale\(1\);/);
  assert.match(radarFrames, /opacity: 0;\s*transform: scale\(1\.6\);/);
  assert.match(
    css,
    /\.rd-page\[data-map-busy~="camera"\] \.rd-pin-origin::before \{\s*animation-play-state: paused;/,
  );
  assert.match(
    reduced,
    /\.rd-pin-origin::before,\s*\[data-ui-version="2"\] \.rd-page \.leaflet-tooltip \{\s*animation: none;/,
  );
  // VEICULO: o rumo e suavizado por transicao de 400 ms, com angulo continuo.
  const art = cssBlock(css, '[data-ui-version="2"] .rd-vehicle-art {');
  assert.match(art, /transition: transform 400ms var\(--ros-ease-standard\);/);
  assert.match(mapboxLoop, /unwrapBearing\(entry\.lastBearing, brg\)/);
  assert.match(leafletLoop, /unwrapBearing\(vehicle\.lastBearing, brg\)/);
  assert.equal(unwrapBearing(359, 1), 361);
  assert.equal(unwrapBearing(1, 359), -1);
  assert.equal(unwrapBearing(Number.NaN, 90), 90);
  assert.equal(unwrapBearing(350, 10), 370);
  assert.equal(Math.abs(unwrapBearing(0, 180)), 180);
  // PARADO NA PORTA: classe trocada na transicao, pelo relogio real de
  // chegada; o minuto e animation-delay; halo de 6 s so transform/opacity.
  const parked = cssBlock(
    css,
    ".rd-lf-marker.is-parked .rd-veh::before,\n.rd-mbx-marker.is-parked .rd-veh::before {",
  );
  assert.match(
    parked,
    /animation: rd-veh-parked 6s var\(--ros-ease-standard\) 3;/,
  );
  assert.match(
    parked,
    /animation-delay: calc\(60s - var\(--rd-parked-for, 0s\)\);/,
  );
  assert.match(
    cssRule(css, "@keyframes rd-veh-parked {"),
    /transform: scale\(1\.12\);\s*opacity: 0\.6;/,
  );
  assert.match(
    mapboxLoop,
    /entry\.marker\.setParked\(\s*frac === 1 && !reduceMotion && Number\.isFinite\(arrivalMs\)/,
  );
  assert.match(
    mapboxLoop,
    /entry\.dispatchedMs \+ \(entry\.durationSec \* 1000\) \/ simSpeed/,
  );
  assert.match(mapboxSource, /if \(parked === nextParked\) return;/);
  /*
   * A chegada deixou de ser so o ETA: com carimbo do motoboy (`haltMs`) a
   * parada e DADO REAL e conta desde ele — por isso `simSpeed > 0` saiu da
   * condicao e entrou no calculo de `arrivalMs`, como no Mapbox.
   */
  assert.match(
    leafletLoop,
    /setVehicleParked\(\s*vehicle,\s*fraction === 1 && !reduceMotion && Number\.isFinite\(arrivalMs\)/,
  );
  assert.match(
    leafletLoop,
    /vehicle\.dispatchedMs \+ \(vehicle\.durationSec \* 1000\) \/ simSpeed/,
  );
  assert.match(leafletSource, /if \(vehicle\.parked === nextParked\) return;/);
  assert.doesNotMatch(
    mapboxSource + leafletSource,
    /setTimeout\([^)]*[Pp]arked/,
  );
  assert.match(
    reduced,
    /\.rd-lf-marker\.is-parked \.rd-veh::before,\s*\.rd-mbx-marker\.is-parked \.rd-veh::before \{\s*content: none;/,
  );
  // BALAO: nasce do pino na mola do sistema, nos dois motores.
  for (const selectorLine of [
    // A regra principal (coluna 0): o bloco de movimento reduzido tambem tem `.rd-mbx-tip {`, indentado, antes dela.
    "\n.rd-mbx-tip {",
    '[data-ui-version="2"] .rd-page .leaflet-tooltip {',
  ]) {
    const tip = cssBlock(css, selectorLine);
    assert.match(tip, /transform-origin: 50% 100%;/);
    assert.match(
      tip,
      /animation: rd-tip-in var\(--ros-duration-spring\) var\(--ros-ease-spring\) both;/,
    );
  }
  assert.match(
    cssRule(css, "@keyframes rd-tip-in {"),
    /opacity: 0;\s*scale: 0\.85;/,
  );
  assert.match(reduced, /\.rd-mbx-tip \{\s*animation: none;/);
  // Todo keyframe novo so toca o compositor.
  for (const name of ["rd-origin-radar", "rd-veh-parked", "rd-tip-in"]) {
    const body = cssRule(css, `@keyframes ${name} {`);
    const properties = [...body.matchAll(/^\s*([a-z-]+):/gm)].map(
      ([, property]) => property,
    );
    assert.ok(properties.length > 0);
    assert.deepEqual(
      [...new Set(properties)].sort(),
      [...new Set(properties)]
        .filter((p) => ["opacity", "transform", "scale"].includes(p))
        .sort(),
      `${name} anima fora do compositor`,
    );
  }
  // O tracejado do Leaflet anda em degraus de 125 ms, nao a 60 Hz. Desde
  // 19/09/2026 quem anda e `.rd-live-route-flow` — camada propria, fina, por
  // cima de um nucleo SOLIDO: o tracejado no proprio nucleo tirava 61% da
  // tinta e deixava a rota em 1,29:1 contra o basemap.
  const flow = cssBlock(
    css,
    '[data-ui-version="2"] .rd-live-route-flow,\n[data-ui-version="2"] .rd-route-flow {',
  );
  // E o nucleo NAO pode voltar a andar: ele esta na lista do `animation: none`.
  const parados = cssBlock(
    css,
    '[data-ui-version="2"] .rd-live-route-casing,\n[data-ui-version="2"] .rd-live-route-remaining,\n[data-ui-version="2"] .rd-live-route-traveled,\n[data-ui-version="2"] .rd-route-casing,\n[data-ui-version="2"] .rd-route-halo,\n[data-ui-version="2"] .rd-route-primary {',
  );
  assert.match(parados, /animation: none;/);
  const stepped = flow.match(
    /animation: rd-v2-route-flow ([\d.]+)s steps\((\d+)\) 3;/,
  );
  assert.ok(stepped, "o fluxo do tracejado precisa de steps()");
  assert.ok(
    (Number(stepped[1]) * 1000) / Number(stepped[2]) >= MAP_LOOP_STEP_MS,
  );
});

test("o dock nunca corta as fichas e a pagina de Entregas nao invade a calha da barra de rolagem", () => {
  const page = cssBlock(css, '[data-ui-version="2"] .rd-page {');
  const floor = page.match(/min-block-size: ([\d.]+)rem;/);
  assert.ok(floor, "a pagina precisa de um piso");
  // Janela de 640px com a barra de 78px: 562px uteis. O piso cabe.
  assert.ok(
    Number(floor[1]) * 16 <= 640 - 78,
    `piso de ${floor[1]}rem passa da janela de 640px`,
  );
  const queue = cssBlock(css, '[data-ui-version="2"] .rd-dock-scroll {');
  assert.match(queue, /flex: 1 1 auto;\s*min-block-size: 0;/);
  assert.match(queue, /overflow-y: auto;/);
  const couriers = cssBlock(css, '[data-ui-version="2"] .rd-couriers {');
  /* ELA DEIXOU DE SER `flex: none` EM 20/09/2026. As fichas tinham teto fixo
     de 13.25rem e rolavam dentro dele mesmo com a doca livre — foto do dono,
     com meia doca em branco ao lado de uma lista rolada. Agora a secao pede a
     altura do conteudo (`flex: 0 0 auto`); a fila cede espaco, com
     teto de 55% para uma equipe grande nao empurrar a fila para fora.
     O que o contrato guarda e o mesmo: a base do dock nao corta ficha. */
  assert.match(couriers, /flex: 0 0 auto;/);
  assert.match(couriers, /max-block-size: 55%;/);
  assert.match(couriers, /min-block-size: 0;/);
  assert.match(couriers, /margin: auto 0 0;/);
  const dock = cssBlock(css, '[data-ui-version="2"] .rd-panel {');
  assert.match(dock, /inset-block-end: var\(--rd-gutter\);/);
  assert.match(dock, /overflow: hidden;/);
  // O pe do dock nunca sai da janela, mesmo com a pagina mais alta que a
  // area visivel: teto pela janela menos barra, banner, contadores e calha.
  assert.match(
    dock,
    /max-block-size: calc\(\s*100dvh - var\(--ros-shell-topbar-h, 78px\) - var\(--ros-shell-banner-h, 0px\) -\s*1rem - var\(--rd-gutter\)\s*\);/,
  );
  // A folha inferior do celular calcula a propria altura: o teto nao vale la.
  assert.match(
    css.slice(css.indexOf("@media (max-width: 760px)")),
    /\.rd-panel \{[^}]*block-size: var\(--rd-sheet-h\);[^}]*max-block-size: none;/,
  );
  // A calha: fora nesta rota, mantida na casca. Por ATRIBUTO no <html>, que a
  // Central poe montada e tira desmontada (27/09/2026): o `html:has(...)` de
  // antes recalculava o estilo do documento inteiro a cada no inserido.
  assert.match(css, /html\[data-rd-page\] \{\s*scrollbar-gutter: auto;\s*\}/);
  assert.doesNotMatch(
    css,
    /html:has\(/,
    "`:has()` no <html> reavalia a pagina inteira a cada insercao",
  );
  assert.match(
    source,
    /if \(!pageRef\.current\?\.closest\('\[data-ui-version="2"\]'\)\) return;\s*const root = document\.documentElement;\s*root\.dataset\.rdPage = "";\s*return \(\) => \{\s*delete root\.dataset\.rdPage;\s*\};/,
    "a Central poe o atributo montada e o tira ao desmontar",
  );
  assert.doesNotMatch(
    css,
    /^html\s*\{/m,
    "a folha de Entregas nao restiliza o html sem condicao",
  );
  const shellHtml = shellCss.slice(
    shellCss.indexOf("\nhtml {"),
    shellCss.indexOf("}", shellCss.indexOf("\nhtml {")),
  );
  assert.match(shellHtml, /scrollbar-gutter: stable;/);
});

test("o botao 'Mandar pelo WhatsApp' da faixa 'Saiu' e sob demanda — fora do fecho estatico da rota (27/09/2026)", () => {
  // A rota de entregas encosta no teto de 400 KiB (check-web-bundle-budget):
  // `CourierLinkActions` (~3 KiB com os icones exclusivos) so existe depois de
  // um despacho, e o chunk e o MESMO do `CourierOperationsModal` (lazy).
  assert.doesNotMatch(
    source,
    /import\s*\{[^}]*\}\s*from\s*"\.\/CourierLinkActions"/,
    "import estatico de CourierLinkActions volta a cobrar ~3 KiB de toda loja",
  );
  assert.match(source, /import\("\.\/CourierLinkActions"\)/);
  // O lugar do botao enquanto o chunk chega tem a mesma classe: sem salto.
  assert.match(
    source,
    /<Suspense\s+fallback=\{\s*<CourierLinkSendPlaceholder/,
  );
  assert.match(
    source,
    /function CourierLinkSendPlaceholder[\s\S]{0,600}?className="rd-btn rd-btn-notice"/,
  );
});
