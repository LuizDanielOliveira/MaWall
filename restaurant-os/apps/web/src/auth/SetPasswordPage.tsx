import {
  CheckCircle2,
  Circle,
  Eye,
  EyeOff,
  HelpCircle,
  KeyRound,
  LockKeyhole,
} from "lucide-react";
import { useLayoutEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { api } from "../lib/api";
import { safeAuthErrorMessage } from "../lib/auth-error-message.js";
import {
  evaluatePassword,
  isPrivilegedPasswordRejection,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  PRIVILEGED_COMFORT_LENGTH,
  PRIVILEGED_MIN_WORDS,
} from "../lib/privileged-password-policy.js";

export function SetPasswordPage() {
  const { t } = useTranslation();
  const [{ token, invite }] = useState(() => {
    // Links novos carregam o segredo no fragmento, que nunca e enviado ao
    // servidor. O fallback de query preserva convites ja emitidos. Este
    // initializer e deliberadamente puro: StrictMode pode executa-lo duas vezes.
    const hashParams = new URLSearchParams(window.location.hash.slice(1));
    const queryParams = new URLSearchParams(window.location.search);
    const rawToken = hashParams.get("token") ?? queryParams.get("token") ?? "";
    const mode = hashParams.get("mode") ?? queryParams.get("mode");
    return { token: rawToken, invite: mode === "invite" };
  });

  useLayoutEffect(() => {
    // Layout effect roda depois do commit e antes do paint, preservando o token
    // em memoria e removendo-o da barra/historico o mais cedo possivel.
    window.history.replaceState(
      window.history.state,
      "",
      window.location.pathname,
    );
  }, []);
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [complete, setComplete] = useState(false);
  // Ligado quando o servidor RECUSA por politica de conta privilegiada. Todo
  // convite (OWNER_INVITE) e de dono e ja nasce com a lista aberta; um link de
  // recuperacao de admin/gerente cai na mesma politica e a tela so descobre
  // pelo codigo do 400 — sem chutar pelo texto da mensagem.
  const [serverDemandsStrong, setServerDemandsStrong] = useState(false);
  const privileged = invite || serverDemandsStrong;
  const evaluation = evaluatePassword(password, { privileged });

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (!token) {
      setError(t("auth.accountAction.invalidLink"));
      return;
    }
    // Barra SO a regra dura do servidor. As orientacoes de forca avisam e nunca
    // bloqueiam: uma senha aleatoria curta pode ser aceita pelo estimador, e
    // inventar aqui uma politica mais dura que a real seria outro beco.
    if (!evaluation.canSubmit) {
      setError(
        t("auth.accountAction.passwordMin", {
          min: PASSWORD_MIN_LENGTH,
          max: PASSWORD_MAX_LENGTH,
        }),
      );
      return;
    }
    if (password !== confirmation) {
      setError(t("auth.accountAction.passwordMismatch"));
      return;
    }
    setPending(true);
    try {
      await api.completeAccountAction(token, password);
      setComplete(true);
      setPassword("");
      setConfirmation("");
    } catch (cause) {
      if (isPrivilegedPasswordRejection(cause)) setServerDemandsStrong(true);
      setError(
        safeAuthErrorMessage(cause, {
          surface: "password-reset",
          fallback: t("auth.accountAction.failed"),
          translate: (key, values) => t(`auth.safeErrors.${key}`, values),
        }),
      );
    } finally {
      setPending(false);
    }
  }

  return (
    <main className="mfa-recovery-shell">
      <section
        className="mfa-recovery-card identity-action-card"
        aria-labelledby="identity-action-title"
      >
        <header>
          <span aria-hidden="true">
            <KeyRound size={22} />
          </span>
          <div>
            <h1 id="identity-action-title">
              {invite
                ? t("auth.accountAction.inviteTitle")
                : t("auth.accountAction.resetTitle")}
            </h1>
            <p>
              {invite
                ? t("auth.accountAction.inviteBody")
                : t("auth.accountAction.resetBody")}
            </p>
          </div>
        </header>

        {complete ? (
          <div className="mfa-recovery-finish">
            <CheckCircle2 size={24} aria-hidden="true" />
            <strong>{t("auth.accountAction.completeTitle")}</strong>
            <p>{t("auth.accountAction.completeBody")}</p>
            <a className="login-submit" href="/">
              {t("auth.accountAction.goToLogin")}
            </a>
          </div>
        ) : (
          <form className="login-access-form" onSubmit={submit} noValidate>
            <div className="login-field-group">
              <label htmlFor="new-password">
                {t("auth.accountAction.passwordLabel")}
              </label>
              <div className="login-field-control">
                <LockKeyhole size={18} aria-hidden="true" />
                <input
                  id="new-password"
                  type={showPassword ? "text" : "password"}
                  value={password}
                  autoComplete="new-password"
                  minLength={PASSWORD_MIN_LENGTH}
                  maxLength={PASSWORD_MAX_LENGTH}
                  required
                  autoFocus
                  aria-describedby="identity-password-policy"
                  onChange={(event) => setPassword(event.target.value)}
                />
                <button
                  type="button"
                  className="login-eye"
                  onClick={() => setShowPassword((value) => !value)}
                  aria-label={
                    showPassword
                      ? t("auth.login.hidePassword")
                      : t("auth.login.showPassword")
                  }
                >
                  {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
            </div>

            {/* A politica REAL, antes do submit. O que o servidor cobra desta
                conta fica na tela desde o primeiro caractere; o que so o
                servidor consegue conferir aparece marcado como tal. */}
            <div className="identity-policy" id="identity-password-policy">
              <p className="identity-policy__intro">
                {privileged
                  ? t("auth.accountAction.requirements.privilegedIntro")
                  : t("auth.accountAction.requirements.standardIntro")}
              </p>
              {privileged && (
                <p className="identity-policy__level">
                  <span
                    className="identity-policy__meter"
                    aria-hidden="true"
                    data-level={evaluation.level}
                  >
                    {Array.from({ length: evaluation.totalSteps }).map(
                      (_, index) => (
                        <span
                          key={index}
                          data-on={index < evaluation.filledSteps}
                        />
                      ),
                    )}
                  </span>
                  <span>
                    {t("auth.accountAction.strength.label")}:{" "}
                    <strong>
                      {t(`auth.accountAction.strength.${evaluation.level}`)}
                    </strong>
                  </span>
                </p>
              )}
              <ul className="identity-policy__list">
                {evaluation.checks.map((check) => (
                  <li key={check.id} data-status={check.status}>
                    <span aria-hidden="true">
                      {check.status === "MET" ? (
                        <CheckCircle2 size={15} />
                      ) : check.status === "UNVERIFIABLE" ? (
                        <HelpCircle size={15} />
                      ) : (
                        <Circle size={15} />
                      )}
                    </span>
                    <span>
                      {t(`auth.accountAction.requirements.${check.id}`, {
                        min: PASSWORD_MIN_LENGTH,
                        max: PASSWORD_MAX_LENGTH,
                        words: PRIVILEGED_MIN_WORDS,
                        chars: PRIVILEGED_COMFORT_LENGTH,
                      })}
                    </span>
                    <span className="sr-only">
                      {t(
                        `auth.accountAction.requirements.status.${check.status}`,
                      )}
                    </span>
                  </li>
                ))}
              </ul>
              {privileged && (
                <p className="identity-policy__note">
                  {t("auth.accountAction.requirements.serverNote")}
                </p>
              )}
            </div>

            <div className="login-field-group">
              <label htmlFor="confirm-password">
                {t("auth.accountAction.confirmLabel")}
              </label>
              <div className="login-field-control">
                <LockKeyhole size={18} aria-hidden="true" />
                <input
                  id="confirm-password"
                  type="password"
                  value={confirmation}
                  autoComplete="new-password"
                  minLength={PASSWORD_MIN_LENGTH}
                  maxLength={PASSWORD_MAX_LENGTH}
                  required
                  onChange={(event) => setConfirmation(event.target.value)}
                />
              </div>
            </div>
            {error && (
              <div className="login-message is-error" role="alert">
                {error}
              </div>
            )}
            <button className="login-submit" type="submit" disabled={pending}>
              {pending
                ? t("auth.accountAction.saving")
                : t("auth.accountAction.save")}
            </button>
          </form>
        )}
      </section>
    </main>
  );
}
