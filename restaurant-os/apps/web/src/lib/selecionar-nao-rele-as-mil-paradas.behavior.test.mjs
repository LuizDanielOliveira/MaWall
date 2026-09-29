import assert from "node:assert/strict";
import test from "node:test";
import { mountLeafletEngine } from "./testing/leaflet-engine-harness.mjs";

/*
 * V2-P11 — SELECIONAR UMA PARADA NAO RELE AS MIL (29/09/2026).
 *
 * O trace do benchmark da doca com o perfil `estresse` (1.000 entregas, 318
 * corridas; `bench-delivery-dock.mjs --trace`) pos cada uma das 5 selecoes
 * do roteiro numa long task de 70 a 207 ms, quase toda dentro do
 * `LeafletDeliveryMap`:
 *  - o reconcile inteiro (pinos, veiculos, corridas) re-rodava porque
 *    `selectedId` estava nas dependencias dele — mil entregas relidas, mil
 *    rotulos traduzidos e mil valores formatados para mudar UM destaque;
 *  - `reconcileRichPins`, chamado por ele e de novo pelo efeito da selecao,
 *    decidia quem saia da camada leve com `light.some(...)` dentro do laco dos
 *    pinos leves: ~990 x 990 comparacoes por chamada. A mesma funcao roda no
 *    `moveend` de todo arraste do mapa.
 *
 * Aqui se CONTA, com o motor de verdade e as mil paradas: leituras de
 * propriedade das entregas (Proxy) e chamadas do predicado de
 * `Array.prototype.some` por selecao e por `moveend`. O teto e LINEAR: menos
 * de uma leitura por entrega e menos de quatro predicados por pino.
 */
test("V2-P11: cinco selecoes e um moveend com mil paradas — nenhuma releitura das entregas, nenhuma busca quadratica", async (t) => {
  const engine = await mountLeafletEngine(t, { profile: "estresse" });
  await engine.render();
  for (let i = 0; i < 4; i += 1) await engine.settle();
  assert.equal(engine.maps.length, 1);
  const map = engine.maps[0];
  const pins = engine.data.deliveries.length;
  assert.ok(pins >= 900, `a fixture precisa das mil paradas (${pins})`);
  // CONTROLE: a montagem le as entregas (o contador enxerga o motor).
  assert.ok(engine.reads.count > pins, "a montagem nao leu entrega nenhuma");

  const someCalls = { count: 0 };
  const originalSome = Array.prototype.some;
  // So durante este teste: cada predicado de `some()` e uma comparacao.
  Array.prototype.some = function (predicate, thisArg) {
    return originalSome.call(
      this,
      (...args) => {
        someCalls.count += 1;
        return predicate.apply(thisArg, args);
      },
      thisArg,
    );
  };
  t.after(() => {
    Array.prototype.some = originalSome;
  });

  const targets = engine.data.deliveries
    .filter((delivery) => delivery.status === "DISPATCHED")
    .slice(0, 5)
    .map((delivery) => delivery.id);
  assert.equal(targets.length, 5);
  const report = [];
  for (const id of targets) {
    engine.reads.count = 0;
    someCalls.count = 0;
    await engine.render({ selectedId: id });
    report.push({
      gesto: `selecionar ${id}`,
      reads: engine.reads.count,
      some: someCalls.count,
    });
    await engine.settle();
  }
  engine.reads.count = 0;
  someCalls.count = 0;
  await engine.React.act(async () => {
    map.fire("moveend");
  });
  report.push({
    gesto: "moveend",
    reads: engine.reads.count,
    some: someCalls.count,
  });
  console.log(`[V2-P11 selecao] pinos=${pins} ${JSON.stringify(report)}`);

  // Os pinos continuam la: a selecao nao tirou nada do mapa (o selecionado e
  // rico, os outros continuam leves ou ricos). A lista textual agora so
  // monta quando solicitada; abrir continua expondo TODOS os destinos.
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
    pins,
    `pinos na tela ${light} leves + ${rich} ricos, esperado ${pins}`,
  );
  assert.ok(
    engine.document.querySelector(".rd-pin-drop.rd-pin-sel"),
    "o pino selecionado nao ficou destacado",
  );
  for (const entry of report) {
    assert.ok(
      entry.reads < pins,
      `${entry.gesto}: ${entry.reads} leituras de entrega (uma passada inteira sao mais de ${pins})`,
    );
    assert.ok(
      entry.some < 4 * pins,
      `${entry.gesto}: ${entry.some} predicados de some() para ${pins} pinos (busca quadratica)`,
    );
  }
});
