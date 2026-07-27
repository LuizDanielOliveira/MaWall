import assert from "node:assert/strict";
import test from "node:test";
import {
  parsePersistedQueue,
  validatePersistedQueuedMutation,
  validateQueuedMutationInput,
} from "../waiter/offline-queue-schema.ts";

const scope = {
  tenantId: "tenant-1",
  branchId: "branch-1",
  userId: "waiter-1",
};

const allowedOperations = [
  {
    labelKey: "waiter.offline.tableStatus",
    spec: {
      path: "/tables/table-1/status",
      method: "PATCH",
      body: { status: "DIRTY", reason: "Cliente saiu" },
    },
  },
  {
    labelKey: "waiter.offline.transferTable",
    spec: {
      path: "/table-sessions/session-1/transfer",
      method: "PATCH",
      body: { toTableId: "table-2", reason: "Cliente mudou de mesa" },
    },
  },
  {
    labelKey: "waiter.offline.addItem",
    spec: {
      path: "/orders/order-1/items",
      method: "POST",
      body: {
        productId: "product-1",
        quantity: 1,
        notes: "Sem gelo",
        modifiers: [{ modifierId: "modifier-1", quantity: 1 }],
      },
    },
  },
  {
    labelKey: "waiter.offline.sendOrder",
    spec: {
      path: "/orders/order-1/send",
      method: "PATCH",
      body: { note: "Pedido enviado" },
    },
  },
  {
    labelKey: "waiter.offline.cancelOrder",
    spec: {
      path: "/orders/order-1/cancel",
      method: "PATCH",
      body: { reason: "Cancelado antes do envio" },
    },
  },
  {
    labelKey: "waiter.offline.cancelItem",
    spec: {
      path: "/orders/order-1/items/item-1/cancel",
      method: "PATCH",
      body: { reason: "Item removido" },
    },
  },
  {
    labelKey: "waiter.offline.updateItem",
    spec: {
      path: "/orders/order-1/items/item-1",
      method: "PATCH",
      body: { quantity: 2 },
    },
  },
];

function entry(operation, index = 1) {
  return {
    id: `queue-${index}`,
    createdAt: "2026-07-25T12:00:00.000Z",
    labelKey: operation.labelKey,
    spec: operation.spec,
    idempotencyKey: `idempotency-${index}`,
    scope,
  };
}

test("allowlist aceita somente as sete mutações reconciliáveis do garçom", () => {
  for (const operation of allowedOperations) {
    assert.doesNotThrow(() =>
      validateQueuedMutationInput(operation.labelKey, operation.spec),
    );
    assert.equal(validatePersistedQueuedMutation(entry(operation)), true);
  }
});

test("método, caminho, label e corpo adulterados são recusados", () => {
  const addItem = allowedOperations[2];
  const invalidSpecs = [
    { ...addItem.spec, method: "DELETE" },
    { ...addItem.spec, path: "/users/admin/roles" },
    { ...addItem.spec, path: "/orders/../users/items" },
    { ...addItem.spec, body: { productId: "product-1", quantity: -1 } },
    {
      ...addItem.spec,
      body: {
        productId: "product-1",
        quantity: 1,
        modifiers: [{ modifierId: "bad/modifier", quantity: 1 }],
      },
    },
  ];

  for (const spec of invalidSpecs) {
    assert.throws(
      () => validateQueuedMutationInput(addItem.labelKey, spec),
      /offline_queue_operation_not_allowed/,
    );
  }
  assert.throws(
    () => validateQueuedMutationInput("waiter.offline.sendOrder", addItem.spec),
    /offline_queue_operation_not_allowed/,
  );
});

test("parser nunca devolve item malformado para replay e preserva o válido", () => {
  const valid = entry(allowedOperations[0], 1);
  const wrongLabel = {
    ...entry(allowedOperations[2], 2),
    labelKey: "waiter.offline.sendOrder",
  };
  const foreignPath = {
    ...entry(allowedOperations[2], 3),
    spec: {
      path: "/platform/users/admin",
      method: "POST",
      body: {},
    },
  };

  const result = parsePersistedQueue(
    JSON.stringify([null, wrongLabel, valid, foreignPath]),
  );
  assert.deepEqual(result.queue, [valid]);
  assert.equal(result.invalid.length, 3);
  assert.equal(result.invalid[1].context?.operation, "order_add_item");
});

test("JSON quebrado, contêiner errado, duplicatas e overflow são quarentenados", () => {
  assert.deepEqual(parsePersistedQueue("{"), {
    queue: [],
    invalid: [{ code: "invalid_json", context: null }],
  });
  assert.deepEqual(parsePersistedQueue('{"queue":[]}'), {
    queue: [],
    invalid: [{ code: "invalid_container", context: null }],
  });

  const first = entry(allowedOperations[0], 1);
  const duplicate = {
    ...entry(allowedOperations[1], 2),
    idempotencyKey: first.idempotencyKey,
  };
  const duplicates = parsePersistedQueue(JSON.stringify([first, duplicate]));
  assert.deepEqual(duplicates.queue, [first]);
  assert.equal(duplicates.invalid[0].code, "duplicate_entry");

  const oversizedQueue = Array.from({ length: 61 }, (_, index) =>
    entry(allowedOperations[0], index + 1),
  );
  const overflow = parsePersistedQueue(JSON.stringify(oversizedQueue));
  assert.equal(overflow.queue.length, 60);
  assert.equal(overflow.invalid[0].code, "queue_overflow");
});

test("payload excessivo é rejeitado antes do JSON.parse", () => {
  const result = parsePersistedQueue(`["${"x".repeat(512_001)}"]`);
  assert.deepEqual(result, {
    queue: [],
    invalid: [{ code: "payload_too_large", context: null }],
  });
});
