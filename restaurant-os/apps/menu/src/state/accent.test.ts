import assert from 'node:assert/strict';
import test from 'node:test';
import { ACCENT_STYLE_ID, accentStyleSheet, deriveAccent } from './accent.ts';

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

    const claro = contrast(palette.light.onBrand, palette.light.brandAction);
    assert.ok(
      claro >= 4.5,
      `tema claro: ${palette.light.onBrand} sobre ${palette.light.brandAction} mede ${claro.toFixed(2)}:1`,
    );

    // O tema escuro CLAREIA o accent antes de derivar, entao o texto sobre ele
    // e outra decisao — e foi essa que ninguem media.
    const escuro = contrast(palette.dark.onBrand, palette.dark.brandAction);
    assert.ok(
      escuro >= 4.5,
      `tema escuro: ${palette.dark.onBrand} sobre ${palette.dark.brandAction} mede ${escuro.toFixed(2)}:1`,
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

test('hex invalido ou ausente nao pinta meia paleta', () => {
  // Cor de filial vem de campo de texto. Um valor sujo tem de cair inteiro no
  // padrao do CSS: pintar tres tokens e deixar dois no terracota e pior que
  // nao pintar nada.
  for (const sujo of [null, undefined, '', 'azul', '#12345', 'rgb(1,2,3)']) {
    assert.equal(deriveAccent(sujo), null, `${String(sujo)} nao pode derivar`);
    assert.equal(accentStyleSheet(sujo), null);
  }
});

test('a folha declara os CINCO tokens, e o escuro dentro da media query', () => {
  const sheet = accentStyleSheet('#0f766e');
  assert.ok(sheet);

  for (const token of [
    '--ros-brand',
    '--ros-brand-action',
    '--ros-brand-strong',
    '--ros-brand-soft',
    '--ros-on-brand',
  ]) {
    // Duas vezes cada um: uma no tema claro, uma no escuro. Um token declarado
    // so no claro e exatamente o defeito que esta frente conserta.
    const vezes = sheet.split(`${token}:`).length - 1;
    assert.equal(vezes, 2, `${token} precisa existir nos dois temas`);
  }

  assert.ok(
    sheet.includes('@media (prefers-color-scheme: dark)'),
    'sem media query o accent claro vaza para o tema escuro',
  );
  assert.equal(ACCENT_STYLE_ID, 'shop-accent');
});
