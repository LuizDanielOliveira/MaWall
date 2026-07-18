import { useSyncExternalStore } from "react";
import {
  ApiError,
  newIdempotencyKey,
  replayQueuedMutation,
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
const MAX_QUEUE = 60;

export interface QueuedMutation {
  id: string;
  createdAt: string;
  /** Chave i18n curta para listar a acao pendente na UI. */
  labelKey: string;
  spec: QueuedMutationSpec;
  idempotencyKey: string;
}

type Snapshot = {
  pending: QueuedMutation[];
  flushing: boolean;
  /** Itens descartados por rejeicao permanente do servidor (4xx). */
  droppedCount: number;
};

let flushing = false;
let droppedCount = 0;
let cachedSnapshot: Snapshot | null = null;
const listeners = new Set<() => void>();

function readQueue(): QueuedMutation[] {
  if (typeof localStorage === "undefined") return [];
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as QueuedMutation[]) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeQueue(queue: QueuedMutation[]): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(queue.slice(-MAX_QUEUE)));
  } catch {
    /* storage cheio: a fila para de crescer, nunca derruba a UI */
  }
  notify();
}

function notify(): void {
  cachedSnapshot = null;
  for (const listener of listeners) listener();
}

/** Erro de REDE (fetch rejeitado/offline) — HTTP com resposta nao conta. */
export function isNetworkError(error: unknown): boolean {
  if (error instanceof ApiError) return false;
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return true;
  }
  return error instanceof TypeError;
}

export function enqueueOfflineMutation(
  labelKey: string,
  spec: QueuedMutationSpec,
): QueuedMutation {
  const entry: QueuedMutation = {
    id: newIdempotencyKey(),
    createdAt: new Date().toISOString(),
    labelKey,
    spec,
    idempotencyKey: newIdempotencyKey(),
  };
  writeQueue([...readQueue(), entry]);
  return entry;
}

/** Reenvia em ordem. Para no primeiro erro de rede; 4xx descarta o item. */
export async function flushOfflineQueue(token: string): Promise<void> {
  if (flushing) return;
  flushing = true;
  notify();
  try {
    let queue = readQueue();
    while (queue.length > 0) {
      const [head, ...rest] = queue;
      try {
        await replayQueuedMutation(token, head.spec, head.idempotencyKey);
        queue = rest;
        writeQueue(queue);
      } catch (error) {
        if (error instanceof ApiError && error.status < 500) {
          // O servidor respondeu e recusou: o mundo mudou; descarta e segue.
          droppedCount += 1;
          queue = rest;
          writeQueue(queue);
          continue;
        }
        // Sem rede (ou 5xx): mantem a fila e tenta de novo depois.
        break;
      }
    }
  } finally {
    flushing = false;
    notify();
  }
}

export function clearDroppedCount(): void {
  droppedCount = 0;
  notify();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (listeners.size === 1 && typeof window !== "undefined") {
    window.addEventListener("online", handleOnline);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && typeof window !== "undefined") {
      window.removeEventListener("online", handleOnline);
    }
  };
}

let onlineFlushToken: string | null = null;

/** O shell registra o token corrente para o auto-flush do evento `online`. */
export function registerOfflineFlushToken(token: string | null): void {
  onlineFlushToken = token;
}

function handleOnline(): void {
  if (onlineFlushToken) void flushOfflineQueue(onlineFlushToken);
}

function getSnapshot(): Snapshot {
  if (!cachedSnapshot) {
    cachedSnapshot = { pending: readQueue(), flushing, droppedCount };
  }
  return cachedSnapshot;
}

/** Estado reativo da fila para a UI (badge do shell). */
export function useOfflineQueue(): Snapshot {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
