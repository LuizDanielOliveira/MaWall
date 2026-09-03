import {
  Check,
  Clipboard,
  KeyRound,
  ShieldCheck,
  TriangleAlert,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "./auth-context";
import { StandaloneHelpEntry } from "../components/help/StandaloneHelpEntry";
// `.mfa-recovery-*` saiu do entry em 03/09/2026: esta tela e o unico lugar do
// produto onde os codigos de recuperacao aparecem.
import "../mfa.css";

export function RecoveryCodesPage() {
  const { recoveryCodes, acknowledgeRecoveryCodes } = useAuth();
  const { t } = useTranslation();
  const [acknowledged, setAcknowledged] = useState(false);
  const [copyState, setCopyState] = useState<"idle" | "copied" | "error">(
    "idle",
  );

  useEffect(() => {
    if (copyState !== "copied") return;
    const timer = window.setTimeout(() => setCopyState("idle"), 2500);
    return () => window.clearTimeout(timer);
  }, [copyState]);

  if (!recoveryCodes) return null;

  async function copyCodes() {
    try {
      await navigator.clipboard.writeText(recoveryCodes!.codes.join("\n"));
      setCopyState("copied");
    } catch {
      setCopyState("error");
    }
  }

  return (
    <main className="mfa-recovery-shell" data-ui-version="2">
      <StandaloneHelpEntry
        audience="anonymous"
        pageId="auth.set-password"
        compact
        className="auth-help-entry"
      />
      <section className="mfa-recovery-card" aria-labelledby="recovery-title">
        <div className="mfa-recovery-icon" aria-hidden="true">
          <ShieldCheck size={28} />
        </div>
        <header>
          <span>{t("auth.recovery.kicker")}</span>
          <h1 id="recovery-title">{t("auth.recovery.title")}</h1>
          <p>{t("auth.recovery.subtitle")}</p>
        </header>

        <div className="mfa-recovery-warning">
          <TriangleAlert size={18} aria-hidden="true" />
          <span>{t("auth.recovery.warning")}</span>
        </div>

        <ol className="mfa-recovery-grid" aria-label={t("auth.recovery.listAria")}>
          {recoveryCodes.codes.map((code) => (
            <li key={code}>
              <KeyRound size={14} aria-hidden="true" />
              <code>{code}</code>
            </li>
          ))}
        </ol>

        <button
          type="button"
          className="mfa-copy-button"
          onClick={() => void copyCodes()}
        >
          {copyState === "copied" ? (
            <Check size={17} aria-hidden="true" />
          ) : (
            <Clipboard size={17} aria-hidden="true" />
          )}
          {copyState === "copied"
            ? t("auth.recovery.copied")
            : t("auth.recovery.copyAll")}
        </button>
        {copyState === "error" && (
          <p className="mfa-inline-error" role="alert">
            {t("auth.recovery.copyBlocked")}
          </p>
        )}

        <label className="mfa-recovery-ack">
          <input
            type="checkbox"
            checked={acknowledged}
            onChange={(event) => setAcknowledged(event.target.checked)}
          />
          <span>{t("auth.recovery.ack")}</span>
        </label>

        <button
          type="button"
          className="mfa-recovery-finish"
          disabled={!acknowledged}
          onClick={acknowledgeRecoveryCodes}
        >
          {recoveryCodes.reauthenticationRequired
            ? t("auth.recovery.finishReauth")
            : t("auth.recovery.finish")}
        </button>
      </section>
    </main>
  );
}
