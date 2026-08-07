import { useSyncExternalStore } from "react";
import {
  createOfflineQueue,
  normalizeOfflineScope,
  type OfflineMutationResult as SharedOfflineMutationResult,
  type OfflineQueueSnapshot,
  type OfflineSyncScope,
  type QueuedMutation as SharedQueuedMutation,
} from "@restaurant-os/offline-sync";
import {
  ApiError,
  newIdempotencyKey,
  replayQueuedMutation,
  type AuthUser,
  type QueuedMutationSpec,
} from "../lib/api";
import { waiterOfflineAllowlist } from "./offline-queue-schema";

/**
 * M4 — fila offline do waiter: mutacoes que falharam por FALTA DE REDE ficam
 * guardadas (localStorage) com a chave de idempotencia da tentativa original
 * e sao reenviadas em ordem quando a conexao volta. O interceptor de
 * idempotencia do API garante exactly-once mesmo se o replay repetir.
 *
 * Este arquivo e o ADAPTER do waiter sobre o kernel compartilhado
 * (@restaurant-os/offline-sync): allowlist, transporte e chaves de storage
 * do waiter, com a MESMA superficie publica de antes da extracao.
 *
 * Politica de retry (kernel): 408/425/429 sao transitorios — o item fica na
 * fila e re-tenta com backoff; somente 4xx permanente vira dead-letter.
 *
 * Escopo honesto: so operacoes cujo alvo ja existe no servidor (enviar/
 * cancelar pedido em rascunho, item em pedido aberto, status de mesa). Criar
 * recursos offline exigiria ids do cliente — fica para a fase de sync total.
 */

export type OfflineQueueScope = OfflineSyncScope;
export type QueuedMutation = SharedQueuedMutation;
export type Snapshot = OfflineQueueSnapshot;
export type OfflineMutationResult<T> = SharedOfflineMutationResult<T>;

export function offlineQueueScopeFor(
  user: Pick<AuthUser, "tenantId" | "branchId" | "id"> | null,
): OfflineQueueScope | null {
  if (!user) return null;
  return normalizeOfflineScope({
    tenantId: user.tenantId,
    branchId: user.branchId,
    userId: user.id,
  });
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

const waiterOfflineQueue = createOfflineQueue({
  queueStorageKey: "ros-waiter-offline-queue",
  deadLetterStorageKey: "ros-waiter-offline-dead-letter",
  maxQueue: 60,
  maxDeadLetters: 60,
  invalidPayloadLabelKey: "waiter.offline.invalidPayload",
  newId: newIdempotencyKey,
  allowlist: waiterOfflineAllowlist,
  transport: {
    replay: (token, spec, idempotencyKey) =>
      replayQueuedMutation(token, spec, idempotencyKey),
    isNetworkError,
    errorStatus: (error) => (error instanceof ApiError ? error.status : null),
  },
});

export function enqueueOfflineMutation(
  scope: OfflineQueueScope,
  labelKey: string,
  spec: QueuedMutationSpec,
  idempotencyKey?: string,
): QueuedMutation {
  return waiterOfflineQueue.enqueue(scope, labelKey, spec, idempotencyKey);
}

/**
 * Executa a primeira tentativa e o replay com a MESMA chave. Assim, se o
 * servidor tiver concluido a operacao mas a resposta cair, a reconexao recebe
 * o resultado idempotente em vez de repetir o efeito.
 */
export function executeOfflineMutation<T>(
  token: string,
  scope: OfflineQueueScope | null,
  labelKey: string,
  spec: QueuedMutationSpec,
): Promise<OfflineMutationResult<T>> {
  return waiterOfflineQueue.execute<T>(token, scope, labelKey, spec);
}

/** Reenvia em ordem; ver politica de retry do kernel no cabecalho. */
export function flushOfflineQueue(
  token: string,
  scope: OfflineQueueScope,
): Promise<void> {
  return waiterOfflineQueue.flush(token, scope);
}

export function clearDroppedCount(scope: OfflineQueueScope): void {
  waiterOfflineQueue.clearDropped(scope);
}

/**
 * O shell registra token + identidade para o auto-flush do evento `online` e
 * para os retries transitorios agendados: o timer pendente so dispara
 * enquanto a MESMA identidade continuar registrada. O unmount (logout/troca
 * de usuario) registra null/null e neutraliza os replays do usuario anterior.
 */
export function registerOfflineFlushToken(
  token: string | null,
  scope: OfflineQueueScope | null,
): void {
  waiterOfflineQueue.registerFlushContext(token, scope);
}

/** Estado reativo da fila para a UI (badge do shell). */
export function useOfflineQueue(scope: OfflineQueueScope | null): Snapshot {
  return useSyncExternalStore(
    waiterOfflineQueue.subscribe,
    () => waiterOfflineQueue.getSnapshot(scope),
    () => waiterOfflineQueue.getSnapshot(scope),
  );
}
