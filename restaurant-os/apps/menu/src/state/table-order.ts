import { ShopError, type PaymentIntent, type PlaceOrderPayload, type PlaceOrderResult } from '../api.ts';
import { intentsFor, type PaymentPolicy } from './online-payment.ts';
import { createOrderTransaction, type ReplayOrderTransaction } from './public-order-transaction.ts';
import { isCustomerContextRef } from './customer-context.ts';

export const TABLE_ORDER_PROTOCOL = 'v5' as const;
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';
const UUID_SHAPE = new RegExp(`^${UUID}$`, 'i');
const CONTEXT_SHAPE = new RegExp(`^table:v1:${UUID}:${UUID}$`, 'i');
const QR_SHAPE = /^[A-Za-z0-9_-]{16,128}$/;
export type TableContextRef = `table:v1:${string}:${string}`;
export type TableIntent = Extract<PaymentIntent, 'CASH_ON_DELIVERY' | 'CARD_ON_DELIVERY' | 'PIX_ON_DELIVERY' | 'VOUCHER_ON_DELIVERY'>;
export type ResolvedTableContext = { tableLabel: string; sessionOpen: boolean; tableContextRef: TableContextRef | null };
export type TableOrderDraft = Pick<PlaceOrderPayload, 'customerName' | 'customerPhone' | 'items' | 'note' | 'cashTenderedCents' | 'paymentIntentNote' | 'website' | 'elapsedMs' | 'privacyNoticeVersion' | 'privacyNoticePresentedVersion' | 'customerContextRef'> & { paymentIntent: TableIntent };
export type TableOrderSnapshot = TableOrderDraft & { clientRequestId: string; fulfillment: 'TABLE'; orderProtocol: 'v5'; tableContextRef: TableContextRef };
export type TableReceiptPresence = { state: 'IN_PROGRESS' | 'ABSENT' } | { state: 'COMPLETED'; receipt: Pick<PlaceOrderResult, 'trackingToken' | 'status' | 'totalCents' | 'scheduledFor'> };

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('table:object');
  return value as Record<string, unknown>;
}
export function isTableContextRef(value: unknown): value is TableContextRef { return typeof value === 'string' && CONTEXT_SHAPE.test(value); }
export function isTableToken(value: unknown): value is string { return typeof value === 'string' && QR_SHAPE.test(value); }
export function isTableIntent(value: unknown): value is TableIntent {
  return value === 'CASH_ON_DELIVERY' || value === 'CARD_ON_DELIVERY' || value === 'PIX_ON_DELIVERY' || value === 'VOUCHER_ON_DELIVERY';
}
/** Filter the existing policy; never replace its prepayment/availability decision. */
export function tableIntentsFor(policy: PaymentPolicy): TableIntent[] { return intentsFor(policy).filter(isTableIntent); }

export function parseResolvedTable(value: unknown): ResolvedTableContext {
  const row = object(value);
  if (Object.keys(row).sort().join(',') !== 'sessionOpen,tableContextRef,tableLabel' ||
      typeof row.tableLabel !== 'string' || !row.tableLabel.trim() || row.tableLabel.length > 120 ||
      typeof row.sessionOpen !== 'boolean' ||
      row.tableContextRef !== null && !isTableContextRef(row.tableContextRef) ||
      row.sessionOpen !== (row.tableContextRef !== null)) throw new TypeError('table:resolve');
  return row as ResolvedTableContext;
}

const SNAPSHOT_KEYS = new Set(['clientRequestId', 'fulfillment', 'orderProtocol', 'tableContextRef', 'customerContextRef', 'customerName', 'customerPhone', 'items', 'paymentIntent', 'note', 'cashTenderedCents', 'paymentIntentNote', 'website', 'elapsedMs', 'privacyNoticeVersion', 'privacyNoticePresentedVersion']);
/** Marker inspection does not authorize; malformed v5 is never a legacy fallback. */
export function tableSnapshotOf(snapshot: string, expectedId?: string): TableOrderSnapshot | null {
  const row = object(JSON.parse(snapshot));
  if (row.orderProtocol === undefined && row.fulfillment !== 'TABLE' && row.tableContextRef === undefined) return null;
  if (row.orderProtocol === 'v5' && (row.fulfillment === 'PICKUP' || row.fulfillment === 'DELIVERY') && row.tableContextRef === undefined && isCustomerContextRef(row.customerContextRef)) return null;
  if (row.orderProtocol !== TABLE_ORDER_PROTOCOL || row.fulfillment !== 'TABLE' ||
      Object.keys(row).some((key) => !SNAPSHOT_KEYS.has(key)) || !isTableContextRef(row.tableContextRef) ||
      row.customerContextRef !== undefined && !isCustomerContextRef(row.customerContextRef) ||
      typeof row.clientRequestId !== 'string' || !UUID_SHAPE.test(row.clientRequestId) || expectedId !== undefined && row.clientRequestId !== expectedId ||
      typeof row.customerName !== 'string' || row.customerName.length > 80 || typeof row.customerPhone !== 'string' || row.customerPhone.length > 24 ||
      !Array.isArray(row.items) || row.items.length < 1 || row.items.length > 50 || !isTableIntent(row.paymentIntent) ||
      typeof row.elapsedMs !== 'number' || !Number.isSafeInteger(row.elapsedMs) || row.elapsedMs < 0 ||
      row.note !== undefined && (typeof row.note !== 'string' || row.note.length > 400) ||
      row.paymentIntentNote !== undefined && (typeof row.paymentIntentNote !== 'string' || row.paymentIntentNote.length > 140) ||
      row.cashTenderedCents !== undefined && row.cashTenderedCents !== null && (typeof row.cashTenderedCents !== 'number' || !Number.isSafeInteger(row.cashTenderedCents) || row.cashTenderedCents < 1) ||
      row.website !== undefined && row.website !== '' ||
      row.privacyNoticeVersion !== undefined && row.privacyNoticeVersion !== null && (typeof row.privacyNoticeVersion !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(row.privacyNoticeVersion)) ||
      row.privacyNoticePresentedVersion !== undefined && (typeof row.privacyNoticePresentedVersion !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(row.privacyNoticePresentedVersion))) throw new TypeError('table:snapshot');
  return row as TableOrderSnapshot;
}

