import { KeyRound, ShieldAlert, ShieldCheck } from "lucide-react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  ApiError,
  api,
  registerMfaStepUpHandler,
  type MfaFactorType,
} from "../lib/api";
import { Button, Modal } from "../ui/components";

type Deferred = {
  promise: Promise<void>;
  resolve: () => void;
  reject: (reason: Error) => void;
};

type Availability = "checking" | "ready" | "disabled" | "error";

function cancellationError() {
  return new ApiError("Confirmação MFA cancelada.", 403, {
    code: "MFA_STEP_UP_CANCELLED",
  });
}

/**
 * Pausa chamadas privilegiadas que exigem step-up, obtém um novo access
 * cookie e libera o retry. Códigos existem apenas no estado efêmero do modal.
 */
export function MfaStepUpProvider({ children }: { children: ReactNode }) {
  const pendingRef = useRef<Deferred | null>(null);
  const mountedRef = useRef(true);
  const [open, setOpen] = useState(false);
  const [availability, setAvailability] = useState<Availability>("checking");
  const [factorType, setFactorType] = useState<MfaFactorType>("totp");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const requestStepUp = useCallback(() => {
    if (pendingRef.current) return pendingRef.current.promise;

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
      .catch((statusError: unknown) => {
        if (!mountedRef.current || pendingRef.current?.promise !== promise) {
          return;
        }
        setAvailability("error");
        setError(
          statusError instanceof Error
            ? statusError.message
            : "Não foi possível verificar o estado do MFA.",
        );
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
          ? "Digite os 6 dígitos do autenticador."
          : "Digite um código de recuperação válido.",
      );
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      await api.mfaStepUp(factorType, normalizedCode);
      const pending = pendingRef.current;
      pendingRef.current = null;
      setCode("");
      setOpen(false);
      pending?.resolve();
    } catch (submitError) {
      setCode("");
      setError(
        submitError instanceof Error
          ? submitError.message
          : "Não foi possível confirmar o segundo fator.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  function switchFactor(next: MfaFactorType) {
    setFactorType(next);
    setCode("");
    setError(null);
  }

  return (
    <>
      {children}
      {open && (
        <Modal
          title="Confirmação de segurança"
          subtitle="Esta ação altera dados sensíveis e exige uma verificação recente."
          icon={<ShieldCheck size={20} />}
          size="sm"
          onClose={close}
        >
          {availability === "checking" ? (
            <div className="mfa-step-state" role="status">
              <span className="login-spinner" aria-hidden="true" />
              Verificando sua proteção MFA…
            </div>
          ) : availability === "disabled" ? (
            <div className="mfa-step-unavailable">
              <ShieldAlert size={24} aria-hidden="true" />
              <strong>Ative o MFA antes de continuar</strong>
              <p>
                Acesse Configurações › Segurança, conclua a ativação e tente
                esta operação novamente.
              </p>
              <Button variant="secondary" onClick={close}>
                Entendi
              </Button>
            </div>
          ) : availability === "error" ? (
            <div className="mfa-step-unavailable">
              <ShieldAlert size={24} aria-hidden="true" />
              <strong>Não foi possível iniciar a confirmação</strong>
              {error && <p role="alert">{error}</p>}
              <Button variant="secondary" onClick={close}>
                Fechar
              </Button>
            </div>
          ) : (
            <form className="mfa-step-form" onSubmit={submit} noValidate>
              <div
                className="mfa-factor-switch"
                role="group"
                aria-label="Método de confirmação"
              >
                <button
                  type="button"
                  className={factorType === "totp" ? "is-active" : ""}
                  aria-pressed={factorType === "totp"}
                  onClick={() => switchFactor("totp")}
                >
                  Autenticador
                </button>
                <button
                  type="button"
                  className={factorType === "recovery" ? "is-active" : ""}
                  aria-pressed={factorType === "recovery"}
                  onClick={() => switchFactor("recovery")}
                >
                  Recuperação
                </button>
              </div>

              <label className="mfa-code-field" htmlFor="mfa-step-code">
                <span>
                  {factorType === "totp"
                    ? "Código de 6 dígitos"
                    : "Código de recuperação"}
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
                  Cancelar
                </Button>
                <Button type="submit" variant="primary" disabled={submitting}>
                  {submitting ? "Confirmando…" : "Confirmar e continuar"}
                </Button>
              </div>
            </form>
          )}
        </Modal>
      )}
    </>
  );
}
