import { useEffect, useId, useRef, useState } from "react";
import { Mic, Square, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { createVoiceDraftSession, recognitionConstructor, type VoicePhase } from "./voice-draft";
import "./voice-draft.css";

export function VoiceDraftInput({ disabled = false, onInsert }: { disabled?: boolean; onInsert: (text: string) => void }) {
  const { t, i18n } = useTranslation();
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const session = useRef<ReturnType<typeof createVoiceDraftSession> | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [consent, setConsent] = useState(false);
  const [phase, setPhase] = useState<VoicePhase>("idle");
  const [transcript, setTranscript] = useState("");
  const Constructor = typeof window === "undefined" ? undefined : recognitionConstructor(window);
  const recording = phase === "starting" || phase === "listening" || phase === "stopping";
  useEffect(() => {
    // React Activity can reconnect effects with preserved state. A microphone
    // disposed while hidden must never look active when the route is revealed.
    setPhase("idle");
    setTranscript("");
    setConsent(false);
    const hide = () => { if (document.hidden) { session.current?.cancel(); setConsent(false); } };
    document.addEventListener("visibilitychange", hide);
    return () => {
      document.removeEventListener("visibilitychange", hide);
      session.current?.dispose();
      session.current = null;
    };
  }, []);
  useEffect(() => { if (disabled) session.current?.cancel(); }, [disabled]);
  const close = () => {
    session.current?.cancel();
    setTranscript(""); setConsent(false); setExpanded(false); setPhase("idle");
    trigger.current?.focus();
  };
  const start = () => {
    if (!Constructor || disabled || !consent || document.hidden) return;
    session.current ??= createVoiceDraftSession({
      create: () => new Constructor(), onPhase: setPhase, onText: setTranscript,
      schedule: (callback, ms) => window.setTimeout(callback, ms), clear: id => window.clearTimeout(id),
    });
    session.current.start(i18n.resolvedLanguage ?? i18n.language ?? "pt-BR");
  };
  return <div className="bchat-voice-input">
    <button ref={trigger} type="button" className="bchat-voice-trigger" aria-expanded={expanded} aria-controls={id}
      disabled={disabled} onClick={() => { if (expanded) close(); else setExpanded(true); }}>
      <Mic size={15} aria-hidden="true" /> {t("brain.voice.title")}
    </button>
    {expanded && <section id={id} className="bchat-voice-panel" aria-label={t("brain.voice.title")}
      onKeyDown={(event) => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(); } }}>
      <header><strong>{t("brain.voice.title")}</strong><button type="button" onClick={close} aria-label={t("brain.voice.close")}><X size={16} aria-hidden="true" /></button></header>
      {!Constructor ? <p role="status">{t("brain.voice.unsupported")}</p> : <>
        <p id={`${id}-notice`}>{t("brain.voice.notice")}</p>
        <label className="bchat-voice-consent"><input type="checkbox" checked={consent} disabled={recording || disabled}
          onChange={(event) => setConsent(event.target.checked)} aria-describedby={`${id}-notice`} />{t("brain.voice.consent")}</label>
        <div className="bchat-voice-controls">
          {recording ? <button type="button" disabled={phase === "stopping"} onClick={() => session.current?.stop()}><Square size={14} aria-hidden="true" />{t("brain.voice.stop")}</button>
            : <button type="button" disabled={!consent || disabled} onClick={start}><Mic size={14} aria-hidden="true" />{t("brain.voice.start")}</button>}
          <button type="button" onClick={() => session.current?.cancel()} disabled={!recording && !transcript}>{t("brain.voice.cancel")}</button>
        </div>
        <p role="status" aria-live="polite" className="bchat-voice-status" data-recording={recording || undefined}>{t(`brain.voice.${phase}`)}</p>
        <label htmlFor={`${id}-text`}>{t("brain.voice.transcript")}</label>
        <textarea id={`${id}-text`} rows={3} value={transcript} maxLength={4000} disabled={recording || disabled}
          aria-describedby={`${id}-hint`} onChange={(event) => setTranscript(event.target.value)} />
        <small id={`${id}-hint`}>{t("brain.voice.hint")}</small>
        <button type="button" disabled={recording || disabled || !transcript.trim()} onClick={() => {
          const text = transcript.trim(); close(); onInsert(text);
        }}>{t("brain.voice.insert")}</button>
      </>}
    </section>}
  </div>;
}
