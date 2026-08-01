import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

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

const darkAt = tokens.indexOf('[data-theme="dark"]');
assert.ok(darkAt > -1, "tokens.css precisa do bloco do tema escuro");
const themeSource = { light: tokens.slice(0, darkAt), dark: tokens.slice(darkAt) };

/** Resolve `--ros-x` ate um valor literal; o escuro cai no claro se nao redefinir. */
function tokenValue(theme, name, depth = 0) {
  assert.ok(depth < 8, `ciclo de var() resolvendo ${name}`);
  const find = (source) => new RegExp(`${name}:\\s*([^;]+);`).exec(source);
  const match = find(themeSource[theme]) ?? find(themeSource.light);
  assert.ok(match, `token ${name} nao definido em tokens.css`);
  const value = match[1].trim();
  const nested = /^var\((--[\w-]+)\)$/.exec(value);
  return nested ? tokenValue(theme, nested[1], depth + 1) : value;
}

function parseColor(value) {
  const hex = /^#([0-9a-f]{6})$/i.exec(value);
  if (hex) {
    return {
      r: Number.parseInt(hex[1].slice(0, 2), 16),
      g: Number.parseInt(hex[1].slice(2, 4), 16),
      b: Number.parseInt(hex[1].slice(4, 6), 16),
      a: 1,
    };
  }
  const rgba =
    /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+)\s*)?\)$/.exec(
      value,
    );
  assert.ok(rgba, `cor nao reconhecida: ${value}`);
  return {
    r: Number(rgba[1]),
    g: Number(rgba[2]),
    b: Number(rgba[3]),
    a: rgba[4] === undefined ? 1 : Number(rgba[4]),
  };
}

/** Texto com alfa e visto ACHATADO sobre o fundo; e assim que o olho o recebe. */
function flattenOver(foreground, background) {
  const a = foreground.a;
  return {
    r: foreground.r * a + background.r * (1 - a),
    g: foreground.g * a + background.g * (1 - a),
    b: foreground.b * a + background.b * (1 - a),
  };
}

function luminance({ r, g, b }) {
  const [lr, lg, lb] = [r, g, b]
    .map((channel) => channel / 255)
    .map((channel) =>
      channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4,
    );
  return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
}

function contrast(theme, foregroundToken, backgroundToken) {
  const background = parseColor(tokenValue(theme, backgroundToken));
  assert.equal(background.a, 1, `fundo ${backgroundToken} precisa ser opaco`);
  const foreground = flattenOver(
    parseColor(tokenValue(theme, foregroundToken)),
    background,
  );
  const lighter = Math.max(luminance(foreground), luminance(background));
  const darker = Math.min(luminance(foreground), luminance(background));
  return (lighter + 0.05) / (darker + 0.05);
}

/** O token que o CSS aplica DE VERDADE — trocar o token troca o que se mede. */
function appliedToken(selectorPattern, label) {
  const match = selectorPattern.exec(css);
  assert.ok(match, `nao achei a regra: ${label}`);
  return match[1];
}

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
