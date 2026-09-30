import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  ACCENT_STYLE_ID,
  accentStyleSheet,
  deriveAccent,
  resolveTheme,
} from './accent.ts';

/**
 * O que estes testes protegem: a filial escolhe a cor, e o texto sobre ela
 * continua legivel.
 *
 * `--ros-on-brand` e a cor do TEXTO no botao "Enviar pedido", no chip da
 * categoria ativa e na barra da sacola. Errar esse token nao deixa a tela feia
 * — deixa o ultimo passo do pedido ilegivel para quem tem pouca visao, e o
 * cliente sai sem dizer nada.
 *
 * A FORMULA E CALCULADA AQUI, do zero (WCAG 2.x: canal linearizado, pesos
 * 0,2126/0,7152/0,0722, razao com o piso de 0,05). Reusar a funcao do proprio
 * modulo mediria a implementacao contra ela mesma: um erro no expoente passaria
 * verde nos dois lados. O numero deste arquivo tem de bater com o de qualquer
 * medidor de contraste de fora.
 */

function channel(value: number): number {
  const s = value / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(hex: string): number {
  const int = Number.parseInt(hex.replace('#', ''), 16);
  const r = channel((int >> 16) & 255);
  const g = channel((int >> 8) & 255);
  const b = channel(int & 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const first = relativeLuminance(a);
  const second = relativeLuminance(b);
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

/**
 * A tabela. Cada linha existe por um motivo diferente — nao sao dez cores
 * bonitas, sao as faixas onde a decisao muda.
 */
const ACCENTS: Array<{ hex: string; porque: string }> = [
  { hex: '#c63817', porque: 'terracota padrao — o que a loja usa hoje' },
  { hex: '#e0662f', porque: 'tangerina: o caso que o limiar de 0,4 erra' },
  { hex: '#ffd166', porque: 'amarelo claro — texto branco seria ilegivel' },
  { hex: '#ffe66d', porque: 'amarelo saturado, o pior caso de "clarinho"' },
  { hex: '#c68410', porque: 'ambar, um dos presets do sistema de gestao' },
  { hex: '#1f7a55', porque: 'verde escuro — do outro lado do limiar' },
  { hex: '#0f766e', porque: 'teal escuro' },
  { hex: '#4f52b8', porque: 'indigo, saturado e medio' },
  { hex: '#7c4bc0', porque: 'violeta saturado' },
  { hex: '#00a878', porque: 'verde saturado de meia luminancia' },
  { hex: '#171719', porque: 'quase preto — o extremo escuro' },
  { hex: '#f3efe7', porque: 'quase branco — o extremo claro' },
  {
    hex: '#767676',
    porque: 'cinza onde SO o branco passa (tinta escura mede 4,17:1)',
  },
  {
    hex: '#797979',
    porque: 'a faixa morta: nem branco nem tinta chegam a 4,5:1',
  },
];

test('a formula do teste bate com um par ja medido no CSS da loja', () => {
  // `shop.css:9-14` afirma, medido: branco sobre terracota #c63817 = 5,28:1 e
  // BRANCO sobre coral #ff6b4a = 2,82:1 (reprova). Se a formula daqui nao
  // reproduzir esses dois numeros, todo o resto do arquivo mede outra coisa.
  assert.equal(contrast('#ffffff', '#c63817').toFixed(2), '5.28');
  assert.equal(contrast('#ffffff', '#ff6b4a').toFixed(2), '2.82');
});

for (const accent of ACCENTS) {
  test(`o texto sobre ${accent.hex} passa 4,5:1 nos dois temas (${accent.porque})`, () => {
    const palette = deriveAccent(accent.hex);
    assert.ok(palette, 'hex valido tem de derivar paleta');

    const claro = contrast(palette.light.brandContrast, palette.light.brand);
    assert.ok(
      claro >= 4.5,
      `tema claro: ${palette.light.brandContrast} sobre ${palette.light.brand} mede ${claro.toFixed(2)}:1`,
    );

    // O tema escuro CLAREIA o accent antes de derivar, entao o texto sobre ele
    // e outra decisao — e foi essa que ninguem media.
    const escuro = contrast(palette.dark.brandContrast, palette.dark.brand);
    assert.ok(
      escuro >= 4.5,
      `tema escuro: ${palette.dark.brandContrast} sobre ${palette.dark.brand} mede ${escuro.toFixed(2)}:1`,
    );
  });
}

test('o fundo suave da marca continua legivel com o texto forte por cima', () => {
  // `--ros-brand-soft` e o fundo do aviso do topo e `--ros-brand-strong` e o
  // texto dele. No tema claro os dois sao opacos, entao da para medir.
  for (const accent of ACCENTS) {
    const palette = deriveAccent(accent.hex);
    assert.ok(palette);
    const medido = contrast(palette.light.brandStrong, palette.light.brandSoft);
    assert.ok(
      medido >= 4.5,
      `${accent.hex}: aviso do topo mede ${medido.toFixed(2)}:1`,
    );
  }
});

test('white cover identity remains readable across the full gradient and a white cover photo', () => {
  const start = [42, 18, 11]; // --store-hero-a, the canvas dark brown.
  for (const accent of ACCENTS) {
    const palette = deriveAccent(accent.hex)!;
    for (const tokens of [palette.light, palette.dark]) {
      const end = [1, 3, 5].map(index => Number.parseInt(tokens.heroEnd.slice(index, index + 2), 16));
      for (let part = 0; part <= 100; part += 1) {
        const color = '#' + start.map((channel, index) => Math.round(channel + (end[index] - channel) * part / 100).toString(16).padStart(2, '0')).join('');
        assert.ok(contrast('#ffffff', color) >= 4.5, `${accent.hex} gradient at ${part}% is not readable`);
      }
    }
  }
  // Black scrim .56 over the brightest possible photo yields RGB112.
  assert.ok(contrast('#ffffff', '#707070') >= 4.5);
});

test('hex invalido ou ausente nao pinta meia paleta', () => {
  // Cor de filial vem de campo de texto. Um valor sujo tem de cair inteiro no
  // padrao do CSS: pintar tres tokens e deixar dois no terracota e pior que
  // nao pintar nada.
  for (const sujo of [null, undefined, '', 'azul', '#12345', 'rgb(1,2,3)']) {
    assert.equal(deriveAccent(sujo), null, `${String(sujo)} nao pode derivar`);
    assert.equal(accentStyleSheet(sujo), null);
  }
});

/** Os tokens que a folha injetada escreve: o vocabulario DA LOJA, por tema. */
const STORE_BRAND_TOKENS = [
  '--store-brand',
  '--store-brand-strong',
  '--store-brand-soft',
  '--store-brand-contrast',
];

test('a folha declara os QUATRO tokens da loja em cada tema, e nenhum --ros-*', () => {
  const sheet = accentStyleSheet('#0f766e');
  assert.ok(sheet);

  /*
   * TRES estados, nao dois: `light`, `dark` e `auto` (escolha da filial, nao
   * do aparelho). Cada bloco de tema tem de declarar os QUATRO tokens. Um
   * token declarado so num deles e o defeito original — a filial que escolhe
   * amarelo recebendo texto branco por cima.
   */
  const blocks = {
    claro: sheet.slice(0, sheet.indexOf(":root[data-theme='dark']")),
    escuro: sheet.slice(
      sheet.indexOf(":root[data-theme='dark']"),
      sheet.indexOf('@media'),
    ),
    automatico: sheet.slice(sheet.indexOf('@media')),
  };

  for (const [nome, block] of Object.entries(blocks)) {
    assert.ok(block.length > 0, `bloco ${nome} nao existe na folha`);
    for (const token of STORE_BRAND_TOKENS) {
      assert.ok(block.includes(`${token}:`), `${token} falta no tema ${nome}`);
    }
  }

  /*
   * NENHUM `--ros-*` (auditoria de 02/09/2026). A folha escrevia
   * `--ros-brand*` e `--ros-on-brand` com hex literal, por cima da ponte
   * `--ros-* -> var(--store-*)` de shop-tokens.css — entao `--store-brand`
   * nunca mudava, e 21 seletores que consomem `--store-brand*` direto
   * (inclusive `--ros-focus`, o anel de foco da loja inteira, e
   * `--store-brand-ring`, o brilho de todo CTA) ficavam terracota numa
   * filial azul. A direcao certa e UMA: o accent escreve os tokens da loja e
   * os `--ros-*` continuam derivando deles pela ponte.
   */
  assert.doesNotMatch(
    sheet,
    /--ros-/,
    'a folha do accent escreve --store-*; os --ros-* derivam pela ponte dos tokens',
  );

  assert.ok(
    sheet.includes('@media (prefers-color-scheme: dark)'),
    'sem media query o tema `auto` deixaria de seguir o aparelho',
  );
  // Dentro da propria folha (fora de camada), quem decide entre claro e
  // escuro e a especificidade: o escuro precisa do seletor de atributo.
  assert.ok(sheet.includes(":root[data-theme='dark'] {"));
  assert.ok(sheet.includes(":root[data-theme='auto'] {"));

  assert.equal(ACCENT_STYLE_ID, 'shop-accent');
});

/**
 * A CADEIA DE TOKENS, RESOLVIDA COMO O NAVEGADOR RESOLVE.
 *
 * Le as declaracoes `--*: valor` do bloco claro de shop-tokens.css (todos os
 * `:root` fora de tema), sobrepoe o bloco claro da folha do accent — que e
 * fora de camada e por isso vence os tokens — e segue cada `var()` ate o
 * valor final. E o que uma filial azul realmente pinta.
 */
function lightTokensWithAccent(hex: string): Map<string, string> {
  const css = readFileSync(new URL('../shop-tokens.css', import.meta.url), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, ' ');
  const tokens = new Map<string, string>();
  // Blocos `:root {` puros: o claro e a ponte. Os de tema (`:root[data-theme`)
  // e o `@media` ficam de fora — sao o escuro.
  for (const match of css.matchAll(/(^|[\s}])(:root)\s*\{([^}]*)\}/g)) {
    for (const declaration of match[3].matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)) {
      tokens.set(declaration[1], declaration[2].trim());
    }
  }
  const sheet = accentStyleSheet(hex);
  assert.ok(sheet);
  const light = sheet.slice(0, sheet.indexOf(":root[data-theme='dark']"));
  for (const declaration of light.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;}]+)/g)) {
    tokens.set(declaration[1], declaration[2].trim());
  }
  return tokens;
}

