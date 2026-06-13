import { AnimatePresence, motion } from "motion/react";
import {
  ArrowRight,
  Bell,
  CreditCard,
  Eye,
  EyeOff,
  Fingerprint,
  LayoutGrid,
  Mail,
  ShieldCheck,
  Sparkles,
  UtensilsCrossed,
} from "lucide-react";
import { useState } from "react";
import { useAuth } from "./auth-context";

const demoAccounts = [
  { label: "Dono", email: "admin@demo.com", password: "admin123" },
  { label: "Caixa", email: "caixa@demo.com", password: "caixa123" },
  { label: "Garçom", email: "garcom@demo.com", password: "garcom123" },
];

const features = [
  { icon: LayoutGrid, title: "Mapa do salão", desc: "Mesas em tempo real" },
  { icon: CreditCard, title: "Pedidos & caixa", desc: "Fluxo integrado" },
  { icon: Bell, title: "Alertas", desc: "Operação sob controle" },
  { icon: UtensilsCrossed, title: "Reservas & fila", desc: "Sem espera caótica" },
];

// partículas decorativas (posições determinísticas para não "pular" a cada render)
const particles = Array.from({ length: 16 }, (_, i) => ({
  left: (i * 37.5) % 100,
  size: 2 + ((i * 7) % 5),
  duration: 12 + ((i * 13) % 12),
  delay: (i * 1.7) % 14,
}));

// campo de estrelas ("universo") — posições determinísticas, leve, sem 3D
const stars = Array.from({ length: 150 }, (_, i) => ({
  left: (i * 61.803) % 100,
  top: (i * 38.197 + (i % 7) * 4.3) % 100,
  size: 1 + ((i * 7) % 3) * 0.6,
  duration: 3 + ((i * 11) % 6),
  delay: (i * 0.41) % 7,
  bright: i % 11 === 0,
}));

