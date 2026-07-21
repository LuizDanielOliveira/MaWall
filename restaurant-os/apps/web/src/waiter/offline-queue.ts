import { useSyncExternalStore } from "react";
import {
  ApiError,
  newIdempotencyKey,
  replayQueuedMutation,
  type AuthUser,
  type QueuedMutationSpec,
} from "../lib/api";

/**
 * M4 — fila offline do waiter: mutacoes que falharam por FALTA DE REDE ficam
 * guardadas (localStorage) com a chave de idempotencia da tentativa original
 * e sao reenviadas em ordem quando a conexao volta. O interceptor de
 * idempotencia do API garante exactly-once mesmo se o replay repetir.
 *
 * Escopo honesto: so operacoes cujo alvo ja existe no servidor (enviar/cancelar
 * pedido em rascunho, item em pedido aberto, status de mesa). Criar recursos
 * offline exigiria ids do cliente — fica para a fase de sync total.
 */

const STORAGE_KEY = "ros-waiter-offline-queue";
const DEAD_LETTER_STORAGE_KEY = "ros-waiter-offline-dead-letter";
const MAX_QUEUE = 60;
const MAX_DEAD_LETTERS = 60;

export type OfflineQueueScope = {
  tenantId: string;
  branchId: string | null;
  userId: string;
};

export function offlineQueueScopeFor(
  user: Pick<AuthUser, "tenantId" | "branchId" | "id"> | null,
): OfflineQueueScope | null {
  if (!user) return null;
  return normalizeScope({
    tenantId: user.tenantId,
    branchId: user.branchId,
    userId: user.id,
  });
}

function normalizeScope(scope: OfflineQueueScope): OfflineQueueScope | null {
  if (
    !scope ||
    typeof scope.tenantId !== "string" ||
    typeof scope.userId !== "string" ||
    (scope.branchId !== null && typeof scope.branchId !== "string")
  ) {
    return null;
  }
  const tenantId = scope.tenantId.trim();
  const userId = scope.userId.trim();
  const branchId = scope.branchId?.trim() || null;
  if (!tenantId || !userId) return null;
  return { tenantId, branchId, userId };
}

function requireScope(scope: OfflineQueueScope): OfflineQueueScope {
  const normalized = normalizeScope(scope);
  if (!normalized) throw new Error("offline_queue_scope_required");
  return normalized;
}

function scopeId(scope: OfflineQueueScope): string {
  const normalized = requireScope(scope);
  return [
    "v1",
    `tenant=${encodeURIComponent(normalized.tenantId)}`,
    normalized.branchId === null
      ? "branch-null"
      : `branch=${encodeURIComponent(normalized.branchId)}`,
    `user=${encodeURIComponent(normalized.userId)}`,
  ].join(":");
}

function storageKey(base: string, scope: OfflineQueueScope): string {
  return `${base}:${scopeId(scope)}`;
}

function sameScope(a: OfflineQueueScope, b: OfflineQueueScope): boolean {
  return (
    a.tenantId === b.tenantId &&
    a.branchId === b.branchId &&
    a.userId === b.userId
  );
}

export interface QueuedMutation {
  id: string;
  createdAt: string;
  /** Chave i18n curta para listar a acao pendente na UI. */
  labelKey: string;
  spec: QueuedMutationSpec;
  idempotencyKey: string;
  /** Identidade que criou a operacao. Nunca e inferida do login seguinte. */
  scope: OfflineQueueScope;
}

type DroppedMutation = Pick<
  QueuedMutation,
  "id" | "createdAt" | "labelKey" | "idempotencyKey"
> & {
  /** Escopo declarado no item; null denuncia payload legado/adulterado. */
  scope: OfflineQueueScope | null;
  droppedAt: string;
  reason:
    | "server_rejected"
    | "queue_full"
    | "storage_unavailable"
    | "identity_mismatch";
  status?: number;
};

type Snapshot = {
  pending: QueuedMutation[];
  flushing: boolean;
  /** Itens nao aplicados, persistidos ate confirmacao humana. */
  droppedCount: number;
};

const flushingScopes = new Set<string>();
const volatileDroppedCounts = new Map<string, number>();
const cachedSnapshots = new Map<string, Snapshot>();
const listeners = new Set<() => void>();

