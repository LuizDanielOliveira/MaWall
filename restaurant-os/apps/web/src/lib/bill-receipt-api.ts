import { apiFetch, type Bill, type BillReceiptMethod } from "./api";
import {
  commandIdempotencyKey,
  clearCommandIdempotencyKey,
} from "./payment-intent-idempotency.js";

export type { BillReceiptDeclaration, BillReceiptMethod } from "./api";

export type BillReceiptScope = {
  tenantId: string;
  branchId: string;
  userId: string;
};
type Scope = BillReceiptScope | string;
type SendOptions = { signal?: AbortSignal; beforeSend?: () => boolean };
type Options = SendOptions & { scope: Scope };
export type BillReceiptDeclarationInput = {
  expectedRemainingCents: number;
  method: BillReceiptMethod;
  amountCents: number;
  billSplitId?: string;
  note?: string;
  proofReference?: string;
};
export type ConfirmBillReceiptInput = {
  receiptDeclarationId: string;
  expectedDeclarationVersion: number;
  expectedRemainingCents: number;
  method: BillReceiptMethod;
  amountCents: number;
  billSplitId?: string;
};
export type RejectBillReceiptInput = {
  expectedVersion: number;
  reason: string;
};

const PREFIX = "restaurant-os:bill-receipt:v1:";
function scoped(scope: Scope) {
  if (typeof scope === "string") {
    if (!scope.trim()) throw new Error("RECEIPT_AUTH_SCOPE_REQUIRED");
    return scope;
  }
  if (!scope.tenantId || !scope.branchId || !scope.userId)
    throw new Error("RECEIPT_AUTH_SCOPE_REQUIRED");
  return [scope.tenantId, scope.branchId, scope.userId];
}
function canonical(
  action: string,
  scope: Scope,
  billId: string,
  body: unknown,
) {
  return JSON.stringify([action, scoped(scope), billId, body]);
}
function declarationBody(input: BillReceiptDeclarationInput) {
  return {
    expectedRemainingCents: input.expectedRemainingCents,
    method: input.method,
    amountCents: input.amountCents,
    ...(input.billSplitId ? { billSplitId: input.billSplitId } : {}),
    ...(input.note?.trim() ? { note: input.note.trim() } : {}),
    ...(input.proofReference?.trim()
      ? { proofReference: input.proofReference.trim() }
      : {}),
  };
}
function confirmationBody(input: ConfirmBillReceiptInput) {
  return {
    receiptDeclarationId: input.receiptDeclarationId,
    expectedDeclarationVersion: input.expectedDeclarationVersion,
    expectedRemainingCents: input.expectedRemainingCents,
    method: input.method,
    amountCents: input.amountCents,
    ...(input.billSplitId ? { billSplitId: input.billSplitId } : {}),
  };
}
function rejectionBody(id: string, input: RejectBillReceiptInput) {
  return [
    id,
    { expectedVersion: input.expectedVersion, reason: input.reason.trim() },
  ] as const;
}

// The persisted command UUID is also the declaration intentId. Only its hash
// locator and the random UUID are stored, never amounts, notes or proof text.
// getRandomValues supports secure UUID generation where randomUUID is absent.
function commandCrypto(): Crypto {
  const source = globalThis.crypto;
  if (!source?.getRandomValues)
    throw new Error("RECEIPT_SECURE_RANDOM_UNAVAILABLE");
  return {
    subtle: source.subtle,
    randomUUID: () => {
      if (source.randomUUID) return source.randomUUID();
      const bytes = source.getRandomValues(new Uint8Array(16));
      bytes[6] = (bytes[6] & 15) | 64;
      bytes[8] = (bytes[8] & 63) | 128;
      const hex = Array.from(bytes, (byte) =>
        byte.toString(16).padStart(2, "0"),
      ).join("");
      return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
    },
  } as Crypto;
}
async function keyFor(identity: string) {
  return commandIdempotencyKey(PREFIX, identity, {
    cryptoImpl: commandCrypto(),
  });
}

function assertCurrent(options: SendOptions) {
  if (options.signal?.aborted || options.beforeSend?.() === false)
    throw new DOMException("Receipt authority changed", "AbortError");
}

