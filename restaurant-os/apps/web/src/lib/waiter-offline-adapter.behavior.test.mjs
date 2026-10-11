import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

/*
 * O ADAPTER DO GARCOM SOBRE O KERNEL OFFLINE — executado (auditoria de
 * testes, item 12, fase 2, continuacao).
 *
 * `waiter-offline-contract.test.mjs` procurava no texto do adapter
 * `error.status === 0`, `maxAgeMs: WAITER_MAX_AGE_MS`, a ausencia de
 * `localStorage.removeItem` na varredura de filas orfas e, no schema, as
 * rotas ancoradas (`\/status$`, `\/items$`). Aqui o adapter real roda sobre o
 * kernel real (`@restaurant-os/offline-sync`) e um storage em memoria:
 * resposta 5xx nao vira "sem rede" e nunca entra na fila; a intencao de
 * salao vence em 12 h (13 h vai para revisao, 11 h ainda e reenviada); a
 * varredura de filas de outro operador nao apaga nada; e nenhuma rota da
 * allowlist aceita sufixo.
 */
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
const { validateQueuedMutationInput } =
  await import("../waiter/offline-queue-schema.ts");

const HOUR = 60 * 60 * 1_000;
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
const persisted = (key) => JSON.parse(localStorageFake.getItem(key) ?? "[]");

test("resposta 5xx nao e falta de rede: a acao falha na hora e nao entra na fila", async () => {
  assert.equal(
    offlineQueue.isNetworkError(new apiStub.ApiError("sem rede", 0, null)),
    true,
  );
  for (const status of [500, 502, 503]) {
    assert.equal(
      offlineQueue.isNetworkError(
        new apiStub.ApiError("servidor", status, null),
      ),
      false,
    );
  }
  const { scope, queueKey } = makeScope("server-5xx");
  apiStub.setReplayImplementation(() => {
    throw new apiStub.ApiError("indisponivel", 503, null);
  });
  await assert.rejects(
    offlineQueue.executeOfflineMutation(
      "token-1",
      scope,
      "waiter.offline.sendOrder",
      sendOrderSpec,
    ),
    (error) => error.status === 503,
  );
  assert.deepEqual(
    persisted(queueKey),
    [],
    "erro de dominio/servidor nunca vira item da fila",
  );
});

for (const [hours, expected] of [
  [13, "stale"],
  [11, "replayed"],
]) {
  test(`intencao de salao com ${hours} h: ${expected === "stale" ? "vai para revisao, nao para a cozinha" : "ainda e reenviada"}`, async () => {
    const { scope, queueKey, deadLetterKey } = makeScope(`age-${hours}`);
    await offlineQueue.enqueueOfflineMutation(
      scope,
      "waiter.offline.sendOrder",
      sendOrderSpec,
    );
    const [entry] = persisted(queueKey);
    localStorageFake.setItem(
      queueKey,
      JSON.stringify([
        {
          ...entry,
          createdAt: new Date(Date.now() - hours * HOUR).toISOString(),
        },
      ]),
    );
    apiStub.resetReplayCalls();
    apiStub.setReplayImplementation(async () => ({
      id: "order-1",
      status: "IN_PREPARATION",
    }));

    await offlineQueue.flushOfflineQueue("token-1", scope);

    assert.deepEqual(persisted(queueKey), []);
    if (expected === "stale") {
      assert.equal(
        apiStub.replayCalls().length,
        0,
        "a comanda de ontem nao imprime hoje",
      );
      assert.deepEqual(
        persisted(deadLetterKey).map((dropped) => dropped.reason),
        ["stale"],
      );
    } else {
      assert.equal(apiStub.replayCalls().length, 1);
      assert.deepEqual(persisted(deadLetterKey), []);
    }
  });
}

test("fila cheia (60) recusa a 61a acao em voz alta e registra o descarte", async () => {
  const { scope, queueKey, deadLetterKey } = makeScope("queue-full");
  for (let index = 0; index < 60; index += 1) {
    await offlineQueue.enqueueOfflineMutation(
      scope,
      "waiter.offline.sendOrder",
      sendOrderSpec,
    );
  }
  await assert.rejects(
    offlineQueue.enqueueOfflineMutation(
      scope,
      "waiter.offline.sendOrder",
      sendOrderSpec,
    ),
    /offline_queue_full/,
  );
  assert.equal(persisted(queueKey).length, 60);
  assert.deepEqual(
    persisted(deadLetterKey).map((dropped) => dropped.reason),
    ["queue_full"],
  );
});

