import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

/**
 * Alvos de toque nas telas que existem para o dedo: praca (KDS), modal de
 * elevacao (step-up) e a barra de vender no celular.
 *
 * O piso e 44px (WCAG 2.5.8 / orientacao de toque). O bump de item do KDS
 * tinha 28px — a acao mais repetida da praca, com a mao molhada. O modal de
 * step-up tinha campo de 15px (o iOS da zoom) e seletor de 38px. E a barra de
 * vender subia da navegacao a partir de 700px enquanto a navegacao existe ate
 * 760px: entre 701 e 760 o botao "Registrar venda" ficava coberto.
 */
const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const kds = read("../kds/kds.css");
const stepUp = read("../auth/mfa-step-up.css");
const sell = read("../components/sell/sell.css");
const appShell = read("../components/layout/AppShell.tsx");

function cssBlock(source, selector) {
  const start = source.indexOf(`${selector} {`);
  assert.notEqual(start, -1, `seletor nao encontrado: ${selector}`);
  const open = source.indexOf("{", start);
  let depth = 1;
  let i = open + 1;
  while (i < source.length && depth > 0) {
    if (source[i] === "{") depth += 1;
    else if (source[i] === "}") depth -= 1;
    i += 1;
  }
  return source.slice(open + 1, i - 1);
}

test("KDS: a altura de acao padrao e 44px e o bump de item ocupa a altura de acao inteira", () => {
  const root = cssBlock(kds, ".kds-board");
  assert.match(root, /--kds-action-h: 44px;/);
  const bump = cssBlock(kds, ".kds-item-bump");
  assert.match(bump, /width: var\(--kds-action-h\);/);
  assert.match(bump, /height: var\(--kds-action-h\);/);
  assert.match(bump, /position: relative;/);
  // O visual compacto continua: circulo desenhado por ::before, com folga.
  const ring = cssBlock(kds, ".kds-item-bump::before");
  assert.match(ring, /inset: 8px;/);
  assert.match(ring, /border-radius: 50%;/);
  assert.equal(kds.includes(".mode-kiosk .kds-item-bump {"), false, "o quiosque herda a altura de acao pela variavel");
});

test("KDS: controles secundarios sobem a 44px onde o ponteiro e o dedo", () => {
  const sections = kds.split("@media (pointer: coarse)").slice(1);
  assert.ok(sections.length > 0);
  const block = sections.map((section) => cssBlock(`@media (pointer: coarse)${section}`, "@media (pointer: coarse)")).join("\n");
  for (const selector of [
    ".kds-chip",
    ".kds-station-select",
    ".kds-tool",
    ".kds-view-switch button",
    ".kds-kiosk-cta",
    ".kds-pressure-chip",
  ]) {
    assert.ok(block.includes(selector), `${selector} fora do bloco de ponteiro grosso`);
  }
  assert.match(block, /min-height: 44px;/);
});

test("step-up: campo de codigo com 16px e seletor de fator com 44px", () => {
  assert.match(cssBlock(stepUp, ".mfa-code-control input"), /font-size: 1rem;/);
  assert.match(cssBlock(stepUp, ".mfa-factor-switch button"), /min-height: 44px;/);
});

test("barra de vender: mesmo breakpoint da navegacao inferior do AppShell", () => {
  const shellMatch = appShell.match(/matchMedia\("\(max-width: (\d+)px\)"\)/);
  assert.ok(shellMatch, "AppShell sem matchMedia de largura");
  const breakpoint = shellMatch[1];
  assert.equal(breakpoint, "760");
  assert.ok(sell.includes(`@media (max-width: ${breakpoint}px) {`), "sell.css com breakpoint diferente do AppShell");
  assert.equal(sell.includes("700px"), false, "sobrou 700px em sell.css");
});
