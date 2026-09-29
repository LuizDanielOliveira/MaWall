import {
  useCallback,
  useState,
  useSyncExternalStore,
  type SetStateAction,
} from "react";
import type { DockRun } from "./delivery-dock-views";

export type DockDraftStore = ReturnType<typeof createDockDraftStore>;

/** Private, mount-owned drafts. Only live snapshot identities may keep values. */
export function createDockDraftStore() {
  const values = new Map<string, Map<string, unknown>>();
  const listeners = new Map<string, Set<() => void>>();
  let retained: Set<string> | null = null;
  const notify = (key: string) => {
    for (const listener of listeners.get(key) ?? []) listener();
  };
  const isRetained = (key: string) => retained === null || retained.has(key);
  return {
    isRetained,
    read<T>(key: string, field: string, initial: T): T {
      const fields = values.get(key);
      return fields?.has(field) ? (fields.get(field) as T) : initial;
    },
    write<T>(
      key: string,
      field: string,
      update: SetStateAction<T>,
      initial: T,
    ) {
      // A late callback from an old page/session must not recreate its draft.
      if (!isRetained(key)) return;
      const fields = values.get(key);
      const previous = fields?.has(field) ? (fields.get(field) as T) : initial;
      const next =
        typeof update === "function"
          ? (update as (value: T) => T)(previous)
          : update;
      if (Object.is(previous, next)) return;
      const own = fields ?? new Map<string, unknown>();
      own.set(field, next);
      values.set(key, own);
      notify(key);
    },
    subscribe(key: string, listener: () => void) {
      const own = listeners.get(key) ?? new Set<() => void>();
      own.add(listener);
      listeners.set(key, own);
      return () => {
        own.delete(listener);
        if (own.size === 0) listeners.delete(key);
      };
    },
    retain(keys: Iterable<string>) {
      retained = new Set(keys);
      for (const key of values.keys()) {
        if (retained.has(key)) continue;
        values.delete(key);
        notify(key);
      }
    },
    clear() {
      retained = new Set();
      const changed = [...values.keys()];
      values.clear();
      for (const key of changed) notify(key);
    },
    /** Cardinality only: no draft text is exposed to diagnostics. */
    size: () => values.size,
  };
}

export function dockDraftKey(
  kind: string,
  id: string,
  version: unknown,
): string {
  return JSON.stringify([kind, id, version]);
}

export function collectDraftKey(
  dock: Pick<DockRun, "id" | "version" | "collect">,
): string {
  return dockDraftKey("collect", dock.id, [
    dock.version,
    dock.collect?.summaryVersion ?? null,
  ]);
}

/** A queued gesture belongs to the run, even if its summary changes meanwhile. */
export function collectGestureKey(runId: string): string {
  return dockDraftKey("collect-gesture", runId, null);
}

export function useDockDraft<T>(
  store: DockDraftStore,
  key: string,
  field: string,
  initial: T | (() => T),
): readonly [T, (update: SetStateAction<T>) => void] {
  const [fallback] = useState<T>(initial);
  const snapshot = useCallback(
    () => store.read(key, field, fallback),
    [store, key, field, fallback],
  );
  const subscribe = useCallback(
    (listener: () => void) => store.subscribe(key, listener),
    [store, key],
  );
  const value = useSyncExternalStore(subscribe, snapshot, snapshot);
  const setValue = useCallback(
    (update: SetStateAction<T>) => store.write(key, field, update, fallback),
    [store, key, field, fallback],
  );
  return [value, setValue];
}
