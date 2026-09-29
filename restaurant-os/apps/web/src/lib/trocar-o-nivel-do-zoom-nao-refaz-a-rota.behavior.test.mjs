import assert from "node:assert/strict";
import test from "node:test";
import { mountLeafletEngine } from "./testing/leaflet-engine-harness.mjs";

/*
 * V2-P11 — TROCAR O NIVEL DO ZOOM NAO REFAZ O DOUGLAS-PEUCKER (29/09/2026).
 *
 * No trace do benchmark da doca com o perfil `estresse` (318 corridas, 160
 * delas desenhadas no mapa; 269.560 vertices), o fim de cada zoom do roteiro era uma long task de 110 a
 * 150 ms: `applyRunDetail` pedia cada corrida no nivel novo, e cada pedido
 * refazia a importancia Douglas-Peucker da corrida INTEIRA
 * (`routeVertexImportance`) — que nao depende do nivel. O nivel so decide o
 * corte (`routeToleranceMeters`). O cache por (corrida, nivel) tem 64 vagas e
 * nao segura 160 corridas: voltar ao nivel anterior refazia tudo de novo.
 *
 * Aqui se CONTA, com o motor de verdade e as mil paradas: as distancias
 * perpendiculares calculadas (`Math.hypot`, o passo do Douglas-Peucker) em
 * cada troca de nivel — aproximar e voltar. E o desenho continua o mesmo: as
 * linhas das corridas tem, no nivel novo, os mesmos vertices que uma
 * simplificacao feita do zero.
 */
test("V2-P11: aproximar e voltar com as corridas das mil paradas — zero Douglas-Peucker refeito, mesmo desenho", async (t) => {
  const engine = await mountLeafletEngine(t, { profile: "estresse" });
  const geo = await import("../components/delivery/geo-sim.ts");
  await engine.render();
  for (let i = 0; i < 4; i += 1) await engine.settle();
  const map = engine.maps[0];
  const runs = geo.planRuns(
    engine.snapshot.deliveries,
    engine.snapshot.origin,
    engine.snapshot.runs,
  ).runs;
  assert.ok(
    runs.length >= 150,
    `a fixture precisa das corridas (${runs.length})`,
  );

  const hypot = { count: 0 };
  const originalHypot = Math.hypot;
  Math.hypot = (...args) => {
    hypot.count += 1;
    return originalHypot(...args);
  };
  t.after(() => {
    Math.hypot = originalHypot;
  });

  // O desenho esperado no nivel, feito do zero pelo geo-sim.
  const expectedLengths = (level) =>
    runs
      .filter((run) => run.path.length >= 2 || run.straight.length > 0)
      .map(
        (run) =>
          geo.simplifyRoutePath(
            run.path.map(([lng, lat]) => [lat, lng]),
            {
              toleranceMeters: geo.routeToleranceMeters(
                level,
                run.path[0]?.[1] ?? 0,
              ),
              maxPoints: geo.RUN_LINE_MAX_POINTS,
              anchors: run.junctions,
            },
          ).length,
      )
      .sort((a, b) => a - b);
  const drawnLengths = () => {
    const lengths = [];
    map.eachLayer((layer) => {
      if (layer.options?.className === "rd-live-route-casing")
        lengths.push(layer.getLatLngs().length);
    });
    return lengths.sort((a, b) => a - b);
  };

  const start = map.getZoom();
  const report = [];
  for (const zoom of [start + 2, start]) {
    hypot.count = 0;
    await engine.React.act(async () => {
      map.setZoom(zoom, { animate: false });
    });
    await engine.settle();
    const level = geo.routeDetailLevel(map.getZoom());
    report.push({ zoom: map.getZoom(), level, hypot: hypot.count });
    hypot.count = 0;
    const expected = expectedLengths(level);
    Math.hypot = originalHypot;
    assert.deepEqual(
      drawnLengths(),
      expected,
      `nivel ${level}: as linhas desenhadas nao sao as da simplificacao do zero`,
    );
    Math.hypot = (...args) => {
      hypot.count += 1;
      return originalHypot(...args);
    };
  }
  console.log(
    `[V2-P11 zoom] corridas=${runs.length} ${JSON.stringify(report)}`,
  );
  assert.notEqual(
    report[0].level,
    report[1].level,
    "o zoom nao trocou de nivel",
  );
  for (const entry of report) {
    assert.ok(
      entry.hypot < runs.length,
      `zoom ${entry.zoom} (nivel ${entry.level}): ${entry.hypot} distancias do Douglas-Peucker refeitas`,
    );
  }
});