function resolve(tokens: Map<string, string>, name: string, depth = 0): string {
  assert.ok(depth < 12, `${name}: cadeia longa demais (ciclo?)`);
  const value = tokens.get(name);
  assert.ok(value, `${name} nao esta declarado`);
  return value.replace(/var\((--[a-z0-9-]+)\)/g, (_, inner: string) =>
    resolve(tokens, inner, depth + 1),
  );
}

/**
 * Tudo que uma folha da loja pode consumir para pintar "a marca". Cada nome
 * aqui tem de chegar na cor da FILIAL, e nunca no terracota padrao — o
 * `--ros-focus` (anel de foco) e o `--store-brand-ring` (brilho dos CTAs)
 * eram exatamente os que ficavam para tras.
 */
const BRAND_FAMILY = [
  '--store-brand',
  '--store-brand-strong',
  '--store-brand-soft',
  '--store-brand-contrast',
  '--store-brand-ring',
  '--ros-brand',
  '--ros-brand-action',
  '--ros-brand-strong',
  '--ros-brand-soft',
  '--ros-on-brand',
  '--ros-focus',
];

test('o accent da filial chega em toda a familia da marca — anel de foco incluido', () => {
  const azul = '#1d4ed8';
  const tokens = lightTokensWithAccent(azul);
  const palette = deriveAccent(azul);
  assert.ok(palette);
  const esperado: Record<string, string> = {
    '--store-brand': palette.light.brand,
    '--ros-brand': palette.light.brand,
    '--ros-brand-action': palette.light.brand,
    '--ros-focus': palette.light.brand,
    '--store-brand-strong': palette.light.brandStrong,
    '--ros-brand-strong': palette.light.brandStrong,
    '--store-brand-soft': palette.light.brandSoft,
    '--ros-brand-soft': palette.light.brandSoft,
    '--store-brand-contrast': palette.light.brandContrast,
    '--ros-on-brand': palette.light.brandContrast,
  };
  for (const name of BRAND_FAMILY) {
    const resolved = resolve(tokens, name);
    assert.doesNotMatch(
      resolved,
      /#c63817|#a93017|#fbe9e2/i,
      `${name} resolve para o terracota padrao (${resolved}) numa filial azul`,
    );
    if (esperado[name]) {
      assert.equal(resolved, esperado[name], `${name} nao chega na cor da filial`);
    }
  }
  // O anel e uma mistura SOBRE a cor da filial — segue de graca.
  assert.match(
    resolve(tokens, '--store-brand-ring'),
    new RegExp(`color-mix\\(in srgb, ${palette.light.brand} 35%, transparent\\)`),
  );
});

