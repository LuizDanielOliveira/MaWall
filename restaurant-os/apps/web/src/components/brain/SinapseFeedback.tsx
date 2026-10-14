import { useId, useRef, useState } from "react";
import { ThumbsDown, ThumbsUp } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { AiFeedbackReason, AiVerdict } from "../../lib/api";
import "./sinapse-feedback.css";

export type FeedbackDetails = { reasonCode?: AiFeedbackReason; note?: string };
const REASONS = ["INCORRECT", "INCOMPLETE", "IRRELEVANT", "SLOW", "UNCLEAR", "OTHER"] as const;

/** The vote is quick; explaining it is optional and never starts training. */
export function SinapseFeedback({ verdict, busy, onFeedback }: {
  verdict?: AiVerdict;
  busy: boolean;
  onFeedback: (verdict: AiVerdict, details?: FeedbackDetails) => Promise<boolean>;
}) {
  const { t } = useTranslation();
  const id = useId();
  const negative = useRef<HTMLButtonElement>(null);
  const inFlight = useRef(false);
  const [expanded, setExpanded] = useState(false);
  const [reason, setReason] = useState<AiFeedbackReason | "">("");
  const [note, setNote] = useState("");
  const [saved, setSaved] = useState(false);
  const close = () => { setExpanded(false); negative.current?.focus(); };
  async function vote(next: AiVerdict, details?: FeedbackDetails) {
    if (busy || inFlight.current) return;
    if (!details && next === verdict) {
      setExpanded(next === "REJECTED");
      return;
    }
    inFlight.current = true;
    try {
      if (!await onFeedback(next, details)) return;
      setSaved(Boolean(details));
      setExpanded(next === "REJECTED" && !details);
      if (details) negative.current?.focus();
      if (next === "ACCEPTED") { setReason(""); setNote(""); }
    } finally { inFlight.current = false; }
  }
  return <>
    <button type="button" onClick={() => void vote("ACCEPTED")} aria-label={t("brain.chat.feedbackUsefulAria")}
      aria-pressed={verdict === "ACCEPTED"} disabled={busy} aria-busy={busy}>
      <ThumbsUp size={14} aria-hidden="true" /> {t("brain.chat.useful")}
    </button>
    <button ref={negative} type="button" onClick={() => void vote("REJECTED")} aria-label={t("brain.chat.feedbackNotUsefulAria")}
      aria-pressed={verdict === "REJECTED"} aria-expanded={expanded} aria-controls={id} disabled={busy} aria-busy={busy}>
      <ThumbsDown size={14} aria-hidden="true" /> {t("brain.chat.notUseful")}
    </button>
    {saved && !expanded && <span className="bchat-feedback-saved" role="status">{t("brain.feedback.saved")}</span>}
    <div id={id} hidden={!expanded} className="bchat-feedback-details" role="group" aria-label={t("brain.feedback.title")}
      onKeyDown={(event) => { if (event.key === "Escape" && !busy) { event.stopPropagation(); close(); } }}>
      <strong>{t("brain.feedback.title")}</strong>
      <p id={`${id}-privacy`}>{t("brain.feedback.privacy")}</p>
      <label htmlFor={`${id}-reason`}>{t("brain.feedback.reason")}</label>
      <select id={`${id}-reason`} value={reason} disabled={busy} onChange={(event) => setReason(event.target.value as AiFeedbackReason | "")}>
        <option value="">{t("brain.feedback.optional")}</option>
        {REASONS.map(value => <option key={value} value={value}>{t(`brain.feedback.reasons.${value}`)}</option>)}
      </select>
      <label htmlFor={`${id}-note`}>{t("brain.feedback.note")}</label>
      <textarea id={`${id}-note`} rows={3} maxLength={500} value={note} disabled={busy} aria-describedby={`${id}-privacy ${id}-count`}
        onChange={(event) => setNote(event.target.value)} />
      <small id={`${id}-count`}>{t("brain.feedback.count", { count: note.length, max: 500 })}</small>
      <div className="bchat-feedback-buttons">
        <button type="button" disabled={busy} onClick={close}>{t("brain.feedback.skip")}</button>
        <button type="button" disabled={busy || (!reason && !note.trim())} onClick={() => void vote("REJECTED", {
          ...(reason && { reasonCode: reason }), ...(note.trim() && { note: note.trim() }),
        })}>{t("brain.feedback.save")}</button>
      </div>
    </div>
  </>;
}
