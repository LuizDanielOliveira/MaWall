/*
 * As partes do valor que troca (ValorQueTroca, cena 6 da conceito 11): o
 * comeco e o fim iguais aos do valor de antes ficam parados; so o meio, o que
 * mudou, entra. Conta pura, fora do arquivo do componente (fast refresh).
 * Comentario sem acento (catraca de i18n).
 */

export type PartesDaTroca = { comeco: string; meio: string; fim: string };

/** O valor novo em tres pedacos: o comeco e o fim iguais aos do valor de antes, e o meio que mudou. */
export function partesDaTroca(antes: string, agora: string): PartesDaTroca {
  const de = Array.from(antes);
  const para = Array.from(agora);
  let comeco = 0;
  while (comeco < de.length && comeco < para.length && de[comeco] === para[comeco]) comeco += 1;
  let fim = 0;
  while (fim < de.length - comeco && fim < para.length - comeco && de[de.length - 1 - fim] === para[para.length - 1 - fim]) fim += 1;
  return {
    comeco: para.slice(0, comeco).join(""),
    meio: para.slice(comeco, para.length - fim).join(""),
    fim: para.slice(para.length - fim).join(""),
  };
}
