import type { QueryClient } from "@tanstack/react-query";
import type { KitchenTicket } from "../lib/api";
import type { KdsKind } from "./kds-model";
import { isRemoteAvailabilityError } from "../lib/remote-data-state";

const STATUS_ORDER: Record<string, number> = {
  DRAFT: 0, QUEUED: 0, SENT: 0, OPEN: 0,
  IN_PREPARATION: 1, READY: 2, DELIVERED: 3, CANCELLED: 4,
};

/** Apply the server's mutation receipt without waiting for another queue GET. */
export async function applyKdsTicketReceipt(
  client: QueryClient,
  kind: KdsKind,
  ticket: KitchenTicket,
): Promise<void> {
  const queryKey = [kind, "tickets"];
  const query = client.getQueryCache().find({ queryKey, exact: true });
  if (!query) return;
  let state = client.getQueryState<KitchenTicket[]>(queryKey);
  // A late command response does not restore access revoked by a newer read.
  if (state?.status === "error" && !isRemoteAvailabilityError(state.error)) return;
  // A snapshot started before the mutation may still contain the old status.
  // Cancel it before publishing the receipt so it cannot undo this confirmation.
  await client.cancelQueries({ queryKey, exact: true });
  // A logout or branch change may have replaced the observer during cancel.
  if (client.getQueryCache().find({ queryKey, exact: true }) !== query) return;
  state = client.getQueryState<KitchenTicket[]>(queryKey);
  if (state?.status === "error" && !isRemoteAvailabilityError(state.error)) return;
  client.setQueryData<KitchenTicket[]>(queryKey, (current) => {
    // A single receipt cannot certify an unloaded queue or resurrect a ticket
    // that was removed from this observer while the command was in flight.
    if (!current) return current;
    const index = current.findIndex((entry) => entry.id === ticket.id);
    if (index < 0) return current;
    const existing = current[index];
    if (existing.tenantId !== ticket.tenantId || existing.branchId !== ticket.branchId) return current;
    if ((STATUS_ORDER[existing.status] ?? 0) > (STATUS_ORDER[ticket.status] ?? 0)) return current;
    if (existing.updatedAt && ticket.updatedAt && Date.parse(existing.updatedAt) > Date.parse(ticket.updatedAt)) return current;
    // Intermediate item bumps do not always advance the parent timestamp.
    // Another cook's completed item must survive a late receipt for this one.
    const knownItems = new Map(existing.items?.map((item) => [item.id, item]));
    const items = ticket.items?.map((item) => {
      const known = knownItems.get(item.id);
      const knownStatus = known?.orderItem?.status ?? known?.status ?? "";
      const incomingStatus = item.orderItem?.status ?? item.status ?? "";
      return known && (STATUS_ORDER[knownStatus] ?? 0) > (STATUS_ORDER[incomingStatus] ?? 0)
        ? known
        : item;
    });
    const next = current.slice();
    next[index] = items ? { ...ticket, items } : ticket;
    return next;
  // Confirming one ticket cannot renew the freshness of every other ticket.
  }, { updatedAt: state?.dataUpdatedAt });
}
