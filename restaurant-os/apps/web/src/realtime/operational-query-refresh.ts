import type { Query, QueryClient, QueryFilters } from "@tanstack/react-query";

const trailingRefreshes = new WeakMap<Query, Promise<void>>();

/**
 * Let an operational snapshot finish, even when orders arrive faster than
 * HTTP can answer. Cancelling/refetching on every socket event can otherwise
 * keep a busy kitchen on its old snapshot indefinitely.
 *
 * An event received during a request still needs ONE subsequent read: the
 * running response may predate that event. Merely cancelRefetch:false loses
 * that update when the older response marks the query fresh again.
 */
export function invalidateOperationalQuery(
  queryClient: QueryClient,
  filters: Pick<QueryFilters, "queryKey" | "exact">,
): Promise<void> {
  const trailing = queryClient.getQueryCache().findAll(filters).flatMap((query) => {
    if (query.state.fetchStatus !== "fetching" || !query.promise) return [];
    const pending = trailingRefreshes.get(query);
    if (pending) return [pending];

    const refresh = query.promise.catch(() => undefined).then(() => {
      trailingRefreshes.delete(query);
      // Logout/branch changes can replace the cache while HTTP is in flight.
      // A delayed event must never fetch into the new session's query cache.
      if (queryClient.getQueryCache().get(query.queryHash) !== query) return;
      return invalidateOperationalQuery(queryClient, {
        queryKey: query.queryKey,
        exact: true,
      });
    });
    trailingRefreshes.set(query, refresh);
    return [refresh];
  });

  return Promise.all([
    queryClient.invalidateQueries(
      { ...filters, refetchType: "active" },
      { cancelRefetch: false },
    ),
    ...trailing,
  ]).then(() => undefined);
}
