import type { QueuedMutationSpec } from "../lib/api";

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const MAX_TEXT_LENGTH = 500;
const MAX_QUEUE_ITEMS = 60;
const MAX_PERSISTED_BYTES = 512_000;

const TABLE_STATUSES = new Set([
  "AVAILABLE",
  "OCCUPIED",
  "WAITING_SERVICE",
  "ORDER_IN_PROGRESS",
  "WAITING_PAYMENT",
  "DIRTY",
  "BLOCKED",
]);

export type OfflineMutationOperation =
  | "table_status"
  | "table_transfer"
  | "order_add_item"
  | "order_send"
  | "order_cancel"
  | "order_item_cancel"
  | "order_item_update";

export type SafeMutationContext = {
  operation: OfflineMutationOperation;
  resource: "table" | "table_session" | "order" | "order_item";
};

export type PersistedOfflineQueueScope = {
  tenantId: string;
  branchId: string | null;
  userId: string;
};

export type PersistedQueuedMutation = {
  id: string;
  createdAt: string;
  labelKey: string;
  spec: QueuedMutationSpec;
  idempotencyKey: string;
  scope: PersistedOfflineQueueScope;
};

export type InvalidPersistedMutation = {
  code:
    | "invalid_json"
    | "invalid_container"
    | "invalid_entry"
    | "duplicate_entry"
    | "queue_overflow"
    | "payload_too_large";
  context: SafeMutationContext | null;
};

export type ParsedPersistedQueue = {
  queue: PersistedQueuedMutation[];
  invalid: InvalidPersistedMutation[];
};

const OPERATION_LABELS: Record<OfflineMutationOperation, string> = {
  table_status: "waiter.offline.tableStatus",
  table_transfer: "waiter.offline.transferTable",
  order_add_item: "waiter.offline.addItem",
  order_send: "waiter.offline.sendOrder",
  order_cancel: "waiter.offline.cancelOrder",
  order_item_cancel: "waiter.offline.cancelItem",
  order_item_update: "waiter.offline.updateItem",
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype ||
      Object.getPrototypeOf(value) === null)
  );
}

function hasOnlyKeys(
  value: Record<string, unknown>,
  keys: readonly string[],
): boolean {
  const allowed = new Set(keys);
  return Object.keys(value).every((key) => allowed.has(key));
}

function isSafeId(value: unknown): value is string {
  return typeof value === "string" && SAFE_ID.test(value);
}

function isSafeText(
  value: unknown,
  options: { nullable?: boolean; optional?: boolean } = {},
): boolean {
  if (value === undefined) return options.optional === true;
  if (value === null) return options.nullable === true;
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    value.length <= MAX_TEXT_LENGTH
  );
}

function isPositiveQuantity(value: unknown): value is number {
  return Number.isSafeInteger(value) && Number(value) > 0;
}

function isValidScope(value: unknown): value is PersistedOfflineQueueScope {
  if (!isRecord(value)) return false;
  if (!hasOnlyKeys(value, ["tenantId", "branchId", "userId"])) return false;
  return (
    isSafeText(value.tenantId) &&
    (value.branchId === null || isSafeText(value.branchId)) &&
    isSafeText(value.userId)
  );
}

function isValidModifier(value: unknown): boolean {
  if (!isRecord(value)) return false;
  if (!hasOnlyKeys(value, ["modifierId", "quantity"])) return false;
  return (
    isSafeId(value.modifierId) &&
    (value.quantity === undefined || isPositiveQuantity(value.quantity))
  );
}

function isValidAddItemBody(value: unknown): boolean {
  if (!isRecord(value)) return false;
  if (
    !hasOnlyKeys(value, ["productId", "quantity", "notes", "modifiers"]) ||
    !isSafeId(value.productId) ||
    !isPositiveQuantity(value.quantity) ||
    !isSafeText(value.notes, { optional: true })
  ) {
    return false;
  }
  return (
    value.modifiers === undefined ||
    (Array.isArray(value.modifiers) &&
      value.modifiers.length <= 50 &&
      value.modifiers.every(isValidModifier))
  );
}

