import { KeyRound, LogOut, Mail } from "lucide-react";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { AuthLayout } from "./AuthLayout";
import { useAuth } from "./use-auth";
import { usePasswordRecovery } from "./use-password-recovery";

/** Remains before every operational route; only the server clears this gate. */
export function MustChangePasswordGate() {
  const { t } = useTranslation();
  const { user, logout } = useAuth();
  const recovery = usePasswordRecovery();
  useEffect(() => {
    document
      .getElementById("ros-must-change-title")
      ?.focus({ preventScroll: true });
  }, [recovery.sent]);
  return (
    <AuthLayout
      stage={recovery.sent ? "temporary-password-sent" : "temporary-password"}
      labelledBy="ros-must-change-title"
    >
      <div className="login-step" key={recovery.sent ? "sent" : "request"}>
        <header className="login-heading">
          <span className="login-state-icon" aria-hidden="true">
            {recovery.sent ? <Mail size={20} /> : <KeyRound size={20} />}
          </span>
          <h1 id="ros-must-change-title" tabIndex={-1}>
            {t(
              recovery.sent
                ? "auth.loginV5.sentTitle"
                : "auth.loginV5.temporaryTitle",
            )}
          </h1>
          <p>
            {t(
              recovery.sent ? "auth.mustChange.sent" : "auth.mustChange.body",
              { email: user?.email ?? "" },
            )}
          </p>
        </header>
        <div className="login-confirmation">
          {!recovery.sent && (
            <p className="login-message is-info">
              {t("auth.mustChange.deadline")}
            </p>
          )}
          {recovery.error && (
            <p className="login-message is-error" role="alert">
              {recovery.error}
            </p>
          )}
          <button
            type="button"
            className={recovery.sent ? "login-link" : "login-submit"}
            aria-busy={recovery.pending}
            disabled={recovery.pending || recovery.cooldown > 0}
            onClick={() => {
              if (user?.email) void recovery.request(user.email);
            }}
          >
            {recovery.pending
              ? t("auth.mustChange.sending")
              : recovery.cooldown > 0
                ? t("auth.loginV5.resendIn", { seconds: recovery.cooldown })
                : t(
                    recovery.sent
                      ? "auth.loginV5.resend"
                      : "auth.loginV5.sendChangeLink",
                  )}
          </button>
          <button
            type="button"
            className="login-link is-muted"
            onClick={logout}
          >
            <LogOut size={15} aria-hidden="true" />
            {t("auth.mustChange.signOut")}
          </button>
        </div>
      </div>
    </AuthLayout>
  );
}
