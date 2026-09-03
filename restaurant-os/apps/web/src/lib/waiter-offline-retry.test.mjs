import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

/**
 * Prova RUNTIME da politica de retry da fila offline do waiter (nao regex):
 *
 * - 408/425/429 sao TRANSITORIOS: o item permanece na fila e um retry com
 *   backoff e agendado — nunca vira dead-letter.
 * - Demais 4xx sao PERMANENTES: dead-letter com status preservado (409/412
 *   continuam contabilizaveis como conflito).
 * - O retry automatico reenvia com a MESMA chave de idempotencia da
 *   tentativa original (exactly-once no servidor).
 * - O retry agendado morre com o logout (registerOfflineFlushToken(null,
 *   null)): a fila do usuario antigo NUNCA replica sob a sessao seguinte.
 *
 * Cada teste usa um ESCOPO proprio (tenant/user distintos): o mock de timers
 * do node:test corrompe a propria fila quando um clearTimeout recebe handle
 * de um mock de teste anterior — escopos distintos nunca cruzam handles.
 */

// localStorage fake ANTES de importar a fila (o modulo le typeof localStorage).
function createLocalStorageFake() {
  const store = new Map();
  return {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => {
      store.set(key, String(value));
    },
    removeItem: (key) => {
      store.delete(key);
    },
    clear: () => {
      store.clear();
    },
    key: (index) => [...store.keys()][index] ?? null,
    get length() {
      return store.size;
    },
  };
}

const localStorageFake = createLocalStorageFake();
Object.defineProperty(globalThis, "localStorage", {
  value: localStorageFake,
  configurable: true,
});

register("./testing/offline-loader-hooks.mjs", import.meta.url);

const apiStub = await import("./testing/offline-api-stub.mjs");
const offlineQueue = await import("../waiter/offline-queue.ts");

const sendOrderSpec = {
  path: "/orders/order-1/send",
  method: "PATCH",
  body: { note: "enviar pedido" },
};

function makeScope(name) {
  const scope = {
    tenantId: `tenant-${name}`,
    branchId: "branch-1",
    userId: `waiter-${name}`,
  };
  const scopeId = `v1:tenant=tenant-${name}:branch=branch-1:user=waiter-${name}`;
  return {
    scope,
    queueKey: `ros-waiter-offline-queue:${scopeId}`,
    deadLetterKey: `ros-waiter-offline-dead-letter:${scopeId}`,
  };
}

function readPersistedQueue(queueKey) {
  return JSON.parse(localStorageFake.getItem(queueKey) ?? "[]");
}

function readPersistedDeadLetters(deadLetterKey) {
  return JSON.parse(localStorageFake.getItem(deadLetterKey) ?? "[]");
}

async function settleMicrotasks() {
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
}

for (const status of [408, 425, 429]) {
  test(`${status} e transitorio: item permanece na fila e nao vira dead-letter`, async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const { scope, queueKey, deadLetterKey } = makeScope(`transient-${status}`);
    apiStub.resetReplayCalls();
    await offlineQueue.enqueueOfflineMutation(
      scope,
      "waiter.offline.sendOrder",
      sendOrderSpec,
    );
    apiStub.setReplayImplementation(() => {
      throw new apiStub.ApiError(`transient ${status}`, status, null);
    });

    await offlineQueue.flushOfflineQueue("token-1", scope);

    assert.equal(
      readPersistedQueue(queueKey).length,
      1,
      `status ${status} deveria manter o item na fila para retry`,
    );
    assert.equal(
      readPersistedDeadLetters(deadLetterKey).length,
      0,
      `status ${status} nunca deveria virar dead-letter`,
    );
  });
}

