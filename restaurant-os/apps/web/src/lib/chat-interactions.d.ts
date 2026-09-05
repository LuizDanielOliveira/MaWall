export function retryQuestionForTurn(turn: {
  error?: boolean;
  retryQuestion?: string;
}): string;
export function chatHistoryState(query: {
  isError?: boolean;
  isLoading?: boolean;
  error?: unknown;
  data?: unknown[];
}): "forbidden" | "error" | "loading" | "ready" | "empty";
export function createLatestChatOperation(): {
  invalidate(): void;
  run<T>(
    operation: () => Promise<T>,
  ): Promise<
    | { status: "success"; value: T }
    | { status: "error"; error: unknown }
    | { status: "stale" }
  >;
};
