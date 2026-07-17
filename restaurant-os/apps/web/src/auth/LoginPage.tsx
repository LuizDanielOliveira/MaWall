import {
  AnimatePresence,
  m as motion,
  useReducedMotion,
} from "../design-system/v2/motion-elements";
import "../login.css";
import {
  Activity,
  ArrowRight,
  BrainCircuit,
  Eye,
  EyeOff,
  KeyRound,
  LockKeyhole,
  Mail,
  Radio,
  RotateCcw,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { RestaurantOsMark } from "../design-system/v2/BrandMark";
import type { LoginMfaChallenge, MfaFactorType } from "../lib/api";
import { useAuth } from "./auth-context";

export function LoginPage() {
  const { login, completeMfaLogin, clearAuthMessages, loading, error, notice } =
    useAuth();
  const { t } = useTranslation();
  const reduceMotion = useReducedMotion();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [remember, setRemember] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [shake, setShake] = useState(0);
  const [capsLock, setCapsLock] = useState(false);
  const [challenge, setChallenge] = useState<LoginMfaChallenge | null>(null);
  const [factorType, setFactorType] = useState<MfaFactorType>("totp");
  const [mfaCode, setMfaCode] = useState("");

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLocalError(null);
    setInfo(null);

    if (challenge) {
      const normalizedCode = mfaCode.trim().replace(/\s+/g, "");
      const valid =
        factorType === "totp"
          ? /^\d{6}$/.test(normalizedCode)
          : /^[A-Za-z0-9-]{6,32}$/.test(normalizedCode);
      if (!valid) {
        setLocalError(
          factorType === "totp"
            ? t("auth.mfa.totpDigits")
            : t("auth.mfa.recoveryInvalid"),
        );
        setShake((value) => value + 1);
        return;
      }

      try {
        await completeMfaLogin(
          challenge.challengeToken,
          factorType,
          normalizedCode,
        );
        setMfaCode("");
        setChallenge(null);
      } catch (err) {
        setMfaCode("");
        setLocalError(
          err instanceof Error ? err.message : t("auth.mfa.confirmFailed"),
        );
        setShake((value) => value + 1);
      }
      return;
    }

    const formData = new FormData(event.currentTarget);
    const submittedEmail = String(formData.get("email") ?? "")
      .trim()
      .toLowerCase();
    const submittedPassword = String(formData.get("password") ?? "");

    if (!submittedEmail || !submittedEmail.includes("@")) {
      setLocalError(t("auth.login.emailInvalid"));
      setShake((value) => value + 1);
      return;
    }

    if (submittedPassword.length < 6) {
      setLocalError(t("auth.login.passwordMin"));
      setShake((value) => value + 1);
      return;
    }

    try {
      const response = await login(submittedEmail, submittedPassword, remember);
      if (response.mfaRequired) {
        setPassword("");
        setChallenge(response);
        setFactorType("totp");
        setMfaCode("");
      }
    } catch (err) {
      setLocalError(
        err instanceof Error ? err.message : t("auth.login.failed"),
      );
      setShake((value) => value + 1);
    }
  }

  function handleForgot() {
    setLocalError(null);
    setInfo(t("auth.login.forgotInfo"));
  }

  const errorMessage = localError ?? error;

  function resetChallenge() {
    setChallenge(null);
    setFactorType("totp");
    setMfaCode("");
    setLocalError(null);
    clearAuthMessages();
  }

  return (
    <main className="login-shell" data-ui-version="2">
      <div className="login-ambient" aria-hidden="true" />
      <div className="login-frame">
        <section
          className="login-visual"
          aria-label={t("auth.login.brandAria")}
        >
          <motion.header
            className="login-brand"
            initial={reduceMotion ? false : { opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1] }}
          >
            <span className="login-brand-mark" aria-hidden="true">
              <RestaurantOsMark width={22} height={22} />
            </span>
            <div className="login-brand-copy">
              <strong>Restaurant OS</strong>
              <span>Operating intelligence</span>
            </div>
            <span className="login-brand-code" aria-hidden="true">
              BR / 01
            </span>
          </motion.header>

          <div className="login-human-scene" aria-hidden="true">
            <motion.img
              className="login-human-scene-image"
              src="/assets/brand/restaurant-service-illustration-v3.webp"
              alt=""
              fetchPriority="high"
              decoding="async"
              draggable={false}
              initial={reduceMotion ? false : { scale: 1.035, x: 0, y: 0 }}
              animate={
                reduceMotion
                  ? undefined
                  : {
                      scale: [1.035, 1.085, 1.05],
                      x: [0, -10, 4],
                      y: [0, -5, 2],
                    }
              }
              transition={{
                duration: 24,
                repeat: Infinity,
                repeatType: "mirror",
                ease: "easeInOut",
              }}
            />
            <span className="login-human-scene-grade" />
            <span className="login-human-scene-grain" />

            <motion.span
              className="login-service-callout is-floor"
              animate={reduceMotion ? undefined : { y: [0, -4, 0] }}
              transition={{ duration: 4.8, repeat: Infinity, ease: "easeInOut" }}
            >
              <i />
              <span>
                <b>{t("auth.login.calloutFloorTitle")}</b>
                <small>{t("auth.login.calloutFloorDesc")}</small>
              </span>
            </motion.span>

            <motion.span
              className="login-service-callout is-kitchen"
              animate={reduceMotion ? undefined : { y: [0, 4, 0] }}
              transition={{
                duration: 5.6,
                delay: 0.7,
                repeat: Infinity,
                ease: "easeInOut",
              }}
            >
              <i />
              <span>
                <b>{t("auth.login.calloutKitchenTitle")}</b>
                <small>{t("auth.login.calloutKitchenDesc")}</small>
              </span>
            </motion.span>

            <motion.span
              className="login-scene-status"
              initial={reduceMotion ? false : { opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.6, delay: 0.8 }}
            >
              <Radio size={14} />
              {t("auth.login.liveShift")}
              <i />
              <Sparkles size={13} />
              {t("auth.login.sinapseWatching")}
            </motion.span>
          </div>

          <span className="login-visual-rail" aria-hidden="true">
            Restaurant / control / system
          </span>

          <motion.div
            className="login-visual-copy"
            initial={reduceMotion ? false : { opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{
              duration: 0.7,
              delay: 0.12,
              ease: [0.22, 1, 0.36, 1],
            }}
          >
            <span className="login-live">
              <i aria-hidden="true" />
              {t("app.brand.tagline")}
            </span>
            <h2>
              {t("auth.login.heroTitle")}
              <em>{t("auth.login.heroTitleEm")}</em>
            </h2>
            <p>{t("auth.login.heroLead")}</p>

            <ol
              className="login-service-flow"
              aria-label={t("auth.login.flowAria")}
            >
              <li>
                <span>01</span>
                <strong>{t("auth.login.flowReceive")}</strong>
              </li>
              <li>
                <span>02</span>
                <strong>{t("auth.login.flowConnect")}</strong>
              </li>
              <li>
                <span>03</span>
                <strong>{t("auth.login.flowCare")}</strong>
              </li>
            </ol>
          </motion.div>

          <motion.footer
            className="login-visual-footer"
            initial={reduceMotion ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.7, delay: 0.35 }}
          >
            <span>{t("auth.login.footerTech")}</span>
            <span>{t("auth.login.footerPeople")}</span>
          </motion.footer>
        </section>

        <section
          className={`login-access${challenge ? " is-challenge" : ""}`}
          aria-labelledby="login-title"
          data-auth-stage={challenge ? "mfa" : "credentials"}
        >
          <motion.div
            className="login-access-inner"
            initial={reduceMotion ? false : { opacity: 0, x: 18 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{
              duration: 0.65,
              delay: 0.14,
              ease: [0.22, 1, 0.36, 1],
            }}
          >
            <div className="login-mobile-brand">
              <span className="login-brand-mark">
                <RestaurantOsMark width={20} height={20} aria-hidden="true" />
              </span>
              <span>
                <strong>Restaurant OS</strong>
                <small>Operating intelligence</small>
              </span>
            </div>

            <div className="login-access-meta" aria-hidden="true">
              <span>{t("auth.login.metaStep")}</span>
              <i />
              <span>{t("auth.login.metaSecure")}</span>
            </div>

            <header className="login-heading">
              <span className="login-secure-label">
                <ShieldCheck size={15} aria-hidden="true" />
                {t("auth.login.secureLabel")}
              </span>
              <h1 id="login-title">
                {challenge ? t("auth.mfa.title") : t("auth.login.title")}
              </h1>
              <p>
                {challenge
                  ? t("auth.mfa.subtitle")
                  : t("auth.login.subtitle")}
              </p>
            </header>

            <div
              className="login-operation-context"
              aria-label={t("auth.login.platformStateAria")}
            >
              <div>
                <Activity size={16} aria-hidden="true" />
                <span>
                  <strong>{t("auth.login.contextPermissionsTitle")}</strong>
                  {t("auth.login.contextPermissionsDesc")}
                </span>
              </div>
              <div>
                <BrainCircuit size={16} aria-hidden="true" />
                <span>
                  <strong>{t("auth.login.contextAuditTitle")}</strong>
                  {t("auth.login.contextAuditDesc")}
                </span>
              </div>
            </div>

            <motion.form
              onSubmit={handleSubmit}
              className="login-access-form"
              initial={reduceMotion ? false : { opacity: 0, y: 10 }}
              animate={
                shake && !reduceMotion
                  ? { opacity: 1, y: 0, x: [0, -7, 7, -4, 4, 0] }
                  : { opacity: 1, y: 0, x: 0 }
              }
              transition={{
                opacity: { duration: 0.45, delay: 0.24 },
                y: { duration: 0.45, delay: 0.24 },
                x: { duration: 0.35 },
              }}
              noValidate
            >
              {!challenge ? (
                <>
                  <div className="login-field-group">
                    <label htmlFor="login-email">
                      {t("auth.login.emailLabel")}
                    </label>
                    <div className="login-field-control">
                      <Mail size={18} aria-hidden="true" />
                      <input
                        id="login-email"
                        name="email"
                        value={email}
                        type="email"
                        inputMode="email"
                        autoComplete="username"
                        placeholder={t("auth.login.emailPlaceholder")}
                        required
                        maxLength={254}
                        autoFocus
                        aria-invalid={Boolean(errorMessage)}
                        aria-describedby={
                          errorMessage ? "login-message" : undefined
                        }
                        onChange={(event) => setEmail(event.target.value)}
                      />
                    </div>
                  </div>

                  <div className="login-field-group">
                    <div className="login-label-row">
                      <label htmlFor="login-password">
                        {t("auth.login.passwordLabel")}
                      </label>
                      <button
                        type="button"
                        className="login-link"
                        onClick={handleForgot}
                      >
                        {t("auth.login.forgot")}
                      </button>
                    </div>
                    <div className="login-field-control">
                      <LockKeyhole size={18} aria-hidden="true" />
                      <input
                        id="login-password"
                        name="password"
                        value={password}
                        type={showPassword ? "text" : "password"}
                        autoComplete="current-password"
                        placeholder={t("auth.login.passwordPlaceholder")}
                        required
                        minLength={6}
                        maxLength={128}
                        aria-invalid={Boolean(errorMessage)}
                        aria-describedby={
                          capsLock
                            ? "login-caps-lock"
                            : errorMessage
                              ? "login-message"
                              : undefined
                        }
                        onChange={(event) => setPassword(event.target.value)}
                        onKeyDown={(event) =>
                          setCapsLock(event.getModifierState("CapsLock"))
                        }
                        onKeyUp={(event) =>
                          setCapsLock(event.getModifierState("CapsLock"))
                        }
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
                        title={
                          showPassword
                            ? t("auth.login.hidePassword")
                            : t("auth.login.showPassword")
                        }
                      >
                        {showPassword ? (
                          <EyeOff size={18} />
                        ) : (
                          <Eye size={18} />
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

                  <label className="login-check">
                    <input
                      type="checkbox"
                      checked={remember}
                      onChange={(event) => setRemember(event.target.checked)}
                    />
                    {t("auth.login.remember")}
                  </label>
                </>
              ) : (
                <div className="login-mfa-challenge">
                  <div className="login-challenge-intro">
                    <span aria-hidden="true">
                      <KeyRound size={18} />
                    </span>
                    <div>
                      <strong>{t("auth.mfa.stepTitle")}</strong>
                      <p>{t("auth.mfa.stepSubtitle")}</p>
                    </div>
                  </div>

                  <div
                    className="login-factor-switch"
                    role="group"
                    aria-label={t("auth.mfa.methodAria")}
                  >
                    <button
                      type="button"
                      className={factorType === "totp" ? "is-active" : ""}
                      aria-pressed={factorType === "totp"}
                      onClick={() => {
                        setFactorType("totp");
                        setMfaCode("");
                        setLocalError(null);
                      }}
                    >
                      {t("auth.mfa.totp")}
                    </button>
                    <button
                      type="button"
                      className={factorType === "recovery" ? "is-active" : ""}
                      aria-pressed={factorType === "recovery"}
                      onClick={() => {
                        setFactorType("recovery");
                        setMfaCode("");
                        setLocalError(null);
                      }}
                    >
                      {t("auth.mfa.recovery")}
                    </button>
                  </div>

                  <div className="login-field-group">
                    <label htmlFor="login-mfa-code">
                      {factorType === "totp"
                        ? t("auth.mfa.totpCodeLabel")
                        : t("auth.mfa.recoveryCodeLabel")}
                    </label>
                    <div
                      className={`login-field-control ${
                        factorType === "totp" ? "is-otp" : "is-recovery"
                      }`}
                    >
                      <KeyRound size={18} aria-hidden="true" />
                      <input
                        id="login-mfa-code"
                        name="mfaCode"
                        value={mfaCode}
                        type="text"
                        inputMode={factorType === "totp" ? "numeric" : "text"}
                        autoComplete="one-time-code"
                        placeholder={
                          factorType === "totp" ? "000000" : "xxxx-xxxx-xxxx"
                        }
                        minLength={6}
                        maxLength={32}
                        autoFocus
                        aria-invalid={Boolean(errorMessage)}
                        aria-describedby={
                          errorMessage ? "login-message" : undefined
                        }
                        onChange={(event) => {
                          const value =
                            factorType === "totp"
                              ? event.target.value
                                  .replace(/\D/g, "")
                                  .slice(0, 6)
                              : event.target.value
                                  .replace(/\s/g, "")
                                  .slice(0, 32);
                          setMfaCode(value);
                        }}
                      />
                    </div>
                  </div>

                  <p className="login-challenge-expiry">
                    {t("auth.mfa.expiresPrefix")}{" "}
                    <time dateTime={challenge.expiresAt}>
                      {new Date(challenge.expiresAt).toLocaleTimeString(
                        "pt-BR",
                        {
                          hour: "2-digit",
                          minute: "2-digit",
                        },
                      )}
                    </time>
                    .
                  </p>

                  <button
                    type="button"
                    className="login-link login-back-link"
                    onClick={resetChallenge}
                  >
                    <RotateCcw size={14} />
                    {t("auth.mfa.backToLogin")}
                  </button>
                </div>
              )}

              <AnimatePresence initial={false}>
                {errorMessage && (
                  <motion.div
                    className="login-message is-error"
                    id="login-message"
                    role="alert"
                    initial={reduceMotion ? false : { opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: "auto" }}
                    exit={reduceMotion ? undefined : { opacity: 0, height: 0 }}
                  >
                    {errorMessage}
                  </motion.div>
                )}
                {(info ?? notice) && !errorMessage && (
                  <motion.div
                    className="login-message is-info"
                    role="status"
                    initial={reduceMotion ? false : { opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: "auto" }}
                    exit={reduceMotion ? undefined : { opacity: 0, height: 0 }}
                  >
                    {info ?? notice}
                  </motion.div>
                )}
              </AnimatePresence>

              <motion.button
                type="submit"
                className="login-submit"
                disabled={loading}
                aria-busy={loading}
                whileHover={reduceMotion ? undefined : { y: -2 }}
                whileTap={reduceMotion ? undefined : { scale: 0.985 }}
              >
                {loading ? (
                  <>
                    <span className="login-spinner" aria-hidden="true" />
                    {challenge
                      ? t("auth.mfa.confirming")
                      : t("auth.login.verifying")}
                  </>
                ) : (
                  <>
                    {challenge ? t("auth.mfa.submit") : t("auth.login.submit")}
                    <ArrowRight size={19} />
                  </>
                )}
              </motion.button>
            </motion.form>

            <footer className="login-security-note">
              <ShieldCheck size={16} aria-hidden="true" />
              <span>{t("auth.login.securityNote")}</span>
              <strong aria-hidden="true">TLS</strong>
            </footer>
          </motion.div>
        </section>
      </div>
    </main>
  );
}
