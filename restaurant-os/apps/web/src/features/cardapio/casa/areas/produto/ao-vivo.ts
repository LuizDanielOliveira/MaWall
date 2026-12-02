import { useCallback, useSyncExternalStore } from "react";

/*
 * O NOME AO VIVO (conceito 4.3, linha 2 da cabeca): o nome em Space Grotesk
 * 22/600 acompanha o campo Nome enquanto a pessoa digita. O campo mora no
 * bloco Nome e preco (outro pedaco sob demanda) e a cabeca na pagina: os dois
 * conversam por este registro pequeno, um valor por produto. O campo escreve
 * a cada tecla (e no Esc, o valor de volta); a cabeca le e, quando o campo ja
 * nao tem rascunho na casa (gravou, desistiu, trocou de loja), mostra o nome
 * gravado.
 * Comentario sem acento (catraca de i18n).
 */

const nomes = new Map<string, string>();
const ouvintes = new Set<() => void>();

function assinar(ouvinte: () => void): () => void {
  ouvintes.add(ouvinte);
  return () => {
    ouvintes.delete(ouvinte);
  };
}

/** O campo escreve o que a pessoa digita (null: esquece). */
export function escreverNomeAoVivo(produtoId: string, nome: string | null): void {
  if (nome === null) nomes.delete(produtoId);
  else nomes.set(produtoId, nome);
  for (const ouvinte of [...ouvintes]) ouvinte();
}

/** O que o campo escreveu para este produto, ou null. */
export function useNomeAoVivo(produtoId: string): string | null {
  const ler = useCallback(() => nomes.get(produtoId) ?? null, [produtoId]);
  return useSyncExternalStore(assinar, ler, ler);
}
