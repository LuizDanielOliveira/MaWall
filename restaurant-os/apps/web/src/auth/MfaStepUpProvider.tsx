import { DialogPresence } from "../ui/dialog-presence";
import { KeyRound, ShieldAlert, ShieldCheck } from "lucide-react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import i18n from "../i18n";
import {
  ApiError,
  api,
  registerMfaStepUpHandler,
  type MfaFactorType,
} from "../lib/api";
import { safeAuthErrorMessage } from "../lib/async-auth-error-message";
import { readAuthenticationTransition } from "../lib/authorization-session";
import { Button, Modal } from "../ui/components";
// O modal abre sem clique anterior em qualquer rota autenticada, entao esta
// folha tem de estar no CSS do entry — o resto de `mfa.css` viaja com o chunk
// de cada tela de identidade desde 03/09/2026.
import "./mfa-step-up.css";

type Deferred = {
  promise: Promise<void>;
  resolve: () => void;
  reject: (reason: Error) => void;
};

type Availability = "checking" | "ready" | "disabled" | "error";

function cancellationError() {
  return new ApiError(i18n.t("auth.stepUp.cancelled"), 403, {
    code: "MFA_STEP_UP_CANCELLED",
  });
}

/**
 * Pausa chamadas privilegiadas que exigem step-up, obtem um novo access
 * cookie e libera o retry. Codigos existem apenas no estado efemero do modal.
 */
export function MfaStepUpProvider({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const pendingRef = useRef<Deferred | null>(null);
  const mountedRef = useRef(true);
  const errorRevision = useRef(0);
  const [open, setOpen] = useState(false);
  const [availability, setAvailability] = useState<Availability>("checking");
  const [factorType, setFactorType] = useState<MfaFactorType>("totp");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const requestStepUp = useCallback(() => {
    if (pendingRef.current) return pendingRef.current.promise;
    const revision = ++errorRevision.current;
    const scope = JSON.stringify(readAuthenticationTransition());

    let resolve!: () => void;
    let reject!: (reason: Error) => void;
    const promise = new Promise<void>((resolvePromise, rejectPromise) => {
      resolve = resolvePromise;
      reject = rejectPromise;
    });
    pendingRef.current = { promise, resolve, reject };
    setAvailability("checking");
    setFactorType("totp");
    setCode("");
    setError(null);
    setSubmitting(false);
    setOpen(true);

    void api
      .mfaStatus()
      .then((status) => {
        if (!mountedRef.current || pendingRef.current?.promise !== promise) {
          return;
        }
        setAvailability(status.enabled ? "ready" : "disabled");
      })
      .catch(async (statusError: unknown) => {
        if (!mountedRef.current || pendingRef.current?.promise !== promise) {
          return;
        }
        setAvailability("error");
        const message = await safeAuthErrorMessage(statusError, {
          surface: "step-up-status",
          fallback: i18n.t("auth.stepUp.statusFailed"),
          translate: (key, values) => i18n.t(`auth.safeErrors.${key}`, values),
        });
        if (
          mountedRef.current &&
          pendingRef.current?.promise === promise &&
          errorRevision.current === revision &&
          scope === JSON.stringify(readAuthenticationTransition())
        )
          setError(message);
      });

    return promise;
  }, []);

  useEffect(() => registerMfaStepUpHandler(requestStepUp), [requestStepUp]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      pendingRef.current?.reject(cancellationError());
      pendingRef.current = null;
    };
  }, []);

  function close() {
    errorRevision.current += 1;
    const pending = pendingRef.current;
    pendingRef.current = null;
    setCode("");
    setError(null);
    setOpen(false);
    pending?.reject(cancellationError());
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (availability !== "ready" || submitting) return;

    const normalizedCode = code.trim().replace(/\s+/g, "");
    const valid =
      factorType === "totp"
        ? /^\d{6}$/.test(normalizedCode)
        : /^[A-Za-z0-9-]{6,32}$/.test(normalizedCode);
    if (!valid) {
      setError(
        factorType === "totp"
          ? t("auth.mfa.totpDigits")
          : t("auth.mfa.recoveryInvalid"),
      );
      return;
    }

    setSubmitting(true);
    setError(null);
    const revision = ++errorRevision.current;
    const scope = JSON.stringify(readAuthenticationTransition());
    const attempt = pendingRef.current;
    try {
      await api.mfaStepUp(factorType, normalizedCode);
      const pending = pendingRef.current;
      pendingRef.current = null;
      setCode("");
      setOpen(false);
      pending?.resolve();
    } catch (submitError) {
      setCode("");
      const message = await safeAuthErrorMessage(submitError, {
        surface: "step-up",
        fallback: t("auth.mfa.confirmFailed"),
        translate: (key, values) => t(`auth.safeErrors.${key}`, values),
      });
      if (
        mountedRef.current &&
        pendingRef.current === attempt &&
        errorRevision.current === revision &&
        scope === JSON.stringify(readAuthenticationTransition())
      )
        setError(message);
    } finally {
      if (!pendingRef.current || pendingRef.current === attempt)
        setSubmitting(false);
    }
  }

  function switchFactor(next: MfaFactorType) {
    errorRevision.current += 1;
    setFactorType(next);
    setCode("");
    setError(null);
  }

  return (
    <>
      {children}
      <DialogPresence>{open && (
        <Modal
          title={t("auth.stepUp.title")}
          subtitle={t("auth.stepUp.subtitle")}
          icon={<ShieldCheck size={20} />}
          size="sm"
          onClose={close}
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
              <Button variant="secondary" onClick={close}>
                {t("auth.stepUp.understood")}
              </Button>
            </div>
          ) : availability === "error" ? (
            <div className="mfa-step-unavailable">
              <ShieldAlert size={24} aria-hidden="true" />
              <strong>{t("auth.stepUp.errorTitle")}</strong>
              {error && <p role="alert">{error}</p>}
              <Button variant="secondary" onClick={close}>
                {t("auth.stepUp.close")}
              </Button>
            </div>
          ) : (
            <form className="mfa-step-form" onSubmit={submit} noValidate>
              <div
                className="mfa-factor-switch"
                role="group"
                aria-label={t("auth.mfa.methodAria")}
              >
                <button
                  type="button"
                  className={factorType === "totp" ? "is-active" : ""}
                  aria-pressed={factorType === "totp"}
                  onClick={() => switchFactor("totp")}
                >
                  {t("auth.mfa.totp")}
                </button>
                <button
                  type="button"
                  className={factorType === "recovery" ? "is-active" : ""}
                  aria-pressed={factorType === "recovery"}
                  onClick={() => switchFactor("recovery")}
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
                    onChange={(event) => {
                      errorRevision.current += 1;
                      const next =
                        factorType === "totp"
                          ? event.target.value.replace(/\D/g, "").slice(0, 6)
                          : event.target.value.replace(/\s/g, "").slice(0, 32);
                      setCode(next);
                    }}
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
                <Button variant="ghost" onClick={close} disabled={submitting}>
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
      )}</DialogPresence>
    </>
  );
}