/** Persist only an explicit allowlist; transient QR cannot sneak in by structural typing. */
export async function prepareTableOrder(draft: TableOrderDraft, ref: TableContextRef, id: string, now?: number): Promise<ReplayOrderTransaction> {
  if (!isTableContextRef(ref)) throw new TypeError('table:context');
  const transaction = await createOrderTransaction((clientRequestId) => ({
    clientRequestId, orderProtocol: TABLE_ORDER_PROTOCOL, tableContextRef: ref, fulfillment: 'TABLE',
    customerName: draft.customerName, customerPhone: draft.customerPhone,
    ...(draft.customerContextRef !== undefined ? { customerContextRef: draft.customerContextRef } : {}),
    items: draft.items.map(item=>({productId:item.productId,quantity:item.quantity,
      ...(item.note!==undefined?{note:item.note}:{}),
      ...(item.modifiers!==undefined?{modifiers:item.modifiers.map(choice=>({modifierId:choice.modifierId,quantity:choice.quantity}))}:{}),
    })),
    paymentIntent: draft.paymentIntent, elapsedMs: draft.elapsedMs,
    ...(draft.note !== undefined ? { note: draft.note } : {}),
    ...(draft.cashTenderedCents !== undefined ? { cashTenderedCents: draft.cashTenderedCents } : {}),
    ...(draft.paymentIntentNote !== undefined ? { paymentIntentNote: draft.paymentIntentNote } : {}),
    ...(draft.website !== undefined ? { website: draft.website } : {}),
    ...(draft.privacyNoticeVersion !== undefined ? { privacyNoticeVersion: draft.privacyNoticeVersion } : {}),
    ...(draft.privacyNoticePresentedVersion !== undefined ? { privacyNoticePresentedVersion: draft.privacyNoticePresentedVersion } : {}),
  }), { id, now });
  tableSnapshotOf(transaction.snapshot, id);
  return transaction;
}

/** Append only the ephemeral proof; all durable canonical bytes stay untouched. */
export function tableBodyInFlight(transaction: ReplayOrderTransaction, token: string, currentRef: TableContextRef): string {
  const payload = tableSnapshotOf(transaction.snapshot, transaction.id);
  if (!payload || payload.tableContextRef !== currentRef || transaction.key !== transaction.id || !isTableToken(token) || !transaction.snapshot.endsWith('}')) throw new TypeError('table:proof');
  return `${transaction.snapshot.slice(0, -1)},"tableToken":${JSON.stringify(token)}}`;
}

// Only explicitly named initial admission refusals are known to precede writes.
const INITIAL_REFUSALS = new Set(['PUBLIC_TABLE_NOT_FOUND', 'PUBLIC_TABLE_CLOSED', 'PUBLIC_TABLE_SESSION_CHANGED', 'PUBLIC_FULFILLMENT_UNAVAILABLE', 'PUBLIC_ORDER_CONTEXT_REQUIRED', 'PUBLIC_PAYMENT_METHOD_UNAVAILABLE', 'PUBLIC_ORDER_SCHEDULE_REFUSED', 'PUBLIC_STORE_CLOSED', 'PUBLIC_ORDER_ITEM_UNAVAILABLE', 'PUBLIC_ORDER_BELOW_MINIMUM', 'PUBLIC_ORDER_ABOVE_MAXIMUM', 'PUBLIC_COUPON_UNAVAILABLE']);
export function tableFailureDisposition(before: ReplayOrderTransaction, caught: unknown): 'unknown' | 'rejected' {
  if (before.outcome.state === 'unknown' || before.outcome.attempts > 0) return 'unknown';
  return caught instanceof ShopError && caught.status >= 400 && caught.status < 500 && caught.kind !== 'malformed' && caught.kind !== 'network' && caught.kind !== 'timeout' && INITIAL_REFUSALS.has(caught.code) ? 'rejected' : 'unknown';
}
