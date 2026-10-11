import assert from "node:assert/strict";

/**
 * O MEDIDOR DE CONTRASTE DOS TOKENS — uma copia so.
 *
 * Ate a auditoria de testes (item 12, fase 3, 10/10/2026) tres arquivos
 * (`catalog-publication-contrast`, `personal-data-contrast`,
 * `platform-console-contrast`) carregavam cada um a sua copia destas funcoes,
 * com diferencas que ninguem pediu (um aceitava fundo com alfa, outro nao).
 * Agora o medidor mora aqui e os tres so dizem O QUE medem.
 *
 * Mede como o olho recebe: o token e resolvido ate o valor literal no tema
 * pedido (o escuro cai no claro quando nao redefine), cor com alfa e achatada
 * sobre o que esta embaixo, e o ratio e o da WCAG 2.x.
 */
export function parseColor(value) {
  const hex6 = /^#([0-9a-f]{6})$/i.exec(value);
  if (hex6) {
    return {
      r: Number.parseInt(hex6[1].slice(0, 2), 16),
      g: Number.parseInt(hex6[1].slice(2, 4), 16),
      b: Number.parseInt(hex6[1].slice(4, 6), 16),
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

/** Cor com alfa e vista ACHATADA sobre o que esta embaixo. */
export function flattenOver(foreground, background) {
  const a = foreground.a;
  return {
    r: foreground.r * a + background.r * (1 - a),
    g: foreground.g * a + background.g * (1 - a),
    b: foreground.b * a + background.b * (1 - a),
  };
}

export function luminance({ r, g, b }) {
  const [lr, lg, lb] = [r, g, b]
    .map((channel) => channel / 255)
    .map((channel) =>
      channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4,
    );
  return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
}

export function ratioBetween(foreground, background) {
  const lighter = Math.max(luminance(foreground), luminance(background));
  const darker = Math.min(luminance(foreground), luminance(background));
  return (lighter + 0.05) / (darker + 0.05);
}

/** O token que a folha APLICA de verdade — trocar o token troca o que se mede. */
export function appliedToken(source, pattern, label) {
  const match = pattern.exec(source);
  assert.ok(match, `nao achei a regra: ${label}`);
  return match[1];
}

/**
 * `tokens` e o texto de `tokens.css`. `darkPins` sao redefinicoes locais do
 * tema escuro que a tela medida aplica no proprio escopo (ex.: o pino do shell
 * da plataforma) — medir sem elas mediria uma tela que nao existe.
 */
export function createContrastMeter({ tokens, darkPins = new Map() }) {
  const darkAt = tokens.indexOf('[data-theme="dark"]');
  assert.ok(darkAt > -1, "tokens.css precisa do bloco do tema escuro");
  const themeSource = {
    light: tokens.slice(0, darkAt),
    dark: tokens.slice(darkAt),
  };

  function tokenValue(theme, name, depth = 0) {
    assert.ok(depth < 8, `ciclo de var() resolvendo ${name}`);
    let value;
    if (theme === "dark" && darkPins.has(name)) {
      value = darkPins.get(name);
    } else {
      const find = (source) => new RegExp(`${name}:\\s*([^;]+);`).exec(source);
      const match = find(themeSource[theme]) ?? find(themeSource.light);
      assert.ok(match, `token ${name} nao definido em tokens.css`);
      value = match[1].trim();
    }
    const nested = /^var\((--[\w-]+)\)$/.exec(value);
    return nested ? tokenValue(theme, nested[1], depth + 1) : value;
  }

  /**
   * O FUNDO REAL PODE SER DUAS CAMADAS: um token *-soft com alfa so tem cor
   * achatado sobre a superficie de baixo, que `over` nomeia. Sem `over`, o
   * fundo tem de ser opaco.
   */
  function contrast(theme, foregroundToken, backgroundToken, over) {
    const raw = parseColor(tokenValue(theme, backgroundToken));
    assert.ok(
      raw.a === 1 || over,
      `fundo ${backgroundToken} tem alfa: informe a superficie de baixo`,
    );
    const background =
      raw.a === 1
        ? raw
        : { ...flattenOver(raw, parseColor(tokenValue(theme, over))), a: 1 };
    const foreground = flattenOver(
      parseColor(tokenValue(theme, foregroundToken)),
      background,
    );
    return ratioBetween(foreground, background);
  }

  return { themeSource, tokenValue, contrast };
}
