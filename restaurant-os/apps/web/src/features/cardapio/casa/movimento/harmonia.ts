/*
 * OS VAOS HARMONICOS (conceito 4.0 e 4.2, regra 1 do dono): nenhuma grade
 * deixa 1 ou 2 itens sobrando numa fileira que nao enche. A conta: o menor
 * numero de fileiras que cabe (`ceil(n / porLinha)`) e os itens repartidos
 * por igual entre elas, as mais cheias primeiro; duas fileiras nunca diferem
 * em mais de um item, e uma fileira de 1 ou 2 so aparece quando nao ha outro
 * jeito (4 itens com 3 por fileira viram 2 e 2; 5 com 4 viram 3 e 2; 12 com 5
 * viram 4, 4 e 4, e nao 5, 4 e 3). Generaliza `espelho/espelho-etapas.ts` (os
 * vaos de 2 e 3 da loja), que fica intocado.
 *
 * Duas maneiras de usar a mesma conta:
 *   - `vaosHarmonicos`: a fileira ENCHE a grade (Canais). A grade tem 60
 *     colunas (cabe 1, 2, 3, 4 e 5 por fileira, todos inteiros) e cada item
 *     ocupa `span <vao>` (`estiloDoVao`); a grade vai SEM vao de coluna e o
 *     respiro mora em cada item (59 vaos de 12 somariam 708 px e vazariam no
 *     palco de 658).
 *   - `iniciosDasFileiras`: o LADRILHO DE TAMANHO FIXO (regua unica E6,
 *     decisao 3 do dono). A grade tem 4, 3 ou 2 colunas iguais pela largura
 *     (`colunasDoLadrilho`), vao de 16; a harmonia so decide onde a fileira
 *     quebra (o 1o item de cada fileira vai para a coluna 1:
 *     `grid-column-start: 1`) e nunca estica: a fileira mais curta deixa
 *     casas vazias a direita, de proposito.
 * Comentario sem acento (catraca de i18n).
 */

export const COLUNAS_DA_GRADE = 60;

export type ItensPorLinha = 2 | 3 | 4 | 5;

/** Quantos itens vao em cada fileira, de cima para baixo. */
export function fileirasHarmonicas(quantos: number, porLinha: ItensPorLinha): number[] {
  if (!Number.isFinite(quantos) || quantos <= 0) return [];
  const total = Math.floor(quantos);
  const fileiras = Math.ceil(total / porLinha);
  const base = Math.floor(total / fileiras);
  const maiores = total % fileiras;
  return Array.from({ length: fileiras }, (_vazio, indice) => (indice < maiores ? base + 1 : base));
}

/** Quantas colunas (de 60) cada item ocupa, na ordem dos itens. */
export function vaosHarmonicos(quantos: number, porLinha: ItensPorLinha): number[] {
  return fileirasHarmonicas(quantos, porLinha).flatMap((itens) => Array<number>(itens).fill(COLUNAS_DA_GRADE / itens));
}

/** O estilo de um item na grade de 60 colunas. */
export function estiloDoVao(vao: number): { gridColumn: string } {
  return { gridColumn: `span ${vao}` };
}

/**
 * Na grade de colunas fixas: `true` no 1o item de cada fileira (o que volta
 * para a coluna 1), `false` nos outros. Um item por posicao, na ordem.
 * Ex.: 5 itens com 4 por fileira viram 3 e 2: [true, false, false, true, false].
 */
export function iniciosDasFileiras(quantos: number, porLinha: ItensPorLinha): boolean[] {
  return fileirasHarmonicas(quantos, porLinha).flatMap((itens) => Array.from({ length: itens }, (_vazio, indice) => indice === 0));
}

/** A largura minima da grade (px) para 4 e para 3 ladrilhos por fileira (regua unica 4.5). */
export const LIMIAR_DE_4_LADRILHOS = 860;
export const LIMIAR_DE_3_LADRILHOS = 560;

/** Quantos ladrilhos de tamanho fixo cabem por fileira: 4 com grade de 860 ou mais, 3 com 560 ou mais, 2 abaixo. */
export function colunasDoLadrilho(larguraDaGrade: number): 2 | 3 | 4 {
  if (!Number.isFinite(larguraDaGrade)) return 2;
  if (larguraDaGrade >= LIMIAR_DE_4_LADRILHOS) return 4;
  if (larguraDaGrade >= LIMIAR_DE_3_LADRILHOS) return 3;
  return 2;
}
