import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import {
  EVIDENCE_NOW,
  EVIDENCE_TIMEZONE,
  frozenClockScript,
  prepareVisualCapture,
} from "../lib/evidence-clock.mjs";

/**
 * V2-M16 — A FOTO E O TEMPO, SEPARADOS (Entregas V3, incremento 7).
 *
 * "Screenshots deterministicos separados da prova real de movimento
 * habilitado." As capturas da Central nasciam do relogio real: duas execucoes
 * do mesmo caso davam bytes diferentes (medido: `saidas-desktop-claro` e
 * `na-rua-corridas`, 2 de 2). Agora toda captura roda com o relogio da pagina
 * PARADO no mesmo instante do instantaneo, o fuso da loja e movimento
 * reduzido; e a prova do movimento ligado fica nos testes de tempo, com
 * relogio falso que ANDA e movimento reduzido desligado. Este teste prova:
 *  - o relogio parado: `Date.now()` e `new Date()` nao andam, o resto do
 *    `Date` e o de sempre;
 *  - a preparacao da pagina: movimento reduzido, fuso e relogio, antes de
 *    navegar;
 *  - o roteiro de capturas usa as duas coisas em TODO caso, e o lado do Node
 *    nao le o relogio real;
 *  - do outro lado, os testes de tempo desligam o movimento reduzido e fazem
 *    o relogio andar.
 * A execucao dupla (Chromium, bytes iguais) e manual: comando no
 * `performance.md`, incremento 7.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (path) => readFileSync(resolve(ROOT, path), "utf8");
const FIXED = Date.parse(EVIDENCE_NOW);

test("V2-M16: o relogio parado — Date.now() e new Date() ficam no instante das fotos; o resto do Date nao muda", async () => {
  const context = vm.createContext({});
  vm.runInContext(frozenClockScript(), context);
  // (JSON: o Array do contexto do vm tem outro prototipo.)
  const clock = () =>
    JSON.parse(vm.runInContext("JSON.stringify([Date.now(), new Date().getTime()])", context));
  const read1 = clock();
  await new Promise((resolve) => setTimeout(resolve, 25));
  const read2 = clock();
  assert.deepEqual(read1, [FIXED, FIXED]);
  assert.deepEqual(read2, [FIXED, FIXED], "o relogio andou");
  const rest = vm.runInContext(
    `({
      explicit: new Date(0).toISOString(),
      parts: new Date(2026, 0, 2, 3, 4).getMinutes(),
      parse: Date.parse("2026-01-01T00:00:00.000Z"),
      utc: Date.UTC(2026, 0, 1),
      instance: new Date() instanceof Date,
      asFunction: typeof Date(),
      iso: new Date().toISOString(),
    })`,
    context,
  );
  assert.deepEqual(JSON.parse(JSON.stringify(rest)), {
    explicit: "1970-01-01T00:00:00.000Z",
    parts: 4,
    parse: Date.parse("2026-01-01T00:00:00.000Z"),
    utc: Date.UTC(2026, 0, 1),
    instance: true,
    asFunction: "string",
    iso: EVIDENCE_NOW,
  });
  assert.throws(() => frozenClockScript("ontem"), /EVIDENCE_NOW_INVALID/);
});

test("V2-M16: a preparacao da pagina — movimento reduzido, fuso da loja e relogio parado, nesta ordem", async () => {
  const sent = [];
  await prepareVisualCapture({ send: async (method, params) => sent.push([method, params]) });
  assert.deepEqual(sent, [
    [
      "Emulation.setEmulatedMedia",
      { features: [{ name: "prefers-reduced-motion", value: "reduce" }] },
    ],
    ["Emulation.setTimezoneOverride", { timezoneId: EVIDENCE_TIMEZONE }],
    ["Page.addScriptToEvaluateOnNewDocument", { source: frozenClockScript(EVIDENCE_NOW) }],
  ]);
});

test("V2-M16: o roteiro de capturas prepara TODO caso antes de navegar e nao le o relogio real no Node", () => {
  const source = read("scripts/capture-delivery-evidence.mjs");
  const capture = source.slice(
    source.indexOf("async function capture("),
    source.indexOf("async function main("),
  );
  assert.ok(capture.length > 0, "a funcao de captura sumiu");
  const prepare = capture.indexOf("await prepareVisualCapture(page, { now: EVIDENCE_NOW });");
  const navigate = capture.indexOf('page.send("Page.navigate"');
  assert.ok(prepare > 0 && navigate > prepare, "a pagina navega antes de ser preparada");
  // Incondicional: nenhum `if` guarda a preparacao.
  const before = capture.slice(0, prepare).split("\n").slice(-6).join("\n");
  assert.doesNotMatch(before, /if \([^)]*\)\s*\{\s*$/, "a preparacao ficou condicional");
  assert.match(
    capture,
    /generateDeliverySnapshot\(testCase\.profile, 1, \{ now: EVIDENCE_NOW \}\)/,
    "o instantaneo nao nasce no instante das fotos",
  );
  // O script da pagina (`overrideScript`) roda com o relogio parado; fora
  // dele, nada no Node le o relogio real.
  const pageScriptStart = source.indexOf("function overrideScript(");
  const pageScriptEnd = source.indexOf("\n}\n", pageScriptStart);
  const nodeSide = source.slice(0, pageScriptStart) + source.slice(pageScriptEnd);
  assert.deepEqual(
    nodeSide
      .split("\n")
      .map((line, index) => [index + 1, line])
      .filter(([, line]) => /Date\.now\(\)|new Date\(\)/.test(line) && !/^\s*(\*|\/\/)/.test(line)),
    [],
    "o lado do Node le o relogio real",
  );
});

test("V2-M16: do outro lado, os testes de tempo rodam com movimento ligado e relogio que anda", () => {
  const mapbox = read("apps/web/src/lib/o-mapa-mostra-agora.behavior.test.mjs");
  assert.match(mapbox, /reduceMotion: false,/, "o Mapbox dos testes de tempo com movimento reduzido");
  assert.match(mapbox, /const advance = \(ms\) =>/, "o relogio do teste de tempo nao anda");
  assert.match(mapbox, /is-arrived-burst"\),\s*true,/, "o teste de tempo nao prova movimento visto");
  const leaflet = read("apps/web/src/lib/o-mapa-leaflet-mostra-agora.behavior.test.mjs");
  assert.match(leaflet, /matches: false,/, "o Leaflet dos testes de tempo com movimento reduzido");
  assert.match(leaflet, /skewMs \+= /, "o relogio do teste de tempo nao anda");
  const compare = read("apps/web/src/lib/movimento-reduzido-mesmas-acoes.behavior.test.mjs");
  assert.match(compare, /await script\(true\)/);
  assert.match(compare, /await script\(false\)/);
});