test("retry automatico com backoff reenvia com a MESMA chave de idempotencia", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { scope, queueKey, deadLetterKey } = makeScope("backoff");
  apiStub.resetReplayCalls();
  // O retry agendado so dispara sob a identidade REGISTRADA (como no shell).
  offlineQueue.registerOfflineFlushToken("token-1", scope);
  await offlineQueue.enqueueOfflineMutation(
    scope,
    "waiter.offline.sendOrder",
    sendOrderSpec,
  );
  let attempts = 0;
  apiStub.setReplayImplementation(() => {
    attempts += 1;
    if (attempts === 1) {
      throw new apiStub.ApiError("transient 429", 429, null);
    }
    return {};
  });

  await offlineQueue.flushOfflineQueue("token-1", scope);
  assert.equal(attempts, 1, "primeira passada tenta uma vez");
  assert.equal(
    readPersistedQueue(queueKey).length,
    1,
    "item aguarda o retry agendado",
  );

  // O backoff maximo do runtime e limitado; 120s cobre qualquer agenda valida.
  t.mock.timers.tick(120_000);
  await settleMicrotasks();

  assert.equal(attempts, 2, "retry agendado por backoff nao aconteceu");
  assert.equal(
    readPersistedQueue(queueKey).length,
    0,
    "fila drena apos o retry",
  );
  assert.equal(readPersistedDeadLetters(deadLetterKey).length, 0);

  const replays = apiStub.replayCalls();
  assert.equal(replays.length, 2);
  assert.equal(
    replays[0].idempotencyKey,
    replays[1].idempotencyKey,
    "replay reusa a MESMA chave de idempotencia da tentativa original",
  );
  offlineQueue.registerOfflineFlushToken(null, null);
});

test("retry agendado morre com o logout: fila do usuario antigo nunca replica", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { scope, queueKey, deadLetterKey } = makeScope("logout-guard");
  apiStub.resetReplayCalls();
  offlineQueue.registerOfflineFlushToken("token-a", scope);
  await offlineQueue.enqueueOfflineMutation(
    scope,
    "waiter.offline.sendOrder",
    sendOrderSpec,
  );
  let attempts = 0;
  apiStub.setReplayImplementation(() => {
    attempts += 1;
    if (attempts === 1) {
      throw new apiStub.ApiError("transient 429", 429, null);
    }
    return {};
  });

  await offlineQueue.flushOfflineQueue("token-a", scope);
  assert.equal(attempts, 1, "primeira passada tenta uma vez");

  // Logout (unmount do shell) antes do vencimento do backoff. Ainda que outro
  // usuario logue em seguida, a autenticacao real e por cookie: o timer nao
  // pode reexecutar a fila de A sob a sessao seguinte.
  offlineQueue.registerOfflineFlushToken(null, null);
  t.mock.timers.tick(120_000);
  await settleMicrotasks();

  assert.equal(attempts, 1, "nenhum replay depois do logout");
  assert.equal(
    readPersistedQueue(queueKey).length,
    1,
    "o item aguarda o proximo login da MESMA identidade",
  );
  assert.equal(readPersistedDeadLetters(deadLetterKey).length, 0);
});

test("4xx permanente (422) vira dead-letter com status preservado", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { scope, queueKey, deadLetterKey } = makeScope("permanent");
  apiStub.resetReplayCalls();
  await offlineQueue.enqueueOfflineMutation(
    scope,
    "waiter.offline.sendOrder",
    sendOrderSpec,
  );
  apiStub.setReplayImplementation(() => {
    throw new apiStub.ApiError("unprocessable", 422, null);
  });

  await offlineQueue.flushOfflineQueue("token-1", scope);

  assert.equal(readPersistedQueue(queueKey).length, 0);
  const deadLetters = readPersistedDeadLetters(deadLetterKey);
  assert.equal(deadLetters.length, 1);
  assert.equal(deadLetters[0].reason, "server_rejected");
  assert.equal(deadLetters[0].status, 422);
});

