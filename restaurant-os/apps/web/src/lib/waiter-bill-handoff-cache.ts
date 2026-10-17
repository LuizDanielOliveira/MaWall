import type { Query, QueryClient } from "@tanstack/react-query";
import { ApiError, type Bill } from "./api";

type HandoffTarget = {
  billId: string;
  sessionId: string;
  tenantId: string;
  branchId: string;
  sessionQuery: Query | undefined;
  billQuery: Query | undefined;
};

export function captureWaiterHandoffTarget(
  client: QueryClient,
  bill: Bill,
  sessionId: string,
): HandoffTarget {
  return {
    billId: bill.id,
    sessionId,
    tenantId: bill.tenantId,
    branchId: bill.branchId,
    sessionQuery: client
      .getQueryCache()
      .find({ queryKey: ["bill", "session", sessionId], exact: true }),
    billQuery: client
      .getQueryCache()
      .find({ queryKey: ["bill", bill.id], exact: true }),
  };
}

function denied(query: Query) {
  const error = query.state.error;
  return (
    error instanceof ApiError && (error.status === 401 || error.status === 403)
  );
}

function receiptCanReplace(current: Bill | undefined, receipt: Bill) {
  if (!current) return true;
  if (
    current.id !== receipt.id ||
    current.tenantId !== receipt.tenantId ||
    current.branchId !== receipt.branchId
  )
    return false;
  // Sending the bill cannot undo cashier payment, cancellation or completion.
  if (!["OPEN", "PAYMENT_REQUESTED"].includes(current.status)) return false;
  const currentTime = Date.parse(current.updatedAt);
  const receiptTime = Date.parse(receipt.updatedAt);
  if (
    Number.isFinite(currentTime) &&
    Number.isFinite(receiptTime) &&
    currentTime > receiptTime
  )
    return false;
  return current.paidCents <= receipt.paidCents;
}

/** Never recreate a removed/forbidden query or replace newer cashier state. */
export function applyWaiterHandoffReceipt(
  client: QueryClient,
  target: HandoffTarget,
  receipt: Bill,
) {
  const key = ["bill", "session", target.sessionId];
  const active = client.getQueryCache().find({ queryKey: key, exact: true });
  if (!active || active !== target.sessionQuery || denied(active)) return false;
  if (
    receipt.id !== target.billId ||
    receipt.tableSessionId !== target.sessionId ||
    receipt.tenantId !== target.tenantId ||
    receipt.branchId !== target.branchId
  )
    return false;

  const apply = (query: Query) => {
    const current = query.state.data as Bill | undefined;
    // Do not revert on cancellation: a cashier receipt may already have arrived.
    void client.cancelQueries(
      { queryKey: query.queryKey, exact: true },
      { revert: false },
    );
    if (receiptCanReplace(current, receipt))
      client.setQueryData(query.queryKey, receipt);
  };
  apply(active);
  const detail = client
    .getQueryCache()
    .find({ queryKey: ["bill", target.billId], exact: true });
  if (detail && detail === target.billQuery && !denied(detail)) apply(detail);
  return true;
}
