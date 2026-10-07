import { Check } from "lucide-react";
import { useEffect, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import type { AuthUser } from "../lib/api";
import { AuthLayout } from "./AuthLayout";

/** Presentation only: authorization and dashboard mounting happen immediately. */
export default function LoginWelcome({
  user,
  onComplete,
}: {
  user: AuthUser;
  onComplete: () => void;
}): ReactElement | null {
  const { t } = useTranslation();
  useEffect(() => {
    const timer = setTimeout(onComplete, 1300);
    const dismiss = (event: KeyboardEvent) => {
      if (event.key === "Escape") onComplete();
    };
    window.addEventListener("keydown", dismiss);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("keydown", dismiss);
    };
  }, [onComplete]);
  return (
    <div
      className="login-welcome"
      role="status"
      aria-live="polite"
      aria-atomic="true"
    >
      <AuthLayout stage="welcome" labelledBy="login-welcome-title">
        <div className="login-step">
          <header className="login-heading">
            <span className="login-state-icon is-success" aria-hidden="true">
              <Check size={24} strokeWidth={2.6} />
            </span>
            <h1 id="login-welcome-title">
              {t("auth.loginV5.welcome", {
                name:
                  (user.name ?? "").trim().split(/\s+/)[0] ||
                  t("auth.loginV5.team"),
              })}
            </h1>
            <div className="login-welcome-line" aria-hidden="true" />
            <p>{t("auth.loginV5.opening")}</p>
          </header>
          <button
            type="button"
            className="login-link login-back"
            onClick={onComplete}
          >
            {t("auth.loginV5.continue")}
          </button>
        </div>
      </AuthLayout>
    </div>
  );
}
