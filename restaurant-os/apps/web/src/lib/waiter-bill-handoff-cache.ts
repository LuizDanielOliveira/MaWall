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

export function isWaiterHandoffTargetActive(
  client: QueryClient,
  target: HandoffTarget,
) {
  const active = client.getQueryCache().find({
    queryKey: ["bill", "session", target.sessionId],
    exact: true,
  });
  return Boolean(active && active === target.sessionQuery && !denied(active));
}

function receiptCanReplace(
  current: Bill | undefined,
  receipt: Bill,
  declaration: boolean,
) {
  if (!current) return true;
  if (
    current.id !== receipt.id ||
    current.tenantId !== receipt.tenantId ||
    current.branchId !== receipt.branchId
  )
    return false;
  // Sending the bill cannot undo cashier payment, cancellation or completion.
  const states = declaration
    ? ["OPEN", "PAYMENT_REQUESTED", "PARTIALLY_PAID"]
    : ["OPEN", "PAYMENT_REQUESTED"];
  if (!states.includes(current.status)) return false;
  if (
    states.includes(receipt.status) &&
    states.indexOf(receipt.status) < states.indexOf(current.status)
  )
    return false;
  const currentTime = Date.parse(current.updatedAt);
  const receiptTime = Date.parse(receipt.updatedAt);
  if (
    Number.isFinite(currentTime) &&
    Number.isFinite(receiptTime) &&
    currentTime > receiptTime
  )
    return false;
  if (current.paidCents > receipt.paidCents) return false;
  // A declaration can be reviewed while its creation response is in flight.
  // Preserve every known receipt and its version, even within one millisecond.
  return (current.receiptDeclarations ?? []).every((known) => {
    const next = receipt.receiptDeclarations?.find(
      (row) => row.id === known.id,
    );
    return Boolean(
      next &&
      next.version >= (known.version ?? 0) &&
      (known.status === "PENDING_REVIEW" || next.status === known.status),
    );
  });
}

/** Never recreate a removed/forbidden query or replace newer cashier state. */
export function applyWaiterHandoffReceipt(
  client: QueryClient,
  target: HandoffTarget,
  receipt: Bill,
) {
  return applyReceipt(client, target, receipt, false);
}

export function applyWaiterDeclarationReceipt(
  client: QueryClient,
  target: HandoffTarget,
  receipt: Bill,
) {
  return applyReceipt(client, target, receipt, true);
}

function applyReceipt(
  client: QueryClient,
  target: HandoffTarget,
  receipt: Bill,
  declaration: boolean,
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
    if (receiptCanReplace(current, receipt, declaration))
      client.setQueryData(query.queryKey, receipt);
  };
  apply(active);
  const detail = client
    .getQueryCache()
    .find({ queryKey: ["bill", target.billId], exact: true });
  if (detail && detail === target.billQuery && !denied(detail)) apply(detail);
  return true;
}
