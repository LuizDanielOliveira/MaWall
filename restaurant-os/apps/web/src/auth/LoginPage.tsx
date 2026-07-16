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
import { RestaurantOsMark } from "../design-system/v2/BrandMark";
import type { LoginMfaChallenge, MfaFactorType } from "../lib/api";
import { useAuth } from "./auth-context";

export function LoginPage() {
  const { login, completeMfaLogin, clearAuthMessages, loading, error, notice } =
    useAuth();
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
            ? "Digite os 6 dígitos do autenticador."
            : "Digite um código de recuperação válido.",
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
          err instanceof Error
            ? err.message
            : "Não foi possível confirmar o segundo fator.",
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
      setLocalError("Informe um e-mail válido.");
      setShake((value) => value + 1);
      return;
    }

    if (submittedPassword.length < 6) {
      setLocalError("A senha deve ter pelo menos 6 caracteres.");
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
        err instanceof Error ? err.message : "Não foi possível entrar.",
      );
      setShake((value) => value + 1);
    }
  }

  function handleForgot() {
    setLocalError(null);
    setInfo(
      "A recuperação é administrada pela sua operação. Solicite uma nova senha ao administrador responsável.",
    );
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
          aria-label="Restaurant OS, controle operacional para restaurantes"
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
                <b>Salão conectado</b>
                <small>ritmo em tempo real</small>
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
                <b>Cozinha no fluxo</b>
                <small>prioridade visível</small>
              </span>
            </motion.span>

            <motion.span
              className="login-scene-status"
              initial={reduceMotion ? false : { opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.6, delay: 0.8 }}
            >
              <Radio size={14} />
              Turno vivo
              <i />
              <Sparkles size={13} />
              Sinapse acompanhando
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
              Feito para quem faz o serviço acontecer
            </span>
            <h2>
              Pessoas no centro.
              <em>Operação no mesmo ritmo.</em>
            </h2>
            <p>
              Salão, cozinha e gestão trabalhando como uma equipe só — com
              contexto para decidir e liberdade para servir melhor.
            </p>

            <ol className="login-service-flow" aria-label="Fluxo operacional">
              <li>
                <span>01</span>
                <strong>Recebe</strong>
              </li>
              <li>
                <span>02</span>
                <strong>Conecta</strong>
              </li>
              <li>
                <span>03</span>
                <strong>Cuida</strong>
              </li>
            </ol>
          </motion.div>

          <motion.footer
            className="login-visual-footer"
            initial={reduceMotion ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.7, delay: 0.35 }}
          >
            <span>Tecnologia que trabalha junto</span>
            <span>Pessoas / serviço / inteligência</span>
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
              <span>01 / Acesso</span>
              <i />
              <span>Ambiente protegido</span>
            </div>

            <header className="login-heading">
              <span className="login-secure-label">
                <ShieldCheck size={15} aria-hidden="true" />
                Identidade operacional
              </span>
              <h1 id="login-title">
                {challenge ? "Confirme sua identidade" : "Entre no seu turno"}
              </h1>
              <p>
                {challenge
                  ? "Use o autenticador ou um dos seus códigos de recuperação para continuar."
                  : "A sua função define o que você vê, decide e opera."}
              </p>
            </header>

            <div
              className="login-operation-context"
              aria-label="Estado da plataforma"
            >
              <div>
                <Activity size={16} aria-hidden="true" />
                <span>
                  <strong>Permissões por perfil</strong>Acesso certo para cada
                  função
                </span>
              </div>
              <div>
                <BrainCircuit size={16} aria-hidden="true" />
                <span>
                  <strong>Trilha auditável</strong>Decisões e ações registradas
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
                    <label htmlFor="login-email">E-mail</label>
                    <div className="login-field-control">
                      <Mail size={18} aria-hidden="true" />
                      <input
                        id="login-email"
                        name="email"
                        value={email}
                        type="email"
                        inputMode="email"
                        autoComplete="username"
                        placeholder="nome@empresa.com"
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
                      <label htmlFor="login-password">Senha</label>
                      <button
                        type="button"
                        className="login-link"
                        onClick={handleForgot}
                      >
                        Esqueci a senha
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
                        placeholder="Digite sua senha"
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
                          showPassword ? "Ocultar senha" : "Mostrar senha"
                        }
                        title={showPassword ? "Ocultar senha" : "Mostrar senha"}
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
                        Caps Lock está ativado
                      </span>
                    )}
                  </div>

                  <label className="login-check">
                    <input
                      type="checkbox"
                      checked={remember}
                      onChange={(event) => setRemember(event.target.checked)}
                    />
                    Manter conectado neste dispositivo
                  </label>
                </>
              ) : (
                <div className="login-mfa-challenge">
                  <div className="login-challenge-intro">
                    <span aria-hidden="true">
                      <KeyRound size={18} />
                    </span>
                    <div>
                      <strong>Segunda etapa de segurança</strong>
                      <p>Escolha como deseja confirmar este acesso.</p>
                    </div>
                  </div>

                  <div
                    className="login-factor-switch"
                    role="group"
                    aria-label="Método de confirmação"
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
                      Autenticador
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
                      Recuperação
                    </button>
                  </div>

                  <div className="login-field-group">
                    <label htmlFor="login-mfa-code">
                      {factorType === "totp"
                        ? "Código de 6 dígitos"
                        : "Código de recuperação"}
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
                    Este desafio expira às{" "}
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
                    Entrar com outra conta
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
                    {challenge ? "Confirmando código" : "Verificando acesso"}
                  </>
                ) : (
                  <>
                    {challenge ? "Confirmar e entrar" : "Entrar"}
                    <ArrowRight size={19} />
                  </>
                )}
              </motion.button>
            </motion.form>

            <footer className="login-security-note">
              <ShieldCheck size={16} aria-hidden="true" />
              <span>
                Sessão protegida, acesso por perfil e ações registradas.
              </span>
              <strong aria-hidden="true">TLS</strong>
            </footer>
          </motion.div>
        </section>
      </div>
    </main>
  );
}
