import { useLayoutEffect } from "react";
import {
  useQueryClient,
  type QueryKey,
  type UseQueryResult,
} from "@tanstack/react-query";
import { ApiError } from "../../lib/api-error";
import { platformReadPresentation } from "../../lib/platform-read-presentation";

// Only the revision is retained. Query identity includes its owning QueryClient
// and key; collection of that query also releases this authorization metadata.
const deniedQueries = new WeakMap<object, number>();
const watchedQueries = new WeakMap<object, Set<number>>();
const observedCaches = new WeakSet<object>();

/** A denied snapshot cannot be restored by navigation, retry or a later outage. */
export function usePlatformReadDenied<T>(
  result: Pick<UseQueryResult<T, Error>, "error" | "isSuccess" | "isFetching">,
  queryKey: QueryKey,
  deniedStatuses: readonly number[] = [401, 403],
): boolean {
  const client = useQueryClient();
  const cache = client.getQueryCache();
  const query = cache.find({ queryKey, exact: true });
  if (query) {
    const watched = watchedQueries.get(query) ?? new Set<number>();
    for (const status of deniedStatuses) watched.add(status);
    watchedQueries.set(query, watched);
  }
  useLayoutEffect(() => {
    if (observedCaches.has(cache)) return;
    observedCaches.add(cache);
    // The cache owns this listener. Weak metadata cannot retain a discarded
    // cache/query, and the listener survives page unmount and batched renders.
    cache.subscribe((event) => {
      if (event.type !== "updated") return;
      const statuses = watchedQueries.get(event.query);
      if (!statuses) return;
      if (
        event.action.type === "error" &&
        event.action.error instanceof ApiError &&
        statuses.has(event.action.error.status)
      ) {
        deniedQueries.set(event.query, event.query.state.dataUpdateCount);
      } else if (event.action.type === "success" && !event.action.manual) {
        deniedQueries.delete(event.query);
      }
    });
  }, [cache]);
  const forbidden =
    result.error instanceof ApiError &&
    deniedStatuses.includes(result.error.status);
  if (!query) return forbidden;
  if (forbidden) deniedQueries.set(query, query.state.dataUpdateCount);
  return forbidden || deniedQueries.has(query);
}

/** A denied cached snapshot stays hidden until a successful authorized read. */
export function usePlatformPanelRead<T>(
  query: UseQueryResult<T, Error>,
  queryKey: QueryKey,
) {
  const denied = usePlatformReadDenied(query, queryKey);
  const presentation = platformReadPresentation(query);
  return {
    ...query,
    ...presentation,
    denied,
    data: denied ? undefined : query.data,
  };
}
