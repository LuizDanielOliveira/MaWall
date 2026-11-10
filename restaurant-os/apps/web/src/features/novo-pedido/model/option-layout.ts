/*
 * AS OPCOES DE UM GRUPO DA MONTAGEM EM GRADE REGULAR (massa e borda, tamanho,
 * extras): todas com a MESMA largura e a MESMA altura. As colunas sao 4, 3 ou
 * 2 iguais, a maior quantidade em que TODO nome cabe em ate 2 linhas sem
 * cortar palavra; sem nenhuma, 2 colunas e o nome para em 2 linhas. Nunca uma
 * opcao larga ao lado de uma estreita (a grade torta de antes). O preco fica
 * sempre na linha de baixo, na mesma altura em toda opcao. As linhas tem
 * todas a altura da opcao mais alta do grupo; as paginas, pela altura.
 * Os numeros sao os da folha (`.np-optgrid`).
 * Comentario sem acento (catraca de i18n).
 */
import { lineCount, wordsOf } from "./catalog-model";

export const OPTION_GRID = {
  gap: 8,
  /** Respiro lateral (12 + 12) e a borda (1 + 1). */
  side: 26,
  /** Respiro de cima e de baixo (8 + 8) e a borda. */
  pad: 18,
  /** A tecla 1-9 ao lado do nome (22 + 8 de espaco). */
  kbd: 30,
  /** A coluna mais estreita (cabe "Broto", "Gigante", "Grande" com folga). */
  minW: 96,
  /** 16 px x 1,2 (o nome) e 14 px x 1,2 (o preco), com 2 entre eles. */
  line: 19.2,
  price: 18.8,
  minH: 48,
  maxLines: 2,
  /** A linha unica (o tamanho da pizza): respiro 7 + 7 e a borda, 44 de altura. */
  rowSide: 16,
  rowH: 44,
  /** Colunas possiveis, da mais larga para a mais estreita. */
  colChoices: [4, 3, 2],
} as const;

export type OptionText = { name: string; price: string | null };
export type OptionMeasure = { name: (text: string) => number; price: (text: string) => number };
export type OptionLayout = {
  cols: number;
  /** Em quantas linhas o nome de cada opcao quebra (2 no maximo). */
  lines: number[];
  /** Alguma opcao nao coube em 2 linhas nem na grade de 2: o nome dela para em 2 linhas. */
  clamped: boolean;
  /** A altura de TODA opcao do grupo (a da mais alta, 48 no minimo). */
  rowHeight: number;
  /** Quantas linhas a grade tem. */
  rows: number;
};

/** Largura de cada coluna numa grade de `cols` colunas iguais. */
export function optionColumn(width: number, cols: number) {
  return (width - OPTION_GRID.gap * (cols - 1)) / cols;
}

export function optionLayout(width: number, items: readonly OptionText[], measure: OptionMeasure | null, kbd: boolean): OptionLayout {
  const G = OPTION_GRID;
  const anyPrice = items.some((item) => Boolean(item.price));
  const heightOf = (lines: number) => Math.max(G.minH, G.pad + lines * G.line + (anyPrice ? G.price : 0));
  if (!width || !items.length || !measure) {
    const cols = !width || !items.length ? 1 : Math.min(2, items.length);
    return { cols, lines: items.map(() => 1), clamped: false, rowHeight: heightOf(1), rows: Math.ceil(items.length / cols) };
  }
  const roomOf = (cols: number) => optionColumn(width, cols) - G.side - (kbd ? G.kbd : 0);
  const linesAt = (cols: number) => {
    const room = roomOf(cols);
    return items.map((item) => {
      const words = wordsOf(item.name);
      const wordFits = words.every((word) => measure.name(word) <= room - 1);
      const priceFits = !item.price || measure.price(item.price) <= room - 1;
      const count = lineCount(words, measure.name, room, room);
      return wordFits && priceFits ? count : Number.POSITIVE_INFINITY;
    });
  };
  // Uma opcao so (ou a largura de um celular estreito): uma coluna.
  const widest = Math.max(1, Math.floor((width + G.gap) / (G.minW + G.gap)));
  let cols = 0;
  let lines: number[] = [];
  for (const choice of G.colChoices) {
    if (choice > widest || choice > Math.max(2, items.length)) continue;
    const at = linesAt(choice);
    if (at.every((count) => count <= G.maxLines)) {
      cols = choice;
      lines = at;
      break;
    }
  }
  let clamped = false;
  if (!cols) {
    cols = Math.min(2, widest);
    lines = linesAt(cols).map((count) => Math.min(count, G.maxLines));
    clamped = true;
  }
  const tallest = Math.max(1, ...lines);
  return { cols, lines, clamped, rowHeight: heightOf(tallest), rows: Math.ceil(items.length / cols) };
}