test('nenhuma folha da loja redeclara um token da familia da marca fora dos tokens', () => {
  const dir = new URL('../', import.meta.url);
  const sheets = [
    'shop.css',
    'shop-v2.css',
    'shop-checkout.css',
    'shop-rodada2.css',
    'shop-paridade.css',
    'shop-accessibility.css',
    'error-boundary.css',
  ];
  for (const sheet of sheets) {
    const css = readFileSync(new URL(sheet, dir), 'utf8').replace(/\/\*[\s\S]*?\*\//g, ' ');
    for (const name of BRAND_FAMILY) {
      assert.doesNotMatch(
        css,
        new RegExp(`${name}\\s*:`),
        `${sheet} redeclara ${name}: a familia da marca so nasce em shop-tokens.css e na folha do accent`,
      );
    }
    // E todo consumo de marca passa pela familia — nenhum hex do terracota solto.
    assert.doesNotMatch(css, /#c63817|#a93017|#fbe9e2|#ff6b4a/i, `${sheet}: hex da marca fora dos tokens`);
  }
});

test('o tema e escolha da filial, e o desconhecido cai no claro', () => {
  /*
   * O PADRAO E CLARO, e nao o do aparelho. Ate aqui a paleta escura entrava
   * sozinha por `prefers-color-scheme`, com os mesmos tokens do sistema de
   * gestao — toda loja aberta num celular no modo escuro parecia "um painel
   * administrativo escuro com a logo do restaurante", e filial nenhuma podia
   * optar por outra coisa.
   *
   * Valor desconhecido cai no claro em vez de lancar: o campo pode vir de uma
   * API mais antiga, ou trazer um tema que este bundle ainda nao conhece, e
   * nenhum dos dois justifica loja sem cor.
   */
  assert.equal(resolveTheme('light'), 'light');
  assert.equal(resolveTheme('dark'), 'dark');
  assert.equal(resolveTheme('auto'), 'auto');
  assert.equal(resolveTheme(undefined), 'light');
  assert.equal(resolveTheme(null), 'light');
  assert.equal(resolveTheme(''), 'light');
  assert.equal(resolveTheme('DARK'), 'light');
  assert.equal(resolveTheme('sepia'), 'light');
});
