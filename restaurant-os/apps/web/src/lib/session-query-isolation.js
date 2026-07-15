/**
 * Cancels every in-flight request and synchronously removes all cached data
 * before an authentication identity can change. The cancellation is best
 * effort; cache isolation must not depend on network cancellation succeeding.
 */
export function clearSessionQueryCache(queryClient) {
  let cancellation;
  try {
    cancellation = queryClient.cancelQueries();
  } catch {
    cancellation = undefined;
  } finally {
    queryClient.clear();
  }
  return Promise.resolve(cancellation).catch(() => undefined);
}
