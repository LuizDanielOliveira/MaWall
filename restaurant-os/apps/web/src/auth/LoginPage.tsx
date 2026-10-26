import {
  ArrowLeft,
  ArrowRight,
  Check,
  Eye,
  EyeOff,
  Mail,
  ShieldCheck,
} from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import {
  type AuthUser,
  type LoginMfaChallenge,
  type MfaFactorType,
} from "../lib/api";
import { safeAuthErrorMessage } from "../lib/auth-error-message.js";
import {
  PASSWORD_MIN_LENGTH,
  PASSWORD_MAX_LENGTH,
} from "../lib/privileged-password-policy.js";
import { AuthLayout } from "./AuthLayout";
import { readRememberedAccount, rememberAccount } from "./remembered-account";
import { useAuth } from "./use-auth";
import { useAuthDeadline } from "./use-auth-deadline";
import { usePasswordRecovery } from "./use-password-recovery";

type View = "credentials" | "mfa" | "forgot" | "sent";
const validEmail = (value: string) =>
  value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);

/** Never invent a lockout from client-side attempt counts. */
function retryDeadline(cause: unknown) {
  const error = cause as {
    status?: number;
    payload?: { code?: string; retryAfterSeconds?: number };
  } | null;
  const seconds = error?.payload?.retryAfterSeconds;
  return (error?.status === 429 ||
    error?.payload?.code === "ACCOUNT_TEMPORARILY_LOCKED") &&
    Number.isInteger(seconds) &&
    seconds! > 0 &&
    seconds! <= 86_400
    ? Date.now() + seconds! * 1000
    : null;
}

