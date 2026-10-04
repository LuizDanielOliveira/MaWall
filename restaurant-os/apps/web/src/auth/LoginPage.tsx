import {
  AnimatePresence,
  m as motion,
  useReducedMotion,
} from "../design-system/v2/motion-elements";
import "../login.css";
// O desafio de segundo fator do login (`.login-mfa-challenge`,
// `.login-factor-switch`) vive em `mfa.css`, que saiu do entry em 03/09/2026.
import "../mfa.css";
import {
  ArrowRight,
  Check,
  Eye,
  EyeOff,
  KeyRound,
  LockKeyhole,
  Mail,
  RotateCcw,
  ShieldCheck,
} from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  formatDateTime as formatCanonicalDateTime,
  parseExplicitInstant,
} from "@restaurant-os/money-core";
import { RestaurantOsMark } from "../design-system/v2/BrandMark";
import { api, type LoginMfaChallenge, type MfaFactorType } from "../lib/api";
import { safeAuthErrorMessage } from "../lib/auth-error-message.js";
import { useAuth } from "./use-auth";

export function LoginPage() {
  const { login, completeMfaLogin, clearAuthMessages, loading, error, notice } =
    useAuth();
  const { t, i18n } = useTranslation();
  const reduceMotion = useReducedMotion();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [remember, setRemember] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [shake, setShake] = useState(0);
  const [succeeded, setSucceeded] = useState(false);
  const [capsLock, setCapsLock] = useState(false);
  const [recoveryPending, setRecoveryPending] = useState(false);
  const [challenge, setChallenge] = useState<LoginMfaChallenge | null>(null);
  const [factorType, setFactorType] = useState<MfaFactorType>("totp");
  const [mfaCode, setMfaCode] = useState("");

  /** Feedback starts alongside authorization; it never holds the session. */
  function celebrateSuccess() {
    setSucceeded(true);
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (succeeded) return;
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
          celebrateSuccess,
        );
        setMfaCode("");
        setChallenge(null);
      } catch (err) {
        setMfaCode("");
        setLocalError(
          safeAuthErrorMessage(err, {
            surface: "mfa-login",
            fallback: t("auth.mfa.confirmFailed"),
            translate: (key, values) => t(`auth.safeErrors.${key}`, values),
          }),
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
    // O DOM e a fonte da verdade: autofill/gerenciadores de senha podem marcar
    // o checkbox sem disparar o onChange controlado do React.
    const submittedRemember = formData.get("remember") !== null;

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
      const response = await login(
        submittedEmail,
        submittedPassword,
        submittedRemember,
        celebrateSuccess,
      );
      if (response.mfaRequired) {
        setPassword("");
        setChallenge(response);
        setFactorType("totp");
        setMfaCode("");
      }
    } catch (err) {
      setLocalError(
        safeAuthErrorMessage(err, {
          surface: "login",
          fallback: t("auth.login.failed"),
          translate: (key, values) => t(`auth.safeErrors.${key}`, values),
        }),
      );
      setShake((value) => value + 1);
    }
  }

  async function handleForgot() {
    setLocalError(null);
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail || !normalizedEmail.includes("@")) {
      setLocalError(t("auth.login.recoveryEmailRequired"));
      return;
    }
    setRecoveryPending(true);
    try {
      const result = await api.requestPasswordReset(normalizedEmail);
      if (!result.accepted) {
        // O servidor nao tem por onde enviar. Dizer "enviamos" aqui era o
        // defeito: quem perdeu a senha ficava esperando um e-mail inexistente
        // em vez de procurar o gerente, que e o caminho que funciona hoje.
        setInfo(t("auth.login.forgotUnavailable"));
        return;
      }
      setInfo(
        result.previewUrl
          ? t("auth.login.forgotDevInfo", { url: result.previewUrl })
          : t("auth.login.forgotInfo"),
      );
    } catch {
      // Falha de rede ou teto de tentativas — nada disso depende do e-mail
      // digitado, entao a frase nao transforma esta tela num oraculo de
      // existencia de contas. O que ela NAO pode voltar a ser e a promessa de
      // envio: um erro exibido como "instrucoes enviadas" e a mesma mentira,
      // agora sem nem o pedido ter chegado ao servidor.
      setInfo(t("auth.login.forgotFailed"));
    } finally {
      setRecoveryPending(false);
    }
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
            {/*
             * Cinco candidatos (480/768/1024/1280/1536w) porque o original de
             * 1536 pesa 291 KB e num celular de 390 px a faixa tem 230 px de
             * altura; a 1280w cobre o desktop de 1920 px (painel de 1210 px),
             * onde a 1024w nao alcancava e o original voltava.
             * O `sizes` vem da grade de login.css: o painel ocupa 63 % (>=1760),
             * 61 %, 55 % (<=1180) ou 45 % (<=960) da largura e a coluna inteira
             * abaixo de 820 px. Como a cena tem 100dvh e object-fit: cover, a
             * ilustracao 3:2 e PINTADA mais larga que o painel (max(painel,
             * 150vh) — 1350 px num 1440x900), e um `sizes` fiel a isso faria o
             * desktop DPR 1 baixar o original de 291 KB sempre, a 3 KB do teto
             * de transferencia da pagina. A escolha, de proposito: `sizes`
             * declara a largura do PAINEL. E decoracao (aria-hidden) sob um veu
             * de 54 % e grao: no desktop DPR 1 a 1024w sobe ate 1,35x sem que
             * se veja, e em DPR >= 1,5 o navegador continua pegando a 1536w.
             * `src` fica no original como fallback.
             *
             * SEM MOVIMENTO INFINITO (04/10/2026). A ilustracao derivava num
             * ciclo de 24 s que NUNCA acabava (framer-motion, `repeat:
             * Infinity`): cada quadro recalculava o transform em JavaScript e
             * recompunha a imagem cheia com `filter`, o veu com
             * `mix-blend-mode` e o selo com `backdrop-filter`. Medido no app de
             * mesa: ~17% de um nucleo no painel e ~25% na GPU com a tela de
             * entrada PARADA — e com o app escondido na bandeja do Windows
             * (onde o painel nunca fica oculto) o mesmo gasto seguia. Num Mac
             * Intel com tela Retina isso e ventoinha. Agora a cena chega com um
             * assentamento CSS de uma vez so (login.css,
             * `login-scene-settle`, no compositor) e PARA na pose final do
             * ciclo antigo (escala 1,05, 4 px e 2 px); no modo leve (Mac
             * Intel) ela ja nasce nessa pose. A imagem, o veu e o enquadramento
             * sao os mesmos de antes; so a deriva sem fim saiu.
             */}
            <img
              className="login-human-scene-image"
              src="/assets/brand/restaurant-service-illustration-v3.webp"
              srcSet="/assets/brand/restaurant-service-illustration-v3-480w.webp 480w, /assets/brand/restaurant-service-illustration-v3-768w.webp 768w, /assets/brand/restaurant-service-illustration-v3-1024w.webp 1024w, /assets/brand/restaurant-service-illustration-v3-1280w.webp 1280w, /assets/brand/restaurant-service-illustration-v3.webp 1536w"
              sizes="(max-width: 820px) 100vw, (max-width: 960px) 45vw, (max-width: 1180px) 55vw, (min-width: 1760px) 63vw, 61vw"
              alt=""
              fetchPriority="high"
              decoding="async"
              draggable={false}
            />
            <span className="login-human-scene-grade" />
            <span className="login-human-scene-grain" />
          </div>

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
            className={`login-access-inner${succeeded ? " is-success" : ""}`}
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

            <header className="login-heading">
              <span className="login-secure-label">
                <ShieldCheck size={15} aria-hidden="true" />
                {t("auth.login.secureLabel")}
              </span>
              <h1 id="login-title">
                {challenge ? t("auth.mfa.title") : t("auth.login.title")}
              </h1>
              {challenge && <p>{t("auth.mfa.subtitle")}</p>}
            </header>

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
                    <div
                      className={`login-field-control${errorMessage ? " is-invalid" : ""}`}
                    >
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
                        onClick={() => void handleForgot()}
                        disabled={recoveryPending}
                      >
                        {recoveryPending
                          ? t("auth.login.recoverySending")
                          : t("auth.login.forgot")}
                      </button>
                    </div>
                    <div
                      className={`login-field-control${errorMessage ? " is-invalid" : ""}`}
                    >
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
                      name="remember"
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
                      }${errorMessage ? " is-invalid" : ""}`}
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
                      {formatCanonicalDateTime(
                        parseExplicitInstant(challenge.expiresAt),
                        {
                          locale: i18n.resolvedLanguage ?? i18n.language,
                          timeZone: "UTC",
                        },
                        {
                          hour: "2-digit",
                          minute: "2-digit",
                          timeZoneName: "short",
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
                className={`login-submit${succeeded ? " is-success" : ""}`}
                disabled={loading || succeeded}
                aria-busy={loading && !succeeded}
                whileHover={reduceMotion ? undefined : { y: -2 }}
                whileTap={reduceMotion ? undefined : { scale: 0.985 }}
              >
                {succeeded ? (
                  <span className="login-submit-success" role="status">
                    <Check size={19} strokeWidth={2.6} aria-hidden="true" />
                    {t("auth.login.success")}
                  </span>
                ) : loading ? (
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
