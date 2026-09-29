import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

const directory = new URL("../components/delivery/", import.meta.url);
const cameraSource = await readFile(
  new URL("delivery-map-camera.ts", directory),
  "utf8",
);
const mapSource = (
  await readFile(new URL("MapboxDeliveryMap.tsx", directory), "utf8")
).replace(/\r\n/g, "\n");
const moduleUrl = (source) => {
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ES2022,
    },
  });
  return `data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`;
};
const cameraUrl = moduleUrl(cameraSource);
const {
  deliveryCameraEasing,
  deliveryCameraTransition,
  deliveryPerspectiveCamera,
} = await import(cameraUrl);

// Execute the actual perspective effect with a recording camera. This covers
// repeat renders/style changes without mounting a WebGL context in Node.
const marker = mapSource.indexOf("// A perspectiva responde a intencao");
const bodyStart =
  mapSource.indexOf("useEffect(() => {", marker) + "useEffect(() => {".length;
const bodyEnd = mapSource.indexOf(
  "}, [map, styleReady, perspective, reduceMotion]);",
  bodyStart,
);
assert.ok(marker >= 0 && bodyEnd > bodyStart);
const { reconcile } = await import(
  moduleUrl(`
  import { deliveryPerspectiveCamera } from ${JSON.stringify(cameraUrl)};
  export function reconcile(map, styleReady, perspective, reduceMotion, appliedPerspective) {
    const liveMapRef = { current: map };
    const fitPadding = () => ({ top: 80, right: 16, bottom: 320, left: 16 });
    ${mapSource.slice(bodyStart, bodyEnd)}
  }
`)
);

const configStart = mapSource.indexOf("function applyMapKindConfig(");
const configEnd = mapSource.indexOf("// Renderiza markup", configStart);
assert.ok(configStart >= 0 && configEnd > configStart);
const { applyMapKindConfig } = await import(
  moduleUrl(`
  const readThemeAttribute = () => "dark";
  const lightPresetFor = theme => theme === "dark" ? "night" : "day";
  export ${mapSource.slice(configStart, configEnd)}
`)
);

const cleanupStart = mapSource.indexOf(
  "return () => {\n          loop.dispose();",
);
const cleanupEnd = mapSource.indexOf("\n        };\n      }, [", cleanupStart);
assert.ok(cleanupStart >= 0 && cleanupEnd > cleanupStart);
const { animationCleanup } = await import(
  moduleUrl(`
  export function animationCleanup(map, currentMap, routeFlowStep, events) {
    const liveMapRef = { current: currentMap };
    const loop = { dispose: () => events.push("disposed") };
    const animationLoop = { current: loop };
    const animationHasFrames = { current: true };
    const busyFlag = { current: { set: () => {} } };
    const animatedVehicles = new Map();
    const ROUTES_FLOW = "routes-flow";
    const ROUTE_FLOW_REST = [1, 3];
    // O diagnostico (lib/map-diagnostics.ts) so conta lacos vivos; aqui e um
    // duble que registra a baixa para a assercao de eventos.
    const diag = { count: (key, delta = 1) => events.push(\`\${key}:\${delta}\`) };
    ${mapSource.slice(cleanupStart, cleanupEnd)}
    };
  }
`)
);

function recordingCamera(zoom = 13, pitch = 0) {
  const calls = [];
  return {
    calls,
    zoom,
    pitch,
    getZoom() {
      return this.zoom;
    },
    getPitch() {
      return this.pitch;
    },
    easeTo(options) {
      calls.push(options);
      this.pitch = options.pitch;
      if (options.zoom !== undefined) this.zoom = options.zoom;
    },
  };
}

test("camera easing settles at both endpoints without overshoot", () => {
  assert.equal(deliveryCameraEasing(0), 0);
  assert.equal(deliveryCameraEasing(1), 1);
  assert.equal(deliveryCameraEasing(0.5), 0.5);
  let previous = -1;
  for (let step = 0; step <= 100; step++) {
    const value = deliveryCameraEasing(step / 100);
    assert.ok(value >= previous && value >= 0 && value <= 1);
    previous = value;
  }
  assert.ok(deliveryCameraEasing(0.1) < 0.02);
  assert.ok(deliveryCameraEasing(0.9) > 0.98);
});

test("reduced motion never animates or retains layout padding", () => {
  const options = deliveryCameraTransition(true);
  assert.equal(options.duration, 0);
  assert.equal(options.animate, false);
  assert.equal(options.essential, false);
  assert.equal(options.retainPadding, false);
  assert.equal(deliveryCameraTransition(false).duration, 760);
});

