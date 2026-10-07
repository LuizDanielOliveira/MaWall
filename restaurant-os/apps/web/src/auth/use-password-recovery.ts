import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { api } from "../lib/api";
import { safeAuthErrorMessage } from "../lib/auth-error-message.js";
import { useAuthDeadline } from "./use-auth-deadline";

export function usePasswordRecovery(active = true) {
  const { t } = useTranslation();
  const [pending, setPending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deadline, setDeadline] = useState<number | null>(null);
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const generation = useRef(0);
  const busy = useRef(false);
  const cooldown = useAuthDeadline(deadline, active);
  useEffect(
    () => () => {
      generation.current += 1;
    },
    [],
  );

  function reset() {
    generation.current += 1;
    busy.current = false;
    setPending(false);
    setSent(false);
    setError(null);
    setExpiresAt(null);
    // Navigating away never bypasses the resend cooldown.
  }

  async function request(email: string) {
    if (busy.current || (deadline && deadline > Date.now())) return false;
    const requestGeneration = ++generation.current;
    busy.current = true;
    setPending(true);
    setError(null);
    try {
      const result = await api.requestPasswordReset(email);
      if (requestGeneration !== generation.current) return false;
      if (!result.accepted) {
        setError(t("auth.login.forgotUnavailable"));
        return false;
      }
      setSent(true);
      setDeadline(Date.now() + 60_000);
      setExpiresAt(result.expiresAt ?? null);
      return true;
    } catch (cause) {
      if (requestGeneration === generation.current) {
        setError(
          safeAuthErrorMessage(cause, {
            surface: "password-reset",
            fallback: t("auth.login.forgotFailed"),
            translate: (key, values) => t(`auth.safeErrors.${key}`, values),
          }),
        );
      }
      return false;
    } finally {
      if (requestGeneration === generation.current) {
        busy.current = false;
        setPending(false);
      }
    }
  }
  return { pending, sent, error, cooldown, expiresAt, request, reset };
}