export function LoginPage() {
  const { login, completeMfaLogin, clearAuthMessages, loading, error, notice,
    logout, logoutIntent, logoutInFlight } =
    useAuth();
  const { t, i18n } = useTranslation();
  const [recent, setRecent] = useState(readRememberedAccount);
  const [view, setView] = useState<View>(() =>
    new URLSearchParams(window.location.search).get("recover") === "1"
      ? "forgot"
      : "credentials",
  );
  const [email, setEmail] = useState(recent?.email ?? "");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [remember, setRemember] = useState(Boolean(recent));
  const [touchedEmail, setTouchedEmail] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [capsLock, setCapsLock] = useState(false);
  const [succeeded, setSucceeded] = useState(false);
  const [challenge, setChallenge] = useState<LoginMfaChallenge | null>(null);
  const [factorType, setFactorType] = useState<MfaFactorType>("totp");
  const [mfaCode, setMfaCode] = useState("");
  const [otpFocused, setOtpFocused] = useState(false);
  const [lockUntil, setLockUntil] = useState<number | null>(null);
  const [submittedEmail, setSubmittedEmail] = useState("");
  const recovery = usePasswordRecovery(view === "forgot" || view === "sent");
  const busy = useRef(false);
  const rememberLogin = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);
  const lockLeft = useAuthDeadline(lockUntil);
  const mfaDeadline = challenge ? Date.parse(challenge.expiresAt) : null;
  const mfaLeft = useAuthDeadline(mfaDeadline);
  const mfaExpired =
    Boolean(challenge) && (!Number.isFinite(mfaDeadline) || mfaLeft === 0);
  const emailInvalid = touchedEmail && !validEmail(email.trim());
  const firstName = recent?.name.trim().split(/\s+/)[0];
  const errorMessage =
    localError ??
    (view === "forgot" || view === "sent" ? recovery.error : error);

  useEffect(() => {
    // Let the user open the keyboard on arrival; MFA still focuses after login.
    if (
      view === "credentials" &&
      (window.matchMedia?.("(max-width: 820px)").matches ||
        window.matchMedia?.("(pointer: coarse)").matches)
    )
      return;
    const target =
      view === "sent"
        ? document.getElementById("login-title")
        : view === "mfa"
          ? codeRef.current
          : formRef.current?.querySelector<HTMLInputElement>(
              recent && view === "credentials"
                ? "#login-password"
                : "#login-email",
            );
    target?.focus({ preventScroll: true });
  }, [view, recent, factorType]);

  function clearErrors() {
    setLocalError(null);
    clearAuthMessages();
  }
  function backToLogin() {
    recovery.reset();
    clearErrors();
    setChallenge(null);
    setMfaCode("");
    setPassword("");
    setShowPassword(false);
    setCapsLock(false);
    setView("credentials");
  }
  function confirmed(user?: AuthUser) {
    // Runs only after the API has replayed its httpOnly cookie successfully.
    rememberAccount(
      rememberLogin.current
        ? { email: user?.email ?? submittedEmail, name: user?.name ?? "" }
        : null,
    );
    setSucceeded(true);
  }
  async function submitMfa(code: string) {
    if (busy.current || loading || succeeded || !challenge) return;
    clearErrors();
    if (!Number.isFinite(mfaDeadline) || mfaDeadline! <= Date.now()) {
      setLocalError(t("auth.loginV5.mfaExpired"));
      return;
    }
    const normalized = code.trim().replace(/\s+/g, "");
    if (
      !(factorType === "totp"
        ? /^\d{6}$/.test(normalized)
        : /^[A-Za-z0-9-]{6,32}$/.test(normalized))
    ) {
      setLocalError(
        t(
          factorType === "totp"
            ? "auth.mfa.totpDigits"
            : "auth.mfa.recoveryInvalid",
        ),
      );
      codeRef.current?.focus();
      return;
    }
    busy.current = true;
    try {
      await completeMfaLogin(
        challenge.challengeToken,
        factorType,
        normalized,
        confirmed,
      );
      setMfaCode("");
    } catch (cause) {
      setMfaCode("");
      setLocalError(
        safeAuthErrorMessage(cause, {
          surface: "mfa-login",
          fallback: t("auth.mfa.confirmFailed"),
          translate: (key, values) => t(`auth.safeErrors.${key}`, values),
        }),
      );
      codeRef.current?.focus();
    } finally {
      busy.current = false;
    }
  }
  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy.current || loading || succeeded || recovery.pending) return;
    if (view === "mfa") {
      await submitMfa(mfaCode);
      return;
    }
    const data = new FormData(event.currentTarget);
    const nextEmail = String(data.get("email") ?? "")
      .trim()
      .toLowerCase();
    clearErrors();
    setEmail(nextEmail);
    if (!validEmail(nextEmail)) {
      setTouchedEmail(true);
      setLocalError(t("auth.login.emailInvalid"));
      formRef.current?.querySelector<HTMLInputElement>("#login-email")?.focus();
      return;
    }
    if (view === "forgot") {
      setSubmittedEmail(nextEmail);
      if (await recovery.request(nextEmail)) setView("sent");
      return;
    }
    if (lockUntil && lockUntil > Date.now()) return;
    const nextPassword = String(data.get("password") ?? "");
    // Read the DOM so browser autofill is authoritative, including remember.
    const nextRemember = data.get("remember") !== null;
    if (
      nextPassword.length < PASSWORD_MIN_LENGTH ||
      nextPassword.length > PASSWORD_MAX_LENGTH
    ) {
      setLocalError(t("auth.login.passwordMin"));
      passwordRef.current?.focus();
      return;
    }
    rememberLogin.current = nextRemember;
    setSubmittedEmail(nextEmail);
    busy.current = true;
    try {
      const response = await login(
        nextEmail,
        nextPassword,
        nextRemember,
        (user) => {
          rememberAccount(
            nextRemember
              ? { email: user?.email ?? nextEmail, name: user?.name ?? "" }
              : null,
          );
          setSucceeded(true);
        },
      );
      setPassword("");
      setShowPassword(false);
      setCapsLock(false);
      if (response.mfaRequired) {
        setChallenge(response);
        setFactorType("totp");
        setMfaCode("");
        setView("mfa");
      }
    } catch (cause) {
      setPassword("");
      setLockUntil(retryDeadline(cause));
      setLocalError(
        safeAuthErrorMessage(cause, {
          surface: "login",
          fallback: t("auth.login.failed"),
          translate: (key, values) => t(`auth.safeErrors.${key}`, values),
        }),
      );
      passwordRef.current?.focus();
    } finally {
      busy.current = false;
    }
  }
  const title =
    view === "mfa"
      ? t("auth.loginV5.mfaTitle")
      : view === "forgot"
        ? t("auth.loginV5.forgotTitle")
        : view === "sent"
          ? t("auth.loginV5.sentTitle")
          : firstName
            ? t("auth.loginV5.recentTitle", { name: firstName })
            : t("auth.login.submit");
  const pending = loading || recovery.pending || logoutInFlight || logoutIntent?.status === "pending";

  return (
    <AuthLayout stage={view}>
      <div className="login-step" key={view}>
        <header className="login-heading">
          {view === "sent" && (
            <span className="login-state-icon" aria-hidden="true">
              <Mail size={20} />
            </span>
          )}
          <h1 id="login-title" tabIndex={-1}>
            {title}
          </h1>
          {view === "mfa" && (
            <p>
              {t(
                factorType === "totp"
                  ? "auth.loginV5.totpSubtitle"
                  : "auth.loginV5.recoverySubtitle",
              )}
            </p>
          )}
          {view === "forgot" && <p>{t("auth.loginV5.forgotSubtitle")}</p>}
          {view === "sent" && (
            <p>{t("auth.loginV5.sentSubtitle", { email: submittedEmail })}</p>
          )}
          {notice && (
            <p className="login-message is-notice" role="status">
              <Check size={16} aria-hidden="true" />
              {notice}
            </p>
          )}
        </header>

        {logoutIntent && logoutIntent.status !== "confirmed" && (
          <div className="login-confirmation">
            <p className="login-message is-error" role="alert">
              {t(logoutInFlight ? "auth.session.logoutPending" : "auth.session.logoutUnconfirmed")}
            </p>
            {!logoutIntent.durable && (
              <p className="login-message is-error">{t("auth.session.logoutStorageUnavailable")}</p>
            )}
            <button type="button" className="login-link" onClick={logout}
              disabled={logoutInFlight || loading}>
              {t("auth.session.retryLogout")}
            </button>
          </div>
        )}

        {view === "sent" ? (
          <div className="login-confirmation">
            {recovery.expiresAt &&
              Number.isFinite(Date.parse(recovery.expiresAt)) && (
                <p>
                  {t("auth.loginV5.linkExpiry", {
                    time: new Intl.DateTimeFormat(i18n.language, {
                      dateStyle: "short",
                      timeStyle: "short",
                    }).format(new Date(recovery.expiresAt)),
                  })}
                </p>
              )}
            {errorMessage && (
              <p className="login-message is-error" role="alert">
                {errorMessage}
              </p>
            )}
            <div className="login-confirmation-actions">
              <button
                type="button"
                className="login-link"
                disabled={recovery.pending || recovery.cooldown > 0}
                onClick={() => void recovery.request(submittedEmail)}
              >
                {recovery.pending
                  ? t("auth.login.recoverySending")
                  : recovery.cooldown > 0
                    ? t("auth.loginV5.resendIn", { seconds: recovery.cooldown })
                    : t("auth.loginV5.resend")}
              </button>
              <button
                type="button"
                className="login-link is-muted"
                disabled={recovery.pending}
                onClick={backToLogin}
              >
                {t("auth.loginV5.backToLogin")}
              </button>
            </div>
          </div>
        ) : (
          <form
            ref={formRef}
            onSubmit={handleSubmit}
            className="login-access-form"
            noValidate
            aria-busy={pending}
          >
            <fieldset disabled={pending || succeeded}>
              {view === "credentials" && recent ? (
                <div className="login-recent">
                  <span className="login-avatar" aria-hidden="true">
                    {(recent.name || recent.email)
                      .split(/[\s.@_-]+/)
                      .slice(0, 2)
                      .map((part) => part[0])
                      .join("")
                      .toUpperCase()}
                  </span>
                  <span className="login-recent-email" title={recent.email}>
                    {recent.email}
                  </span>
                  <input name="email" type="hidden" value={recent.email} />
                  <button
                    type="button"
                    className="login-link"
                    onClick={() => {
                      rememberAccount(null);
                      setRecent(null);
                      setEmail("");
                      setPassword("");
                      setRemember(false);
                      setTouchedEmail(false);
                      clearErrors();
                    }}
                  >
                    {t("auth.loginV5.switchAccount")}
                  </button>
                </div>
              ) : (
                view !== "mfa" && (
                  <div className="login-field-group">
                    <label htmlFor="login-email">
                      {t("auth.login.emailLabel")}
                    </label>
                    <div
                      className={`login-field-control${emailInvalid ? " is-invalid" : ""}`}
                    >
                      <input
                        id="login-email"
                        name="email"
                        type="email"
                        inputMode="email"
                        autoComplete="username"
                        autoCapitalize="none"
                        spellCheck={false}
                        placeholder={t("auth.login.emailPlaceholder")}
                        maxLength={254}
                        required
                        value={email}
                        aria-invalid={emailInvalid}
                        aria-describedby={
                          emailInvalid ? "login-email-hint" : undefined
                        }
                        onChange={(event) => {
                          setEmail(event.target.value);
                          clearErrors();
                        }}
                        onBlur={() => setTouchedEmail(true)}
                      />
                    </div>
                    {emailInvalid && (
                      <span id="login-email-hint" className="login-field-hint">
                        {t("auth.login.emailInvalid")}
                      </span>
                    )}
                  </div>
                )
              )}
              {view === "credentials" && (
                <>
                  <div className="login-field-group">
                    <label htmlFor="login-password">
                      {t("auth.login.passwordLabel")}
                    </label>
                    <div
                      className={`login-field-control${errorMessage && !emailInvalid ? " is-invalid" : ""}`}
                    >
                      <input
                        ref={passwordRef}
                        id="login-password"
                        name="password"
                        type={showPassword ? "text" : "password"}
                        autoComplete="current-password"
                        placeholder={t("auth.login.passwordPlaceholder")}
                        minLength={PASSWORD_MIN_LENGTH}
                        maxLength={PASSWORD_MAX_LENGTH}
                        required
                        value={password}
                        aria-invalid={Boolean(errorMessage) && !emailInvalid}
                        aria-describedby={
                          [
                            capsLock && "login-caps-lock",
                            errorMessage && "login-message",
                          ]
                            .filter(Boolean)
                            .join(" ") || undefined
                        }
                        onChange={(event) => {
                          setPassword(event.target.value);
                          clearErrors();
                        }}
                        onKeyDown={(event) =>
                          setCapsLock(event.getModifierState("CapsLock"))
                        }
                        onKeyUp={(event) =>
                          setCapsLock(event.getModifierState("CapsLock"))
                        }
                        onBlur={() => setCapsLock(false)}
                      />
                      <button
                        type="button"
                        className="login-eye"
                        aria-label={t(
                          showPassword
                            ? "auth.login.hidePassword"
                            : "auth.login.showPassword",
                        )}
                        aria-pressed={showPassword}
                        onClick={() => {
                          setShowPassword((value) => !value);
                          passwordRef.current?.focus();
                        }}
                      >
                        {showPassword ? (
                          <EyeOff size={18} aria-hidden="true" />
                        ) : (
                          <Eye size={18} aria-hidden="true" />
                        )}
                      </button>
                    </div>
                    {capsLock && (
                      <span
                        id="login-caps-lock"
                        className="login-caps-lock"
                        role="status"
                      >
                        {t("auth.login.capsLock")}
                      </span>
                    )}
                  </div>
                  <div className="login-options">
                    <label className="login-check">
                      <input
                        type="checkbox"
                        name="remember"
                        checked={remember}
                        onChange={(event) => setRemember(event.target.checked)}
                      />
                      {t("auth.loginV5.remember")}
                    </label>
                    <button
                      type="button"
                      className="login-link"
                      onClick={() => {
                        clearErrors();
                        setPassword("");
                        setShowPassword(false);
                        recovery.reset();
                        setView("forgot");
                      }}
                    >
                      {t("auth.login.forgot")}
                    </button>
                  </div>
                </>
              )}
              {view === "mfa" && (
                <>
                  <div className="login-field-group">
                    <label className="sr-only" htmlFor="login-mfa-code">
                      {t(
                        factorType === "totp"
                          ? "auth.mfa.totpCodeLabel"
                          : "auth.mfa.recoveryCodeLabel",
                      )}
                    </label>
                    <div
                      className={
                        factorType === "totp"
                          ? `login-otp${otpFocused ? " is-focused" : ""}${errorMessage ? " is-invalid" : ""}`
                          : "login-field-control login-recovery-code"
                      }
                    >
                      {factorType === "totp" &&
                        Array.from({ length: 6 }, (_, index) => (
                          <span
                            key={index}
                            className={`login-otp-box${index === Math.min(mfaCode.length, 5) ? " is-active" : ""}`}
                            aria-hidden="true"
                          >
                            {mfaCode[index] ||
                              (otpFocused && index === mfaCode.length ? (
                                <span className="login-otp-caret" />
                              ) : (
                                ""
                              ))}
                          </span>
                        ))}
                      <input
                        ref={codeRef}
                        id="login-mfa-code"
                        name="code"
                        type="text"
                        inputMode={factorType === "totp" ? "numeric" : "text"}
                        autoComplete="one-time-code"
                        autoCapitalize="none"
                        spellCheck={false}
                        maxLength={32}
                        value={mfaCode}
                        placeholder={
                          factorType === "recovery"
                            ? "xxxx-xxxx-xxxx"
                            : undefined
                        }
                        aria-invalid={Boolean(errorMessage) || mfaExpired}
                        aria-describedby={
                          errorMessage ? "login-message" : "login-mfa-expiry"
                        }
                        onFocus={() => setOtpFocused(true)}
                        onBlur={() => setOtpFocused(false)}
                        onChange={(event) => {
                          const code =
                            factorType === "totp"
                              ? event.target.value
                                  .replace(/\D/g, "")
                                  .slice(0, 6)
                              : event.target.value
                                  .replace(/\s/g, "")
                                  .slice(0, 32);
                          setMfaCode(code);
                          clearErrors();
                          if (factorType === "totp" && code.length === 6)
                            void submitMfa(code);
                        }}
                      />
                    </div>
                  </div>
                  <div className="login-mfa-tools">
                    <button
                      type="button"
                      className="login-link"
                      onClick={() => {
                        setFactorType((value) =>
                          value === "totp" ? "recovery" : "totp",
                        );
                        setMfaCode("");
                        clearErrors();
                      }}
                    >
                      {t(
                        factorType === "totp"
                          ? "auth.loginV5.useRecovery"
                          : "auth.loginV5.useTotp",
                      )}
                    </button>
                    <p
                      id="login-mfa-expiry"
                      className={`login-challenge-expiry${mfaExpired ? " is-expired" : ""}`}
                    >
                      {t("auth.loginV5.expiresIn")}{" "}
                      <time>
                        {Math.floor(mfaLeft / 60)}:
                        {String(mfaLeft % 60).padStart(2, "0")}
                      </time>
                    </p>
                  </div>
                  {mfaExpired && (
                    <p className="login-message is-error" role="alert">
                      {t("auth.loginV5.mfaExpired")}
                    </p>
                  )}
                </>
              )}
            </fieldset>
            {errorMessage && (
              <p
                id="login-message"
                className="login-message is-error"
                role="alert"
              >
                <ShieldCheck size={16} aria-hidden="true" />
                {errorMessage}
              </p>
            )}
            <button
              className={`login-submit${succeeded ? " is-success" : ""}`}
              type="submit"
              disabled={
                pending ||
                succeeded ||
                (view === "credentials" && lockLeft > 0) ||
                (view === "mfa" && mfaExpired) ||
                (view === "forgot" && recovery.cooldown > 0)
              }
              aria-busy={pending}
            >
              {succeeded ? (
                <>
                  <Check size={19} aria-hidden="true" />
                  {t("auth.loginV5.accessGranted")}
                </>
              ) : pending ? (
                <>
                  <span className="login-spinner" aria-hidden="true" />
                  {t(
                    view === "mfa"
                      ? "auth.mfa.confirming"
                      : view === "forgot"
                        ? "auth.login.recoverySending"
                        : "auth.login.verifying",
                  )}
                </>
              ) : view === "credentials" && lockLeft > 0 ? (
                t("auth.loginV5.waitSeconds", { seconds: lockLeft })
              ) : view === "forgot" && recovery.cooldown > 0 ? (
                t("auth.loginV5.resendIn", { seconds: recovery.cooldown })
              ) : (
                <>
                  {t(
                    view === "mfa"
                      ? "auth.mfa.submit"
                      : view === "forgot"
                        ? "auth.loginV5.sendLink"
                        : "auth.login.submit",
                  )}
                  <ArrowRight size={18} aria-hidden="true" />
                </>
              )}
            </button>
            {view !== "credentials" && (
              <button
                type="button"
                className="login-link login-back is-muted"
                disabled={pending}
                onClick={backToLogin}
              >
                <ArrowLeft size={15} aria-hidden="true" />
                {t(
                  view === "mfa"
                    ? "auth.loginV5.otherAccount"
                    : "auth.loginV5.back",
                )}
              </button>
            )}
          </form>
        )}
      </div>
    </AuthLayout>
  );
}