/** Uncertain outcomes must retain their exact envelope and persisted intent. */
export function isUncertainBillReceiptFailure(failure: unknown): boolean {
  if (!failure || typeof failure !== "object") return true;
  const error = failure as {
    status?: number;
    code?: string;
    kind?: string;
    payload?: unknown;
  };
  if (
    error.kind === "network" ||
    error.kind === "timeout" ||
    error.kind === "malformed" ||
    error.kind === "invalid_response"
  )
    return true;
  const status = error.status;
  if (
    !status ||
    status < 400 ||
    status >= 500 ||
    [408, 425, 429].includes(status)
  )
    return true;
  if (status === 409) {
    // ApiError.code is the transport code (http_409). The server's domain
    // code lives in payload and determines whether the original command is
    // still running or has an unknown outcome.
    const payload = error.payload;
    const serverCode =
      payload && typeof payload === "object" && !Array.isArray(payload)
        ? (payload as { code?: unknown }).code
        : undefined;
    return /IDEMPOTENCY|IN_PROGRESS|RESULT_UNKNOWN|LEASE|REPLAY/i.test(
      typeof serverCode === "string" ? serverCode : (error.code ?? ""),
    );
  }
  return false;
}

/** Import only from lazy waiter/cashier screens; these commands never settle optimistically. */
export async function createBillReceiptDeclaration(
  token: string,
  billId: string,
  input: BillReceiptDeclarationInput,
  scope: BillReceiptScope,
  options: SendOptions = {},
) {
  const body = declarationBody(input);
  const intentId = await keyFor(canonical("declare", scope, billId, body));
  assertCurrent(options);
  const bill = await apiFetch<Bill>(
    `/bills/${encodeURIComponent(billId)}/receipt-declarations`,
    {
      token,
      method: "POST",
      body: { intentId, ...body },
      idempotencyKey: intentId,
      signal: options.signal,
    },
  );
  return { bill, idempotencyKey: intentId, intentId };
}

export async function confirmBillReceipt(
  token: string,
  billId: string,
  input: ConfirmBillReceiptInput,
  options: Options,
) {
  const body = confirmationBody(input);
  const idempotencyKey = await keyFor(
    canonical("confirm", options.scope, billId, body),
  );
  assertCurrent(options);
  const bill = await apiFetch<Bill>(
    `/bills/${encodeURIComponent(billId)}/payments`,
    {
      token,
      method: "POST",
      body,
      idempotencyKey,
      signal: options.signal,
    },
  );
  return { bill, idempotencyKey };
}

export async function rejectBillReceipt(
  token: string,
  billId: string,
  declarationId: string,
  input: RejectBillReceiptInput,
  options: Options,
) {
  const identity = rejectionBody(declarationId, input);
  const idempotencyKey = await keyFor(
    canonical("reject", options.scope, billId, identity),
  );
  assertCurrent(options);
  const bill = await apiFetch<Bill>(
    `/bills/${encodeURIComponent(billId)}/receipt-declarations/${encodeURIComponent(declarationId)}/reject`,
    {
      token,
      method: "POST",
      body: identity[1],
      idempotencyKey,
      signal: options.signal,
    },
  );
  return { bill, idempotencyKey };
}

// Call only after accepting the response for the current authorization/target.
// Timeouts, lost responses, stale screens and aborted requests retain the key.
export function clearBillReceiptDeclarationIntent(
  scope: BillReceiptScope,
  billId: string,
  input: BillReceiptDeclarationInput,
  expectedKey: string,
) {
  return clearCommandIdempotencyKey(
    PREFIX,
    canonical("declare", scope, billId, declarationBody(input)),
    expectedKey,
  );
}
export function clearConfirmBillReceiptIntent(
  scope: Scope,
  billId: string,
  input: ConfirmBillReceiptInput,
  expectedKey: string,
) {
  return clearCommandIdempotencyKey(
    PREFIX,
    canonical("confirm", scope, billId, confirmationBody(input)),
    expectedKey,
  );
}
export function clearRejectBillReceiptIntent(
  scope: Scope,
  billId: string,
  declarationId: string,
  input: RejectBillReceiptInput,
  expectedKey: string,
) {
  return clearCommandIdempotencyKey(
    PREFIX,
    canonical("reject", scope, billId, rejectionBody(declarationId, input)),
    expectedKey,
  );
}
