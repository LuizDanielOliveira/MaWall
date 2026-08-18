import {
  contrastRatio,
  mix,
  onBrandAccessible,
  parseHex,
  raiseForDark,
  rgba,
  toHex,
  BLACK,
  WHITE,
  type Rgb,
} from '../../../web/src/design-system/v2/accent-runtime.ts';

/**
 * A COR DA FILIAL PINTANDO A PALETA INTEIRA.
 *
 * A tela antes escrevia dois tokens no elemento raiz — `--ros-brand` e
 * `--ros-brand-action` — e deixava os outros tres no terracota padrao. Os tres
 * que ficavam para tras nao sao decorativos:
 *
 *   `--ros-on-brand`     e a cor do TEXTO sobre o accent (12 usos nos CSS da
 *                        loja: CTA, chip de categoria ativo, barra da sacola).
 *                        Uma filial que escolhe amarelo recebia texto BRANCO
 *                        sobre amarelo — o botao de enviar o pedido ilegivel.
 *   `--ros-brand-soft`   e o fundo do aviso do topo e de 16 outros lugares:
 *                        ficava rosa ao lado de um accent verde.
 *   `--ros-brand-strong` e o texto sobre esse fundo.
 *
 * A matematica NAO mora aqui. Ela e importada de
 * `apps/web/src/design-system/v2/accent-runtime.ts`, que ja calcula luminancia
 * WCAG e ja deriva strong/soft/on-brand para o sistema de gestao. Duas copias
 * seriam duas respostas para "qual texto e legivel sobre esta cor", e a copia
 * errada apareceria so no aparelho de um cliente — que nao reclama, fecha a
 * aba. Este modulo e a COMPOSICAO: quais tokens a loja publica declara, e em
 * que tema.
 *
 * POR QUE UMA FOLHA DE ESTILO, e nao `style.setProperty` no `<html>`: a loja
 * tem tema claro e escuro por `prefers-color-scheme` (`shop.css:55`), e estilo
 * inline no elemento nao tem media query — ele venceria os DOIS temas com um
 * valor so. Era o que acontecia: o accent claro derivado para o fundo branco
 * ia junto para o charcoal do tema escuro.
 */

export type AccentTokens = {
  brand: string;
  brandAction: string;
  brandStrong: string;
  brandSoft: string;
  onBrand: string;
};

export type AccentPalette = { light: AccentTokens; dark: AccentTokens };

/** Id do `<style>` injetado — um so, reescrito, nunca empilhado. */
export const ACCENT_STYLE_ID = 'shop-accent';

/**
 * Escurece o tom forte ate ele passar 4,5:1 sobre o fundo suave.
 *
 * `--ros-brand-strong` sobre `--ros-brand-soft` e o par do aviso do topo — a
 * frase que a loja escreve quando tem algo a dizer hoje. A derivacao fixa
 * (16% de preto sobre um fundo com 86% de branco) funciona para o terracota e
 * reprova para qualquer accent claro: tangerina mede 3,99:1. Sem este ajuste o
 * aviso mais importante da loja fica ilegivel justamente na filial que
 * personalizou a cor.
 */
function darkenUntilReadable(color: Rgb, background: Rgb): Rgb {
  let current = color;
  let guard = 0;
  while (contrastRatio(current, background) < 4.5 && guard < 24) {
    current = mix(current, BLACK, 0.1);
    guard += 1;
  }
  return current;
}

/**
 * Deriva os cinco tokens nos dois temas. `null` para hex invalido: cor de
 * filial vem de um campo de texto, e um valor sujo tem de cair no padrao do
 * CSS em vez de pintar meia paleta.
 */