test("only an explicit 3D activation approaches buildings, never a style restore", () => {
  assert.equal(deliveryPerspectiveCamera("tilted", false, 13, true).zoom, 14.5);
  assert.equal(
    deliveryPerspectiveCamera("tilted", false, 17, true).zoom,
    undefined,
  );
  assert.equal(
    deliveryPerspectiveCamera("tilted", false, 13, false).zoom,
    undefined,
  );
  assert.equal(
    deliveryPerspectiveCamera("flat", false, 13, true).zoom,
    undefined,
  );
});

test("3D intent runs once; polling and style reload preserve subsequent user exploration", () => {
  const map = recordingCamera();
  const applied = { current: null };
  reconcile(map, true, "flat", false, applied);
  assert.equal(map.calls.length, 0);
  reconcile(map, true, "tilted", false, applied);
  assert.equal(map.calls.length, 1);
  assert.equal(map.calls[0].pitch, 48);
  assert.equal(map.calls[0].zoom, 14.5);
  assert.equal(map.calls[0].duration, 760);
  map.zoom = 12;
  map.pitch = 36;
  reconcile(map, true, "tilted", false, applied);
  reconcile(map, false, "tilted", false, applied);
  reconcile(map, true, "tilted", false, applied);
  assert.equal(map.calls.length, 1);
  assert.equal(map.zoom, 12);
  assert.equal(map.pitch, 36);
  reconcile(map, true, "flat", true, applied);
  assert.equal(map.calls.length, 2);
  assert.equal(map.calls[1].pitch, 0);
  assert.equal(map.calls[1].duration, 0);
  assert.equal(map.calls[1].zoom, undefined);
});

test("focus can show real 3D while keeping night lighting and no POI/transit labels", () => {
  const config = new Map();
  const map = {
    setConfigProperty: (_style, key, value) => config.set(key, value),
  };
  applyMapKindConfig(map, "focus", "tilted");
  assert.equal(config.get("lightPreset"), "night");
  assert.equal(config.get("theme"), "faded");
  assert.equal(config.get("show3dObjects"), true);
  assert.equal(config.get("showPointOfInterestLabels"), false);
  assert.equal(config.get("showTransitLabels"), false);
  applyMapKindConfig(map, "focus", "flat");
  assert.equal(config.get("show3dObjects"), false);
});

test("satellite never receives unsupported Standard theme or 3D toggles", () => {
  const config = new Map();
  applyMapKindConfig(
    { setConfigProperty: (_style, key, value) => config.set(key, value) },
    "satellite",
    "tilted",
  );
  assert.equal(config.get("lightPreset"), "night");
  assert.equal(config.has("theme"), false);
  assert.equal(config.has("show3dObjects"), false);
});

test("animation cleanup never queries a removed Mapbox style, including remount", () => {
  const deadMap = {
    getLayer() {
      throw new Error("style was removed");
    },
    setPaintProperty() {
      throw new Error("style was removed");
    },
  };
  for (const currentMap of [null, recordingCamera()]) {
    const phase = { current: 3 };
    const events = [];
    animationCleanup(deadMap, currentMap, phase, events)();
    // O laco e disposto e o diagnostico da baixa em `loopsAlive` (26/09).
    assert.deepEqual(events, ["disposed", "loopsAlive:-1"]);
    assert.equal(phase.current, -1);
  }
  const events = [];
  const aliveMap = {
    getLayer: () => true,
    setPaintProperty: () => events.push("restored"),
  };
  animationCleanup(aliveMap, aliveMap, { current: 3 }, events)();
  assert.deepEqual(events, ["disposed", "loopsAlive:-1", "restored"]);
  const invalidated = mapSource.indexOf(
    "if (liveMapRef.current === created) liveMapRef.current = null;",
  );
  assert.ok(
    invalidated > 0 &&
      invalidated < mapSource.indexOf("created.remove();", invalidated),
  );
});

