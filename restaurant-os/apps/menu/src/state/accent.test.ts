import assert from 'node:assert/strict';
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

  /*
   * TRES estados, nao dois. O tema deixou de ser decidido pelo
   * `prefers-color-scheme` do aparelho e passou a ser escolha da filial:
   * `light`, `dark` ou `auto`. A contagem antiga ("cada token exatamente duas
   * vezes") media o mundo de dois estados e passaria a reprovar sozinha.
   *
   * O que ela guardava continua guardado, e melhor: cada bloco de tema tem de
   * declarar os CINCO tokens. Um token declarado so num deles e o defeito
   * original — a filial que escolhe amarelo recebendo texto branco por cima.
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
    for (const token of [
      '--ros-brand',
      '--ros-brand-action',
      '--ros-brand-strong',
      '--ros-brand-soft',
      '--ros-on-brand',
    ]) {
      assert.ok(
        block.includes(`${token}:`),
        `${token} falta no tema ${nome}`,
      );
    }
  }

  assert.ok(
    sheet.includes('@media (prefers-color-scheme: dark)'),
    'sem media query o tema `auto` deixaria de seguir o aparelho',
  );

  /*
   * A ESPECIFICIDADE TEM DE EMPATAR COM `shop.css`.
   *
   * Os tokens base do tema escuro moram em `:root[data-theme='dark']`, que e
   * (0,2,0). Um `:root` puro aqui e (0,1,0) e PERDE — a loja apareceria com o
   * terracota padrao no lugar da cor da marca, e so para quem usa o celular no
   * escuro. Empatando, quem decide e a ordem da fonte, e esta folha entra no
   * fim do `<head>`.
   */
  assert.ok(
    sheet.includes(":root[data-theme='dark'] {"),
    'o escuro precisa do mesmo seletor do base, senao o accent perde por especificidade',
  );
  assert.ok(
    sheet.includes(":root[data-theme='auto'] {"),
    'o automatico precisa do mesmo seletor do base',
  );

  assert.equal(ACCENT_STYLE_ID, 'shop-accent');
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
