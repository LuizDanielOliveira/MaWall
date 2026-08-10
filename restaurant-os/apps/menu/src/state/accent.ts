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
 * A folha que a loja injeta. `:root` para empatar com a especificidade dos
 * tokens de `shop.css` e vencer por ordem de fonte — o `<style>` entra no fim
 * do `<head>`, depois de todo CSS do bundle.
 */
export function accentStyleSheet(
  hex: string | null | undefined,
): string | null {
  const palette = deriveAccent(hex);
  if (!palette) return null;
  return [
    `:root { ${declarations(palette.light)}; }`,
    `@media (prefers-color-scheme: dark) { :root { ${declarations(palette.dark)}; } }`,
  ].join('\n');
}
