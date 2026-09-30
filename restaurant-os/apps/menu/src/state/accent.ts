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
 * A DIRECAO DA PONTE (E4, 02/09/2026). Escrever os cinco `--ros-*` resolvia
 * esses tres e deixava 21 seletores para tras: shop-tokens.css faz a ponte
 * `--ros-* -> var(--store-*)`, mas esta folha redeclarava os `--ros-*` com
 * hex, entao `--store-brand` NUNCA mudava — e quem consome `--store-brand*`
 * direto ficava terracota numa filial azul: o ANEL DE FOCO da loja inteira
 * (`--ros-focus: var(--store-brand)`), o brilho de todo CTA
 * (`--store-brand-ring`, color-mix sobre o brand), a faixa da identidade, o
 * selo "Destaque", "Mais pedidos", o checkbox marcado, o icone do vazio.
 * Agora esta folha escreve SO os tokens da loja (`--store-brand`, `-strong`,
 * `-soft`, `-contrast`) e os `--ros-*` derivam deles pela ponte, como todo
 * o resto. Uma direcao, nenhum token para tras — accent.test.ts resolve a
 * cadeia inteira e prova.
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
  brandStrong: string;
  brandSoft: string;
  /** A cor do TEXTO sobre o accent (`--store-brand-contrast`). */
  brandContrast: string;
  /** Dark enough for the white identity over the cover gradient. */
  heroEnd: string;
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
 * Deriva os quatro tokens da loja nos dois temas. `null` para hex invalido:
 * cor de filial vem de um campo de texto, e um valor sujo tem de cair no
 * padrao do CSS em vez de pintar meia paleta.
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
      brandStrong: toHex(darkenUntilReadable(mix(base, BLACK, 0.16), soft)),
      brandSoft: toHex(soft),
      brandContrast: onBrandAccessible(base),
      heroEnd: toHex(darkenUntilReadable(base, WHITE)),
    },
    dark: {
      brand: toHex(dark),
      brandStrong: toHex(mix(dark, WHITE, 0.22)),
      // Fundo suave no escuro e o proprio accent com alfa, e nao uma mistura
      // com branco: misturar com branco num fundo escuro clareia o bloco
      // inteiro e ele passa a brigar com a superficie.
      brandSoft: rgba(dark, 0.14),
      brandContrast: onBrandAccessible(dark),
      heroEnd: toHex(darkenUntilReadable(base, WHITE)),
    },
  };
}

/**
 * SO o vocabulario da loja. `--ros-brand`, `--ros-brand-action`,
 * `--ros-brand-strong`, `--ros-brand-soft` e `--ros-on-brand` seguem pela
 * ponte de shop-tokens.css (`--ros-* : var(--store-*)`) — escreve-los aqui
 * de novo e o que deixava `--store-brand` congelado no terracota.
 */
function declarations(tokens: AccentTokens): string {
  return [
    `--store-brand: ${tokens.brand}`,
    `--store-brand-strong: ${tokens.brandStrong}`,
    `--store-brand-soft: ${tokens.brandSoft}`,
    `--store-brand-contrast: ${tokens.brandContrast}`,
    `--store-hero-b: ${tokens.heroEnd}`,
  ].join('; ');
}

/**
 * A folha que a loja injeta.
 *
 * Ela e FORA DE CAMADA de proposito: shop-tokens.css mora em `@layer tokens`
 * e regra fora de camada vence todas as camadas, entao esta folha vence os
 * tokens sem depender de especificidade nem de ordem no `<head>`.
 *
 * Os tres estados de tema continuam DENTRO dela — claro no `:root`, escuro em
 * `:root[data-theme='dark']`, automatico em `:root[data-theme='auto']` dentro
 * da media query — e ali, entre irmaos da mesma folha, quem decide e a
 * especificidade: o escuro precisa do seletor de atributo (0,2,0) para vencer
 * o `:root` claro (0,1,0). Sem isso a filial azul apareceria com a cor do
 * claro exatamente para quem usa o celular no escuro.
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
