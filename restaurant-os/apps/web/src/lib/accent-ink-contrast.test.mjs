import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

/**
 * A TINTA SOBRE O ACCENT TEM DE SER MEDIDA, NÃO ADIVINHADA.
 *
 * O redesenho do Comando do turno começou por uma medição no botão principal
 * da tela: **2,44:1**, contra os 4,5:1 que a WCAG 2.2 exige para texto normal.
 * A causa não estava na tela — estava na escolha da tinta.
 *
 * `accent-runtime.ts` injeta o accent da filial em tempo de execução. Até
 * 16/08/2026 ele escolhia a cor do texto por um LIMIAR de luminância:
 *
 *     luminance(cor) > 0.4 ? tinta escura : branco
 *
 * O limiar erra por construção, e erra numa faixa larga — justamente a faixa
 * laranja/coral que um restaurante escolhe. O coral do modo escuro (`#ff6b4a`)
 * tem luminância 0,32: fica abaixo de 0,4, recebe BRANCO, e mede 2,8:1.
 *
 * A função que MEDE (`onBrandAccessible`) já existia no mesmo arquivo, testada,
 * e não era chamada por ninguém. Este contrato existe para que ela continue
 * sendo o único caminho — e, mais importante, para que a regra seja verificada
 * pela ARITMÉTICA e não pela leitura do código. Um teste que só procurasse o
 * nome da função passaria feliz com uma implementação errada dentro dela.
 */

const source = await readFile(
  new URL("../design-system/v2/accent-runtime.ts", import.meta.url),
  "utf8",
);

/* --- a mesma matemática da WCAG, reimplementada aqui de propósito --- */

function parseHex(hex) {
  const value = hex.replace("#", "");
  const full =
    value.length === 3
      ? value
          .split("")
          .map((c) => c + c)
          .join("")
      : value;
  return {
    r: Number.parseInt(full.slice(0, 2), 16),
    g: Number.parseInt(full.slice(2, 4), 16),
    b: Number.parseInt(full.slice(4, 6), 16),
  };
}

function luminance({ r, g, b }) {
  const channel = (value) => {
    const normalized = value / 255;
    return normalized <= 0.04045
      ? normalized / 12.92
      : ((normalized + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrastRatio(a, b) {
  const first = luminance(a);
  const second = luminance(b);
  return (
    (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05)
  );
}

/** Réplica de `onBrandAccessible`: o primeiro candidato que mede 4,5:1. */
const CANDIDATES = ["#1c0d07", "#ffffff", "#000000"];
function bestInk(color) {
  for (const candidate of CANDIDATES) {
    if (contrastRatio(parseHex(candidate), color) >= 4.5) return candidate;
  }
  return CANDIDATES[CANDIDATES.length - 1];
}

/** Réplica de `raiseForDark`, para medir também a variante do tema escuro. */
function raiseForDark(base) {
  const mixWithWhite = (color, t) => ({
    r: color.r + (255 - color.r) * t,
    g: color.g + (255 - color.g) * t,
    b: color.b + (255 - color.b) * t,
  });
  let color = base;
  let guard = 0;
  while (luminance(color) < 0.22 && guard < 12) {
    color = mixWithWhite(color, 0.12);
    guard += 1;
  }
  return color;
}

function accentsFromSource() {
  const presets = [...source.matchAll(/hex:\s*"(#[0-9a-fA-F]{6})"/g)].map(
    (match) => match[1],
  );
  const fallback = source.match(/DEFAULT_ACCENT = "(#[0-9a-fA-F]{6})"/)?.[1];
  const all = new Set(presets);
  if (fallback) all.add(fallback);
  return [...all];
}

test("o limiar de luminância saiu; a escolha da tinta é medida", () => {
  // Mira a DECLARAÇÃO, não a palavra: o comentário que registra a remoção cita
  // o nome de propósito, e reprovar por isso obrigaria a apagar a explicação.
  assert.doesNotMatch(
    source,
    /function onBrand\(/,
    "a função que escolhia a tinta por limiar de luminância voltou",
  );
  assert.doesNotMatch(
    source,
    /luminance\((?:color|base|dark)\) > 0\.4/,
    "o limiar de 0,4 voltou, mesmo que sob outro nome",
  );
  // Toda injeção de tinta passa pela função que mede.
  const injections = [...source.matchAll(/--(?:ros-on-brand|on-accent|accent-contrast): \$\{([^}]+)\}/g)];
  assert.ok(injections.length >= 6, "as injeções de tinta sumiram do arquivo");
  for (const [, expression] of injections) {
    assert.match(
      expression,
      /onBrandAccessible\(/,
      `injeção de tinta sem medição: ${expression}`,
    );
  }
});

test("todo accent oferecido pelo produto recebe tinta com 4,5:1 ou mais", () => {
  const accents = accentsFromSource();
  assert.ok(accents.length >= 4, "os presets de accent sumiram do arquivo");

  for (const hex of accents) {
    const base = parseHex(hex);
    const lightRatio = contrastRatio(parseHex(bestInk(base)), base);
    assert.ok(
      lightRatio >= 4.5,
      `accent ${hex} (tema claro) mede ${lightRatio.toFixed(2)}:1`,
    );

    const dark = raiseForDark(base);
    const darkRatio = contrastRatio(parseHex(bestInk(dark)), dark);
    assert.ok(
      darkRatio >= 4.5,
      `accent ${hex} (tema escuro) mede ${darkRatio.toFixed(2)}:1`,
    );
  }
});

/**
 * O CASO QUE ABRIU O REDESENHO, preso por número.
 *
 * `#ff6b4a` é o coral do modo escuro. Com a regra antiga ele recebia branco e
 * media 2,8:1; a revisão da tela mediu 2,44:1 numa variante ainda mais clara do
 * mesmo coral. Este teste prende os dois lados: que o branco de fato reprova
 * ali, e que a regra nova escapa da armadilha.
 */
test("o coral que mediu 2,44:1 não recebe mais texto branco", () => {
  for (const coral of ["#ff6b4a", "#e09280", "#e0662f"]) {
    const base = parseHex(coral);
    const white = contrastRatio(parseHex("#ffffff"), base);
    assert.ok(
      white < 4.5,
      `${coral} com branco mede ${white.toFixed(2)}:1 — se isto passou a aprovar, o teste perdeu o alvo`,
    );

    const ink = bestInk(base);
    assert.notEqual(ink, "#ffffff", `${coral} ainda recebe branco`);
    assert.ok(contrastRatio(parseHex(ink), base) >= 4.5);
  }
});
