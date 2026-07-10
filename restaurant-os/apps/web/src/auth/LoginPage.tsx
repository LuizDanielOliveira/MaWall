import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  Activity,
  ArrowRight,
  BrainCircuit,
  Eye,
  EyeOff,
  LockKeyhole,
  Mail,
  ShieldCheck,
  UtensilsCrossed,
} from "lucide-react";
import { useState } from "react";
import { useAuth } from "./auth-context";

export function LoginPage() {
  const { login, loading, error } = useAuth();
  const reduceMotion = useReducedMotion();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [remember, setRemember] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [shake, setShake] = useState(0);
  const [capsLock, setCapsLock] = useState(false);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLocalError(null);
    setInfo(null);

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
      await login(submittedEmail, submittedPassword, remember);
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

  return (
    <main className="login-shell">
      <div className="login-frame">
        <section className="login-visual" aria-label="Operação do restaurante">
          <img
            src="/login-restaurant-operations.jpg"
            alt="Equipe conduzindo a operação de um restaurante"
          />
          <div className="login-visual-shade" aria-hidden="true" />

          <motion.div
            className="login-brand"
            initial={reduceMotion ? false : { opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1] }}
          >
            <span className="login-brand-mark" aria-hidden="true">
              <UtensilsCrossed size={20} strokeWidth={2} />
            </span>
            <div>
              <strong>Restaurant OS</strong>
              <span>Centro operacional</span>
            </div>
          </motion.div>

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
              Operação conectada
            </span>
            <h2>Pedido, produção e entrega falando a mesma língua.</h2>
            <p>Mesa, balcão, retirada e delivery em uma operação só.</p>
          </motion.div>
        </section>

        <section className="login-access">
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
            <div className="login-mobile-brand" aria-hidden="true">
              <span className="login-brand-mark">
                <UtensilsCrossed size={18} strokeWidth={2} />
              </span>
              <strong>Restaurant OS</strong>
            </div>

            <header className="login-heading">
              <span className="login-secure-label">
                <ShieldCheck size={15} />
                Acesso seguro
              </span>
              <h1>Acesse sua operação</h1>
              <p>Seu perfil abre apenas as ferramentas certas para o seu turno.</p>
            </header>

            <div className="login-operation-context" aria-label="Estado da plataforma">
              <div>
                <Activity size={16} aria-hidden="true" />
                <span><strong>Operação disponível</strong>Dados sincronizados em tempo real</span>
              </div>
              <div>
                <BrainCircuit size={16} aria-hidden="true" />
                <span><strong>Sinapse ativa</strong>Decisões rastreáveis e auditadas</span>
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
                    aria-describedby={errorMessage ? "login-message" : undefined}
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
                      capsLock ? "login-caps-lock" : errorMessage ? "login-message" : undefined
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
                    {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                </div>
                {capsLock && (
                  <span id="login-caps-lock" className="login-caps-lock" role="status">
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

              <AnimatePresence initial={false}>
                {errorMessage && (
                  <motion.div
                    className="login-message is-error"
                    id="login-message"
                    role="alert"
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: "auto" }}
                    exit={{ opacity: 0, height: 0 }}
                  >
                    {errorMessage}
                  </motion.div>
                )}
                {info && !errorMessage && (
                  <motion.div
                    className="login-message is-info"
                    role="status"
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: "auto" }}
                    exit={{ opacity: 0, height: 0 }}
                  >
                    {info}
                  </motion.div>
                )}
              </AnimatePresence>

              <motion.button
                type="submit"
                className="login-submit"
                disabled={loading}
                aria-busy={loading}
                whileHover={{ y: -1 }}
                whileTap={{ scale: 0.99 }}
              >
                {loading ? (
                  <>
                    <span className="login-spinner" aria-hidden="true" />
                    Verificando acesso
                  </>
                ) : (
                  <>
                    Entrar
                    <ArrowRight size={19} />
                  </>
                )}
              </motion.button>
            </motion.form>

            <footer className="login-security-note">
              <ShieldCheck size={16} aria-hidden="true" />
              <span>Acesso por perfil, sessão protegida e ações registradas.</span>
            </footer>
          </motion.div>
        </section>
      </div>
    </main>
  );
}
