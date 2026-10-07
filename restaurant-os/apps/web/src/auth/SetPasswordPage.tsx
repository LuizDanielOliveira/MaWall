import {
  CheckCircle2,
  Circle,
  Eye,
  EyeOff,
  HelpCircle,
  KeyRound,
  LockKeyhole,
} from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { api } from "../lib/api";
import { safeAuthErrorMessage } from "../lib/auth-error-message.js";
import { AuthLayout } from "./AuthLayout";
import {
  evaluatePassword,
  isPrivilegedPasswordRejection,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  PRIVILEGED_COMFORT_LENGTH,
  PRIVILEGED_MIN_WORDS,
} from "../lib/privileged-password-policy.js";
// A mesma folha V5 acompanha as telas de login e troca de senha.
import "../login.css";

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
  const [invalidLink, setInvalidLink] = useState(!token);
  useLayoutEffect(() => {
    if (complete || invalidLink)
      document
        .getElementById("identity-action-title")
        ?.focus({ preventScroll: true });
  }, [complete, invalidLink]);
  const submitting = useRef(false);
  const passwordRef = useRef<HTMLInputElement>(null);
  const confirmationRef = useRef<HTMLInputElement>(null);
  // Ligado quando o servidor RECUSA por politica de conta privilegiada. Todo
  // convite (OWNER_INVITE) e de dono e ja nasce com a lista aberta; um link de
  // recuperacao de admin/gerente cai na mesma politica e a tela so descobre
  // pelo codigo do 400 — sem chutar pelo texto da mensagem.
  const [serverDemandsStrong, setServerDemandsStrong] = useState(false);
  const privileged = invite || serverDemandsStrong;
  const evaluation = evaluatePassword(password, { privileged });

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current || complete) return;
    const data = new FormData(event.currentTarget);
    const password = String(data.get("password") ?? "");
    const confirmation = String(data.get("confirmation") ?? "");
    const evaluation = evaluatePassword(password, { privileged });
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
      confirmationRef.current?.focus();
      return;
    }
    setPending(true);
    submitting.current = true;
    try {
      await api.completeAccountAction(token, password);
      setComplete(true);
      setPassword("");
      setConfirmation("");
    } catch (cause) {
      const weakPassword = isPrivilegedPasswordRejection(cause);
      if (weakPassword) setServerDemandsStrong(true);
      const rejection = cause as {
        status?: number;
        payload?: { code?: string; message?: unknown };
      };
      // Legacy API tokens use an unstructured 400. DTO validation must remain editable.
      const invalidToken =
        (rejection?.status === 400 &&
          rejection.payload?.message ===
            "Link invalido, expirado ou ja utilizado.") ||
        [401, 404, 409, 410].includes(rejection?.status ?? 0) ||
        [
          "ACCOUNT_ACTION_ALREADY_USED",
          "ACCOUNT_ACTION_TOKEN_EXPIRED",
          "ACCOUNT_ACTION_TOKEN_INVALID",
        ].includes(rejection?.payload?.code ?? "");
      if (invalidToken) setInvalidLink(true);
      setError(
        rejection?.status === 400 && !weakPassword && !invalidToken
          ? t("auth.accountAction.failed")
          : safeAuthErrorMessage(cause, {
              surface: "password-reset",
              fallback: t("auth.accountAction.failed"),
              translate: (key, values) => t(`auth.safeErrors.${key}`, values),
            }),
      );
    } finally {
      submitting.current = false;
      setPending(false);
    }
  }

  return (
    <AuthLayout
      stage={complete ? "reset-done" : invalidLink ? "invalid-link" : "reset"}
      labelledBy="identity-action-title"
    >
      <div
        className="login-step"
        key={complete ? "complete" : invalidLink ? "invalid" : "form"}
      >
        <header className="login-heading">
          <span
            className={`login-state-icon${complete ? " is-success" : ""}`}
            aria-hidden="true"
          >
            {complete ? <CheckCircle2 size={22} /> : <KeyRound size={22} />}
          </span>
          <div className="login-heading">
            <h1 id="identity-action-title" tabIndex={-1}>
              {complete
                ? t("auth.loginV5.resetDoneTitle")
                : invalidLink
                  ? t("auth.loginV5.invalidLinkTitle")
                  : invite
                    ? t("auth.accountAction.inviteTitle")
                    : t("auth.accountAction.resetTitle")}
            </h1>
            <p>
              {complete
                ? t("auth.accountAction.completeBody")
                : invalidLink
                  ? t("auth.loginV5.invalidLinkBody")
                  : invite
                    ? t("auth.accountAction.inviteBody")
                    : t("auth.accountAction.resetBody")}
            </p>
          </div>
        </header>

        {complete ? (
          <div className="login-confirmation" role="status">
            <a className="login-submit" href="/">
              {t("auth.accountAction.goToLogin")}
            </a>
          </div>
        ) : invalidLink ? (
          <div className="login-confirmation">
            {error && (
              <p className="login-message is-error" role="alert">
                {error}
              </p>
            )}
            <a className="login-submit" href="/?recover=1">
              {t("auth.loginV5.requestNewLink")}
            </a>
            <a className="login-link is-muted" href="/">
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
                  ref={passwordRef}
                  id="new-password"
                  name="password"
                  type={showPassword ? "text" : "password"}
                  value={password}
                  autoComplete="new-password"
                  minLength={PASSWORD_MIN_LENGTH}
                  maxLength={PASSWORD_MAX_LENGTH}
                  required
                  disabled={pending}
                  autoFocus={
                    !window.matchMedia?.("(max-width: 820px)").matches &&
                    !window.matchMedia?.("(pointer: coarse)").matches
                  }
                  aria-describedby="identity-password-policy"
                  onChange={(event) => {
                    setPassword(event.target.value);
                    setError(null);
                  }}
                />
                <button
                  type="button"
                  className="login-eye"
                  onClick={() => {
                    setShowPassword((value) => !value);
                    passwordRef.current?.focus();
                  }}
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
              {password.length > 0 && (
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
                  ref={confirmationRef}
                  id="confirm-password"
                  name="confirmation"
                  type="password"
                  value={confirmation}
                  autoComplete="new-password"
                  minLength={PASSWORD_MIN_LENGTH}
                  maxLength={PASSWORD_MAX_LENGTH}
                  required
                  disabled={pending}
                  aria-invalid={
                    Boolean(confirmation) && confirmation !== password
                  }
                  aria-describedby={error ? "identity-action-error" : undefined}
                  onChange={(event) => {
                    setConfirmation(event.target.value);
                    setError(null);
                  }}
                />
              </div>
            </div>
            {confirmation && confirmation === password && (
              <span className="login-confirm-match">
                <CheckCircle2 size={15} aria-hidden="true" />
                {t("auth.loginV5.passwordsMatch")}
              </span>
            )}
            {error && (
              <div
                id="identity-action-error"
                className="login-message is-error"
                role="alert"
              >
                {error}
              </div>
            )}
            <button
              className="login-submit"
              type="submit"
              disabled={pending}
              aria-busy={pending}
            >
              {pending && <span className="login-spinner" aria-hidden="true" />}
              {pending
                ? t("auth.accountAction.saving")
                : t("auth.accountAction.save")}
            </button>
            <a className="login-link is-muted login-back" href="/">
              {t("auth.loginV5.cancel")}
            </a>
          </form>
        )}
      </div>
    </AuthLayout>
  );
}
