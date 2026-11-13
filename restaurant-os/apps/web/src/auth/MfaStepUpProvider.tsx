import { DialogPresence } from "../ui/dialog-presence";
import {
  Suspense,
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
// Do arquivo, nao do barril: o provider e da entrada, e o barril arrastaria
// para ela todo componente que alguma rota usa.
import { Modal } from "../ui/components/Modal";
import { retryableLazyComponent } from "../lib/retryable-lazy";
// O modal abre sem clique anterior em qualquer rota autenticada, entao esta
// folha tem de estar no CSS do entry — o resto de `mfa.css` viaja com o chunk
// de cada tela de identidade desde 03/09/2026.
import "./mfa-step-up.css";

const MfaStepUpDialog = retryableLazyComponent(() => import("./MfaStepUpDialog"));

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
        <Suspense fallback={<Modal title={t("auth.stepUp.title")} onClose={close} size="sm"><p role="status">{t("auth.stepUp.checking")}</p></Modal>}>
          <MfaStepUpDialog availability={availability} factorType={factorType} code={code}
            error={error} submitting={submitting} onClose={close} onSubmit={submit}
            onSwitchFactor={switchFactor} onChangeCode={(value) => {
              errorRevision.current += 1;
              setCode(factorType === "totp" ? value.replace(/\D/g, "").slice(0, 6) : value.replace(/\s/g, "").slice(0, 32));
            }} />
        </Suspense>
      )}</DialogPresence>
    </>
  );
}
