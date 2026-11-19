import { useState, useSyncExternalStore } from "react";
import { createHistoryStore, lastUndoable } from "../model/historico";

/** O historico desta montagem da tela. Comentario sem acento (catraca de i18n). */
export function useHistory() {
  const [store] = useState(createHistoryStore);
  const entries = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot);
  return { store, entries, last: lastUndoable(entries) };
}
