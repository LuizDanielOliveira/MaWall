import assert from "node:assert/strict";
import test from "node:test";
import { mountLeafletEngine } from "./testing/leaflet-engine-harness.mjs";

function routePaths(engine) {
  const paths = [];
  engine.maps.at(-1).eachLayer((layer) => {
    if (
      layer instanceof engine.L.Polyline &&
      layer.options.className?.startsWith("rd-live-route-")
    )
      paths.push(layer);
  });
  return paths;
}

test("V4: crescer para mil paradas preserva rotas, motos e progresso em um canvas de corridas", async (t) => {
  // A migracao nao avanca o relogio de negocio nesta comparacao de progresso.
  const now = Date.now();
  t.mock.method(Date, "now", () => now);
  const engine = await mountLeafletEngine(t, { profile: "estresse", seed: 7 });
  const fewRuns = engine.data.runs
    .filter((run) => run.phase === "ON_ROUTE")
    .slice(0, 2);
  const ids = new Set(fewRuns.flatMap((run) => run.stopIds));
  const small = {
    ...engine.data,
    runs: fewRuns,
    deliveries: engine.data.deliveries.filter((stop) => ids.has(stop.id)),
  };
  await engine.render({ data: small });
  await engine.settle();
  const original = routePaths(engine);
  assert.ok(original.length >= 4, "duas corridas reais tem caminho visivel");
  assert.ok(
    original.every(
      (path) => !(path.options.renderer instanceof engine.L.Canvas),
    ),
  );
  const geometry = original.map((path) => JSON.stringify(path.getLatLngs()));
  const styles = original.map((path) => [
    path.options.className,
    path.options.color,
    path.options.weight,
    path.options.dashArray,
  ]);
  const markers = [...engine.document.querySelectorAll(".rd-vehicle-marker")];

  await engine.render();
  const expanded = routePaths(engine);
  assert.equal(engine.maps.length, 1, "a mudanca de volume nao recria o mapa");
  assert.ok(expanded.length > 600, `a carga perdeu linhas: ${expanded.length}`);
  const renderers = new Set(expanded.map((path) => path.options.renderer));
  assert.equal(
    renderers.size,
    1,
    "um renderer compartilhado por todas as corridas",
  );
  assert.ok([...renderers][0] instanceof engine.L.Canvas);
  for (const [index, path] of original.entries()) {
    assert.ok(!path._map, "o Path SVG antigo ficou no mapa");
    assert.ok(
      expanded.some(
        (next) =>
          JSON.stringify(next.getLatLngs()) === geometry[index] &&
          JSON.stringify([
            next.options.className,
            next.options.color,
            next.options.weight,
            next.options.dashArray,
          ]) === JSON.stringify(styles[index]),
      ),
      `a migracao perdeu a geometria ou estilo de ${path.options.className}`,
    );
  }
  assert.ok(
    markers.every((marker) => marker.isConnected),
    "as motos existentes foram recriadas",
  );
  assert.equal(
    engine.document.querySelectorAll("path[class^=rd-live-route-]").length,
    0,
  );

  // Zoom, selecao e qualidade mudam apresentacao, nunca o fato desenhado ou
  // a instancia do motor. As polilinhas continuam no mapa depois do redraw.
  const count = expanded.length;
  await engine.React.act(async () =>
    engine.maps[0].setZoom(15, { animate: false }),
  );
  await engine.render({
    selectedId: small.deliveries[0].id,
    qualityMode: "lite",
  });
  await engine.settle();
  assert.equal(routePaths(engine).length, count);
  assert.equal(engine.maps.length, 1);
  await engine.React.act(async () =>
    engine.document.querySelector(".rd-map-destinations summary").click(),
  );
  await engine.settle();
  const light = engine.document.querySelectorAll(
    ".rd-map-light-list li",
  ).length;
  const rich = engine.document.querySelectorAll(
    ".leaflet-marker-icon .rd-pin-drop",
  ).length;
  assert.equal(
    light + rich,
    engine.data.deliveries.length,
    "nenhum destino foi escondido para reduzir DOM",
  );

  // Voltar a poucas corridas limpa as antigas sem oscilar de renderer.
  await engine.render({ data: small, qualityMode: "full" });
  await engine.settle();
  assert.equal(routePaths(engine).length, original.length);
  assert.ok(
    routePaths(engine).every(
      (path) => path.options.renderer === [...renderers][0],
    ),
  );
});

test("V4: canvas com redraw pendente e liberado em 20 ciclos sem mapas ou caminhos orfaos", async (t) => {
  const engine = await mountLeafletEngine(t, { profile: "pico" });
  for (let cycle = 0; cycle < 20; cycle += 1) {
    await engine.render();
    const paths = routePaths(engine);
    assert.ok(paths.length > 100);
    const renderer = paths[0].options.renderer;
    assert.ok(renderer instanceof engine.L.Canvas);
    // Agenda pintura e desmonta antes do quadro: o caso que tornou o
    // preferCanvas global inseguro na versao anterior.
    paths[0].setLatLngs(paths[0].getLatLngs());
    await engine.unmount();
    await engine.settle();
    assert.equal(
      engine.document.querySelectorAll("canvas, .leaflet-container").length,
      0,
    );
    assert.ok(paths.every((path) => !path._map));
    assert.equal(Object.keys(renderer._layers).length, 0);
    assert.equal(renderer._container, undefined);
  }
  assert.equal(engine.maps.length, 20);
});
