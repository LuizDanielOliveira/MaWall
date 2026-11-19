/*
 * O HISTORICO DA SESSAO do Cardapio novo: o que mudou nesta tela desde que
 * ela abriu, com o "antes" e o "depois" de cada mudanca, para o Desfazer.
 * Mora na memoria (some ao sair da tela). Uma loja por montagem.
 * Comentario sem acento (catraca de i18n).
 */

export type Change = { isAvailable?: boolean; priceCents?: number; isActive?: boolean };
export type HistoryKind = "availability" | "price" | "active";
export type HistoryStatus = "open" | "done" | "refused" | "failed";

export type HistoryEntry = {
  id: number;
  at: number;
  kind: HistoryKind;
  productId: string;
  productName: string;
  before: Change;
  after: Change;
  status: HistoryStatus;
};

export type NewEntry = Omit<HistoryEntry, "id" | "at" | "status">;

export const HISTORY_LIMIT = 30;

export type HistoryStore = {
  subscribe: (listener: () => void) => () => void;
  snapshot: () => readonly HistoryEntry[];
  push: (entry: NewEntry, at?: number) => HistoryEntry;
  update: (id: number, status: HistoryStatus) => void;
  clear: () => void;
};

export function createHistoryStore(): HistoryStore {
  let entries: readonly HistoryEntry[] = [];
  let nextId = 1;
  const listeners = new Set<() => void>();
  const emit = () => {
    for (const listener of [...listeners]) listener();
  };
  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    snapshot: () => entries,
    push(entry, at = Date.now()) {
      const created: HistoryEntry = { ...entry, id: nextId++, at, status: "open" };
      entries = [created, ...entries].slice(0, HISTORY_LIMIT);
      emit();
      return created;
    },
    update(id, status) {
      if (!entries.some((entry) => entry.id === id)) return;
      entries = entries.map((entry) => (entry.id === id ? { ...entry, status } : entry));
      emit();
    },
    clear() {
      entries = [];
      emit();
    },
  };
}

/** O que o Desfazer do topo desfaz: a mudanca mais nova ainda aberta (ou que falhou ao desfazer). */
export function lastUndoable(entries: readonly HistoryEntry[]): HistoryEntry | null {
  return entries.find((entry) => entry.status === "open" || entry.status === "failed") ?? null;
}

/** A frase da mudanca, como chave de texto e parametros (o preco chega ja formatado). */
export function labelOf(
  entry: HistoryEntry,
  money: (cents: number) => string,
): { key: string; params: Record<string, string> } {
  const name = entry.productName;
  if (entry.kind === "price")
    return {
      key: "cardapio.history.price",
      params: { name, from: money(entry.before.priceCents ?? 0), to: money(entry.after.priceCents ?? 0) },
    };
  if (entry.kind === "active")
    return { key: entry.after.isActive ? "cardapio.history.backOnMenu" : "cardapio.history.offMenu", params: { name } };
  return { key: entry.after.isAvailable ? "cardapio.history.resumed" : "cardapio.history.paused", params: { name } };
}