test("a camera so anda por INTENCAO: cada chamada, nos dois motores, mora num effect de intencao (H2.7)", async () => {
  /*
   * 26/09/2026. O que move a camera: o enquadramento INICIAL (uma vez por
   * Map), a selecao de uma entrega, o preview do planner, o ensaio de rota,
   * a perspectiva 3D, o botao "recentrar". O que NUNCA move: refetch, GPS,
   * relogio, dinheiro, tema, zoom por nivel, o laco de animacao. Este teste
   * acha TODA chamada de camera por AST e exige que ela viva dentro de um
   * effect cuja lista de dependencias tem uma intencao — ou, para o
   * enquadramento inicial, dentro do `if (!initialFitDone.current)` /
   * `if (!lastFitSignature.current)`. Uma chamada nova em lugar errado
   * reprova aqui antes de roubar a camera de quem esta arrastando o mapa.
   */
  const leafletSource = (
    await readFile(new URL("LeafletDeliveryMap.tsx", directory), "utf8")
  ).replace(/\r\n/g, "\n");
  const CAMERA = /^(map|created)\.(fitBounds|flyTo|panTo|jumpTo|easeTo|setView|setZoom|flyToBounds)$/;
  const INTENT_DEPS = [
    "selectedId",
    "previewGeometry",
    "simRoute",
    "perspective",
    "routeOptions",
    "routePlanningId",
  ];
  const INITIAL_GUARDS = ["!initialFitDone.current", "!lastFitSignature.current"];
  const audit = (name, source) => {
    const ast = ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const calls = [];
    const visit = (node) => {
      if (ts.isCallExpression(node) && CAMERA.test(node.expression.getText(ast))) {
        calls.push(node);
      }
      ts.forEachChild(node, visit);
    };
    visit(ast);
    assert.ok(calls.length >= 6, `${name}: so ${calls.length} chamadas de camera?`);
    const enclosingHook = (node) => {
      for (let current = node.parent; current; current = current.parent) {
        if (
          ts.isCallExpression(current) &&
          /^(useEffect|useImperativeHandle)$/.test(current.expression.getText(ast))
        )
          return current;
      }
      return null;
    };
    const underInitialGuard = (node) => {
      for (let current = node.parent; current; current = current.parent) {
        if (ts.isIfStatement(current) && INITIAL_GUARDS.includes(current.expression.getText(ast)))
          return true;
      }
      return false;
    };
    for (const call of calls) {
      const text = call.getText(ast).split("\n")[0];
      const hook = enclosingHook(call);
      assert.ok(hook, `${name}: camera fora de effect/handle: ${text}`);
      if (hook.expression.getText(ast) === "useImperativeHandle") continue; // recentrar
      if (underInitialGuard(call)) continue; // enquadramento inicial
      const deps = hook.arguments[1]?.getText(ast) ?? "";
      assert.ok(
        INTENT_DEPS.some((dep) => new RegExp(`\\b${dep}\\b`).test(deps)),
        `${name}: camera sem intencao nas deps [${deps.replace(/\s+/g, " ")}]: ${text}`,
      );
      // E nunca dentro do laco de animacao ou de um handler de evento do mapa.
      for (let current = call.parent; current && current !== hook; current = current.parent) {
        const head = current.getText(ast).slice(0, 40);
        assert.ok(!/^const renderVehicles = /.test(head), `${name}: camera no laco: ${text}`);
      }
    }
    return calls.length;
  };
  const mapboxCalls = audit("MapboxDeliveryMap", mapSource);
  const leafletCalls = audit("LeafletDeliveryMap", leafletSource);
  // Os totais estao pinados: uma chamada nova de camera e uma decisao.
  assert.equal(mapboxCalls, 10, "Mapbox: 5 fitBounds + 2 jumpTo + panTo + easeTo + jumpTo do ensaio");
  assert.equal(leafletCalls, 7, "Leaflet: 4 fitBounds + setView + 2 panTo");
  // Nenhum listener de GPS, refetch ou relogio chama camera: o marcador ao
  // vivo so recebe `setLngLat`.
  const live = mapSource.slice(
    mapSource.indexOf("// --- ENTREGADORES COM POSICAO REAL FRESCA."),
    mapSource.indexOf("const desiredDeliveryIds = new Set<string>();"),
  );
  assert.ok(live.length > 0);
  assert.doesNotMatch(live, /fitBounds|flyTo|panTo|jumpTo|easeTo/);
});

test("every bounds fit preserves the operator's current pitch and bearing", async () => {
  const ast = ts.createSourceFile(
    "map.tsx",
    mapSource,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const options = [];
  const visit = (node) => {
    if (
      ts.isCallExpression(node) &&
      node.expression.getText(ast) === "map.fitBounds"
    ) {
      options.push(node.arguments[1].getText(ast));
    }
    ts.forEachChild(node, visit);
  };
  visit(ast);
  assert.equal(
    options.length,
    5,
    "initial, planner, simulation, selection and recenter",
  );
  const { fits } = await import(
    moduleUrl(`
    import { deliveryCameraTransition } from ${JSON.stringify(cameraUrl)};
    export function fits(map) {
      const reduceMotion = false;
      const padding = { top: 50, right: 20, bottom: 20, left: 380 };
      const fitPadding = () => padding;
      return [${options.join(",\n")}];
    }
  `)
  );
  for (const pitch of [0, 37, 48]) {
    const result = fits({ getPitch: () => pitch, getBearing: () => 23 });
    assert.equal(result.length, 5);
    for (const option of result) {
      assert.equal(option.pitch, pitch);
      assert.equal(option.bearing, 23);
    }
  }
});
