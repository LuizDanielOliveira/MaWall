import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

/**
 * O DIAGNOSTICO DOS MOTORES (lib/map-diagnostics.ts): so por pedido, nunca
 * por quadro, buffer limitado. O que se prova aqui e o interruptor e o
 * comportamento dos contadores; quem os alimenta (os motores) e provado em
 * map-engine-lifecycle.test.mjs, montando o motor de verdade com dubles.
 */

const source = await readFile(
  new URL("./map-diagnostics.ts", import.meta.url),
  "utf8",
);
const { outputText } = ts.transpileModule(source, {
  compilerOptions: {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ES2022,
  },
});
const {
  MAP_DIAG_STORAGE_KEY,
  MAP_DIAG_GLOBAL_KEY,
  MAP_DIAG_EVENT_LIMIT,
  isMapDiagEnabled,
  createMapDiagnostics,
  mapDiagnostics,
  resetMapDiagnosticsForTests,
} = await import(
  `data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`
);

test("o interruptor: data-map-diag='on' na raiz OU localStorage 'mawall.mapDiag'='on'; falha de storage le desligado", () => {
  assert.equal(MAP_DIAG_STORAGE_KEY, "mawall.mapDiag");
  assert.equal(MAP_DIAG_GLOBAL_KEY, "__mawallMapDiag");
  const doc = (mapDiag) => ({ documentElement: { dataset: { mapDiag } } });
  const storage = (value) => ({ getItem: (key) => (key === MAP_DIAG_STORAGE_KEY ? value : null) });
  assert.equal(isMapDiagEnabled(doc(undefined), storage(null)), false);
  assert.equal(isMapDiagEnabled(doc("on"), storage(null)), true);
  assert.equal(isMapDiagEnabled(doc(undefined), storage("on")), true);
  assert.equal(isMapDiagEnabled(doc("off"), storage("off")), false);
  assert.equal(isMapDiagEnabled(doc("ON"), storage("yes")), false, "so 'on' liga");
  assert.equal(
    isMapDiagEnabled(doc(undefined), {
      getItem() {
        throw new Error("storage bloqueado");
      },
    }),
    false,
  );
  assert.equal(isMapDiagEnabled(null, null), false);
});

test("desligado, tudo e no-op e nada e exposto; ligado, os contadores vivem no alvo", () => {
  const target = {};
  const off = createMapDiagnostics({ enabled: false, target });
  assert.equal(off.enabled, false);
  off.count("mapCreated");
  off.gauge("markersRich", 7);
  off.setQuality("lite");
  off.note("x");
  assert.deepEqual(off.snapshot().events, []);
  assert.equal(off.snapshot().mapCreated, 0);
  assert.equal(MAP_DIAG_GLOBAL_KEY in target, false, "desligado nao toca a window");

  const on = createMapDiagnostics({ enabled: true, target });
  assert.equal(on.enabled, true);
  on.count("mapCreated");
  on.count("mapCreated");
  on.count("mapDestroyed");
  on.count("loopsAlive");
  on.count("loopsAlive", -1);
  on.count("setDataCalls", 3);
  on.gauge("markersRich", 12);
  on.gauge("markersLight", 18);
  on.setQuality("lite");
  on.note("map:created");
  const live = target[MAP_DIAG_GLOBAL_KEY];
  assert.equal(live.mapCreated, 2, "o objeto exposto e o VIVO, nao uma copia");
  assert.equal(live.mapDestroyed, 1);
  assert.equal(live.loopsAlive, 0);
  assert.equal(live.setDataCalls, 3);
  assert.equal(live.markersRich, 12);
  assert.equal(live.markersLight, 18);
  assert.equal(live.lastQuality, "lite");
  assert.deepEqual(live.events, ["map:created"]);
  const snapshot = on.snapshot();
  snapshot.events.push("nao vaza");
  assert.deepEqual(live.events, ["map:created"], "snapshot e copia");
});

test("o buffer de eventos e limitado: o mais novo derruba o mais antigo", () => {
  assert.equal(MAP_DIAG_EVENT_LIMIT, 64);
  const diag = createMapDiagnostics({ enabled: true, eventLimit: 3 });
  for (let i = 0; i < 10; i += 1) diag.note(`e${i}`);
  assert.deepEqual(diag.snapshot().events, ["e7", "e8", "e9"]);
  const padrao = createMapDiagnostics({ enabled: true });
  for (let i = 0; i < 100; i += 1) padrao.note(`e${i}`);
  assert.equal(padrao.snapshot().events.length, MAP_DIAG_EVENT_LIMIT);
  assert.equal(padrao.snapshot().events[0], "e36");
});

test("a instancia compartilhada le o interruptor uma vez e e a mesma para os dois motores", () => {
  resetMapDiagnosticsForTests();
  // Sem `document`/`localStorage` no Node: desligado, e o mesmo objeto sempre.
  const a = mapDiagnostics();
  const b = mapDiagnostics();
  assert.equal(a, b);
  assert.equal(a.enabled, false);
  resetMapDiagnosticsForTests();
});

test("M12 — `resizes` nasce em zero, soma cada resize do motor e desligado continua no-op", () => {
  const target = {};
  const on = createMapDiagnostics({ enabled: true, target });
  assert.equal(on.snapshot().resizes, 0);
  on.count("resizes");
  on.count("resizes");
  assert.equal(target[MAP_DIAG_GLOBAL_KEY].resizes, 2, "o objeto vivo conta");
  assert.equal(on.snapshot().resizes, 2);
  const off = createMapDiagnostics({ enabled: false, target: {} });
  off.count("resizes");
  assert.equal(off.snapshot().resizes, 0);
});
