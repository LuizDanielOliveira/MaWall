import { useSyncExternalStore } from "react";
import {
  createOfflineQueue,
  normalizeOfflineScope,
  type OfflineEnqueueOptions,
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

const WAITER_QUEUE_STORAGE_KEY = "ros-waiter-offline-queue";
const WAITER_DEAD_LETTER_STORAGE_KEY = "ros-waiter-offline-dead-letter";

/**
 * Janela util de uma acao de SALAO: 12 h cobrem uma virada de turno inteira
 * sem cobrir uma virada de dia. Passou disso, a intencao vai para revisao
 * humana em vez de a comanda de sabado imprimir na segunda de manha e a mesa
 * 12 — ja limpa e reaberta — voltar para OCCUPIED.
 */
const WAITER_MAX_AGE_MS = 12 * 60 * 60 * 1_000;

const waiterOfflineQueue = createOfflineQueue({
  queueStorageKey: WAITER_QUEUE_STORAGE_KEY,
  deadLetterStorageKey: WAITER_DEAD_LETTER_STORAGE_KEY,
  maxQueue: 60,
  maxDeadLetters: 60,
  invalidPayloadLabelKey: "waiter.offline.invalidPayload",
  maxAgeMs: WAITER_MAX_AGE_MS,
  newId: newIdempotencyKey,
  allowlist: waiterOfflineAllowlist,
  transport: {
    replay: (token, spec, idempotencyKey) =>
      replayQueuedMutation(token, spec, idempotencyKey),
    isNetworkError,
    errorStatus: (error) => (error instanceof ApiError ? error.status : null),
  },
});

/**
 * O `useMutation` que chama `executeOfflineMutation` precisa RODAR sem rede.
 *
 * O padrao do React Query (`networkMode: "online"`) PAUSA a mutacao quando
 * `navigator.onLine` e falso: a `mutationFn` nem comeca, entao o kernel nunca
 * ve a falha de rede e nada vai para o localStorage. O garcom via "Enviando..."
 * parado, e fechar o app ou recarregar a tela perdia o envio — o pedido nao
 * chegava a cozinha. Com "always" a tentativa acontece na hora, falha por rede
 * e o kernel enfileira com a chave de idempotencia, como a fila foi desenhada.
 */
export const OFFLINE_QUEUE_NETWORK_MODE = "always" as const;

export function enqueueOfflineMutation(
  scope: OfflineQueueScope,
  labelKey: string,
  spec: QueuedMutationSpec,
  idempotencyKey?: string,
  options?: OfflineEnqueueOptions,
): Promise<QueuedMutation> {
  return waiterOfflineQueue.enqueue(
    scope,
    labelKey,
    spec,
    idempotencyKey,
    options,
  );
}

/**
 * Executa a primeira tentativa e o replay com a MESMA chave. Assim, se o
 * servidor tiver concluido a operacao mas a resposta cair, a reconexao recebe
 * o resultado idempotente em vez de repetir o efeito.
 *
 * `options.summary` e o rotulo que o garcom reconhece se o servidor recusar
 * o item no replay ("2x Picanha · Mesa 12"): sem ele, o dead-letter e so um
 * contador e ninguem descobre QUAL item nao foi para a cozinha.
 *
 * Com item pendente no escopo, o kernel enfileira ATRAS e drena em ordem
 * (FIFO) em vez de mandar direto — ver o cabecalho do kernel.
 */
export function executeOfflineMutation<T>(
  token: string,
  scope: OfflineQueueScope | null,
  labelKey: string,
  spec: QueuedMutationSpec,
  options?: OfflineEnqueueOptions,
): Promise<OfflineMutationResult<T>> {
  return waiterOfflineQueue.execute<T>(token, scope, labelKey, spec, options);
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

/**
 * Leitura IMPERATIVA do snapshot, para decisoes que acontecem depois de um
 * `await` — o valor entregue pelo hook e o do render que chamou, e um flush
 * que acabou de rodar ja o tornou obsoleto.
 */
export function offlineQueueSnapshot(
  scope: OfflineQueueScope | null,
): Snapshot {
  return waiterOfflineQueue.getSnapshot(scope);
}

export type OrphanQueueReport = {
  /** Quantas filas de OUTROS operadores existem neste aparelho e filial. */
  operators: number;
  /** Total de acoes presas nessas filas. */
  items: number;
  /** ISO da acao mais antiga, para o aviso poder dizer "de ontem 22h". */
  oldestAt: string | null;
};

/**
 * FILAS ORFAS DO MESMO APARELHO.
 *
 * O escopo da fila inclui o usuario (`...:user=Z`), e o logout nao limpa o
 * localStorage. Entao a fila do turno anterior sobrevive — mas o snapshot de
 * quem entra depois calcula OUTRO scopeId e mostra 0 pendentes. Os itens do
 * cliente ficam invisiveis para o restaurante inteiro ate exatamente aquele
 * operador voltar a logar exatamente neste aparelho.
 *
 * Este relatorio e ESTRITAMENTE READ-ONLY e nao oferece drenagem: a
 * autenticacao e por cookie, entao replayar a fila de outro operador sob a
 * sessao atual executaria o trabalho dele com a identidade de quem esta logado
 * — que e exatamente o que o guard de identidade do kernel existe para
 * impedir. O aviso serve para CHAMAR aquele operador, nunca para forcar envio.
 *
 * Tambem nao devolve userId cru nem corpo de pedido: contagem e horario, a
 * mesma disciplina que o kernel ja segue nos dead-letters.
 */
export function orphanOfflineQueues(
  scope: OfflineQueueScope | null,
): OrphanQueueReport {
  const empty: OrphanQueueReport = { operators: 0, items: 0, oldestAt: null };
  if (!scope || typeof localStorage === "undefined") return empty;
  const branchPart =
    scope.branchId === null
      ? "branch-null"
      : `branch=${encodeURIComponent(scope.branchId)}`;
  const prefix = `${WAITER_QUEUE_STORAGE_KEY}:v1:tenant=${encodeURIComponent(
    scope.tenantId,
  )}:${branchPart}:user=`;
  const ownKey = `${prefix}${encodeURIComponent(scope.userId)}`;

  let operators = 0;
  let items = 0;
  let oldestAt: string | null = null;
  try {
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (!key || key === ownKey || !key.startsWith(prefix)) continue;
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        continue;
      }
      if (!Array.isArray(parsed) || parsed.length === 0) continue;
      operators += 1;
      items += parsed.length;
      for (const entry of parsed) {
        const createdAt =
          entry && typeof entry === "object"
            ? (entry as { createdAt?: unknown }).createdAt
            : null;
        if (typeof createdAt !== "string") continue;
        if (!Number.isFinite(Date.parse(createdAt))) continue;
        if (!oldestAt || Date.parse(createdAt) < Date.parse(oldestAt)) {
          oldestAt = createdAt;
        }
      }
    }
  } catch {
    return empty;
  }
  return { operators, items, oldestAt };
}

/** Estado reativo da fila para a UI (badge do shell). */
export function useOfflineQueue(scope: OfflineQueueScope | null): Snapshot {
  return useSyncExternalStore(
    waiterOfflineQueue.subscribe,
    () => waiterOfflineQueue.getSnapshot(scope),
    () => waiterOfflineQueue.getSnapshot(scope),
  );
}