function isValidReasonBody(value: unknown, field: "note" | "reason"): boolean {
  return (
    isRecord(value) && hasOnlyKeys(value, [field]) && isSafeText(value[field])
  );
}

type ClassifiedSpec = {
  operation: OfflineMutationOperation;
  context: SafeMutationContext;
};

/**
 * Classifica somente as mutacoes que o modo garcom sabe reconciliar.
 * O caminho e ancorado e os corpos sao validados por operacao; assim um item
 * adulterado no localStorage nao vira um fetch arbitrario com a sessao ativa.
 */
export function classifyAllowedQueuedMutationSpec(
  value: unknown,
): ClassifiedSpec | null {
  if (
    !isRecord(value) ||
    !hasOnlyKeys(value, ["path", "method", "body"]) ||
    typeof value.path !== "string" ||
    (value.method !== "POST" && value.method !== "PATCH")
  ) {
    return null;
  }

  const tableStatus = value.path.match(
    /^\/tables\/([A-Za-z0-9][A-Za-z0-9_-]{0,127})\/status$/,
  );
  if (
    tableStatus &&
    value.method === "PATCH" &&
    isRecord(value.body) &&
    hasOnlyKeys(value.body, ["status", "reason"]) &&
    typeof value.body.status === "string" &&
    TABLE_STATUSES.has(value.body.status) &&
    isSafeText(value.body.reason)
  ) {
    return {
      operation: "table_status",
      context: { operation: "table_status", resource: "table" },
    };
  }

  const tableTransfer = value.path.match(
    /^\/table-sessions\/([A-Za-z0-9][A-Za-z0-9_-]{0,127})\/transfer$/,
  );
  if (
    tableTransfer &&
    value.method === "PATCH" &&
    isRecord(value.body) &&
    hasOnlyKeys(value.body, ["toTableId", "reason"]) &&
    isSafeId(value.body.toTableId) &&
    isSafeText(value.body.reason)
  ) {
    return {
      operation: "table_transfer",
      context: { operation: "table_transfer", resource: "table_session" },
    };
  }

  const addItem = value.path.match(
    /^\/orders\/([A-Za-z0-9][A-Za-z0-9_-]{0,127})\/items$/,
  );
  if (addItem && value.method === "POST" && isValidAddItemBody(value.body)) {
    return {
      operation: "order_add_item",
      context: { operation: "order_add_item", resource: "order" },
    };
  }

  const sendOrder = value.path.match(
    /^\/orders\/([A-Za-z0-9][A-Za-z0-9_-]{0,127})\/send$/,
  );
  if (
    sendOrder &&
    value.method === "PATCH" &&
    isValidReasonBody(value.body, "note")
  ) {
    return {
      operation: "order_send",
      context: { operation: "order_send", resource: "order" },
    };
  }

  const cancelOrder = value.path.match(
    /^\/orders\/([A-Za-z0-9][A-Za-z0-9_-]{0,127})\/cancel$/,
  );
  if (
    cancelOrder &&
    value.method === "PATCH" &&
    isValidReasonBody(value.body, "reason")
  ) {
    return {
      operation: "order_cancel",
      context: { operation: "order_cancel", resource: "order" },
    };
  }

  const cancelItem = value.path.match(
    /^\/orders\/([A-Za-z0-9][A-Za-z0-9_-]{0,127})\/items\/([A-Za-z0-9][A-Za-z0-9_-]{0,127})\/cancel$/,
  );
  if (
    cancelItem &&
    value.method === "PATCH" &&
    isValidReasonBody(value.body, "reason")
  ) {
    return {
      operation: "order_item_cancel",
      context: { operation: "order_item_cancel", resource: "order_item" },
    };
  }

  const updateItem = value.path.match(
    /^\/orders\/([A-Za-z0-9][A-Za-z0-9_-]{0,127})\/items\/([A-Za-z0-9][A-Za-z0-9_-]{0,127})$/,
  );
  if (
    updateItem &&
    value.method === "PATCH" &&
    isRecord(value.body) &&
    hasOnlyKeys(value.body, ["quantity"]) &&
    isPositiveQuantity(value.body.quantity)
  ) {
    return {
      operation: "order_item_update",
      context: { operation: "order_item_update", resource: "order_item" },
    };
  }

  return null;
}

