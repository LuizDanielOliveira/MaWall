import { KeyRound, ShieldAlert, ShieldCheck } from "lucide-react";
import type { FormEvent } from "react";
import { useTranslation } from "react-i18next";
import type { MfaFactorType } from "../lib/api";
// Dos arquivos, nao do barril: o dialogo abre em qualquer tela (login, garcom)
// e pelo barril baixaria o shell-ui-kit inteiro.
import { Button } from "../ui/components/Button";
import { Modal } from "../ui/components/Modal";

/** Presentation loads only when the registered step-up handler opens it. */
export default function MfaStepUpDialog({ availability, factorType, code, error, submitting, onClose, onSubmit, onSwitchFactor, onChangeCode }: {
  availability: "checking" | "ready" | "disabled" | "error";
  factorType: MfaFactorType;
  code: string;
  error: string | null;
  submitting: boolean;
  onClose: () => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => Promise<void>;
  onSwitchFactor: (next: MfaFactorType) => void;
  onChangeCode: (value: string) => void;
}) {
  const { t } = useTranslation();
  return (
        <Modal
          title={t("auth.stepUp.title")}
          subtitle={t("auth.stepUp.subtitle")}
          icon={<ShieldCheck size={20} />}
          size="sm"
          onClose={onClose}
        >
          {availability === "checking" ? (
            <div className="mfa-step-state" role="status">
              <span className="login-spinner" aria-hidden="true" />
              {t("auth.stepUp.checking")}
            </div>
          ) : availability === "disabled" ? (
            <div className="mfa-step-unavailable">
              <ShieldAlert size={24} aria-hidden="true" />
              <strong>{t("auth.stepUp.disabledTitle")}</strong>
              <p>{t("auth.stepUp.disabledBody")}</p>
              <Button variant="secondary" onClick={onClose}>
                {t("auth.stepUp.understood")}
              </Button>
            </div>
          ) : availability === "error" ? (
            <div className="mfa-step-unavailable">
              <ShieldAlert size={24} aria-hidden="true" />
              <strong>{t("auth.stepUp.errorTitle")}</strong>
              {error && <p role="alert">{error}</p>}
              <Button variant="secondary" onClick={onClose}>
                {t("auth.stepUp.close")}
              </Button>
            </div>
          ) : (
            <form className="mfa-step-form" onSubmit={onSubmit} noValidate>
              <div
                className="mfa-factor-switch"
                role="group"
                aria-label={t("auth.mfa.methodAria")}
              >
                <button
                  type="button"
                  className={factorType === "totp" ? "is-active" : ""}
                  aria-pressed={factorType === "totp"}
                  onClick={() => onSwitchFactor("totp")}
                >
                  {t("auth.mfa.totp")}
                </button>
                <button
                  type="button"
                  className={factorType === "recovery" ? "is-active" : ""}
                  aria-pressed={factorType === "recovery"}
                  onClick={() => onSwitchFactor("recovery")}
                >
                  {t("auth.mfa.recovery")}
                </button>
              </div>

              <label className="mfa-code-field" htmlFor="mfa-step-code">
                <span>
                  {factorType === "totp"
                    ? t("auth.mfa.totpCodeLabel")
                    : t("auth.mfa.recoveryCodeLabel")}
                </span>
                <span className="mfa-code-control">
                  <KeyRound size={18} aria-hidden="true" />
                  <input
                    id="mfa-step-code"
                    value={code}
                    type="text"
                    inputMode={factorType === "totp" ? "numeric" : "text"}
                    autoComplete="one-time-code"
                    autoFocus
                    minLength={6}
                    maxLength={32}
                    placeholder={
                      factorType === "totp" ? "000000" : "xxxx-xxxx-xxxx"
                    }
                    aria-invalid={Boolean(error)}
                    aria-describedby={error ? "mfa-step-error" : undefined}
                    onChange={(event) => onChangeCode(event.target.value)}
                  />
                </span>
              </label>

              {error && (
                <div
                  id="mfa-step-error"
                  className="mfa-inline-error"
                  role="alert"
                >
                  {error}
                </div>
              )}

              <div className="mfa-step-actions">
                <Button variant="ghost" onClick={onClose} disabled={submitting}>
                  {t("auth.stepUp.cancel")}
                </Button>
                <Button type="submit" variant="primary" disabled={submitting}>
                  {submitting
                    ? t("auth.stepUp.confirming")
                    : t("auth.stepUp.submit")}
                </Button>
              </div>
            </form>
          )}
        </Modal>
  );
}
