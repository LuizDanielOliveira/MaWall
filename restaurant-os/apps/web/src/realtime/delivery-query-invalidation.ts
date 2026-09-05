import type { QueryClient } from "@tanstack/react-query";

/** Order transitions change operational snapshots, never the road-network reach layer. */
export const DELIVERY_OPERATIONAL_QUERY_KEYS = [
  "overview",
  "map-snapshot",
  "summary",
  "couriers",
  "route-options",
] as const;

const pending = new WeakMap<QueryClient, Promise<void>>();

/** Coalesce the mutation acknowledgement and its realtime echo in one short window. */
export function invalidateDeliveryQueries(queryClient: QueryClient): Promise<void> {
  const existing = pending.get(queryClient);
  if (existing) return existing;
  const scheduled = new Promise<void>((resolve, reject) => {
    setTimeout(() => {
      // Events arriving after the request starts must be able to request a newer snapshot.
      pending.delete(queryClient);
      Promise.all(
        DELIVERY_OPERATIONAL_QUERY_KEYS.map((key) =>
          queryClient.invalidateQueries({ queryKey: ["delivery", key] }),
        ),
      ).then(() => resolve(), reject);
    }, 75);
  });
  pending.set(queryClient, scheduled);
  return scheduled;
}