export function safeMutationContext(
  value: unknown,
): SafeMutationContext | null {
  return classifyAllowedQueuedMutationSpec(value)?.context ?? null;
}

export function isSafeMutationContext(
  value: unknown,
): value is SafeMutationContext {
  if (!isRecord(value) || !hasOnlyKeys(value, ["operation", "resource"])) {
    return false;
  }
  const expectedResource: Record<
    OfflineMutationOperation,
    SafeMutationContext["resource"]
  > = {
    table_status: "table",
    table_transfer: "table_session",
    order_add_item: "order",
    order_send: "order",
    order_cancel: "order",
    order_item_cancel: "order_item",
    order_item_update: "order_item",
  };
  return (
    typeof value.operation === "string" &&
    value.operation in expectedResource &&
    expectedResource[value.operation as OfflineMutationOperation] ===
      value.resource
  );
}

export function validateQueuedMutationInput(
  labelKey: string,
  spec: QueuedMutationSpec,
): SafeMutationContext {
  const classification = classifyAllowedQueuedMutationSpec(spec);
  if (
    !classification ||
    OPERATION_LABELS[classification.operation] !== labelKey
  ) {
    throw new Error("offline_queue_operation_not_allowed");
  }
  return classification.context;
}

export function validatePersistedQueuedMutation(
  value: unknown,
): value is PersistedQueuedMutation {
  if (!isRecord(value)) return false;
  if (
    !hasOnlyKeys(value, [
      "id",
      "createdAt",
      "labelKey",
      "spec",
      "idempotencyKey",
      "scope",
    ]) ||
    !isSafeId(value.id) ||
    !isSafeId(value.idempotencyKey) ||
    !isValidScope(value.scope) ||
    typeof value.labelKey !== "string"
  ) {
    return false;
  }

  const createdAt =
    typeof value.createdAt === "string" ? Date.parse(value.createdAt) : NaN;
  if (
    typeof value.createdAt !== "string" ||
    value.createdAt.length > 100 ||
    !Number.isFinite(createdAt)
  ) {
    return false;
  }

  const classification = classifyAllowedQueuedMutationSpec(value.spec);
  return Boolean(
    classification &&
    OPERATION_LABELS[classification.operation] === value.labelKey,
  );
}

export function parsePersistedQueue(raw: string): ParsedPersistedQueue {
  if (raw.length > MAX_PERSISTED_BYTES) {
    return {
      queue: [],
      invalid: [{ code: "payload_too_large", context: null }],
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {
      queue: [],
      invalid: [{ code: "invalid_json", context: null }],
    };
  }

  if (!Array.isArray(parsed)) {
    return {
      queue: [],
      invalid: [{ code: "invalid_container", context: null }],
    };
  }

  const queue: PersistedQueuedMutation[] = [];
  const invalid: InvalidPersistedMutation[] = [];
  const seenIds = new Set<string>();
  const seenIdempotencyKeys = new Set<string>();

  parsed.forEach((entry, index) => {
    if (index >= MAX_QUEUE_ITEMS) {
      invalid.push({
        code: "queue_overflow",
        context: isRecord(entry) ? safeMutationContext(entry.spec) : null,
      });
      return;
    }
    if (validatePersistedQueuedMutation(entry)) {
      if (
        seenIds.has(entry.id) ||
        seenIdempotencyKeys.has(entry.idempotencyKey)
      ) {
        invalid.push({
          code: "duplicate_entry",
          context: safeMutationContext(entry.spec),
        });
        return;
      }
      seenIds.add(entry.id);
      seenIdempotencyKeys.add(entry.idempotencyKey);
      queue.push(entry);
      return;
    }
    invalid.push({
      code: "invalid_entry",
      context: isRecord(entry) ? safeMutationContext(entry.spec) : null,
    });
  });

  return { queue, invalid };
}
