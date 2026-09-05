/** A failed turn owns its question; later messages must never replace it. */
export function retryQuestionForTurn(turn) {
  return turn.error && typeof turn.retryQuestion === "string"
    ? turn.retryQuestion.trim()
    : "";
}

/** Failure is not an empty history, including a failed refresh with cached data. */
export function chatHistoryState(query) {
  if (query.isError) {
    return query.error?.status === 403 ? "forbidden" : "error";
  }
  if (query.isLoading) return "loading";
  return query.data?.length ? "ready" : "empty";
}

/** Only the most recent selection may change the visible conversation. */
export function createLatestChatOperation() {
  let generation = 0;
  return {
    invalidate() {
      generation += 1;
    },
    async run(operation) {
      const current = ++generation;
      try {
        const value = await operation();
        return current === generation
          ? { status: "success", value }
          : { status: "stale" };
      } catch (error) {
        return current === generation
          ? { status: "error", error }
          : { status: "stale" };
      }
    },
  };
}
