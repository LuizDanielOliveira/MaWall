/**
 * Stub runtime de `../lib/api` para os testes da fila offline do waiter.
 *
 * O modulo real nao e importavel em Node puro: `lib/config.ts` le
 * `import.meta.env` no topo do arquivo. Este stub preserva exatamente o
 * contrato que a fila consome (ApiError, newIdempotencyKey,
 * replayQueuedMutation) e expoe controles para o teste dirigir o transporte.
 *
 * Identidade de modulo: `offline-loader-hooks.mjs` redireciona o import
 * `../lib/api` feito por `src/waiter/*` para ESTE arquivo, entao o
 * `instanceof ApiError` da fila enxerga a mesma classe que o teste instancia.
 */

export class ApiError extends Error {
  constructor(message, status, payload) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.payload = payload;
  }
}

let keyCounter = 0;

export function newIdempotencyKey() {
  keyCounter += 1;
  return `test-key-${keyCounter}`;
}

const state = {
  implementation: async () => {
    throw new Error("offline_api_stub_replay_unset");
  },
  calls: [],
};

/** Define o comportamento do proximo(s) replay(s). */
export function setReplayImplementation(implementation) {
  state.implementation = implementation;
}

export function resetReplayCalls() {
  state.calls.length = 0;
}

/** Copia das chamadas gravadas: { token, spec, idempotencyKey }. */
export function replayCalls() {
  return state.calls.slice();
}

export async function replayQueuedMutation(token, spec, idempotencyKey) {
  const call = { token, spec, idempotencyKey };
  state.calls.push(call);
  return state.implementation(call);
}