test("conflito (409) segue permanente: dead-letter com status para reconciliacao", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { scope, queueKey, deadLetterKey } = makeScope("conflict");
  apiStub.resetReplayCalls();
  await offlineQueue.enqueueOfflineMutation(
    scope,
    "waiter.offline.sendOrder",
    sendOrderSpec,
  );
  apiStub.setReplayImplementation(() => {
    throw new apiStub.ApiError("conflict", 409, null);
  });

  await offlineQueue.flushOfflineQueue("token-1", scope);

  assert.equal(readPersistedQueue(queueKey).length, 0);
  const deadLetters = readPersistedDeadLetters(deadLetterKey);
  assert.equal(deadLetters.length, 1);
  assert.equal(deadLetters[0].reason, "server_rejected");
  assert.equal(deadLetters[0].status, 409);
});

test("sem rede (status 0) para a passada sem descartar nada", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { scope, queueKey, deadLetterKey } = makeScope("offline");
  apiStub.resetReplayCalls();
  await offlineQueue.enqueueOfflineMutation(
    scope,
    "waiter.offline.sendOrder",
    sendOrderSpec,
  );
  apiStub.setReplayImplementation(() => {
    throw new apiStub.ApiError("offline", 0, null);
  });

  await offlineQueue.flushOfflineQueue("token-1", scope);

  assert.equal(readPersistedQueue(queueKey).length, 1);
  assert.equal(readPersistedDeadLetters(deadLetterKey).length, 0);
});

test("sessao expirada (401) no adapter do garcom: 3 mutacoes sobrevivem e chegam apos re-login", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { scope, queueKey, deadLetterKey } = makeScope("sessao-expirada");
  apiStub.resetReplayCalls();
  for (const orderId of ["order-1", "order-2", "order-3"]) {
    await offlineQueue.enqueueOfflineMutation(
      scope,
      "waiter.offline.sendOrder",
      {
        ...sendOrderSpec,
        path: `/orders/${orderId}/send`,
      },
    );
  }
  // Aparelho idle: o cookie de acesso expirou e o refresh tambem falhou, entao
  // o ApiError 401 ORIGINAL chega ao flush.
  apiStub.setReplayImplementation(() => {
    throw new apiStub.ApiError("sessao expirada", 401, null);
  });

  await offlineQueue.flushOfflineQueue("token-expirado", scope);

  assert.equal(
    readPersistedQueue(queueKey).length,
    3,
    "as 3 acoes do garcom continuam recuperaveis — 401 nao e recusa do pedido",
  );
  assert.equal(
    readPersistedDeadLetters(deadLetterKey).length,
    0,
    "nada vira dead-letter sem corpo (que seria perda irreversivel do pedido)",
  );

  apiStub.setReplayImplementation(() => ({}));
  await offlineQueue.flushOfflineQueue("token-relogado", scope);

  assert.equal(readPersistedQueue(queueKey).length, 0, "re-login entrega tudo");
  assert.equal(
    offlineQueue.useOfflineQueue === undefined,
    false,
    "o adapter continua expondo a superficie usada pelo shell",
  );
});

test("fila presa na chave de outro operador e VISIVEL para quem entra depois", async () => {
  const turnoAnterior = makeScope("orfa-anterior");
  const turnoNovo = {
    tenantId: turnoAnterior.scope.tenantId,
    branchId: turnoAnterior.scope.branchId,
    userId: "waiter-orfa-novo",
  };
  await offlineQueue.enqueueOfflineMutation(
    turnoAnterior.scope,
    "waiter.offline.sendOrder",
    sendOrderSpec,
  );

  // Quem entra depois calcula OUTRO scopeId: o snapshot dele mostra zero.
  assert.equal(offlineQueue.offlineQueueSnapshot(turnoNovo).pending.length, 0);

  const relatorio = offlineQueue.orphanOfflineQueues(turnoNovo);
  assert.equal(relatorio.operators, 1);
  assert.equal(relatorio.items, 1);
  assert.ok(
    Number.isFinite(Date.parse(relatorio.oldestAt ?? "")),
    "o aviso precisa poder dizer DESDE QUANDO o pedido esta preso",
  );

  // A propria fila nunca conta como orfa.
  assert.equal(
    offlineQueue.orphanOfflineQueues(turnoAnterior.scope).items,
    0,
    "o operador dono ve a fila dele como pendencia normal, nao como orfa",
  );
});
