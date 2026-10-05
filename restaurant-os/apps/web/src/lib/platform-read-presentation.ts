/** Presentation only: refetching an unread query does not erase a known error. */
export type PlatformReadSignals = Readonly<{
  isError: boolean;
  isLoading: boolean;
  isSuccess: boolean;
  dataUpdatedAt: number;
  errorUpdatedAt: number;
}>;

export function platformReadPresentation(query: PlatformReadSignals): {
  failed: boolean;
  loading: boolean;
} {
  // TanStack clears error/status on a new fetch without data, but retains the
  // last error timestamp. A retry is not evidence that the reading succeeded.
  const failed =
    query.isError || (!query.isSuccess && query.errorUpdatedAt > 0);
  return {
    failed,
    loading: query.isLoading && !failed && query.dataUpdatedAt === 0,
  };
}
