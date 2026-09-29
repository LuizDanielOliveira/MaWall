import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import test from "node:test";
import { computeInherited, parseRules } from "./testing/css-cascade.mjs";
import { mountLeafletEngine } from "./testing/leaflet-engine-harness.mjs";

/*
 * V2-P11 — O ARRASTE DO MAPA NAO REESTILIZA AS MIL PARADAS POR HERANCA
 * (29/09/2026).
 *
 * No trace do benchmark da doca com mil paradas, o comeco e o fim do arraste
 * do mapa eram long tasks de 130 a 250 ms, quase todas em recalculo de estilo
 * de ~6.000 elementos (`UpdateLayoutTree`). O rastro de invalidacao do
 * Chromium diz por que: o Leaflet poe `leaflet-dragging` no `body`, e a folha
 * dele troca o `cursor` do mapa (`grab` -> `grabbing`) e de todo
 * `.leaflet-interactive`. `cursor` e HERDADO: cada elemento abaixo dessas
 * trocas e recalculado — as 178 motos com o desenho SVG delas, as 878 linhas
 * das corridas, os marcadores ao vivo — embora quase nenhum possa estar
 * debaixo do ponteiro (`pointer-events: none`).
 *
 * A folha do tema do Leaflet (`leaflet-map-theme.css`) da cursor PROPRIO a
 * esses ramos que nunca sao alvo do ponteiro, e a heranca para neles. O
 * cursor que o operador ve nao muda: onde o ponteiro pode parar, o cursor e o
 * mesmo de antes, parado e arrastando.
 *
 * Aqui se CONTA, com o motor de verdade, o DOM das mil paradas e as folhas de
 * verdade (Leaflet, tema, Central, global), por uma cascata pequena de
 * `cursor` e `pointer-events` (`testing/css-cascade.mjs`): quantos elementos
 * herdam um cursor que mudou quando o arraste comeca, com e sem o bloco
 * V2-P11 da folha do tema.
 */
const require = createRequire(import.meta.url);
const read = (path) => readFile(path, "utf8");
const here = (path) => new URL(path, import.meta.url);
const THEME = here("../components/delivery/leaflet-map-theme.css");
const SHEETS = [
  require.resolve("leaflet/dist/leaflet.css"),
  here("../styles.css"),
  here("../components/delivery/delivery-v2.css"),
  here("../components/delivery/delivery-workspace.css"),
  here("../components/delivery/delivery-map-motion.css"),
  here("../components/delivery/delivery-flow.css"),
];
const BLOCK = /\/\* V2-P11 \{[\s\S]*?\/\* \} V2-P11 \*\//;

test("V2-P11: comecar a arrastar o mapa com mil paradas — menos da metade dos elementos herda o cursor novo, e o cursor debaixo do ponteiro e o mesmo", async (t) => {
  const engine = await mountLeafletEngine(t, { profile: "estresse" });
  await engine.render();
  for (let i = 0; i < 4; i += 1) await engine.settle();
  const doc = engine.document;
  // O contexto da Central: `data-ui-version` na raiz e o mapa dentro de
  // `.rd-page` (as regras da Central sao prefixadas por eles).
  doc.documentElement.dataset.uiVersion = "2";
  doc.getElementById("root").classList.add("rd-page");
  const map = doc.querySelector(".rd-leaflet-map");
  const subtree = [map, ...map.getElementsByTagName("*")];
  const elements = [
    doc.documentElement,
    doc.body,
    doc.getElementById("root"),
    ...subtree,
  ];

  const sheets = await Promise.all(SHEETS.map(read));
  const theme = await read(THEME);
  const withBlock = parseRules(
    [...sheets, theme],
    ["cursor", "pointer-events"],
  );
  const withoutBlock = parseRules(
    [...sheets, theme.replace(BLOCK, "")],
    ["cursor", "pointer-events"],
  );

  const measure = (rules) => {
    const at = (dragging) => {
      doc.body.classList.toggle("leaflet-dragging", dragging);
      return {
        cursor: computeInherited(rules, elements, "cursor", "auto"),
        events: computeInherited(rules, elements, "pointer-events", "auto"),
      };
    };
    const idle = at(false);
    const drag = at(true);
    doc.body.classList.remove("leaflet-dragging");
    // O navegador recalcula o elemento cujo PAI mudou um valor herdado.
    const inherited = subtree.filter(
      (element) =>
        idle.cursor.get(element.parentElement) !==
        drag.cursor.get(element.parentElement),
    );
    return { idle, drag, inherited };
  };
  const before = measure(withoutBlock);
  const after = measure(withBlock);
  const kinds = (list) => {
    const out = {};
    for (const element of list) {
      const key = element.closest(".rd-vehicle-art")
        ? "arte da moto"
        : element.closest(".leaflet-overlay-pane")
          ? "camada de linhas"
          : element.closest(".leaflet-marker-icon")
            ? "marcador"
            : "outro";
      out[key] = (out[key] ?? 0) + 1;
    }
    return out;
  };
  console.log(
    `[V2-P11 arraste] elementos no mapa=${subtree.length} ${JSON.stringify({
      antes: { herdam: before.inherited.length, ...kinds(before.inherited) },
      depois: { herdam: after.inherited.length, ...kinds(after.inherited) },
    })}`,
  );

  // O CURSOR QUE O OPERADOR VE: todo elemento que podia ser alvo do ponteiro
  // continua sendo (ou o alvo passa ao ancestral mais proximo, que cobre a
  // mesma area — a arte da moto fica dentro da caixa do marcador), com o
  // mesmo cursor de antes, parado e arrastando.
  const hittable = (state, element) => state.events.get(element) !== "none";
  let targets = 0;
  for (const element of subtree) {
    if (!hittable(before.idle, element)) continue;
    targets += 1;
    let target = element;
    while (target && target !== map && !hittable(after.idle, target))
      target = target.parentElement;
    assert.equal(
      after.idle.cursor.get(target),
      before.idle.cursor.get(element),
      `parado: ${element.tagName}.${element.getAttribute("class")}`,
    );
    assert.equal(
      after.drag.cursor.get(target),
      before.drag.cursor.get(element),
      `arrastando: ${element.tagName}.${element.getAttribute("class")}`,
    );
  }
  for (const element of subtree)
    if (hittable(after.idle, element))
      assert.ok(
        hittable(before.idle, element),
        `virou alvo do ponteiro: ${element.tagName}.${element.getAttribute("class")}`,
      );
  assert.ok(targets > 400, `alvos do ponteiro no mapa: ${targets}`);
  // CONTROLE: sem o bloco, o arraste reestiliza o mapa quase inteiro.
  assert.ok(
    before.inherited.length > subtree.length / 2,
    `sem o bloco, ${before.inherited.length} de ${subtree.length} herdam`,
  );
  assert.ok(
    after.inherited.length <= before.inherited.length / 2,
    `com o bloco, ${after.inherited.length} herdam o cursor novo (antes ${before.inherited.length})`,
  );
});
