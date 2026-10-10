import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  appliedToken as appliedTokenIn,
  createContrastMeter,
} from "./testing/contrast-meter.mjs";

/**
 * Contraste REAL da tela de publicacao, calculado dos tokens.
 *
 * O contrato de estrutura so confere o NOME do token, e foi assim que
 * `--ros-danger` (4,36:1 no claro, 4,16:1 no escuro sobre o ivory do painel)
 * passou verde vestindo justamente a coluna de variacao de preco — a coluna
 * que existe para impedir publicar queda sem ver — e o motivo de recusa do
 * parceiro, que e a unica pista acionavel do relatorio. Aqui o numero e
 * recalculado dos valores dos tokens nos DOIS temas: trocar o token por um
 * mais fraco volta a reprovar, com o ratio no erro.
 *
 * Piso 4.5:1 (WCAG AA para texto normal), o mesmo que o repo ja aplica em
 * waiter-counter-contrast.test.mjs. Nenhum destes textos alcanca os 18.66px
 * bold da isencao de texto grande.
 */

const css = readFileSync(
  new URL("../components/integrations/integrations.css", import.meta.url),
  "utf8",
);
const tokens = readFileSync(
  new URL("../design-system/v2/tokens.css", import.meta.url),
  "utf8",
);

const { contrast } = createContrastMeter({ tokens });
const appliedToken = (pattern, label) => appliedTokenIn(css, pattern, label);

// Fundos reais de cada texto: o delta senta no ivory-200 do subpainel
// (`.integration-subpanel`), a linha do resultado fixa ivory-200 nela mesma, e
// o selo de origem fixa ivory-300.
const CASES = [
  {
    label: "variacao de preco em queda (.catalog-publication__delta.is-down)",
    token: appliedToken(
      /\.catalog-publication__delta\.is-down \{\s*color: var\((--[\w-]+)\);/,
      "delta is-down",
    ),
    background: "--ros-color-ivory-200",
  },
  {
    label: "motivo de recusa do parceiro (.catalog-publication__result li small)",
    token: appliedToken(
      /\.catalog-publication__result li small \{[^}]*color: var\((--[\w-]+)\);/,
      "result li small",
    ),
    background: "--ros-color-ivory-200",
  },
  {
    label: "selo de origem do preco (.catalog-publication__source)",
    token: appliedToken(
      /\.catalog-publication__source \{[^}]*color: var\((--[\w-]+)\);/,
      "source badge",
    ),
    background: "--ros-color-ivory-300",
  },
];

for (const { label, token, background } of CASES) {
  test(`AA nos dois temas: ${label}`, () => {
    for (const theme of ["light", "dark"]) {
      const ratio = contrast(theme, token, background);
      assert.ok(
        ratio >= 4.5,
        `${label}: ${token} sobre ${background} da ${ratio.toFixed(2)}:1 no tema ${theme} — abaixo do piso AA de 4.5:1`,
      );
    }
  });
}