export function deriveAccent(
  hex: string | null | undefined,
): AccentPalette | null {
  const base = hex ? parseHex(hex) : null;
  if (!base) return null;

  // Escuro CLAREIA o accent antes de derivar (o mesmo `raiseForDark` do
  // admin): um bordo escuro sobre o charcoal do tema escuro some.
  const dark = raiseForDark(base);
  const soft = mix(base, WHITE, 0.86);

  return {
    light: {
      brand: toHex(base),
      brandAction: toHex(base),
      brandStrong: toHex(darkenUntilReadable(mix(base, BLACK, 0.16), soft)),
      brandSoft: toHex(soft),
      onBrand: onBrandAccessible(base),
    },
    dark: {
      brand: toHex(dark),
      brandAction: toHex(dark),
      brandStrong: toHex(mix(dark, WHITE, 0.22)),
      // Fundo suave no escuro e o proprio accent com alfa, e nao uma mistura
      // com branco: misturar com branco num fundo escuro clareia o bloco
      // inteiro e ele passa a brigar com a superficie.
      brandSoft: rgba(dark, 0.14),
      onBrand: onBrandAccessible(dark),
    },
  };
}

function declarations(tokens: AccentTokens): string {
  return [
    `--ros-brand: ${tokens.brand}`,
    `--ros-brand-action: ${tokens.brandAction}`,
    `--ros-brand-strong: ${tokens.brandStrong}`,
    `--ros-brand-soft: ${tokens.brandSoft}`,
    `--ros-on-brand: ${tokens.onBrand}`,
  ].join('; ');
}

/**
 * A folha que a loja injeta.
 *
 * A ESPECIFICIDADE TEM DE ACOMPANHAR `shop.css`. Os tokens base deixaram de
 * morar em `:root` + `@media (prefers-color-scheme: dark)` e passaram a usar
 * tres estados — claro no `:root`, escuro em `:root[data-theme='dark']`, e o
 * automatico em `:root[data-theme='auto']` dentro da media query. Um seletor
 * `:root` puro aqui tem especificidade (0,1,0) contra (0,2,0) daqueles: o
 * accent da filial perderia para o terracota padrao no tema escuro, e a loja
 * apareceria com a cor de outra marca exatamente para quem usa o celular no
 * escuro.
 *
 * Por isso cada tema e declarado com o MESMO seletor do base, e a folha entra
 * no fim do `<head>` para vencer por ordem de fonte.
 */
export function accentStyleSheet(
  hex: string | null | undefined,
): string | null {
  const palette = deriveAccent(hex);
  if (!palette) return null;
  const light = declarations(palette.light);
  const dark = declarations(palette.dark);
  return [
    // Claro e o estado base: `:root` sem atributo (bundle ainda carregando, JS
    // desligado) e `[data-theme='light']` (a filial escolheu claro) sao a mesma
    // coisa e nao precisam de dois blocos.
    `:root, :root[data-theme='light'] { ${light}; }`,
    `:root[data-theme='dark'] { ${dark}; }`,
    `@media (prefers-color-scheme: dark) { :root[data-theme='auto'] { ${dark}; } }`,
  ].join('\n');
}

/** Os temas que uma filial pode escolher. `auto` segue o aparelho do cliente. */
export type StoreTheme = 'light' | 'dark' | 'auto';

const THEMES: readonly StoreTheme[] = ['light', 'dark', 'auto'];

/**
 * O tema que a loja vai vestir.
 *
 * O PADRAO E CLARO, e nao `auto`. Ate aqui a paleta escura entrava sozinha por
 * `prefers-color-scheme`, sem que filial nenhuma pudesse optar — e como os
 * tokens sao os mesmos do sistema de gestao, toda loja aberta num celular no
 * modo escuro aparecia como "um painel administrativo escuro com a logo do
 * restaurante". Tema escuro e uma decisao de MARCA; quem quiser seguir o
 * aparelho escolhe `auto` explicitamente.
 *
 * Valor desconhecido cai no claro em vez de lancar: este campo pode vir de uma
 * API mais antiga (rollback, deploy pela metade) ou de um valor novo que este
 * bundle ainda nao conhece, e nenhum dos dois casos justifica loja sem cor.
 */
export function resolveTheme(value: string | null | undefined): StoreTheme {
  return THEMES.includes(value as StoreTheme) ? (value as StoreTheme) : 'light';
}

/**
 * Carimba o tema no elemento raiz.
 *
 * Atributo no `<html>` e nao classe no `<body>`: os tokens moram em `:root`, e
 * o cliente que desliga o JS ou perde o bundle fica com o claro do `:root` puro
 * — o estado seguro.
 */
export function applyTheme(theme: StoreTheme): void {
  document.documentElement.setAttribute('data-theme', theme);
}
