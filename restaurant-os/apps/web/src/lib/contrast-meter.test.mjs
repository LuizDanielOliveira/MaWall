import assert from "node:assert/strict";
import test from "node:test";
import {
  createContrastMeter,
  parseColor,
  ratioBetween,
} from "./testing/contrast-meter.mjs";

/*
 * O MEDIDOR QUE OS TESTES DE CONTRASTE USAM, MEDIDO CONTRA VALORES DE
 * REFERENCIA (auditoria de testes, item 12, fase 3). Os tres contratos de
 * contraste so reprovam quando a tela cai abaixo de 4,5:1; um medidor que
 * inflasse todo ratio passaria neles sem nenhum vermelho. Aqui o numero e
 * conferido com pares cujo valor a WCAG publica.
 */
const ratio = (a, b) => ratioBetween(parseColor(a), parseColor(b));

test("pares de referencia da WCAG", () => {
  assert.equal(ratio("#000000", "#ffffff").toFixed(2), "21.00");
  assert.equal(ratio("#ffffff", "#ffffff").toFixed(2), "1.00");
  // #767676 e o cinza mais claro que ainda passa AA sobre branco; #777777 nao.
  assert.ok(ratio("#767676", "#ffffff") >= 4.5);
  assert.ok(ratio("#777777", "#ffffff") < 4.5);
});

test("o token resolve por var(), o escuro cai no claro e o alfa e achatado sobre o fundo de baixo", () => {
  const tokens = [
    ":root { --base: #ffffff; --ink: #000000; --text: var(--ink); --veil: rgba(0, 0, 0, 0.5); }",
    '[data-theme="dark"] { --base: #000000; --ink: #ffffff; }',
  ].join("\n");
  const meter = createContrastMeter({ tokens });
  assert.equal(meter.tokenValue("light", "--text"), "#000000");
  assert.equal(meter.tokenValue("dark", "--text"), "#ffffff");
  assert.equal(meter.contrast("light", "--text", "--base").toFixed(2), "21.00");
  // Texto preto a 50% sobre branco vira cinza medio (127,5): ~3,98:1.
  assert.equal(meter.contrast("light", "--veil", "--base").toFixed(2), "3.98");
  assert.throws(() => meter.contrast("light", "--text", "--veil"), /tem alfa/);
  const pinned = createContrastMeter({ tokens, darkPins: new Map([["--ink", "#000000"]]) });
  assert.equal(pinned.contrast("dark", "--text", "--base").toFixed(2), "1.00");
});
