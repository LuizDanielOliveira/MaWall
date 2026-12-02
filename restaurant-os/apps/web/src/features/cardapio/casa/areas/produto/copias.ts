import { useCallback, useSyncExternalStore } from "react";

/*
 * AS COPIAS DESTA VISITA (conceito 5.3): "Fazer uma copia" abre a copia
 * pausada com a nota "Esta e a copia. Ela nasceu pausada: confira e ligue a
 * venda." A copia e um produto como outro qualquer no servidor; quem lembra
 * que ela acabou de nascer, e de qual produto, e este registro (vale enquanto
 * a tela estiver aberta, como "Mudancas desta visita"). O bloco Custo e nota
 * fiscal (P8) le a origem pelo `publico.ts` da pasta, para o "Copiar da
 * original".
 * Comentario sem acento (catraca de i18n).
 */

export type CopiaDaVisita = {
  /** O produto de onde a copia saiu. */
  origem: string;
  /** A origem tinha codigo (SKU): a nota diz que ele nao foi. */
  semCodigo: boolean;
  /** Algum passo (grupos, meio a meio) nao terminou: a nota pede para conferir. */
  incompleta: boolean;
};

const copias = new Map<string, CopiaDaVisita>();
const ouvintes = new Set<() => void>();

function assinar(ouvinte: () => void): () => void {
  ouvintes.add(ouvinte);
  return () => {
    ouvintes.delete(ouvinte);
  };
}

export function marcarCopia(copiaId: string, copia: CopiaDaVisita): void {
  copias.set(copiaId, copia);
  for (const ouvinte of [...ouvintes]) ouvinte();
}

export function copiaDaVisita(produtoId: string): CopiaDaVisita | null {
  return copias.get(produtoId) ?? null;
}

/** A copia desta visita, viva (a nota aparece assim que a copia abre). */
export function useCopiaDaVisita(produtoId: string): CopiaDaVisita | null {
  const ler = useCallback(() => copias.get(produtoId) ?? null, [produtoId]);
  return useSyncExternalStore(assinar, ler, ler);
}