test("a varredura de filas de outro operador so le: a fila dele continua no aparelho", async () => {
  const anterior = makeScope("sweep-anterior");
  const novo = { ...anterior.scope, userId: "waiter-sweep-novo" };
  await offlineQueue.enqueueOfflineMutation(
    anterior.scope,
    "waiter.offline.sendOrder",
    sendOrderSpec,
  );
  const antes = localStorageFake.getItem(anterior.queueKey);

  const relatorio = offlineQueue.orphanOfflineQueues(novo);
  assert.equal(relatorio.items, 1);
  assert.equal(
    localStorageFake.getItem(anterior.queueKey),
    antes,
    "nada apagado nem reescrito",
  );
  assert.equal(
    offlineQueue.orphanOfflineQueues(novo).items,
    1,
    "o aviso continua de pe",
  );
});

test("o adapter do garcom passa pela allowlist dele: dinheiro e rota estranha nunca entram na fila", async () => {
  const { scope, queueKey } = makeScope("allowlist");
  for (const [labelKey, spec] of [
    [
      "waiter.offline.addItem",
      {
        path: "/bills/bill-1/payments",
        method: "POST",
        body: { amountCents: 100 },
      },
    ],
    [
      "waiter.offline.sendOrder",
      {
        path: "/orders/order-1/items",
        method: "POST",
        body: { productId: "p", quantity: 1 },
      },
    ],
    [
      "kds.offline.ready",
      { path: "/kitchen-tickets/t-1/ready", method: "PATCH", body: {} },
    ],
  ]) {
    await assert.rejects(
      async () => offlineQueue.enqueueOfflineMutation(scope, labelKey, spec),
      /offline_queue_operation_not_allowed/,
      `${labelKey} ${spec.path}`,
    );
  }
  assert.deepEqual(persisted(queueKey), []);
});

test("nenhuma rota da allowlist aceita sufixo depois do recurso", () => {
  const operations = [
    [
      "waiter.offline.tableStatus",
      {
        path: "/tables/table-1/status",
        method: "PATCH",
        body: { status: "DIRTY", reason: "Cliente saiu" },
      },
    ],
    [
      "waiter.offline.transferTable",
      {
        path: "/table-sessions/session-1/transfer",
        method: "PATCH",
        body: { toTableId: "table-2", reason: "Mudou" },
      },
    ],
    [
      "waiter.offline.addItem",
      {
        path: "/orders/order-1/items",
        method: "POST",
        body: { productId: "product-1", quantity: 1 },
      },
    ],
    [
      "waiter.offline.sendOrder",
      {
        path: "/orders/order-1/send",
        method: "PATCH",
        body: { note: "Pedido enviado" },
      },
    ],
    [
      "waiter.offline.cancelOrder",
      {
        path: "/orders/order-1/cancel",
        method: "PATCH",
        body: { reason: "Cancelado" },
      },
    ],
    [
      "waiter.offline.cancelItem",
      {
        path: "/orders/order-1/items/item-1/cancel",
        method: "PATCH",
        body: { reason: "Removido" },
      },
    ],
    [
      "waiter.offline.updateItem",
      {
        path: "/orders/order-1/items/item-1",
        method: "PATCH",
        body: { quantity: 2 },
      },
    ],
  ];
  for (const [labelKey, spec] of operations) {
    assert.doesNotThrow(
      () => validateQueuedMutationInput(labelKey, spec),
      labelKey,
    );
    // "x" so onde o fim e uma palavra fixa: depois de um id, "x" e outro id.
    const literalEnd = /\/(?:status|transfer|items|send|cancel)$/.test(
      spec.path,
    );
    for (const suffix of [
      "/extra",
      "/../../users/admin",
      ...(literalEnd ? ["x"] : []),
    ]) {
      assert.throws(
        () =>
          validateQueuedMutationInput(labelKey, {
            ...spec,
            path: `${spec.path}${suffix}`,
          }),
        /offline_queue_operation_not_allowed/,
        `${labelKey} aceitou ${spec.path}${suffix}`,
      );
    }
  }
});
