import { useCallback, useRef, useState, useSyncExternalStore } from "react";
import type { Category, KitchenStation, ModifierGroup, Product } from "../../../lib/api";
import { canUndo, createHistoryStore, lastUndoable, type HistoryEntry, type HistoryStore } from "../model/historico";
import { catalogDriftOf, changeOfInverse, driftOf, inverseOf } from "../model/inversas";

/** O historico desta montagem da tela. Comentario sem acento (catraca de i18n). */
export function useHistory() {
  const [store] = useState(createHistoryStore);
  const entries = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot);
  return { store, entries, last: lastUndoable(entries) };
}

/*
 * DESFAZER VARIOS DE UMA VEZ (o "Pausar os 5" do Inicio, conceito 4.1): um
 * gesto que gravou varias mudancas volta junto e na ordem certa.
 * - Ordem: da mais nova para a mais velha. Quem mudou depois volta antes; so
 *   assim o "depois" de cada uma e o que o servidor mostra quando chega a vez
 *   dela.
 * - Junto: antes de mandar qualquer coisa, a cadeia inteira e conferida no
 *   que a tela tem agora, desfazendo de cabeca com as inversas que ja existem
 *   (`inverseOf`, `changeOfInverse`, `driftOf`, `catalogDriftOf`). Se alguma
 *   mudou depois, nada volta e quem mudou fica recusada, como no Desfazer de
 *   uma so ("Nao deu para desfazer: X mudou depois").
 * - Cada uma volta pelo Desfazer de quem a fez (`actions.undo`, `bulk.undo`,
 *   `catalog.undo`), que confere de novo no servidor; o que falhar fica no
 *   historico para tentar de novo.
 * Comentario sem acento (catraca de i18n).
 */

/** Quem desfaz uma mudanca: o `undo` das acoes de produto, de lote ou de catalogo. */
export type Desfazedor = { undo: (entrada: HistoryEntry) => Promise<boolean> };
export type Desfazedores = { produto: Desfazedor; lote: Desfazedor; catalogo: Desfazedor };

/** O que a tela tem agora: todos os produtos (`data.allProducts`), as categorias, as pracas e os grupos. */
export type EstadoAgora = {
  produtos: readonly Product[];
  categorias: readonly Category[];
  pracas: readonly KitchenStation[];
  grupos: Iterable<ModifierGroup>;
};

export type ResultadoDeDesfazerVarios = {
  desfeitas: number;
  /** Mudaram depois: nada voltou (junto quer dizer junto). */
  recusadas: readonly HistoryEntry[];
  /** O servidor nao aceitou ou nao respondeu: continuam no historico. */
  falharam: readonly HistoryEntry[];
};

/** Desfaz UMA mudanca pela acao que a fez (o Desfazer de uma so da casa). */
export function desfazerPelaAcao(entrada: HistoryEntry, quem: Desfazedores): Promise<boolean> {
  if (entrada.kind === "bulk") return quem.lote.undo(entrada);
  if (entrada.kind === "catalog") return quem.catalogo.undo(entrada);
  return quem.produto.undo(entrada);
}

/** As que ainda desfazem, sem repetir, da mais nova para a mais velha. */
export function ordemDeDesfazer(entradas: readonly HistoryEntry[]): HistoryEntry[] {
  const vistas = new Set<number>();
  const fila: HistoryEntry[] = [];
  for (const entrada of entradas) {
    if (vistas.has(entrada.id) || !canUndo(entrada)) continue;
    vistas.add(entrada.id);
    fila.push(entrada);
  }
  return fila.sort((a, b) => b.id - a.id);
}

/**
 * As mudancas que nasceram depois da `marca` (o id da mais nova antes do
 * gesto): quem faz varias de uma vez guarda a marca e desfaz o que veio depois.
 */
export function entradasDesde(entradas: readonly HistoryEntry[], marca: number): HistoryEntry[] {
  return entradas.filter((entrada) => entrada.id > marca);
}

type Registro = Record<string, unknown>;

