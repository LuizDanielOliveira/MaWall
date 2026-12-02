/*
 * O HISTORICO DA SESSAO do Cardapio novo: o que mudou nesta tela desde que
 * ela abriu, com o "antes" e o "depois" de cada mudanca, para o Desfazer.
 * Mora na memoria (some ao sair da tela). Uma loja por montagem.
 * Comentario sem acento (catraca de i18n).
 */

export type Change = {
  isAvailable?: boolean;
  priceCents?: number;
  isActive?: boolean;
  categoryId?: string | null;
  kitchenStationId?: string | null;
  description?: string | null;
  imageUrl?: string | null;
  builderKind?: "NONE" | "HALF_AND_HALF";
  name?: string;
  compareAtCents?: number | null;
  preparationTimeMinutes?: number | null;
  /* Os campos que a pagina do produto nova tambem edita (Prato, 29/11). */
  sku?: string | null;
  type?: "SIMPLE" | "COMBO" | "SERVICE";
  tags?: string[];
  costCents?: number;
  galleryImageUrls?: string[];
  videoUrl?: string | null;
};
export type HistoryKind = "availability" | "price" | "active" | "bulk" | "description" | "image" | "builder" | "catalog" | "field";

/**
 * MUDANCA FORA DE PRODUTO (ondas 7 e 8): categoria, opcao, estacao ou grupo.
 * Cada item guarda o antes e o depois dos campos que mudaram; a frase vem
 * pronta (chave e parametros). `undoable: false` aparece no historico sem o
 * botao (criar, ligar/desligar estacao, papel do grupo).
 */
export type CatalogEntity = "category" | "modifier" | "station" | "group";
export type CatalogItem = {
  entity: CatalogEntity;
  id: string;
  /** So na opcao: o grupo dela (a rota e do grupo). */
  groupId?: string;
  name: string;
  before: Record<string, unknown>;
  after: Record<string, unknown>;
};
export type CatalogInfo = {
  label: { key: string; params: Record<string, string | number> };
  items: CatalogItem[];
  undoable: boolean;
};

/**
 * As acoes em lote (onda 3; "restore" e "prep" do Prato: por de volta no
 * cardapio e tempo de preparo). A lista existe tambem em tempo de execucao:
 * o teste da casa percorre cada acao e exige a frase da barra e a do
 * historico nos dois idiomas (as chaves sao montadas com o nome da acao).
 */
export const BULK_ACTIONS = ["pause", "resume", "deactivate", "price", "category", "station", "restore", "prep"] as const;
export type BulkAction = (typeof BULK_ACTIONS)[number];

/** Um produto dentro de uma mudanca em lote, com o antes e o depois dele. */
export type BulkItem = { productId: string; productName: string; before: Change; after: Change };

/**
 * A mudanca em lote: os produtos que mudaram de fato e, para trocar categoria
 * ou estacao, o nome do destino (so para a frase).
 */
export type BulkInfo = { action: BulkAction; items: BulkItem[]; target?: string };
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
  /** So nas mudancas em lote (`kind: "bulk"`); `productId` fica vazio. */
  bulk?: BulkInfo;
  /** So nas mudancas fora de produto (`kind: "catalog"`); `productId` fica vazio. */
  catalog?: CatalogInfo;
  /** So em `kind: "field"` (nome, tempo, preco de antes, categoria, estacao): a frase pronta. */
  label?: { key: string; params: Record<string, string | number> };
};

export type NewEntry = Omit<HistoryEntry, "id" | "at" | "status">;

export const HISTORY_LIMIT = 30;

export type HistoryStore = {
  subscribe: (listener: () => void) => () => void;
  snapshot: () => readonly HistoryEntry[];
  push: (entry: NewEntry, at?: number) => HistoryEntry;
  /** Troca o estado; num lote, `items` troca a lista (o que ainda falta desfazer). */
  update: (id: number, status: HistoryStatus, items?: BulkItem[] | CatalogItem[]) => void;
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
    update(id, status, items) {
      if (!entries.some((entry) => entry.id === id)) return;
      entries = entries.map((entry) => {
        if (entry.id !== id) return entry;
        if (items && entry.catalog) return { ...entry, status, catalog: { ...entry.catalog, items: items as CatalogItem[] } };
        if (!items || !entry.bulk) return { ...entry, status };
        return { ...entry, status, bulk: { ...entry.bulk, items: items as BulkItem[] } };
      });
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
  return entries.find((entry) => canUndo(entry)) ?? null;
}

/** A mudanca ainda pode ser desfeita (aberta ou que falhou ao desfazer, e com inversa). */
export function canUndo(entry: HistoryEntry): boolean {
  if (entry.catalog && !entry.catalog.undoable) return false;
  return entry.status === "open" || entry.status === "failed";
}

/** O Desfazer volta em varias chamadas (avisar): lote nao atomico ou catalogo com mais de um item. */
export function undoesInMany(entry: HistoryEntry): boolean {
  if (entry.catalog) return entry.catalog.items.length > 1;
  return Boolean(entry.bulk && entry.bulk.action !== "pause" && entry.bulk.action !== "resume");
}

/** A frase da mudanca, como chave de texto e parametros (o preco chega ja formatado). */
export function labelOf(
  entry: HistoryEntry,
  money: (cents: number) => string,
): { key: string; params: Record<string, string | number> } {
  const name = entry.productName;
  if (entry.kind === "catalog" && entry.catalog) return entry.catalog.label;
  if (entry.kind === "field" && entry.label) return entry.label;
  if (entry.kind === "description") return { key: "cardapio.history.description", params: { name } };
  if (entry.kind === "image") return { key: "cardapio.history.image", params: { name } };
  if (entry.kind === "builder")
    return {
      key: entry.after.builderKind === "HALF_AND_HALF" ? "cardapio.history.halvesOn" : "cardapio.history.halvesOff",
      params: { name },
    };
  if (entry.kind === "bulk" && entry.bulk)
    return {
      key: `cardapio.history.bulk.${entry.bulk.action}`,
      params: { count: entry.bulk.items.length, target: entry.bulk.target ?? "" },
    };
  if (entry.kind === "price")
    return {
      key: "cardapio.history.price",
      params: { name, from: money(entry.before.priceCents ?? 0), to: money(entry.after.priceCents ?? 0) },
    };
  if (entry.kind === "active")
    return { key: entry.after.isActive ? "cardapio.history.backOnMenu" : "cardapio.history.offMenu", params: { name } };
  return { key: entry.after.isAvailable ? "cardapio.history.resumed" : "cardapio.history.paused", params: { name } };
}
