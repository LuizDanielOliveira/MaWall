/*
 * AS OPCOES DE UM GRUPO DA MONTAGEM EM GRADE (massa e borda, tamanho, extras):
 * as colunas que a largura medida comporta e, para cada opcao, quantas
 * colunas ela ocupa para o nome caber em ate 2 linhas sem cortar palavra (o
 * nome longo ocupa 2 ou mais colunas; os curtos, uma). O preco fica na linha
 * dele. As linhas saem na ordem das opcoes, com a altura da mais alta, e as
 * paginas, pela altura. Os numeros sao os da folha (`.np-optgrid`).
 * Comentario sem acento (catraca de i18n).
 */
import { lineCount, wordsOf } from "./catalog-model";

export const OPTION_GRID = {
  gap: 6,
  /** Respiro lateral (10 + 10) e a borda (1 + 1). */
  side: 22,
  /** Respiro de cima e de baixo (5 + 5) e a borda. */
  pad: 12,
  /** A tecla 1-9 ao lado do nome (20 + 6 de espaco). */
  kbd: 26,
  /** A coluna mais estreita (cabe "Broto", "Gigante", "Grande" com folga). */
  minW: 72,
  /** 14 px x 1,2 (o nome) e 12 px x 1,2 (o preco). */
  line: 16.8,
  price: 14.4,
  minH: 44,
  maxLines: 2,
} as const;

export type OptionText = { name: string; price: string | null };
export type OptionMeasure = { name: (text: string) => number; price: (text: string) => number };
export type OptionLayout = {
  cols: number;
  /** Quantas colunas cada opcao ocupa. */
  spans: number[];
  /** Em quantas linhas o nome de cada opcao quebra. */
  lines: number[];
  /** O indice da primeira opcao de cada linha da grade. */
  rowStarts: number[];
  /** A altura de cada linha da grade (a da opcao mais alta dela, 44 no minimo). */
  rowHeights: number[];
};

export function optionLayout(width: number, items: readonly OptionText[], measure: OptionMeasure | null, kbd: boolean): OptionLayout {
  const G = OPTION_GRID;
  const cols = !width || !items.length ? 1 : Math.max(1, Math.min(items.length, Math.floor((width + G.gap) / (G.minW + G.gap))));
  const colW = width ? (width - G.gap * (cols - 1)) / cols : 0;
  const roomOf = (span: number) => colW * span + G.gap * (span - 1) - G.side - (kbd ? G.kbd : 0);
  const spans: number[] = [];
  const lines: number[] = [];
  for (const item of items) {
    if (!measure || !width) {
      spans.push(1);
      lines.push(1);
      continue;
    }
    const words = wordsOf(item.name);
    let span = 1;
    let count = 0;
    for (; span <= cols; span += 1) {
      const room = roomOf(span);
      const fits = words.every((word) => measure.name(word) <= room - 1) && (!item.price || measure.price(item.price) <= room - 1);
      count = lineCount(words, measure.name, room, room);
      if (fits && count <= G.maxLines) break;
    }
    // Nem a largura inteira comporta o nome em 2 linhas: ele ocupa a linha
    // toda e ganha as linhas que precisar (nunca corta).
    if (span > cols) span = cols;
    spans.push(span);
    lines.push(count);
  }
  const rowStarts: number[] = [];
  const rowHeights: number[] = [];
  let used = cols;
  items.forEach((item, index) => {
    if (used + spans[index] > cols) {
      rowStarts.push(index);
      rowHeights.push(G.minH);
      used = 0;
    }
    used += spans[index];
    const height = G.pad + lines[index] * G.line + (item.price ? G.price : 0);
    rowHeights[rowHeights.length - 1] = Math.max(rowHeights[rowHeights.length - 1], height);
  });
  return { cols, spans, lines, rowStarts, rowHeights };
}
