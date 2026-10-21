import type { TerminalChargeView } from "./api";

const FINAL_PHASES = new Set([
  "SETTLED",
  "DECLINED",
  "CANCELLED",
  "NOT_SENT",
  "EXPIRED",
  "RELEASED",
  "REFUNDED",
]);
export function terminalChargeBlocksPayment(
  charge: TerminalChargeView | null,
): boolean {
  if (!charge) return false;
  if (charge.phase === "SETTLED") return !charge.settled;
  if (charge.phase) return !FINAL_PHASES.has(charge.phase);
  return !charge.settled && !["CANCELED", "ERROR"].includes(charge.state);
}
export function terminalRecoveryKind(charge: TerminalChargeView) {
  if (charge.phase === "LATE_PAYMENT") return "TERMINAL_LATE_PAYMENT" as const;
  if (charge.phase === "POST_BLOCKED") return "SETTLE_BLOCKED" as const;
  if (charge.phase === "REVIEW" || charge.phase === "REVIEW_SEARCHING")
    return "TERMINAL_REVIEW" as const;
  if (charge.phase === "DISPUTED" || charge.phase === "CHARGED_BACK")
    return "DISPUTE" as const;
  if (charge.phase === "AMOUNT_HELD") return "SETTLE_BLOCKED" as const;
  return null;
}
export type TerminalManualAttempt = {
  amountCents: number;
  kind: "debit" | "credit";
  installments: number;
  billSplitId?: string;
  terminalPublicId: string;
  surface: "TABLE";
};
export type TerminalManualCheckpoint = {
  input: TerminalManualAttempt;
  chargeId?: string;
};

// Only this tab's unfinished command; no credentials or card details are stored.
export function readTerminalCheckpoint(
  key: string,
): TerminalManualCheckpoint | null {
  try {
    const value = JSON.parse(
      window.sessionStorage.getItem(key) ?? "null",
    ) as TerminalManualCheckpoint | null;
    const input = value?.input;
    if (
      !input ||
      !Number.isSafeInteger(input.amountCents) ||
      input.amountCents <= 0 ||
      !["debit", "credit"].includes(input.kind) ||
      !Number.isInteger(input.installments) ||
      input.installments < 1 ||
      input.installments > 12 ||
      typeof input.terminalPublicId !== "string" ||
      !input.terminalPublicId ||
      input.surface !== "TABLE" ||
      (input.billSplitId !== undefined &&
        typeof input.billSplitId !== "string") ||
      (value.chargeId !== undefined && typeof value.chargeId !== "string")
    )
      return null;
    return value;
  } catch {
    return null;
  }
}
export function writeTerminalCheckpoint(
  key: string,
  value: TerminalManualCheckpoint | null,
) {
  try {
    if (value) window.sessionStorage.setItem(key, JSON.stringify(value));
    else window.sessionStorage.removeItem(key);
  } catch {
    /* Server recovery still prevents treating local storage as authority. */
  }
}
