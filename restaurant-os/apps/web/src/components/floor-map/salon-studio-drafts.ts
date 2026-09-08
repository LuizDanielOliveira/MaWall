import { validateImportedDocument, type StudioDocument } from './salon-studio-model';

/** Drafts are private to the authenticated operator and restaurant context.
 * The old map-only key is deliberately never read or migrated. */
export function studioDraftStorageKey(mapId: string, scope: string | undefined, local: boolean, canEdit: boolean) {
  if (!canEdit || (!local && !scope?.trim())) return null;
  return `mawall-studio-draft-v2:${JSON.stringify([local ? 'local' : 'account', scope?.trim() || 'prototype', mapId])}`;
}
export function restoreStudioDraft(initial: StudioDocument, key: string | null): StudioDocument {
  if (!key) return initial;
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return initial;
    const draft = validateImportedDocument(JSON.parse(raw));
    return draft.mapId === initial.mapId ? draft : initial;
  } catch { return initial; }
}
export function checkpointStudioDraft(document: StudioDocument, dirty: boolean, key: string | null) {
  if (!key) return;
  try {
    if (dirty) sessionStorage.setItem(key, JSON.stringify(document));
    else sessionStorage.removeItem(key);
  } catch { /* Storage may be unavailable; the in-memory draft is retained. */ }
}
