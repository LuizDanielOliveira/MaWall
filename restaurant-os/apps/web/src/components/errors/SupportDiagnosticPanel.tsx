import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { ClientErrorDiagnostic } from "../../lib/client-error-telemetry";
import { buildSupportReceipt, copySupportReceipt, supportReceiptText, type SupportReceipt } from "../../lib/support-diagnostic";

export function SupportDiagnosticPanel({ diagnostic }: { diagnostic: ClientErrorDiagnostic }) {
  const { t } = useTranslation();
  const [receipt, setReceipt] = useState<SupportReceipt | null>(null);
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");
  const review = () => {
    try {
      setReceipt(buildSupportReceipt({ diagnostic, exportedAt: Date.now(),
        online: typeof navigator === "undefined" ? null : navigator.onLine,
        userAgent: typeof navigator === "undefined" ? "" : navigator.userAgent }));
      setCopyState("idle");
    } catch { setCopyState("failed"); }
  };
  const copy = async () => {
    if (!receipt) return;
    const success = await copySupportReceipt(supportReceiptText(receipt), (text) => navigator.clipboard.writeText(text));
    setCopyState(success ? "copied" : "failed");
  };
  return <section className="ros-support-diagnostic" aria-label={t("safeError.diagnosticTitle", { defaultValue: "Support diagnostic" })}>
    <div className="ros-safe-error__actions">
      <button type="button" onClick={review}>{t("safeError.reviewDiagnostic", { defaultValue: "Review diagnostic" })}</button>
      {receipt && <button type="button" onClick={() => void copy()}>{t("safeError.copyDiagnostic", { defaultValue: "Copy diagnostic" })}</button>}
    </div>
    {receipt && <>
      <p>{t("safeError.diagnosticPrivacy", { defaultValue: "Review this summary before sharing it with support. It contains no error message, conversation, cart or credentials. Nothing is sent automatically." })}</p>
      <p>{t(`safeError.triage.${receipt.triage}`, { defaultValue: "Check the existing operation and server state before retrying." })}</p>
      <pre tabIndex={0} aria-label={t("safeError.diagnosticPreview", { defaultValue: "Diagnostic preview" })}>{supportReceiptText(receipt)}</pre>
    </>}
    {copyState !== "idle" && <p role="status">{copyState === "copied"
      ? t("safeError.diagnosticCopied", { defaultValue: "Diagnostic copied. Share it only if you choose." })
      : t("safeError.diagnosticCopyFailed", { defaultValue: "Could not copy. You can select the preview manually; your operation has not changed." })}</p>}
  </section>;
}
