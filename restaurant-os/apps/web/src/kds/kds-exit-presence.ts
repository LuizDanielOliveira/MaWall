import type {
  ExitPresenceEntities,
  ExitPresenceState,
} from "../ui/exit-presence";
import type { KdsTicketVM } from "./kds-model";
import { kdsOrderFlipId, kdsTicketFlipId } from "./kds-motion";

export const KDS_ITEM_PRESENCE_ATTRIBUTE = "data-kds-item-presence";
export const KDS_PRESENCE_ATTRIBUTES = [
  "data-kds-flip",
  KDS_ITEM_PRESENCE_ATTRIBUTE,
];

/** An order item can appear in different station tickets: never key by item alone. */
export function kdsItemPresenceId(ticketId: string, itemId: string): string {
  return `i:${ticketId}:${itemId}`;
}

export function kdsExitPresenceEntities(
  tickets: readonly KdsTicketVM[],
  pending: ReadonlyMap<string, { action: string }>,
): ExitPresenceEntities {
  const entities = new Map<string, ExitPresenceState>();
  const orders = new Map<string, ExitPresenceState[]>();
  for (const vm of tickets) {
    const action = pending.get(vm.id)?.action ?? "";
    const state = {
      revision: `${vm.status}:${action}`,
      completed:
        Boolean(action) || vm.status === "READY" || vm.status === "DELIVERED",
    };
    entities.set(kdsTicketFlipId(vm.id), state);
    const stations = orders.get(vm.orderId) ?? [];
    stations.push({ ...state, revision: `${vm.id}:${state.revision}` });
    orders.set(vm.orderId, stations);
    for (const item of vm.ticket.items ?? []) {
      const status = item.orderItem?.status ?? "";
      entities.set(kdsItemPresenceId(vm.id, item.orderItemId), {
        revision: `${status}:${item.orderItem?.cancelledAt ?? ""}`,
        completed: status === "READY" || status === "DELIVERED",
      });
    }
  }
  for (const [id, stations] of orders)
    entities.set(kdsOrderFlipId(id), {
      revision: stations
        .map((s) => s.revision)
        .sort()
        .join("|"),
      completed: stations.every((s) => s.completed),
    });
  return entities;
}
