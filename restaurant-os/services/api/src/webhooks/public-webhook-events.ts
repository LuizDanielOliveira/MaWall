import type { Prisma } from '@prisma/client';

export const PUBLIC_WEBHOOK_EVENT_CATALOG = {
  'order.created': ['orderId', 'tableSessionId', 'status'],
  'order.sent': [
    'orderId',
    'tableSessionId',
    'billId',
    'status',
    'itemsCount',
    'hasProductionItems',
  ],
  'order.cancelled': ['orderId', 'tableSessionId', 'status'],
  'bill.payment_registered': [
    'billId',
    'tableSessionId',
    'method',
    'amountCents',
    'paidCents',
    'totalCents',
    'status',
  ],
  'bill.closed': ['billId', 'tableSessionId', 'status', 'closedAt'],
  'table_session.opened': [
    'tableSessionId',
    'tableId',
    'tableCode',
    'partySize',
  ],
  'table_session.closed': [
    'tableSessionId',
    'tableId',
    'tableCode',
    'postCloseTableStatus',
  ],
} as const;

export type PublicWebhookEventType = keyof typeof PUBLIC_WEBHOOK_EVENT_CATALOG;

export function isPublicWebhookEventType(
  eventType: string,
): eventType is PublicWebhookEventType {
  return Object.hasOwn(PUBLIC_WEBHOOK_EVENT_CATALOG, eventType);
}

export function mapPublicWebhookPayload(input: {
  eventType: string;
  eventVersion: number;
  payload: Prisma.JsonValue;
}): Prisma.InputJsonObject | null {
  if (
    input.eventVersion !== 1 ||
    !isPublicWebhookEventType(input.eventType) ||
    !isObject(input.payload)
  ) {
    return null;
  }
  const output: Record<string, Prisma.InputJsonValue | null> = {};
  for (const key of PUBLIC_WEBHOOK_EVENT_CATALOG[input.eventType]) {
    const value = publicScalar(input.payload[key]);
    if (value !== undefined) output[key] = value;
  }
  return output;
}

function publicScalar(value: Prisma.JsonValue | undefined) {
  if (value === null) return null;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) &&
      Math.abs(value) <= Number.MAX_SAFE_INTEGER
      ? value
      : undefined;
  }
  if (typeof value === 'string') {
    return value.length <= 256 && !hasControlCharacter(value)
      ? value
      : undefined;
  }
  return undefined;
}

function isObject(value: Prisma.JsonValue): value is Prisma.JsonObject {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function hasControlCharacter(value: string) {
  return [...value].some((character) => {
    const code = character.codePointAt(0) ?? 0;
    return code <= 31 || code === 127;
  });
}