function readQueue(scope: OfflineQueueScope): QueuedMutation[] {
  if (typeof localStorage === "undefined") return [];
  try {
    const raw = localStorage.getItem(storageKey(STORAGE_KEY, scope));
    const parsed = raw ? (JSON.parse(raw) as QueuedMutation[]) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeQueue(
  scope: OfflineQueueScope,
  queue: QueuedMutation[],
): boolean {
  if (typeof localStorage === "undefined") return false;
  try {
    localStorage.setItem(storageKey(STORAGE_KEY, scope), JSON.stringify(queue));
  } catch {
    notify();
    return false;
  }
  notify();
  return true;
}

function readDeadLetters(scope: OfflineQueueScope): DroppedMutation[] {
  if (typeof localStorage === "undefined") return [];
  try {
    const raw = localStorage.getItem(
      storageKey(DEAD_LETTER_STORAGE_KEY, scope),
    );
    const parsed = raw ? (JSON.parse(raw) as DroppedMutation[]) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function recordDroppedMutation(
  storageScope: OfflineQueueScope,
  entry: QueuedMutation,
  reason: DroppedMutation["reason"],
  status?: number,
): void {
  const normalizedStorageScope = requireScope(storageScope);
  const dropped: DroppedMutation = {
    id: entry.id,
    createdAt: entry.createdAt,
    labelKey: entry.labelKey,
    idempotencyKey: entry.idempotencyKey,
    scope: entry.scope ? normalizeScope(entry.scope) : null,
    droppedAt: new Date().toISOString(),
    reason,
    status,
  };

  if (typeof localStorage !== "undefined") {
    try {
      const deadLetters = [
        ...readDeadLetters(normalizedStorageScope).filter(
          (candidate) => candidate.id !== entry.id,
        ),
        dropped,
      ].slice(-MAX_DEAD_LETTERS);
      localStorage.setItem(
        storageKey(DEAD_LETTER_STORAGE_KEY, normalizedStorageScope),
        JSON.stringify(deadLetters),
      );
      notify();
      return;
    } catch {
      // Se o storage inteiro estiver indisponivel, ao menos sinaliza na sessao.
    }
  }

  const id = scopeId(normalizedStorageScope);
  volatileDroppedCounts.set(id, (volatileDroppedCounts.get(id) ?? 0) + 1);
  notify();
}

function notify(): void {
  cachedSnapshots.clear();
  for (const listener of listeners) listener();
}

/** Erro de REDE (fetch rejeitado/offline) — HTTP com resposta nao conta. */
export function isNetworkError(error: unknown): boolean {
  // apiFetch normaliza a rejeicao de fetch como ApiError status 0. Respostas
  // HTTP reais continuam fora da fila para nao mascarar validacao do dominio.
  if (error instanceof ApiError) return error.status === 0;
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return true;
  }
  return error instanceof TypeError;
}

export function enqueueOfflineMutation(
  scope: OfflineQueueScope,
  labelKey: string,
  spec: QueuedMutationSpec,
  idempotencyKey = newIdempotencyKey(),
): QueuedMutation {
  const normalizedScope = requireScope(scope);
  const entry: QueuedMutation = {
    id: newIdempotencyKey(),
    createdAt: new Date().toISOString(),
    labelKey,
    spec,
    idempotencyKey,
    scope: normalizedScope,
  };
  const queue = readQueue(normalizedScope);
  if (queue.length >= MAX_QUEUE) {
    recordDroppedMutation(normalizedScope, entry, "queue_full");
    throw new Error("offline_queue_full");
  }

  if (!writeQueue(normalizedScope, [...queue, entry])) {
    recordDroppedMutation(normalizedScope, entry, "storage_unavailable");
    throw new Error("offline_queue_unavailable");
  }
  return entry;
}

export type OfflineMutationResult<T> =
  { queued: false; value: T } | { queued: true; value: null };

/**
 * Executa a primeira tentativa e o replay com a MESMA chave. Assim, se o
 * servidor tiver concluido a operacao mas a resposta cair, a reconexao recebe
 * o resultado idempotente em vez de repetir o efeito.
 */
export async function executeOfflineMutation<T>(
  token: string,
  scope: OfflineQueueScope | null,
  labelKey: string,
  spec: QueuedMutationSpec,
): Promise<OfflineMutationResult<T>> {
  const normalizedScope = scope ? requireScope(scope) : null;
  if (!normalizedScope) throw new Error("offline_queue_scope_required");
  const idempotencyKey = newIdempotencyKey();
  try {
    return {
      queued: false,
      value: await replayQueuedMutation<T>(token, spec, idempotencyKey),
    };
  } catch (error) {
    if (!isNetworkError(error)) throw error;
    enqueueOfflineMutation(normalizedScope, labelKey, spec, idempotencyKey);
    return { queued: true, value: null };
  }
}

/** Reenvia em ordem. Para no primeiro erro de rede; 4xx descarta o item. */
export async function flushOfflineQueue(
  token: string,
  scope: OfflineQueueScope,
): Promise<void> {
  const normalizedScope = requireScope(scope);
  const id = scopeId(normalizedScope);
  if (flushingScopes.has(id)) return;
  flushingScopes.add(id);
  notify();
  try {
    let queue = readQueue(normalizedScope);
    while (queue.length > 0) {
      const [head, ...rest] = queue;
      const entryScope = head.scope ? normalizeScope(head.scope) : null;
      if (!entryScope || !sameScope(entryScope, normalizedScope)) {
        // Defesa contra dados legados/adulterados: nunca executa uma operacao
        // sob o cookie de uma identidade diferente da que a criou.
        recordDroppedMutation(normalizedScope, head, "identity_mismatch");
        queue = rest;
        writeQueue(normalizedScope, queue);
        continue;
      }
      try {
        await replayQueuedMutation(token, head.spec, head.idempotencyKey);
        queue = rest;
        writeQueue(normalizedScope, queue);
      } catch (error) {
        if (
          error instanceof ApiError &&
          error.status >= 400 &&
          error.status < 500
        ) {
          // O servidor respondeu e recusou: o mundo mudou; descarta e segue.
          recordDroppedMutation(
            normalizedScope,
            head,
            "server_rejected",
            error.status,
          );
          queue = rest;
          writeQueue(normalizedScope, queue);
          continue;
        }
        // Sem rede (ou 5xx): mantem a fila e tenta de novo depois.
        break;
      }
    }
  } finally {
    flushingScopes.delete(id);
    notify();
  }
}

export function clearDroppedCount(scope: OfflineQueueScope): void {
  const normalizedScope = requireScope(scope);
  volatileDroppedCounts.delete(scopeId(normalizedScope));
  if (typeof localStorage !== "undefined") {
    try {
      localStorage.removeItem(
        storageKey(DEAD_LETTER_STORAGE_KEY, normalizedScope),
      );
    } catch {
      // O proximo snapshot continuara honesto se o storage nao aceitar escrita.
    }
  }
  notify();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (listeners.size === 1 && typeof window !== "undefined") {
    window.addEventListener("online", handleOnline);
    window.addEventListener("storage", handleStorage);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && typeof window !== "undefined") {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("storage", handleStorage);
    }
  };
}

function handleStorage(event: StorageEvent): void {
  if (
    event.key?.startsWith(`${STORAGE_KEY}:`) ||
    event.key?.startsWith(`${DEAD_LETTER_STORAGE_KEY}:`)
  ) {
    notify();
  }
}

let onlineFlushContext: {
  token: string;
  scope: OfflineQueueScope;
} | null = null;

/** O shell registra token + identidade para o auto-flush do evento `online`. */
export function registerOfflineFlushToken(
  token: string | null,
  scope: OfflineQueueScope | null,
): void {
  const normalizedScope = scope ? normalizeScope(scope) : null;
  onlineFlushContext =
    token && normalizedScope ? { token, scope: normalizedScope } : null;
}

function handleOnline(): void {
  if (onlineFlushContext) {
    void flushOfflineQueue(onlineFlushContext.token, onlineFlushContext.scope);
  }
}

const EMPTY_SNAPSHOT: Snapshot = {
  pending: [],
  flushing: false,
  droppedCount: 0,
};

function getSnapshot(scope: OfflineQueueScope | null): Snapshot {
  if (!scope) return EMPTY_SNAPSHOT;
  const normalizedScope = normalizeScope(scope);
  if (!normalizedScope) return EMPTY_SNAPSHOT;
  const id = scopeId(normalizedScope);
  let snapshot = cachedSnapshots.get(id);
  if (!snapshot) {
    snapshot = {
      pending: readQueue(normalizedScope),
      flushing: flushingScopes.has(id),
      droppedCount:
        readDeadLetters(normalizedScope).length +
        (volatileDroppedCounts.get(id) ?? 0),
    };
    cachedSnapshots.set(id, snapshot);
  }
  return snapshot;
}

/** Estado reativo da fila para a UI (badge do shell). */
export function useOfflineQueue(scope: OfflineQueueScope | null): Snapshot {
  return useSyncExternalStore(
    subscribe,
    () => getSnapshot(scope),
    () => getSnapshot(scope),
  );
}