function registrosDoCatalogo(agora: EstadoAgora): Map<string, Registro> {
  const registros = new Map<string, Registro>();
  // A categoria com as lojas em `brandIds`: a mesma forma que o Desfazer do catalogo compara (`categoryRecord`).
  for (const categoria of agora.categorias) {
    registros.set(`category:${categoria.id}`, {
      ...categoria,
      brandIds: (categoria.brands ?? []).map((ligacao) => ligacao.brandId),
      mainStoreHidden: categoria.mainStoreHidden === true,
    });
  }
  for (const praca of agora.pracas) registros.set(`station:${praca.id}`, { ...praca });
  for (const grupo of agora.grupos) {
    registros.set(`group:${grupo.id}`, { ...grupo });
    for (const opcao of grupo.modifiers ?? []) registros.set(`modifier:${opcao.id}`, { ...opcao });
  }
  return registros;
}

/**
 * Quem nao desfaz mais, conferindo a cadeia no que a tela tem agora: cada uma
 * e comparada com o estado que as mais novas deixam ao voltar.
 */
export function desviosEmCadeia(entradas: readonly HistoryEntry[], agora: EstadoAgora): HistoryEntry[] {
  const produtos = new Map<string, Partial<Product>>(
    agora.produtos.map((produto): [string, Partial<Product>] => [produto.id, { ...produto }]),
  );
  const catalogo = registrosDoCatalogo(agora);
  const desviadas: HistoryEntry[] = [];
  for (const entrada of ordemDeDesfazer(entradas)) {
    if (entrada.kind === "bulk" && entrada.bulk) {
      const itens = entrada.bulk.items;
      if (itens.some((item) => driftOf(item, produtos.get(item.productId)))) {
        desviadas.push(entrada);
        continue;
      }
      for (const item of itens) produtos.set(item.productId, { ...produtos.get(item.productId), ...item.before });
    } else if (entrada.kind === "catalog" && entrada.catalog) {
      const itens = entrada.catalog.items;
      if (itens.some((item) => catalogDriftOf(item, catalogo.get(`${item.entity}:${item.id}`)))) {
        desviadas.push(entrada);
        continue;
      }
      for (const item of itens) {
        const chave = `${item.entity}:${item.id}`;
        catalogo.set(chave, { ...catalogo.get(chave), ...item.before });
      }
    } else {
      const atual = produtos.get(entrada.productId);
      if (driftOf(entrada, atual)) {
        desviadas.push(entrada);
        continue;
      }
      produtos.set(entrada.productId, { ...atual, ...changeOfInverse(inverseOf(entrada)) });
    }
  }
  return desviadas;
}

/**
 * `desfazerVarios(entradas)` da casa. O retorno diz o que voltou, o que foi
 * recusado (mudou depois) e o que falhou, para a frase no proprio lugar do
 * Desfazer (sem toast). Um segundo toque enquanto volta nao faz nada.
 */
export function useDesfazerVarios(entrada: Desfazedores & {
  store: HistoryStore;
  /** Lido na hora do gesto, nunca guardado. */
  agora: () => EstadoAgora;
}): (entradas: readonly HistoryEntry[]) => Promise<ResultadoDeDesfazerVarios> {
  const atual = useRef(entrada);
  atual.current = entrada;
  const correndo = useRef(false);
  return useCallback(async (entradas: readonly HistoryEntry[]): Promise<ResultadoDeDesfazerVarios> => {
    const { store, produto, lote, catalogo, agora } = atual.current;
    const fila = ordemDeDesfazer(entradas);
    if (!fila.length || correndo.current) return { desfeitas: 0, recusadas: [], falharam: [] };
    const recusadas = desviosEmCadeia(fila, agora());
    if (recusadas.length) {
      for (const recusada of recusadas) store.update(recusada.id, "refused");
      return { desfeitas: 0, recusadas, falharam: [] };
    }
    correndo.current = true;
    try {
      let desfeitas = 0;
      const falharam: HistoryEntry[] = [];
      // Uma por vez: a proxima so confere no servidor depois que a anterior voltou.
      for (const item of fila) {
        if (await desfazerPelaAcao(item, { produto, lote, catalogo })) desfeitas += 1;
        else falharam.push(item);
      }
      return { desfeitas, recusadas: [], falharam };
    } finally {
      correndo.current = false;
    }
  }, []);
}
