export type PlatformOverviewVerdictInput = {
  commercialAttention: number;
  readFailed: boolean;
  readPending: boolean;
  deadLetter:
    | {
        total: number;
        awaitingHumanGroups: number;
        scanExhausted: boolean;
        automatic: { enabled: boolean };
      }
    | null
    | undefined;
};

/** Historical receipts are not current stalled work; a partial read is not zero. */
export function platformOverviewVerdict(input: PlatformOverviewVerdictInput): {
  tone: "danger" | "warning" | "success" | "neutral";
  key:
    | "unreadable"
    | "needsYou"
    | "reading"
    | "partial"
    | "historyDisabled"
    | "history"
    | "calm";
} {
  if (input.readFailed) return { tone: "danger", key: "unreadable" };
  if (
    input.commercialAttention > 0 ||
    (input.deadLetter?.awaitingHumanGroups ?? 0) > 0
  ) {
    return { tone: "warning", key: "needsYou" };
  }
  if (input.readPending) return { tone: "neutral", key: "reading" };
  if (!input.deadLetter || !input.deadLetter.scanExhausted) {
    return { tone: "warning", key: "partial" };
  }
  if (input.deadLetter.total > 0) {
    return input.deadLetter.automatic.enabled
      ? { tone: "neutral", key: "history" }
      : { tone: "warning", key: "historyDisabled" };
  }
  return { tone: "success", key: "calm" };
}
