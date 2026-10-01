import { PUBLIC_READ, publicRequest, ShopError, type PlaceOrderResult, type Quote } from './api.ts';
import type { CustomerSession } from './api-customer.ts';
import { orderResponseV1, quoteResponseV1 } from './public-response-schemas.ts';
import { ENDPOINT_TIMEOUT_MS } from './http-contract.ts';
import { isTableContextRef, isTableToken, parseResolvedTable, tableBodyInFlight, tableSnapshotOf, type ResolvedTableContext, type TableContextRef, type TableReceiptPresence } from './state/table-order.ts';
import { verifyOrderTransaction, type ReplayOrderTransaction } from './state/public-order-transaction.ts';
import { sealCaptchaIntoBody } from './state/turnstile.ts';

const headers = { 'x-public-order-protocol': 'v5' } as const;
type AccountProof = Pick<CustomerSession, 'token' | 'customerContextRef'> | null;
function accountHeaders(context: string | undefined, account?: AccountProof): Record<string, string> {
  if (!context) return {};
  if (!account || account.customerContextRef !== context) throw new ShopError(401, 'Entre novamente na mesma conta para recuperar este pedido.', null, 'validation', 'CUSTOMER_SESSION_REQUIRED');
  return { Authorization: `Bearer ${account.token}` };
}
const tableSchema = { id: 'publicTable.resolve.v5', parse: parseResolvedTable };
export function parseTableReceipt(value: unknown): TableReceiptPresence {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('tableReceipt:object');
  const row = value as Record<string, unknown>;
  if (row.state === 'IN_PROGRESS' || row.state === 'ABSENT') {
    if (Object.keys(row).length !== 1) throw new TypeError('tableReceipt:keys');
    return row as TableReceiptPresence;
  }
  if (row.state !== 'COMPLETED' || Object.keys(row).sort().join(',') !== 'receipt,state' || !row.receipt || typeof row.receipt !== 'object' || Array.isArray(row.receipt)) throw new TypeError('tableReceipt:completed');
  const receipt = row.receipt as Record<string, unknown>;
  if (!['status,totalCents,trackingToken', 'scheduledFor,status,totalCents,trackingToken'].includes(Object.keys(receipt).sort().join(','))) throw new TypeError('tableReceipt:receiptKeys');
  const parsed = orderResponseV1.parse(receipt);
  if (parsed.totalCents <= 0) throw new TypeError('tableReceipt:total');
  return { state: 'COMPLETED', receipt: parsed };
}
const receiptSchema = { id: 'publicTable.receipt.v5', parse: parseTableReceipt };

/** Explicit TABLE transport; no provider, journal transition or implicit guest fallback. */
export const apiOrderContext = {
  resolveTable(slug: string, token: string, signal?: AbortSignal): Promise<ResolvedTableContext> {
    if (!isTableToken(token)) return Promise.reject(new TypeError('table:proof'));
    return publicRequest(`/s/${encodeURIComponent(slug)}/table/${encodeURIComponent(token)}`, { headers, cache: 'no-store' }, { ...PUBLIC_READ, signal, schema: tableSchema });
  },
  quoteTable(slug: string, input: { subtotalCents: number; cartSession?: string; items?: Array<{ productId: string; quantity: number }> }, signal?: AbortSignal, account?: AccountProof): Promise<Quote> {
    return publicRequest(`/s/${encodeURIComponent(slug)}/quote`, { method: 'POST', headers: { ...headers, ...accountHeaders(account?.customerContextRef, account) }, body: JSON.stringify({ orderProtocol: 'v5', fulfillment: 'TABLE', subtotalCents: input.subtotalCents, ...(input.items ? { items: input.items } : {}), ...(input.cartSession !== undefined ? { cartSession: input.cartSession } : {}), ...(account ? { customerContextRef: account.customerContextRef } : {}) }) }, { retry: false, signal, timeoutMs: ENDPOINT_TIMEOUT_MS.command, schema: quoteResponseV1 });
  },
  async placeTableSnapshot(slug: string, transaction: ReplayOrderTransaction, proof: { token: string; contextRef: TableContextRef }, captchaToken?: string | null, account?: AccountProof): Promise<PlaceOrderResult> {
    if (transaction.outcome.attempts < 1) throw new TypeError('table:attempt-not-durable');
    if (!(await verifyOrderTransaction(transaction))) throw new TypeError('table:journal');
    const body = sealCaptchaIntoBody(tableBodyInFlight(transaction, proof.token, proof.contextRef), captchaToken);
    const auth = accountHeaders(tableSnapshotOf(transaction.snapshot, transaction.id)?.customerContextRef, account);
    return publicRequest(`/s/${encodeURIComponent(slug)}/orders`, { method: 'POST', headers: { ...headers, ...auth, 'Idempotency-Key': transaction.key }, body }, { retry: false, timeoutMs: ENDPOINT_TIMEOUT_MS.command, schema: orderResponseV1 });
  },
  /** Read-only admission/presence; this method cannot replay create or online payment. */
  async receipt(slug: string, transaction: ReplayOrderTransaction, proof: { token: string; contextRef: TableContextRef }, signal?: AbortSignal, account?: AccountProof): Promise<TableReceiptPresence> {
    if (!(await verifyOrderTransaction(transaction))) throw new TypeError('table:journal');
    const payload = tableSnapshotOf(transaction.snapshot, transaction.id);
    if (!payload || !isTableContextRef(proof.contextRef) || payload.tableContextRef !== proof.contextRef || !isTableToken(proof.token)) throw new TypeError('table:proof');
    return publicRequest(`/s/${encodeURIComponent(slug)}/orders/receipt`, { method: 'POST', headers: { ...headers, ...accountHeaders(payload.customerContextRef, account) }, cache: 'no-store', body: JSON.stringify({ orderProtocol: 'v5', clientRequestId: transaction.id, tableContextRef: payload.tableContextRef, tableToken: proof.token, ...(payload.customerContextRef ? { customerContextRef: payload.customerContextRef } : {}) }) }, { retry: false, signal, schema: receiptSchema });
  },
};
