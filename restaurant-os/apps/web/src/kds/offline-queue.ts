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
import { kdsOfflineAllowlist } from "./offline-queue-schema";

/**
 * FILA OFFLINE DO KDS — adapter do posto de producao sobre o kernel
 * compartilhado (@restaurant-os/offline-sync), o mesmo que o modo garcom usa.
 *
 * O QUE ELA RESOLVE. A cozinha e o lugar do sistema com a pior rede: aparelho
 * fixo perto do forno, wifi disputado, e um gesto por prato. Ate 09/08/2026
 * cada toque do passe era um `fetch` direto — sem rede, ele morria num toast e
 * o trabalho sumia. Agora a mutacao que falha POR FALTA DE REDE fica guardada
 * com a chave de idempotencia da tentativa original e e reenviada em ordem
 * quando a conexao volta.
 *
 * CHAVES DE ARMAZENAMENTO PROPRIAS, e isso e deliberado: `ros-kds-*`, separadas
 * das do garcom. O mesmo navegador pode ter as duas telas abertas, e misturar
 * as filas faria o flush de um posto reenviar o trabalho do outro — inclusive
 * com a identidade de outro usuario.
 *
 * TETO MENOR QUE O DO GARCOM (30 contra 60), por como o trabalho e feito: o
 * passe e continuo e curto. Uma fila que cresce muito na cozinha nao e
 * resiliencia, e um turno inteiro de comanda que ninguem viu sair — melhor
 * saturar cedo e a tela dizer isso do que acumular em silencio.
 *
 * SO TRANSICAO DE TICKET EXISTENTE entra aqui (ver `offline-queue-schema.ts`).
 * O backend foi preparado ANTES para aguentar o replay: trava por ticket e
 * guarda de estado dentro da transacao; as rotas do passe seguem sob o kernel
 * HTTP de idempotencia (recibo por chave), como o resto das mutacoes
 * operacionais — ver a nota em `executeKdsMutation`.
 */

export type KdsOfflineScope = OfflineSyncScope;
export type KdsQueuedMutation = SharedQueuedMutation;
export type KdsQueueSnapshot = OfflineQueueSnapshot;
export type KdsOfflineResult<T> = SharedOfflineMutationResult<T>;

export function kdsOfflineScopeFor(
  user: Pick<AuthUser, "tenantId" | "branchId" | "id"> | null,
): KdsOfflineScope | null {
  if (!user) return null;
  return normalizeOfflineScope({
    tenantId: user.tenantId,
    branchId: user.branchId,
    userId: user.id,
  });
}

/**
 * Erro de REDE — resposta HTTP real NAO conta.
 *
 * A distincao e o que separa fila de mascara: "Apenas tickets OPEN podem
 * iniciar preparo" e uma recusa legitima do dominio, e enfileirar isso faria a
 * tela reenviar para sempre um comando que o servidor ja decidiu recusar. So a
 * ausencia de resposta (fetch rejeitado, status 0) vira item de fila.
 */
export function isKdsNetworkError(error: unknown): boolean {
  if (error instanceof ApiError) return error.status === 0;
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return true;
  }
  return error instanceof TypeError;
}

const kdsQueue = createOfflineQueue({
  queueStorageKey: "ros-kds-offline-queue",
  deadLetterStorageKey: "ros-kds-offline-dead-letter",
  maxQueue: 30,
  maxDeadLetters: 30,
  invalidPayloadLabelKey: "kds.offline.invalidPayload",
  // Janela util de uma acao de COZINHA, muito menor que a de salao: um passe
  // de duas horas atras nao descreve mais o que esta na bancada. Passou disso,
  // a acao vai para revisao humana em vez de reabrir um ticket ja resolvido.
  maxAgeMs: 2 * 60 * 60 * 1_000,
  newId: newIdempotencyKey,
  allowlist: kdsOfflineAllowlist,
  transport: {
    replay: (token, spec, idempotencyKey) =>
      replayQueuedMutation(token, spec, idempotencyKey),
    isNetworkError: isKdsNetworkError,
    errorStatus: (error) => (error instanceof ApiError ? error.status : null),
  },
});

export function enqueueKdsMutation(
  scope: KdsOfflineScope,
  labelKey: string,
  spec: QueuedMutationSpec,
  idempotencyKey?: string,
): Promise<KdsQueuedMutation> {
  return kdsQueue.enqueue(scope, labelKey, spec, idempotencyKey);
}

/**
 * Primeira tentativa e replay com a MESMA chave de idempotencia.
 *
 * O QUE PROTEGE ESTAS QUATRO ROTAS, dito com exatidao porque as duas versoes
 * anteriores deste comentario erraram em sentidos opostos. Medido em
 * 02/09/2026: `KitchenController` e `BarController` carregam
 * `@RequireTransactionalMutations` na classe e NENHUM dos metodos do passe tem
 * `@SkipHttpIdempotency` — as rotas `start`, `ready`, `items/:id/ready` e
 * `deliver` passam pelo kernel HTTP de idempotencia (`execution: 'http'`), que
 * EXIGE o cabecalho e devolve o recibo da primeira resposta em todo replay com
 * a mesma chave. A afirmacao antiga — a de que o interceptor ignorava o
 * cabecalho nestas rotas — nao correspondia ao codigo; o contrato
 * `services/api/src/kitchen/kds-pass-replay-policy.spec.ts` agora falha se a
 * politica das rotas divergir do que este arquivo afirma.
 *
 * Duas camadas, entao, e as duas importam: a CHAVE faz o replay convergir para
 * a resposta ja dada (o mesmo toque nunca aplica duas vezes), e o SERVIDOR
 * (trava por ticket dentro da transacao e `jaCumprido` em kitchen.service.ts)
 * faz dois cozinheiros no mesmo cartao convergirem sem evento duplicado.
 */
export function executeKdsMutation<T>(
  token: string,
  scope: KdsOfflineScope | null,
  labelKey: string,
  spec: QueuedMutationSpec,
  options?: OfflineEnqueueOptions,
): Promise<KdsOfflineResult<T>> {
  return kdsQueue.execute<T>(token, scope, labelKey, spec, options);
}

/** Reenvia em ordem. Politica de retry (408/425/429 transitorios) e do kernel. */
export function flushKdsQueue(
  token: string,
  scope: KdsOfflineScope,
): Promise<void> {
  return kdsQueue.flush(token, scope);
}

export function clearKdsDroppedCount(scope: KdsOfflineScope): void {
  kdsQueue.clearDropped(scope);
}

/**
 * Registra token + identidade para o auto-flush no evento `online`. O unmount
 * registra `null`, e isso NAO e detalhe: sem ele, um replay agendado dispararia
 * depois da troca de turno, com o token do cozinheiro anterior.
 */
export function registerKdsFlushToken(
  token: string | null,
  scope: KdsOfflineScope | null,
): void {
  kdsQueue.registerFlushContext(token, scope);
}

/** Estado reativo da fila, para a tela dizer a verdade sobre o que esta preso. */
export function useKdsOfflineQueue(
  scope: KdsOfflineScope | null,
): KdsQueueSnapshot {
  return useSyncExternalStore(
    kdsQueue.subscribe,
    () => kdsQueue.getSnapshot(scope),
    () => kdsQueue.getSnapshot(scope),
  );
}