export function LoginPage() {
  const { login, loading, error } = useAuth();
  const [email, setEmail] = useState("admin@demo.com");
  const [password, setPassword] = useState("admin123");
  const [showPassword, setShowPassword] = useState(false);
  const [remember, setRemember] = useState(true);
  const [localError, setLocalError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [shake, setShake] = useState(0);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLocalError(null);
    setInfo(null);
    try {
      await login(email, password);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : "Erro ao entrar");
      setShake((s) => s + 1);
    }
  }

  function handlePasskey() {
    setLocalError(null);
    if (typeof window !== "undefined" && "PublicKeyCredential" in window) {
      setInfo(
        "Seu dispositivo suporta passkeys. A entrada sem senha será ativada em breve — use email e senha por enquanto.",
      );
    } else {
      setInfo("Este dispositivo não suporta passkeys. Entre com email e senha.");
    }
  }

  function handleForgot() {
    setLocalError(null);
    setInfo("Para redefinir a senha, contate o administrador da sua filial.");
  }

  const errorMessage = localError ?? error;

  return (
    <main className="login-shell">
      <div className="login-bg" aria-hidden="true">
        <div className="login-stars">
          {stars.map((s, i) => (
            <i
              key={i}
              className={s.bright ? "is-bright" : undefined}
              style={{
                left: `${s.left}%`,
                top: `${s.top}%`,
                ["--s" as string]: `${s.size}px`,
                ["--d" as string]: `${s.duration}s`,
                ["--delay" as string]: `${s.delay}s`,
              }}
            />
          ))}
        </div>
      </div>

      <div className="login-particles" aria-hidden="true">
        {particles.map((p, i) => (
          <i
            key={i}
            style={{
              left: `${p.left}%`,
              ["--s" as string]: `${p.size}px`,
              ["--d" as string]: `${p.duration}s`,
              ["--delay" as string]: `${p.delay}s`,
            }}
          />
        ))}
      </div>

      <div className="login-split">
        {/* 70% — showcase / propaganda */}
        <section className="login-showcase">
          <motion.div
            className="login-brand"
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5 }}
          >
            <span className="login-brand-mark">
              <ShieldCheck size={24} />
            </span>
            <div>
              <strong>Restaurant OS</strong>
              <span>Centro operacional</span>
            </div>
          </motion.div>

          <div className="login-showcase-body">
            <motion.div
              className="login-eyebrow"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.1, duration: 0.5 }}
            >
              <span className="login-pulse" />
              Plataforma 2026
              <b>ao vivo</b>
            </motion.div>

            <motion.h1
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.18, duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
            >
              O salão inteiro,
              <br />
              <em>em uma só tela.</em>
            </motion.h1>

            <motion.p
              className="login-showcase-sub"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ delay: 0.3, duration: 0.5 }}
            >
              Mapa do salão, pedidos, caixa, reservas e alertas inteligentes
              funcionando em tempo real. Tudo conectado, tudo sob controle.
            </motion.p>

            <motion.div
              className="login-features"
              initial="hidden"
              animate="show"
              variants={{
                hidden: {},
                show: { transition: { staggerChildren: 0.08, delayChildren: 0.36 } },
              }}
            >
              {features.map((f) => {
                const Icon = f.icon;
                return (
                  <motion.div
                    key={f.title}
                    className="login-feature"
                    variants={{
                      hidden: { opacity: 0, y: 14 },
                      show: { opacity: 1, y: 0 },
                    }}
                  >
                    <span>
                      <Icon size={18} />
                    </span>
                    <div>
                      <b>{f.title}</b>
                      <small>{f.desc}</small>
                    </div>
                  </motion.div>
                );
              })}
            </motion.div>
          </div>

          <motion.div
            className="login-stats"
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.6, duration: 0.55 }}
          >
            <div className="login-stat">
              <b>&lt;1s</b>
              <span>latência em tempo real</span>
            </div>
            <div className="login-stat">
              <b>360°</b>
              <span>visão operacional</span>
            </div>
            <div className="login-stat">
              <b>99.9%</b>
              <span>disponibilidade</span>
            </div>
          </motion.div>
        </section>

        {/* 30% — painel de acesso */}
        <div className="login-panel-wrap">
          <motion.section
            className="login-glass"
            initial={{ opacity: 0, x: 30, scale: 0.97 }}
            animate={{ opacity: 1, x: 0, scale: 1 }}
            transition={{ duration: 0.65, ease: [0.22, 1, 0.36, 1] }}
          >
            <h2>Acesse sua conta</h2>
            <p className="login-panel-sub">Entre para abrir o centro operacional.</p>

            <motion.button
              type="button"
              className="login-passkey"
              onClick={handlePasskey}
              whileHover={{ y: -2 }}
              whileTap={{ scale: 0.985 }}
            >
              <Fingerprint size={18} />
              Entrar com passkey
              <span className="login-tag">beta</span>
            </motion.button>

            <div className="login-divider">
              <span>ou com email</span>
            </div>

            <motion.form
              onSubmit={handleSubmit}
              className="login-form"
              key={shake}
              animate={shake ? { x: [0, -9, 9, -6, 6, 0] } : {}}
              transition={{ duration: 0.4 }}
            >
              <label className="login-field">
                <Mail size={16} />
                <input
                  value={email}
                  autoComplete="email"
                  placeholder="seu@email.com"
                  onChange={(e) => setEmail(e.target.value)}
                />
              </label>

              <label className="login-field">
                <ShieldCheck size={16} />
                <input
                  value={password}
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  placeholder="Sua senha"
                  onChange={(e) => setPassword(e.target.value)}
                />
                <button
                  type="button"
                  className="login-eye"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? "Ocultar senha" : "Mostrar senha"}
                >
                  {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                </button>
              </label>

              <div className="login-row">
                <label className="login-check">
                  <input
                    type="checkbox"
                    checked={remember}
                    onChange={(e) => setRemember(e.target.checked)}
                  />
                  Manter conectado
                </label>
                <button type="button" className="login-link" onClick={handleForgot}>
                  Esqueci a senha
                </button>
              </div>

              <AnimatePresence>
                {errorMessage && (
                  <motion.div
                    className="login-error"
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: "auto" }}
                    exit={{ opacity: 0, height: 0 }}
                  >
                    {errorMessage}
                  </motion.div>
                )}
                {info && !errorMessage && (
                  <motion.div
                    className="login-info"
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
                whileHover={{ y: -2 }}
                whileTap={{ scale: 0.985 }}
              >
                {loading ? (
                  <>
                    <span className="login-spinner" />
                    Entrando…
                  </>
                ) : (
                  <>
                    Entrar no sistema
                    <ArrowRight size={18} />
                  </>
                )}
              </motion.button>
            </motion.form>

            <div className="login-demo">
              <Sparkles size={13} />
              <span>Contas demo:</span>
              {demoAccounts.map((acc) => (
                <button
                  key={acc.email}
                  type="button"
                  onClick={() => {
                    setEmail(acc.email);
                    setPassword(acc.password);
                    setInfo(null);
                    setLocalError(null);
                  }}
                >
                  {acc.label}
                </button>
              ))}
            </div>
          </motion.section>
        </div>
      </div>
    </main>
  );
}
