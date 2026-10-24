import type {
  FiscalDocumentView,
  FiscalReissueResult,
} from "../../../lib/fiscal-api";
import {
  serverErrorCode,
  type OperatorTranslate,
} from "../../../lib/operator-error";
import { fiscalErrorMessage } from "./fiscal-view";

export type FiscalFeedback = {
  tone: "ok" | "info" | "error";
  text: string;
};

export function fiscalReviewRequired(code: string | null | undefined): boolean {
  return Boolean(code?.startsWith("FISCAL_SNAPSHOT_"));
}

/** Only these recoverable holds accept a new, explicit operator attempt. */
export function fiscalReviewCanRetry(
  document: Pick<FiscalDocumentView, "status" | "statusCode">,
): boolean {
  return (
    ["PENDING", "PROCESSING", "REJECTED"].includes(document.status) &&
    (document.statusCode === "FISCAL_SNAPSHOT_SALE_CHANGED" ||
      document.statusCode === "FISCAL_SNAPSHOT_CONFIGURATION_UNAVAILABLE")
  );
}

export function fiscalReviewMessage(
  code: string | null | undefined,
  t: OperatorTranslate,
): string {
  const key = `fiscal.errors.${code}`;
  const copy = t(key);
  return copy && copy !== key ? copy : t("fiscal.emission.reviewUnknown");
}

/** A successful HTTP response does not confirm that a receipt was sent. */
export function fiscalReissueFeedback(
  result: FiscalReissueResult,
  t: OperatorTranslate,
): FiscalFeedback {
  const current = result.current;
  const code = result.code ?? current?.statusCode;
  if (fiscalReviewRequired(code)) {
    return { tone: "error", text: fiscalReviewMessage(code, t) };
  }
  switch (result.outcome) {
    case "AUTHORIZED":
      return { tone: "ok", text: t("fiscal.emission.authorized") };
    case "CONTINGENCY":
      return { tone: "info", text: t("fiscal.emission.contingency") };
    case "REJECTED":
    case "DENIED":
      return {
        tone: "error",
        text: [
          t(`fiscal.bill.status.${result.outcome}`),
          result.rejection?.message ?? current?.statusMessage,
        ]
          .filter(Boolean)
          .join(": "),
      };
    case "PENDING_RETRY":
      return {
        tone: "info",
        text: t(
          code === "FISCAL_DISPATCH_EXPIRED"
            ? "fiscal.emission.dispatchExpired"
            : "fiscal.emission.pending",
        ),
      };
    case "WAITING":
      return {
        tone: "info",
        text: t(
          result.reason === "AWAITS_RECIPIENT"
            ? "fiscal.emission.awaitsRecipient"
            : "fiscal.emission.waiting",
        ),
      };
    case "SKIPPED":
      return { tone: "info", text: t("fiscal.emission.skipped") };
    case "DISCARDED":
      return { tone: "info", text: t("fiscal.bill.status.DISCARDED") };
    case "ALREADY_DONE":
      return { tone: "info", text: t("fiscal.emission.alreadyDone") };
    default:
      return { tone: "info", text: t("fiscal.emission.pending") };
  }
}

export function fiscalReissueErrorFeedback(
  error: unknown,
  t: OperatorTranslate,
  fallback: string,
): FiscalFeedback {
  const code = serverErrorCode(error);
  return {
    tone: "error",
    text: fiscalReviewRequired(code)
      ? fiscalReviewMessage(code, t)
      : fiscalErrorMessage(error, t, fallback),
  };
}
