import {
  createOfflineAllowlist,
  hasOnlyKeys,
  isRecord,
  isSafeId,
  isSafeText,
  isPositiveQuantity,
  type InvalidPersistedMutation as SharedInvalidPersistedMutation,
  type OfflineSyncScope,
  type ParsedPersistedQueue as SharedParsedPersistedQueue,
  type PersistedQueuedMutation as SharedPersistedQueuedMutation,
  type SafeOperationContext,
} from "@restaurant-os/offline-sync";
import type { QueuedMutationSpec } from "../lib/api";

/**
 * Allowlist offline do WAITER sobre o kernel compartilhado
 * (@restaurant-os/offline-sync). Somente as mutacoes que o modo garcom sabe
 * reconciliar: o caminho e ancorado e os corpos sao validados por operacao;
 * assim um item adulterado no localStorage nao vira um fetch arbitrario com
 * a sessao ativa. Dinheiro/fiscal/fechamento ficam FORA por construcao.
 */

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

type OfflineMutationResource =
  "table" | "table_session" | "order" | "order_item";

export type SafeMutationContext = SafeOperationContext<
  OfflineMutationOperation,
  OfflineMutationResource
>;

export type PersistedOfflineQueueScope = OfflineSyncScope;

export type PersistedQueuedMutation = SharedPersistedQueuedMutation;

export type InvalidPersistedMutation = SharedInvalidPersistedMutation<
  OfflineMutationOperation,
  OfflineMutationResource
>;

export type ParsedPersistedQueue = SharedParsedPersistedQueue<
  OfflineMutationOperation,
  OfflineMutationResource
>;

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

export const waiterOfflineAllowlist = createOfflineAllowlist<
  OfflineMutationOperation,
  OfflineMutationResource
>([
  {
    operation: "table_status",
    labelKey: "waiter.offline.tableStatus",
    resource: "table",
    method: "PATCH",
    path: /^\/tables\/[A-Za-z0-9][A-Za-z0-9_-]{0,127}\/status$/,
    isValidBody: (body) =>
      isRecord(body) &&
      hasOnlyKeys(body, ["status", "reason"]) &&
      typeof body.status === "string" &&
      TABLE_STATUSES.has(body.status) &&
      isSafeText(body.reason),
  },
  {
    operation: "table_transfer",
    labelKey: "waiter.offline.transferTable",
    resource: "table_session",
    method: "PATCH",
    path: /^\/table-sessions\/[A-Za-z0-9][A-Za-z0-9_-]{0,127}\/transfer$/,
    isValidBody: (body) =>
      isRecord(body) &&
      hasOnlyKeys(body, ["toTableId", "reason"]) &&
      isSafeId(body.toTableId) &&
      isSafeText(body.reason),
  },
  {
    operation: "order_add_item",
    labelKey: "waiter.offline.addItem",
    resource: "order",
    method: "POST",
    path: /^\/orders\/[A-Za-z0-9][A-Za-z0-9_-]{0,127}\/items$/,
    isValidBody: isValidAddItemBody,
  },
  {
    operation: "order_send",
    labelKey: "waiter.offline.sendOrder",
    resource: "order",
    method: "PATCH",
    path: /^\/orders\/[A-Za-z0-9][A-Za-z0-9_-]{0,127}\/send$/,
    isValidBody: (body) => isValidReasonBody(body, "note"),
  },
  {
    operation: "order_cancel",
    labelKey: "waiter.offline.cancelOrder",
    resource: "order",
    method: "PATCH",
    path: /^\/orders\/[A-Za-z0-9][A-Za-z0-9_-]{0,127}\/cancel$/,
    isValidBody: (body) => isValidReasonBody(body, "reason"),
  },
  {
    operation: "order_item_cancel",
    labelKey: "waiter.offline.cancelItem",
    resource: "order_item",
    method: "PATCH",
    path: /^\/orders\/[A-Za-z0-9][A-Za-z0-9_-]{0,127}\/items\/[A-Za-z0-9][A-Za-z0-9_-]{0,127}\/cancel$/,
    isValidBody: (body) => isValidReasonBody(body, "reason"),
  },
  {
    operation: "order_item_update",
    labelKey: "waiter.offline.updateItem",
    resource: "order_item",
    method: "PATCH",
    path: /^\/orders\/[A-Za-z0-9][A-Za-z0-9_-]{0,127}\/items\/[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/,
    isValidBody: (body) =>
      isRecord(body) &&
      hasOnlyKeys(body, ["quantity"]) &&
      isPositiveQuantity(body.quantity),
  },
]);

export function classifyAllowedQueuedMutationSpec(value: unknown): {
  operation: OfflineMutationOperation;
  context: SafeMutationContext;
} | null {
  return waiterOfflineAllowlist.classify(value);
}

export function safeMutationContext(
  value: unknown,
): SafeMutationContext | null {
  return waiterOfflineAllowlist.safeContext(value);
}

export function isSafeMutationContext(
  value: unknown,
): value is SafeMutationContext {
  return waiterOfflineAllowlist.isSafeContext(value);
}

export function validateQueuedMutationInput(
  labelKey: string,
  spec: QueuedMutationSpec,
): SafeMutationContext {
  return waiterOfflineAllowlist.validateInput(labelKey, spec);
}

export function validatePersistedQueuedMutation(
  value: unknown,
): value is PersistedQueuedMutation {
  return waiterOfflineAllowlist.validatePersisted(value);
}

export function parsePersistedQueue(raw: string): ParsedPersistedQueue {
  return waiterOfflineAllowlist.parsePersistedQueue(raw);
}
