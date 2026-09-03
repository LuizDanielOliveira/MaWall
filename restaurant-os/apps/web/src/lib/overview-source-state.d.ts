import type { RemoteDataSourceState } from "./remote-data-state";

export type OverviewSourceState =
  | "unavailable"
  | "loading"
  | "forbidden"
  | "error"
  | "ready";

export function overviewSourceState(input: {
  allowed: boolean;
  hold?: boolean;
  isLoading?: boolean;
  isError?: boolean;
  forbidden?: boolean;
}): OverviewSourceState;

export function worstOverviewState(
  ...states: OverviewSourceState[]
): OverviewSourceState;

export function toRemoteDataSource(
  state: OverviewSourceState,
  updatedAt: number | undefined,
): RemoteDataSourceState;
