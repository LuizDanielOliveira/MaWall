import assert from "node:assert/strict";
import test from "node:test";
import { mountLeafletEngine } from "./testing/leaflet-engine-harness.mjs";

/*
 * V2-P11 — O RUMO DA MOTO NAO REESTILIZA O MARCADOR INTEIRO (29/09/2026).
 *
 * O laco das motos (Leaflet) escrevia o rumo como a propriedade `--bearing`
 * no `.rd-veh`, e a folha girava o desenho com `rotate(var(--bearing))`.
 * Propriedade customizada e HERDADA: a cada passo, o Chromium recalculava o
 * estilo de todo o marcador de cada moto que virou — o cracha, as iniciais, o
 * sinal, o SVG e as sete formas dele —, e com mil paradas isso se somava ao
 * passo do laco em todo gesto (o rastro de invalidacao do bench da doca mostra
 * "Inline CSS style declaration was mutated DIV.rd-veh" em cada passo). No fim
 * do arraste, o laco retoma e gira todas as motos de uma vez, dentro da tarefa
 * do clique.
 *
 * Agora o laco escreve o giro no proprio desenho (`transform` do
 * `.rd-vehicle-art`, o mesmo `rotate()` que a folha aplicava, com a mesma
 * transicao da folha): `transform` nao e herdado, e so o desenho e
 * recalculado.
 *
 * Aqui se CONTA, com o motor de verdade e as mil paradas, por passo do laco:
 * as motos que giraram (controle) e quantos elementos herdam uma propriedade
 * customizada escrita pelo laco.
 */
test("V2-P11: tres passos do laco com mil paradas — as motos giram, e nenhum elemento herda o rumo", async (t) => {
  const engine = await mountLeafletEngine(t, { profile: "estresse" });
  await engine.render();
  for (let i = 0; i < 4; i += 1) await engine.settle();
  const realNow = Date.now;
  let now = realNow();
  Date.now = () => now;
  t.after(() => {
    Date.now = realNow;
  });
  const snap = () =>
    [...engine.document.querySelectorAll(".rd-vehicle-marker")].map((icon) => {
      const veh = icon.querySelector(".rd-veh");
      const art = icon.querySelector(".rd-vehicle-art");
      return {
        veh,
        bearing: veh?.style.getPropertyValue("--bearing") ?? "",
        transform: art?.style.transform ?? "",
      };
    });
  const report = [];
  for (let step = 1; step <= 3; step += 1) {
    now += 45_000;
    const before = snap();
    await engine.settle();
    const after = snap();
    let rotated = 0;
    let inherits = 0;
    after.forEach((vehicle, index) => {
      const old = before[index];
      if (!old || old.veh !== vehicle.veh) return;
      if (
        old.bearing !== vehicle.bearing ||
        old.transform !== vehicle.transform
      )
        rotated += 1;
      if (old.bearing !== vehicle.bearing)
        inherits += vehicle.veh.getElementsByTagName("*").length;
    });
    report.push({ step, rotated, inherits });
  }
  console.log(`[V2-P11 rumo] ${JSON.stringify(report)}`);
  assert.ok(
    report.reduce((sum, entry) => sum + entry.rotated, 0) > 10,
    "o laco nao girou moto nenhuma (o teste nao mede nada)",
  );
  for (const entry of report)
    assert.equal(
      entry.inherits,
      0,
      `passo ${entry.step}: ${entry.inherits} elementos herdam o rumo escrito pelo laco`,
    );
  // O giro e o mesmo `rotate()` que a folha aplicava.
  for (const art of engine.document.querySelectorAll(".rd-vehicle-art"))
    if (art.style.transform)
      assert.match(art.style.transform, /^rotate\(-?[\d.]+deg\)$/);
});
